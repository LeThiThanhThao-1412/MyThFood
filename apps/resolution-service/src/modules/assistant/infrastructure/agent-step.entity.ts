import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from "typeorm";

/**
 * Một bước đã chạy của tầng **đa tác nhân** (`case_ai_agent_steps`).
 *
 * Mỗi lượt phân tích ghi một dòng cho mỗi bước (Planner → đọc ảnh →
 * Adjudicator → Critic), gom theo `runId`. Bảng chỉ giữ **lượt chạy mới nhất**
 * của mỗi vụ việc (repository xoá dòng cũ trước khi ghi) để không phình dữ liệu.
 *
 * Cố ý **không** có cột prompt/phản hồi thô hay `reasoning_content`: mọi thứ
 * ghi ở đây đã qua 3 lớp ẩn danh (chốt PII trước khi gọi → scrub output từng
 * tác nhân → scrub lần cuối ở `AgentTraceRecorder`). Chỉ còn băm đầu vào
 * (`inputDigest`), độ dài, tóm tắt đầu ra và dấu PII.
 *
 * Không FK sang `cases` (giống `case_ai_analyses`) để dev dọn/khởi tạo lại vụ
 * việc không bị lỗi khoá ngoại.
 */
@Entity("case_ai_agent_steps")
@Index(["caseId", "runId"])
export class CaseAiAgentStepEntity {
  @PrimaryColumn({ type: "uuid" })
  id!: string;

  /** Mã lượt phân tích — gom mọi bước của cùng một lượt. */
  @Column({ type: "uuid" })
  runId!: string;

  @Column({ type: "uuid" })
  caseId!: string;

  @Column({ type: "varchar", length: 40 })
  caseNumber!: string;

  /** Thứ tự bước trong lượt (1..N). */
  @Column({ type: "int" })
  seq!: number;

  /** Vòng phản biện: 1 = vòng đầu, 2 = vòng sửa theo Critic. */
  @Column({ type: "int" })
  round!: number;

  /** `PLANNER` | `IMAGE_READER` | `PAIR_COMPARATOR` | `ADJUDICATOR` | `CRITIC`. */
  @Column({ type: "varchar", length: 20 })
  agentId!: string;

  @Column({ type: "varchar", length: 20 })
  provider!: string;

  @Column({ type: "varchar", length: 80 })
  model!: string;

  /** `OK` | `FAILED` | `SKIPPED` | `BLOCKED` (chặn vì PII). */
  @Column({ type: "varchar", length: 10 })
  status!: string;

  @Column({ type: "int" })
  durationMs!: number;

  @Column({ type: "int" })
  promptChars!: number;

  @Column({ type: "int" })
  outputChars!: number;

  /** Băm HMAC của đầu vào đã ẩn danh (không phải prompt thô). */
  @Column({ type: "varchar", length: 32 })
  inputDigest!: string;

  @Column({ type: "text" })
  outputSummary!: string;

  @Column({ type: "jsonb", default: () => "'[]'" })
  warnings!: string[];

  /** Dấu PII đã áp cho bước (`{mode, redactedFields, redactedKinds, pseudonymizedIds}`). */
  @Column({ type: "jsonb" })
  pii!: Record<string, unknown>;

  @Column({ type: "int", nullable: true })
  promptTokens!: number | null;

  @Column({ type: "int", nullable: true })
  completionTokens!: number | null;

  @Column({ type: "int", nullable: true })
  totalTokens!: number | null;

  /** Thời điểm bắt đầu/kết thúc cả lượt (lặp trên mọi dòng để dựng lại vết). */
  @Column({ type: "timestamptz", nullable: true })
  runStartedAt!: Date | null;

  @Column({ type: "timestamptz", nullable: true })
  runFinishedAt!: Date | null;

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date;
}
