import { Injectable } from "@nestjs/common";
import {
  CASE_CONTEXT_SOURCES,
  CaseContextSnapshot,
  ContextSourceResult,
} from "../../domain/assistant.types";
import type { EvidenceToolLine } from "../../domain/assistant.prompt";

/**
 * **Hộp công cụ bằng chứng** (EvidenceToolbox) — "bàn tay" của tác nhân
 * EvidencePlanner.
 *
 * Vì sao cần một lớp riêng thay vì để Planner tự đọc cả ngữ cảnh:
 * - Planner chỉ thấy **danh mục** nguồn (mã + tên + CÓ/KHÔNG CÓ), không thấy
 *   payload ⇒ prompt nhỏ, nhanh, rẻ, và không thể bịa dữ liệu trong nguồn.
 * - Mọi yêu cầu "đọc nguồn X" phải đi qua `fetch()`: nguồn lạ, nguồn chưa thu
 *   thập, nguồn không có dữ liệu hoặc vượt ngân sách đều bị **từ chối có lý do**
 *   và ghi lại thành chẩn đoán cho admin, thay vì âm thầm bỏ qua.
 * - `restrict()` tạo bản sao ngữ cảnh chỉ còn các nguồn được phép (luôn giữ
 *   nguồn cốt lõi + nguồn KHÔNG CÓ dữ liệu để Adjudicator vẫn biết mình thiếu gì).
 *
 * Toolbox là hàm thuần trên `CaseContextSnapshot` (không gọi mạng, không DB):
 * dễ test và không tốn token.
 */

/** Mã nguồn hợp lệ theo danh mục của hệ thống (D1..D19). */
export const KNOWN_SOURCE_IDS: string[] = CASE_CONTEXT_SOURCES.map(
  (source) => source.id,
);

/**
 * Nguồn cốt lõi của **mọi** vụ việc — luôn được giữ, kể cả khi Planner quên chọn.
 * D1 đơn hàng, D2 dòng thời gian, D3 điều phối, D14 vụ việc trước.
 */
export const CORE_SOURCE_IDS: string[] = ["D1", "D2", "D3", "D14"];

/** Số nguồn tối đa một lượt `fetch()` chấp nhận (chặn Planner xin cả 19 nguồn). */
export const MAX_TOOL_SOURCES = 10;

export type ToolRejectReason =
  | "UNKNOWN_SOURCE"
  | "NOT_COLLECTED"
  | "UNAVAILABLE"
  | "OVER_TOOL_BUDGET";

export interface ToolRejection {
  id: string;
  reason: ToolRejectReason;
}

export interface ToolFetchResult {
  /** Mã nguồn Planner xin (đã chuẩn hoá chữ hoa, bỏ trùng). */
  requested: string[];
  /** Mã nguồn thực sự được đưa vào lượt suy luận. */
  accepted: string[];
  /** Yêu cầu bị từ chối kèm lý do. */
  rejected: ToolRejection[];
  /** Kết quả nguồn (còn payload) của các nguồn được chấp nhận. */
  sources: ContextSourceResult[];
  /** Câu đọc được cho admin (đưa vào `warnings`) — không chứa dữ liệu thô. */
  diagnostics: string[];
}

/** Vì sao một mã nguồn bị từ chối, viết thành câu cho admin. */
const REJECT_TEXT: Record<ToolRejectReason, string> = {
  UNKNOWN_SOURCE: "không có trong danh mục nguồn",
  NOT_COLLECTED: "chưa được thu thập ở lượt này",
  UNAVAILABLE: "không có dữ liệu",
  OVER_TOOL_BUDGET: `vượt ngân sách ${MAX_TOOL_SOURCES} nguồn mỗi lượt`,
};

/** Nguồn sinh ra từng field dẫn xuất của snapshot (để bỏ đúng khi restrict). */
const DERIVED_FIELD_SOURCES: Array<{
  field: keyof CaseContextSnapshot;
  sources: string[];
}> = [
  { field: "orderItems", sources: ["D1"] },
  { field: "orderTotalAmount", sources: ["D1"] },
  { field: "menuItems", sources: ["D15"] },
  { field: "promotions", sources: ["D16"] },
  { field: "reviews", sources: ["D17", "D18"] },
  { field: "driverProfile", sources: ["D19"] },
  { field: "gpsSignals", sources: ["D4"] },
  { field: "timeline", sources: ["D2", "D3", "D4", "D12"] },
];

@Injectable()
export class EvidenceToolbox {
  /**
   * Danh mục nguồn để Planner chọn: mã, tên, CÓ/KHÔNG CÓ + lý do thiếu.
   * Không bao giờ kèm payload.
   */
  catalog(snapshot: CaseContextSnapshot): EvidenceToolLine[] {
    const byId = new Map<string, ContextSourceResult>();
    for (const source of snapshot.sources ?? []) byId.set(source.id, source);

    const ids = [...new Set([...KNOWN_SOURCE_IDS, ...byId.keys()])];
    return ids.map((id) => {
      const found = byId.get(id);
      const definition = CASE_CONTEXT_SOURCES.find((s) => s.id === id);
      return {
        id,
        name: found?.name ?? definition?.name ?? id,
        available: found?.available === true,
        detail: found?.detail ?? (found ? null : "chưa thu thập"),
      };
    });
  }

  /**
   * Thực thi yêu cầu đọc nguồn của Planner.
   *
   * Thứ tự kiểm tra: mã lạ → chưa thu thập → không có dữ liệu → vượt ngân sách.
   * Ngân sách tính trên số nguồn **được chấp nhận**, và các nguồn cốt lõi luôn
   * được ưu tiên giữ chỗ trước để Planner không thể "đốt" hết suất vào nguồn phụ.
   */
  fetch(
    snapshot: CaseContextSnapshot,
    sourceIds: string[],
    maxSources: number = MAX_TOOL_SOURCES,
  ): ToolFetchResult {
    const requested = normalizeIds(sourceIds);
    const byId = new Map<string, ContextSourceResult>();
    for (const source of snapshot.sources ?? []) byId.set(source.id, source);

    const rejected: ToolRejection[] = [];
    const candidates: string[] = [];

    for (const id of requested) {
      const found = byId.get(id);
      if (!found) {
        rejected.push({
          id,
          reason: KNOWN_SOURCE_IDS.includes(id)
            ? "NOT_COLLECTED"
            : "UNKNOWN_SOURCE",
        });
        continue;
      }
      if (found.available !== true) {
        rejected.push({ id, reason: "UNAVAILABLE" });
        continue;
      }
      candidates.push(id);
    }

    // Ưu tiên nguồn cốt lõi trước, rồi giữ đúng thứ tự Planner yêu cầu.
    const ordered = [
      ...candidates.filter((id) => CORE_SOURCE_IDS.includes(id)),
      ...candidates.filter((id) => !CORE_SOURCE_IDS.includes(id)),
    ];

    const limit = Math.max(0, Math.trunc(maxSources));
    const accepted = ordered.slice(0, limit);
    for (const id of ordered.slice(limit)) {
      rejected.push({ id, reason: "OVER_TOOL_BUDGET" });
    }

    const sources = accepted
      .map((id) => byId.get(id))
      .filter((source): source is ContextSourceResult => !!source);

    const diagnostics: string[] = [];
    const grouped = new Map<ToolRejectReason, string[]>();
    for (const item of rejected) {
      grouped.set(item.reason, [...(grouped.get(item.reason) ?? []), item.id]);
    }
    for (const [reason, ids] of grouped) {
      diagnostics.push(
        `Planner không đọc được ${ids.length} nguồn (${REJECT_TEXT[reason]}): ${ids.join(", ")}.`,
      );
    }

    return { requested, accepted, rejected, sources, diagnostics };
  }

  /**
   * Bản sao ngữ cảnh chỉ giữ các nguồn được phép.
   *
   * Luôn giữ:
   * - nguồn **KHÔNG CÓ** dữ liệu (Adjudicator phải biết mình thiếu gì);
   * - nguồn cốt lõi (`CORE_SOURCE_IDS`);
   * - nguồn Planner đã đọc thành công (`allowedSourceIds`).
   *
   * Field dẫn xuất của snapshot (`menuItems`, `promotions`, `reviews`, …) bị bỏ
   * nếu không còn nguồn nào sinh ra nó — nếu không prompt sẽ vẫn chứa dữ liệu của
   * nguồn Planner đã quyết định không đọc.
   */
  restrict(
    snapshot: CaseContextSnapshot,
    allowedSourceIds: string[],
  ): CaseContextSnapshot {
    const allowed = new Set([
      ...CORE_SOURCE_IDS,
      ...normalizeIds(allowedSourceIds),
    ]);
    const keep = (source: ContextSourceResult): boolean =>
      source.available !== true || allowed.has(source.id);

    const next: CaseContextSnapshot = {
      ...snapshot,
      sources: (snapshot.sources ?? []).filter(keep),
    };

    for (const rule of DERIVED_FIELD_SOURCES) {
      const stillAllowed = rule.sources.some((id) => allowed.has(id));
      if (!stillAllowed) {
        delete (next as unknown as Record<string, unknown>)[rule.field];
      }
    }

    return next;
  }
}

/** Chuẩn hoá danh sách mã nguồn: chữ hoa, bỏ khoảng trắng, bỏ trùng, bỏ rỗng. */
export function normalizeIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string") continue;
    const id = raw.trim().toUpperCase();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
