import { randomUUID } from "crypto";
import {
  AiAgentId,
  AiAgentStep,
  AiAgentTranscript,
} from "../../domain/agent.types";
import {
  inputDigest,
  scrubAgentOutput,
  summarizeOutput,
} from "../pii/agent-pii";
import { AgentStepOutcome, emptyPiiStamp, mergePiiStamps } from "./agent-step";

/**
 * Mã cảnh báo **tĩnh** gắn vào bước "mù" khi `record()` không dựng được tóm tắt
 * an toàn (scrub/băm lỗi bất ngờ). Tìm bằng `grep`/`LIKE` được trong
 * `case_ai_agent_steps.warnings` để biết vết có lỗ hổng quan sát.
 */
export const TRACE_SCRUB_FAILED = "TRACE_SCRUB_FAILED";

/**
 * Sổ ghi vết một lượt chạy đa tác nhân (`runId` + danh sách bước).
 *
 * Bảo đảm an toàn dữ liệu ở tầng ghi vết (lớp thứ ba sau chốt PII và scrub
 * output của từng tác nhân):
 * - Không lưu prompt thô / phản hồi thô / `reasoning_content`. Chỉ lưu
 *   `inputDigest` (HMAC của đầu vào đã ẩn danh), độ dài và `outputSummary`.
 * - `outputSummary` + `warnings` được `scrubAgentOutput` (enforce) **một lần nữa**
 *   trước khi vào sổ — phòng trường hợp một tác nhân mới quên scrub.
 * - Dấu PII của bước là hợp của dấu do tác nhân báo và dấu của lần scrub này.
 *
 * Không chạm DB: tầng gọi (assistant.service) tự lưu `steps` vào
 * `case_ai_agent_steps` qua `AnalysisRepository`.
 */
export class AgentTraceRecorder {
  /** Mã lượt chạy — dùng làm khoá gom các bước trong DB. */
  readonly runId: string = randomUUID();

  private readonly startedAt = new Date();
  private readonly steps: AiAgentStep[] = [];
  private finishedAt: Date | null = null;

  constructor(private readonly now: () => Date = () => new Date()) {}

  /**
   * Ghi một bước đã chạy (OK/FAILED/BLOCKED) vào sổ.
   *
   * **Không bao giờ ném lỗi**: ghi vết chỉ là lớp quan sát, không được làm hỏng
   * lượt phân tích. Nếu bước scrub/băm/tóm tắt lỗi bất ngờ ⇒ ghi một bước "mù"
   * (không tóm tắt, không cảnh báo, digest rỗng) thay vì đẩy output thô vào sổ.
   */
  record<T>(
    outcome: AgentStepOutcome<T>,
    meta: { agentId: AiAgentId; round: number },
  ): AiAgentStep {
    try {
      const scrub = scrubAgentOutput({
        output: outcome.output ?? null,
        warnings: outcome.warnings ?? [],
      });
      const clean = scrub.value as { output: unknown; warnings: string[] };

      const step: AiAgentStep = {
        seq: this.steps.length + 1,
        round: meta.round,
        agentId: meta.agentId,
        provider: outcome.provider,
        model: outcome.model,
        status: outcome.status,
        durationMs: outcome.durationMs,
        promptChars: outcome.promptChars,
        outputChars: outcome.outputChars,
        inputDigest: inputDigest(outcome.digestInput ?? null),
        outputSummary: summarizeOutput(clean.output),
        warnings: Array.isArray(clean.warnings) ? clean.warnings : [],
        pii: mergePiiStamps(outcome.pii, scrub.pii),
        promptTokens: outcome.usage?.promptTokens ?? null,
        completionTokens: outcome.usage?.outputTokens ?? null,
        totalTokens: outcome.usage?.totalTokens ?? null,
      };

      this.steps.push(step);
      return step;
    } catch {
      const fallback: AiAgentStep = {
        seq: this.steps.length + 1,
        round: meta.round,
        agentId: meta.agentId,
        provider: outcome.provider ?? "unknown",
        model: outcome.model ?? "",
        status: outcome.status,
        durationMs: Number.isFinite(outcome.durationMs)
          ? outcome.durationMs
          : 0,
        promptChars: outcome.promptChars ?? 0,
        outputChars: outcome.outputChars ?? 0,
        inputDigest: "000000000000",
        outputSummary: "",
        // Mã cảnh báo tĩnh: warning không đi qua scrub (chính scrub vừa lỗi)
        // nhưng chỉ chứa hằng + tên tác nhân, không chứa dữ liệu bước này.
        warnings: [
          `${TRACE_SCRUB_FAILED}: bước ${meta.agentId} không dựng được tóm tắt an toàn — đã ghi bước rỗng, không lưu output.`,
        ],
        pii: emptyPiiStamp(),
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
      };
      this.steps.push(fallback);
      return fallback;
    }
  }

  /** Số bước đã ghi (dùng cho test/log). */
  get size(): number {
    return this.steps.length;
  }

  /** Các bước đã ghi (bản sao nông — không cho sửa sổ từ ngoài). */
  snapshotSteps(): AiAgentStep[] {
    return [...this.steps];
  }

  /** Kết thúc lượt chạy và trả vết đầy đủ để trả API + lưu DB. */
  finish(rounds: number): AiAgentTranscript {
    const at = this.now();
    this.finishedAt = this.finishedAt ?? at;
    return {
      runId: this.runId,
      multiAgent: true,
      startedAt: this.startedAt.toISOString(),
      finishedAt: this.finishedAt.toISOString(),
      rounds: Math.max(1, Math.trunc(rounds)),
      steps: this.snapshotSteps(),
    };
  }
}
