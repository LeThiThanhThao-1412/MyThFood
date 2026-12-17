import {
  AgentTraceRecorder,
  TRACE_SCRUB_FAILED,
} from "../../modules/assistant/application/agents/agent-trace";
import {
  callAgentStep,
  emptyPiiStamp,
} from "../../modules/assistant/application/agents/agent-step";
import { inputDigest } from "../../modules/assistant/application/pii/agent-pii";

const ORIGINAL_ENV = { ...process.env };

/** Client LLM giả: mọi field ngoài `generateJson` chỉ để hiện trong vết. */
function fakeLlm(generateJson: jest.Mock) {
  return {
    provider: "deepseek",
    model: "deepseek-flash",
    enabled: true,
    hasApiKey: true,
    apiKeyEnv: "DEEPSEEK_API_KEY",
    apiBase: "https://api.deepseek.test",
    maxEvidenceImages: 0,
    assertReady: () => undefined,
    generateJson,
  } as any;
}

const REQUEST = {
  systemInstruction: "sys",
  prompt: "prompt",
  schema: { type: "object" },
};

const USAGE = { promptTokens: 5, outputTokens: 4, totalTokens: 9 };

describe("callAgentStep", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it("chặn trước khi gọi model nếu prompt còn PII", async () => {
    const generateJson = jest.fn();
    const outcome = await callAgentStep({
      agentId: "PLANNER",
      round: 1,
      llm: fakeLlm(generateJson),
      request: {
        ...REQUEST,
        prompt: "Khách gọi 0901234567 phản ánh đơn thiếu món",
      },
      digestInput: { caseNumber: "CASE-1" },
    });

    expect(outcome.status).toBe("BLOCKED");
    expect(outcome.data).toBeNull();
    expect(generateJson).not.toHaveBeenCalled();
    expect(outcome.warnings.join(" ")).toMatch(/Chặn gọi PLANNER/);
    expect(outcome.warnings.join(" ")).toMatch(/value:phone/);
    // Cảnh báo không được in lại chính giá trị PII.
    expect(outcome.warnings.join(" ")).not.toContain("0901234567");
    expect(outcome.pii).toEqual(emptyPiiStamp());
  });

  it("ẩn danh output của tác nhân trước khi trả ra ngoài", async () => {
    const generateJson = jest.fn().mockResolvedValue({
      data: { reason: "Liên hệ 0901234567 để xác minh" },
      rawText: '{"reason":"..."}',
      model: "deepseek-flash",
      endpoint: "https://example.invalid/chat/completions",
      usage: USAGE,
    });

    const outcome = await callAgentStep<{ reason: string }>({
      agentId: "PLANNER",
      round: 1,
      llm: fakeLlm(generateJson),
      request: REQUEST,
      digestInput: { caseNumber: "CASE-1" },
      normalize: (raw) => raw,
    });

    expect(outcome.status).toBe("OK");
    expect(outcome.data?.reason).toContain("[SĐT_ẨN]");
    expect(outcome.data?.reason).not.toContain("0901234567");
    expect(outcome.pii.redactedFields).toBeGreaterThanOrEqual(1);
    expect(outcome.pii.redactedKinds).toContain("phone");
    expect(outcome.usage?.totalTokens).toBe(9);
  });

  it("JSON đúng cú pháp nhưng thiếu field bắt buộc ⇒ FAILED, không ném lỗi", async () => {
    const outcome = await callAgentStep({
      agentId: "CRITIC",
      round: 2,
      llm: fakeLlm(
        jest.fn().mockResolvedValue({
          data: { agreement: "MAYBE" },
          rawText: "{}",
          model: "deepseek-flash",
          endpoint: "https://example.invalid",
          usage: USAGE,
        }),
      ),
      request: REQUEST,
      digestInput: null,
      normalize: () => null,
    });

    expect(outcome.status).toBe("FAILED");
    expect(outcome.data).toBeNull();
    expect(outcome.warnings.join(" ")).toMatch(/thiếu field bắt buộc/);
  });

  it("model lỗi ⇒ FAILED kèm cảnh báo ngắn, không ném ra tầng trên", async () => {
    const outcome = await callAgentStep({
      agentId: "ADJUDICATOR",
      round: 1,
      llm: fakeLlm(
        jest.fn().mockRejectedValue(new Error("DeepSeek vượt hạn mức")),
      ),
      request: REQUEST,
      digestInput: { caseNumber: "CASE-1" },
    });

    expect(outcome.status).toBe("FAILED");
    expect(outcome.warnings.join(" ")).toMatch(/ADJUDICATOR lỗi/);
  });
});

describe("AgentTraceRecorder", () => {
  const outcome = (over: Record<string, unknown> = {}) =>
    ({
      status: "OK",
      data: { agreement: "AGREE" },
      provider: "deepseek",
      model: "deepseek-flash",
      durationMs: 12,
      promptChars: 900,
      outputChars: 120,
      digestInput: { caseNumber: "CASE-1", catalog: [{ id: "D1" }] },
      output: { agreement: "AGREE", note: "khách 0901234567" },
      warnings: [],
      pii: emptyPiiStamp(),
      usage: USAGE,
      ...over,
    }) as any;

  it("ghi bước theo thứ tự, tăng seq và trả vết đầy đủ khi finish", () => {
    const recorder = new AgentTraceRecorder();
    recorder.record(outcome(), { agentId: "PLANNER", round: 1 });
    recorder.record(outcome({ status: "FAILED" }), {
      agentId: "CRITIC",
      round: 2,
    });

    expect(recorder.size).toBe(2);
    expect(recorder.snapshotSteps()).toHaveLength(2);
    const transcript = recorder.finish(2);

    expect(transcript.multiAgent).toBe(true);
    expect(transcript.rounds).toBe(2);
    expect(transcript.runId).toBe(recorder.runId);
    expect(transcript.steps.map((step) => step.seq)).toEqual([1, 2]);
    expect(transcript.steps.map((step) => step.agentId)).toEqual([
      "PLANNER",
      "CRITIC",
    ]);
    expect(transcript.steps[0]?.promptTokens).toBe(5);
    expect(transcript.steps[0]?.completionTokens).toBe(4);
    expect(transcript.steps[0]?.totalTokens).toBe(9);
  });

  it("không lưu prompt/raw/PII: chỉ digest + tóm tắt đã ẩn danh", () => {
    const recorder = new AgentTraceRecorder();
    const step = recorder.record(outcome(), {
      agentId: "CRITIC",
      round: 1,
    });

    expect(step.inputDigest).toMatch(/^[0-9A-F]{12}$/);
    expect(step.inputDigest).toBe(
      inputDigest({ caseNumber: "CASE-1", catalog: [{ id: "D1" }] }),
    );
    expect(step.outputSummary).toContain("[SĐT_ẨN]");
    expect(step.outputSummary).not.toContain("0901234567");
    // Không có field chứa prompt thô / output thô trong bản ghi.
    expect((step as any).output).toBeUndefined();
    expect((step as any).prompt).toBeUndefined();
    expect((step as any).rawText).toBeUndefined();
  });

  it("cùng đầu vào khác agentId/round ⇒ cùng digest; đổi dữ liệu ⇒ đổi digest", () => {
    const a = new AgentTraceRecorder().record(outcome(), {
      agentId: "PLANNER",
      round: 1,
    });
    const b = new AgentTraceRecorder().record(outcome(), {
      agentId: "CRITIC",
      round: 2,
    });
    const c = new AgentTraceRecorder().record(
      outcome({ digestInput: { caseNumber: "CASE-1", catalog: [] } }),
      { agentId: "PLANNER", round: 1 },
    );

    expect(a.inputDigest).toBe(b.inputDigest);
    expect(c.inputDigest).not.toBe(a.inputDigest);
  });

  it("warnings cũng được ẩn danh lần cuối trước khi vào sổ", () => {
    const recorder = new AgentTraceRecorder();
    const step = recorder.record(
      outcome({ warnings: ["Khách gửi ảnh từ email: a@example.com"] }),
      { agentId: "PLANNER", round: 1 },
    );

    expect(step.warnings.join(" ")).toContain("[EMAIL_ẨN]");
    expect(step.warnings.join(" ")).not.toContain("a@example.com");
  });

  it("scrub/băm lỗi bất ngờ ⇒ ghi bước 'mù', không ném lỗi và không lọt output thô", () => {
    const recorder = new AgentTraceRecorder();
    const bad: any = {
      status: "OK",
      data: { note: "0901234567" },
      provider: "deepseek",
      model: "deepseek-flash",
      durationMs: 12,
      promptChars: 10,
      outputChars: 10,
      digestInput: { caseNumber: "CASE-1" },
      output: { note: "0901234567" },
      pii: emptyPiiStamp(),
      usage: null,
    };
    // Getter ném lỗi ⇒ mô phỏng bước scrub thất bại bất ngờ.
    Object.defineProperty(bad, "warnings", {
      get() {
        throw new Error("scrub blew up");
      },
    });

    const step = recorder.record(bad, { agentId: "CRITIC", round: 1 });

    expect(step.seq).toBe(1);
    expect(step.status).toBe("OK");
    expect(step.outputSummary).toBe("");
    expect(step.outputSummary).not.toContain("0901234567");
    // Có mã cảnh báo tĩnh để truy vết được bước "mù", không im lặng.
    expect(step.warnings).toHaveLength(1);
    expect(step.warnings[0]).toContain(TRACE_SCRUB_FAILED);
    expect(step.warnings[0]).not.toContain("0901234567");
    expect(step.inputDigest).toBe("000000000000");

    // Bước kế tiếp vẫn ghi bình thường, seq liền mạch.
    const next = recorder.record(outcome(), { agentId: "PLANNER", round: 2 });
    expect(next.seq).toBe(2);
    expect(recorder.finish(2).steps).toHaveLength(2);
  });

  it("finish() làm tròn rounds tối thiểu 1 và giữ finishedAt cố định", () => {
    const recorder = new AgentTraceRecorder();
    const first = recorder.finish(0);
    const second = recorder.finish(3);

    expect(first.rounds).toBe(1);
    expect(second.finishedAt).toBe(first.finishedAt);
    expect(second.startedAt).toBe(first.startedAt);
  });
});
