import { Injectable } from "@nestjs/common";
import { CaseContextSnapshot } from "../../domain/assistant.types";
import {
  AI_PLANNER_SCHEMA,
  AI_PLANNER_SYSTEM_INSTRUCTION,
  EvidenceToolLine,
  buildPlannerPrompt,
} from "../../domain/assistant.prompt";
import { AiEvidencePlan } from "../../domain/agent.types";
import { AssistantLlmClient } from "../../infrastructure/llm.types";
import { normalizeIds } from "../tools/evidence-toolbox";
import { AgentStepOutcome, callAgentStep } from "./agent-step";

/** Số điểm "cần soi kỹ" tối đa giữ lại từ Planner (schema cũng ghi tối đa 5). */
export const PLANNER_MAX_FOCUS = 5;

function clip(value: string, max: number): string {
  const text = value.trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * Chuẩn hoá phản hồi của Planner.
 *
 * Trả `null` (⇒ bước FAILED, tầng trên bỏ qua Planner) khi:
 * - `sourceIds` không phải mảng, hoặc rỗng sau khi chuẩn hoá;
 * - thiếu `reason` (câu giải thích là bắt buộc để admin đọc được vì sao chọn nguồn).
 *
 * Không lọc theo "nguồn có dữ liệu" ở đây — việc đó thuộc `EvidenceToolbox.fetch()`
 * (toolbox báo lý do từng nguồn bị từ chối thay vì Planner tự đoán).
 */
export function normalizePlan(raw: unknown): AiEvidencePlan | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (!Array.isArray(value.sourceIds)) return null;

  const sourceIds = normalizeIds(value.sourceIds);
  const reason =
    typeof value.reason === "string" ? clip(value.reason, 400) : "";
  if (sourceIds.length === 0 || reason.length === 0) return null;

  const focus = Array.isArray(value.focus)
    ? value.focus
        .filter((item): item is string => typeof item === "string")
        .map((item) => clip(item, 240))
        .filter((item) => item.length > 0)
        .slice(0, PLANNER_MAX_FOCUS)
    : [];

  return { sourceIds, reason, focus };
}

/**
 * Tác nhân **EvidencePlanner** — chọn nguồn dữ liệu (D1..D19) cần đọc.
 *
 * Chỉ nhận *danh mục* nguồn (mã/tên/CÓ-KHÔNG CÓ), không nhận payload ⇒ thấy
 * được "có gì để đọc" mà không cần gửi cả hồ sơ sang provider thứ hai. Kết quả
 * được tầng gọi đưa qua `EvidenceToolbox.fetch()` để chốt danh sách nguồn thật
 * sự tồn tại và có dữ liệu.
 */
@Injectable()
export class EvidencePlannerAgent {
  async run(args: {
    llm: AssistantLlmClient;
    snapshot: CaseContextSnapshot;
    catalog: EvidenceToolLine[];
    round?: number;
  }): Promise<AgentStepOutcome<AiEvidencePlan>> {
    const head = args.snapshot.case;

    return callAgentStep<AiEvidencePlan>({
      agentId: "PLANNER",
      round: args.round ?? 1,
      llm: args.llm,
      request: {
        systemInstruction: AI_PLANNER_SYSTEM_INSTRUCTION,
        prompt: buildPlannerPrompt(args.snapshot, args.catalog),
        schema: AI_PLANNER_SCHEMA as unknown as Record<string, unknown>,
        temperature: 0.1,
        maxOutputTokens: 900,
      },
      // Đầu vào băm: đầu vụ việc + danh mục nguồn (đã ẩn danh ở tầng ngữ cảnh).
      // Không gồm payload nguồn vì Planner không nhìn thấy payload.
      digestInput: {
        caseNumber: head.caseNumber,
        type: head.type,
        category: head.category,
        severity: head.severity,
        subject: head.subject,
        description: head.description,
        hasRespondentResponse: Boolean(head.respondentResponse),
        imagesAttached: args.snapshot.imagesAttached,
        catalog: args.catalog.map((item) => ({
          id: item.id,
          available: item.available,
          detail: item.detail ?? null,
        })),
      },
      normalize: normalizePlan,
    });
  }
}
