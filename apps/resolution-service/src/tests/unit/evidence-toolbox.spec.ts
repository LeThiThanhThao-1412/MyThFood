import {
  CORE_SOURCE_IDS,
  EvidenceToolbox,
  MAX_TOOL_SOURCES,
  normalizeIds,
} from "../../modules/assistant/application/tools/evidence-toolbox";
import { CaseContextSnapshot } from "../../modules/assistant/domain/assistant.types";

/**
 * Snapshot tối giản để test hộp công cụ: chỉ cần `sources` + vài field dẫn xuất
 * (`menuItems`, `reviews`) để kiểm tra `restrict()` bỏ đúng field.
 */
function makeSnapshot(
  overrides: Partial<CaseContextSnapshot> = {},
): CaseContextSnapshot {
  return {
    generatedAt: "2026-11-20T00:00:00.000Z",
    case: {
      id: "case-1",
      caseNumber: "CASE-2026-000001",
    },
    sources: [
      {
        id: "D1",
        name: "Chi tiết đơn hàng",
        available: true,
        payload: { id: "order-1", totalAmount: 150000 },
      },
      {
        id: "D4",
        name: "Vết GPS của tài xế",
        available: false,
        detail: "Không có bản ghi nào",
      },
      {
        id: "D15",
        name: "Thực đơn của quán",
        available: true,
        payload: { items: [{ name: "Cơm gà" }] },
      },
      {
        id: "D17",
        name: "Đánh giá quán",
        available: true,
        payload: { reviews: [{ rating: 2 }] },
      },
    ],
    missingSourceIds: ["D4"],
    criticalMissingSourceIds: ["D4"],
    imagesAttached: 0,
    reporterImagesAttached: 0,
    respondentImagesAttached: 0,
    deliveryProofPhotoUrl: null,
    deliveryProofImageAttached: false,
    imagesSkipped: [],
    menuItems: [{ name: "Cơm gà" }],
    reviews: [{ rating: 2 }],
    ...overrides,
  } as unknown as CaseContextSnapshot;
}

describe("EvidenceToolbox", () => {
  const toolbox = new EvidenceToolbox();

  describe("catalog", () => {
    it("liệt kê mọi nguồn D1..D19 kèm CÓ/KHÔNG CÓ và KHÔNG chứa payload", () => {
      const catalog = toolbox.catalog(makeSnapshot());

      const d1 = catalog.find((item) => item.id === "D1");
      expect(d1).toMatchObject({ available: true });
      // Không được lộ payload cho Planner (chỉ mã/tên/trạng thái).
      expect(Object.keys(d1 ?? {})).toEqual(
        expect.arrayContaining(["id", "name", "available", "detail"]),
      );
      expect((d1 as any).payload).toBeUndefined();

      const d4 = catalog.find((item) => item.id === "D4");
      expect(d4).toMatchObject({
        available: false,
        detail: "Không có bản ghi nào",
      });
    });

    it("nguồn chưa thu thập vẫn có trong danh mục với lý do rõ ràng", () => {
      const catalog = toolbox.catalog(makeSnapshot());
      const d2 = catalog.find((item) => item.id === "D2");
      expect(d2).toMatchObject({ available: false, detail: "chưa thu thập" });
      expect(catalog.length).toBeGreaterThanOrEqual(19);
    });
  });

  describe("fetch", () => {
    it("chấp nhận nguồn có dữ liệu và từ chối nguồn lạ/chưa thu thập/không có dữ liệu", () => {
      const result = toolbox.fetch(makeSnapshot(), [
        "d1",
        "D2",
        "D4",
        "D99",
        "D1",
      ]);

      expect(result.requested).toEqual(["D1", "D2", "D4", "D99"]);
      expect(result.accepted).toEqual(["D1"]);
      expect(result.sources.map((source) => source.id)).toEqual(["D1"]);
      expect(result.rejected).toEqual(
        expect.arrayContaining([
          { id: "D2", reason: "NOT_COLLECTED" },
          { id: "D4", reason: "UNAVAILABLE" },
          { id: "D99", reason: "UNKNOWN_SOURCE" },
        ]),
      );
      expect(result.diagnostics.join(" ")).toMatch(/D99/);
      expect(result.diagnostics.join(" ")).toMatch(/không có trong danh mục/);
    });

    it("nguồn cốt lõi được giữ chỗ trước khi cắt theo ngân sách", () => {
      const result = toolbox.fetch(makeSnapshot(), ["D15", "D17", "D1"], 1);

      expect(result.accepted).toEqual(["D1"]);
      expect(result.rejected).toEqual(
        expect.arrayContaining([
          { id: "D15", reason: "OVER_TOOL_BUDGET" },
          { id: "D17", reason: "OVER_TOOL_BUDGET" },
        ]),
      );
      expect(result.diagnostics.join(" ")).toMatch(
        new RegExp(String(MAX_TOOL_SOURCES)),
      );
      expect(CORE_SOURCE_IDS).toContain("D1");
    });

    it("không trả nguồn nào khi Planner xin toàn nguồn không có dữ liệu", () => {
      const result = toolbox.fetch(makeSnapshot(), ["D4"], 10);
      expect(result.accepted).toEqual([]);
      expect(result.sources).toEqual([]);
    });
  });

  describe("restrict", () => {
    it("bỏ nguồn có dữ liệu không được phép, giữ nguồn thiếu dữ liệu và nguồn cốt lõi", () => {
      const next = toolbox.restrict(makeSnapshot(), ["D1"]);

      const ids = (next.sources ?? []).map((source) => source.id);
      expect(ids).toContain("D1");
      // Nguồn KHÔNG CÓ dữ liệu luôn được giữ để Adjudicator biết mình thiếu gì.
      expect(ids).toContain("D4");
      expect(ids).not.toContain("D15");
      expect(ids).not.toContain("D17");
    });

    it("bỏ field dẫn xuất của nguồn không được phép đọc", () => {
      const next = toolbox.restrict(makeSnapshot(), ["D1"]);

      expect((next as any).menuItems).toBeUndefined();
      expect((next as any).reviews).toBeUndefined();
    });

    it("giữ nguyên snapshot gốc (hàm thuần)", () => {
      const snapshot = makeSnapshot();
      const next = toolbox.restrict(snapshot, ["D1"]);

      expect(next).not.toBe(snapshot);
      expect((snapshot as any).menuItems).toBeDefined();
      expect((snapshot.sources ?? []).map((s) => s.id)).toEqual([
        "D1",
        "D4",
        "D15",
        "D17",
      ]);
    });
  });

  describe("normalizeIds", () => {
    it("chuẩn hoá chữ hoa, bỏ khoảng trắng, bỏ trùng và bỏ giá trị không phải chuỗi", () => {
      expect(normalizeIds([" d1 ", "D1", "", null, 7, "d15", "D15"])).toEqual([
        "D1",
        "D15",
      ]);
      expect(normalizeIds("D1")).toEqual([]);
    });
  });
});
