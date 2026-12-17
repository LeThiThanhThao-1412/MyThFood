import {
  AiAgentId,
  AiAgentPiiStamp,
  AiAgentStepStatus,
} from "../../domain/agent.types";
import {
  AssistantLlmClient,
  LlmJsonRequest,
  LlmUsage,
} from "../../infrastructure/llm.types";
import { shorten } from "../../infrastructure/llm.retry";
import { assertPromptPiiFree, scrubAgentOutput } from "../pii/agent-pii";

/** Dấu PII "không có gì" (dùng cho bước bị chặn/lỗi trước khi gọi model). */
export function emptyPiiStamp(): AiAgentPiiStamp {
  return {
    mode: "enforce",
    redactedFields: 0,
    redactedKinds: [],
    pseudonymizedIds: 0,
  };
}

/** Gộp nhiều dấu PII (cộng số field/pseudonym, hợp các `kind`). */
export function mergePiiStamps(
  ...stamps: Array<AiAgentPiiStamp | null | undefined>
): AiAgentPiiStamp {
  let redactedFields = 0;
  let pseudonymizedIds = 0;
  const kinds = new Set<string>();
  for (const stamp of stamps) {
    if (!stamp) continue;
    redactedFields += stamp.redactedFields;
    pseudonymizedIds += stamp.pseudonymizedIds;
    for (const kind of stamp.redactedKinds) kinds.add(kind);
  }
  return {
    mode: "enforce",
    redactedFields,
    redactedKinds: [...kinds].sort(),
    pseudonymizedIds,
  };
}

export interface AgentStepCall<T> {
  agentId: AiAgentId;
  round: number;
  llm: AssistantLlmClient;
  request: LlmJsonRequest;
  /**
   * Dữ liệu đầu vào **đã ẩn danh** dùng để băm (`inputDigest`).
   * KHÔNG chứa `agentId`/`round`: hai tác nhân đọc cùng một ngữ cảnh phải ra
   * cùng digest để đối chiếu được (xem `agent-pii.inputDigest`).
   */
  digestInput: unknown;
  /** Chuẩn hoá/lọc đầu ra; trả `null` nếu JSON thiếu field dùng được. */
  normalize?: (raw: T) => T | null;
}

export interface AgentStepOutcome<T> {
  status: AiAgentStepStatus;
  data: T | null;
  provider: string;
  model: string;
  durationMs: number;
  promptChars: number;
  outputChars: number;
  digestInput: unknown;
  /** Output **đã ẩn danh** (dùng để tóm tắt/ghi vết, không lưu thô). */
  output: unknown;
  warnings: string[];
  pii: AiAgentPiiStamp;
  usage: LlmUsage | null;
}

/**
 * Gọi một tác nhân văn bản qua LLM client được cấp, với **hai chốt an toàn**:
 *
 * 1. **Chốt PII**: `assertPromptPiiFree` kiểm tra cả object đầu vào lẫn prompt.
 *    Nếu còn PII ⇒ **BLOCKED**, không gửi sang provider nào khác, không gọi model.
 * 2. **Chốt đầu ra**: output được `scrubAgentOutput` (luôn `enforce`) trước khi
 *    rời khỏi tác nhân ⇒ bản nháp/critique gửi cho tác nhân kế tiếp (provider
 *    khác) và API admin không bao giờ chứa SĐT/email/CCCD/SĐT tài khoản.
 *
 * Không bao giờ ném lỗi: mọi thất bại (PII, model lỗi, JSON hỏng) đều được ghi
 * thành `status` + cảnh báo để tầng trên quyết định (bỏ qua tác nhân hay dừng).
 */
export async function callAgentStep<T>(
  args: AgentStepCall<T>,
): Promise<AgentStepOutcome<T>> {
  const startedAt = Date.now();
  const provider = args.llm?.provider ?? "unknown";
  const model = args.llm?.model ?? "";
  const promptChars =
    (args.request.systemInstruction?.length ?? 0) +
    (args.request.prompt?.length ?? 0);

  const base = {
    provider,
    model,
    promptChars,
    digestInput: args.digestInput,
    usage: null as LlmUsage | null,
  };

  // Chốt PII: không bao giờ gửi prompt còn PII đi đâu.
  const check = assertPromptPiiFree({
    object: args.digestInput,
    prompt: args.request.prompt,
  });
  if (!check.ok) {
    return {
      ...base,
      status: "BLOCKED",
      data: null,
      durationMs: Date.now() - startedAt,
      outputChars: 0,
      output: null,
      warnings: [
        `Chặn gọi ${args.agentId}: đầu vào còn dữ liệu có thể là PII (${check.violations.join(", ")}) — không gửi sang provider ${provider}.`,
      ],
      pii: emptyPiiStamp(),
    };
  }

  try {
    const response = await args.llm.generateJson<T>(args.request);
    const scrub = scrubAgentOutput(response.data);
    const normalized = args.normalize
      ? args.normalize(scrub.value)
      : scrub.value;
    const warnings = [...(response.notes ?? [])];
    const outputChars = response.rawText?.length ?? 0;
    const usage = response.usage ?? null;
    const durationMs = Date.now() - startedAt;

    if (normalized === null) {
      return {
        ...base,
        usage,
        status: "FAILED",
        data: null,
        durationMs,
        outputChars,
        output: scrub.value,
        warnings: [
          ...warnings,
          `${args.agentId} trả JSON đúng cú pháp nhưng thiếu field bắt buộc — bỏ qua kết quả.`,
        ],
        pii: scrub.pii,
      };
    }

    return {
      ...base,
      usage,
      status: "OK",
      data: normalized,
      durationMs,
      outputChars,
      output: scrub.value,
      warnings,
      pii: scrub.pii,
    };
  } catch (err: any) {
    return {
      ...base,
      status: "FAILED",
      data: null,
      durationMs: Date.now() - startedAt,
      outputChars: 0,
      output: null,
      warnings: [
        `${args.agentId} lỗi: ${shorten(String(err?.response?.message ?? err?.message ?? err ?? "không rõ"))}`,
      ],
      pii: emptyPiiStamp(),
    };
  }
}
