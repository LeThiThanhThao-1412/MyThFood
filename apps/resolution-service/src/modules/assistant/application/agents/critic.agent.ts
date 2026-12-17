import { Injectable } from "@nestjs/common";
import {
  AI_CRITIC_SCHEMA,
  AI_CRITIC_SYSTEM_INSTRUCTION,
  CriticDraftView,
  EvidenceToolLine,
  buildCriticPrompt,
} from "../../domain/assistant.prompt";
import { AiCritique } from "../../domain/agent.types";
import { AssistantLlmClient } from "../../infrastructure/llm.types";
import { normalizeIds } from "../tools/evidence-toolbox";
import { AgentStepOutcome, callAgentStep } from "./agent-step";

/** Trần số vấn đề Critic được nêu (tránh phản biện dài dòng vô ích). */
export const CRITIC_MAX_ISSUES = 8;

/** Critic chỉ được xin bổ sung tối đa 4 nguồn (khớp system instruction). */
export const CRITIC_MAX_REQUEST_SOURCES = 4;

export const CRITIC_ISSUE_TYPES = [
  "MISSING_EVIDENCE",
  "CONTRADICTION",
  "VERDICT_UNSUPPORTED",
  "WRONG_PARTY",
  "WEAK_REASONING",
  "OVERCONFIDENT",
  "OTHER",
] as const;

function clip(value: string, max: number): string {
  const text = value.trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * Chuẩn hoá phản hồi của Critic.
 *
 * - `agreement` phải là `AGREE` hoặc `REVISE`, nếu không ⇒ `null` (bước FAILED).
 * - `REVISE` mà **không nêu được vấn đề nào** ⇒ hạ về `AGREE`: không có căn cứ
 *   cụ thể thì không đáng mở thêm vòng sửa (tiết kiệm token, tránh lặp vô ích).
 * - Loại vấn đề lạ ⇒ quy về `OTHER`; số vấn đề và số nguồn xin thêm bị cắt trần.
 */
export function normalizeCritique(raw: unknown): AiCritique | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;

  const rawAgreement = value.agreement;
  if (rawAgreement !== "AGREE" && rawAgreement !== "REVISE") return null;

  const issues = Array.isArray(value.issues)
    ? value.issues
        .filter(
          (item): item is Record<string, unknown> =>
            !!item && typeof item === "object",
        )
        .map((item) => {
          const type =
            typeof item.type === "string" &&
            (CRITIC_ISSUE_TYPES as readonly string[]).includes(item.type)
              ? item.type
              : "OTHER";
          const detail =
            typeof item.detail === "string" ? clip(item.detail, 320) : "";
          return { type, detail };
        })
        .filter((item) => item.detail.length > 0)
        .slice(0, CRITIC_MAX_ISSUES)
    : [];

  const requestMoreSources = normalizeIds(value.requestMoreSources).slice(
    0,
    CRITIC_MAX_REQUEST_SOURCES,
  );
  const confidenceNote =
    typeof value.confidenceNote === "string"
      ? clip(value.confidenceNote, 300)
      : "";

  const agreement: AiCritique["agreement"] =
    rawAgreement === "REVISE" && issues.length === 0 ? "AGREE" : rawAgreement;

  return { agreement, issues, requestMoreSources, confidenceNote };
}

/**
 * Tác nhân **Critic** — phản biện bản nháp của Adjudicator.
 *
 * Chỉ nhận bản nháp đã ẩn danh (tóm tắt, kết luận đề xuất, bên lỗi, độ tin cậy,
 * findings, khoảng trống, nguồn đã dùng, cảnh báo) + danh mục nguồn **còn lại**,
 * không đọc lại hồ sơ. Kết quả dùng để: (a) hạ độ tin cậy nếu có vấn đề, (b) mở
 * vòng 2 với các nguồn Critic xin thêm (đã qua toolbox lọc).
 */
@Injectable()
export class CriticAgent {
  async run(args: {
    llm: AssistantLlmClient;
    draft: CriticDraftView;
    catalog: EvidenceToolLine[];
    round: number;
  }): Promise<AgentStepOutcome<AiCritique>> {
    return callAgentStep<AiCritique>({
      agentId: "CRITIC",
      round: args.round,
      llm: args.llm,
      request: {
        systemInstruction: AI_CRITIC_SYSTEM_INSTRUCTION,
        prompt: buildCriticPrompt(args.draft, args.catalog, args.round),
        schema: AI_CRITIC_SCHEMA as unknown as Record<string, unknown>,
        temperature: 0.1,
        maxOutputTokens: 1200,
      },
      digestInput: {
        draft: args.draft,
        catalog: args.catalog.map((item) => ({
          id: item.id,
          available: item.available,
          detail: item.detail ?? null,
        })),
      },
      normalize: normalizeCritique,
    });
  }
}
