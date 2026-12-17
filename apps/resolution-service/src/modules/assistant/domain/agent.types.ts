/**
 * Kiểu dữ liệu cho tầng **đa tác nhân** (multi-agent) của trợ lý AI.
 *
 * Mỗi bước của tác nhân được ghi vào bảng `case_ai_agent_steps` — nhưng **không
 * bao giờ** lưu prompt thô, phản hồi thô hay `reasoning_content`. Chỉ lưu: mã
 * băm đầu vào đã ẩn danh (`inputDigest`), độ dài, tóm tắt đầu ra, cảnh báo và
 * dấu PII (xem `application/pii/agent-pii.ts`).
 */

/** Vai trò tác nhân trong quy trình điều tra một vụ việc. */
export type AiAgentId =
  | "PLANNER"
  | "IMAGE_READER"
  | "PAIR_COMPARATOR"
  | "ADJUDICATOR"
  | "CRITIC";

export type AiAgentStepStatus = "OK" | "FAILED" | "SKIPPED" | "BLOCKED";

/** Dấu PII đã áp để được phép ghi vết/trả ra ngoài (luôn `enforce`). */
export interface AiAgentPiiStamp {
  mode: "enforce";
  redactedFields: number;
  redactedKinds: string[];
  pseudonymizedIds: number;
}

/** Một bước đã ghi vết của tác nhân (không chứa dữ liệu thô). */
export interface AiAgentStep {
  /** Thứ tự bước trong cả lượt phân tích (1..N). */
  seq: number;
  /** Vòng phản biện: 1 = vòng đầu, 2 = vòng tinh chỉnh (Critic yêu cầu). */
  round: number;
  agentId: AiAgentId;
  provider: string;
  model: string;
  status: AiAgentStepStatus;
  durationMs: number;
  promptChars: number;
  outputChars: number;
  /** HMAC-SHA256 (12 ký tự) của object đầu vào **đã ẩn danh** — không chứa prompt thô. */
  inputDigest: string;
  outputSummary: string;
  warnings: string[];
  pii: AiAgentPiiStamp;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  /** ISO — chỉ có khi đọc lại từ DB. */
  createdAt?: string;
}

/** Vết đầy đủ của một lượt phân tích (dùng cho API + lưu `case_ai_agent_steps`). */
export interface AiAgentTranscript {
  runId: string;
  multiAgent: boolean;
  startedAt: string;
  finishedAt: string;
  rounds: number;
  steps: AiAgentStep[];
}

/** Kế hoạch bằng chứng do tác nhân EvidencePlanner chọn (nguồn D1..D19). */
export interface AiEvidencePlan {
  /** Mã nguồn D1..D19 tác nhân muốn đưa vào lượt suy luận chính. */
  sourceIds: string[];
  /** Một câu giải thích vì sao chọn các nguồn này. */
  reason: string;
  /** Điểm cần soi kỹ (câu hỏi điều tra), tối đa 5. */
  focus: string[];
}

/** Ý kiến phản biện của tác nhân Critic về bản nháp của Adjudicator. */
export interface AiCritique {
  agreement: "AGREE" | "REVISE";
  issues: Array<{ type: string; detail: string }>;
  /** Nguồn D1..D19 cần bổ sung (được toolbox lọc lại theo dữ liệu thật có). */
  requestMoreSources: string[];
  confidenceNote: string;
}

/** Kết quả `GET /assistant/cases/:id/agent-steps` (một lượt chạy). */
export interface AgentStepsView {
  caseId: string;
  runId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  rounds: number;
  steps: AiAgentStep[];
}
