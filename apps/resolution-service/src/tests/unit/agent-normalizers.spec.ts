import {
  CRITIC_MAX_ISSUES,
  CRITIC_MAX_REQUEST_SOURCES,
  normalizeCritique,
} from "../../modules/assistant/application/agents/critic.agent";
import {
  PLANNER_MAX_FOCUS,
  normalizePlan,
} from "../../modules/assistant/application/agents/planner.agent";

/**
 * Chuẩn hoá phản hồi của Planner/Critic là "hợp đồng" giữa model và tầng điều
 * phối: model trả thiếu field hay trả loại lạ thì tầng điều phối phải biết ngay
 * (bỏ bước / hạ về AGREE), không được để dữ liệu rác đi tiếp.
 */
describe("normalizePlan (EvidencePlanner)", () => {
  it("chuẩn hoá mã nguồn chữ thường và giữ focus hợp lệ", () => {
    const plan = normalizePlan({
      sourceIds: ["d1", " D15 ", "D1"],
      reason: "  Đơn hàng và thực đơn quyết định sự cố món ăn.  ",
      focus: ["Kiểm tra số lượng hộp", 7, "", "So khớp ảnh thực đơn"],
    });

    expect(plan).toEqual({
      sourceIds: ["D1", "D15"],
      reason: "Đơn hàng và thực đơn quyết định sự cố món ăn.",
      focus: ["Kiểm tra số lượng hộp", "So khớp ảnh thực đơn"],
    });
  });

  it("cắt focus vượt trần và bỏ focus không phải chuỗi", () => {
    const many = Array.from(
      { length: PLANNER_MAX_FOCUS + 3 },
      (_, i) => `Điểm ${i}`,
    );
    const plan = normalizePlan({
      sourceIds: ["D1"],
      reason: "ok",
      focus: [...many, null, { text: "x" }],
    });

    expect(plan?.focus).toHaveLength(PLANNER_MAX_FOCUS);
  });

  it("trả null khi thiếu reason hoặc không chọn được nguồn nào", () => {
    expect(normalizePlan({ sourceIds: ["D1"], reason: "   " })).toBeNull();
    expect(normalizePlan({ sourceIds: [], reason: "ok" })).toBeNull();
    expect(normalizePlan({ sourceIds: "D1", reason: "ok" })).toBeNull();
    expect(normalizePlan(null)).toBeNull();
    expect(normalizePlan("D1")).toBeNull();
  });

  it("focus thiếu hoặc rỗng ⇒ mảng rỗng (không làm hỏng bước)", () => {
    expect(normalizePlan({ sourceIds: ["D1"], reason: "ok" })?.focus).toEqual(
      [],
    );
    expect(
      normalizePlan({ sourceIds: ["D1"], reason: "ok", focus: "x" })?.focus,
    ).toEqual([]);
  });
});

describe("normalizeCritique (Critic)", () => {
  it("giữ nguyên AGREE và danh sách rỗng", () => {
    const critique = normalizeCritique({ agreement: "AGREE" });

    expect(critique).toEqual({
      agreement: "AGREE",
      issues: [],
      requestMoreSources: [],
      confidenceNote: "",
    });
  });

  it("REVISE kèm vấn đề hợp lệ ⇒ giữ REVISE", () => {
    const critique = normalizeCritique({
      agreement: "REVISE",
      issues: [
        { type: "MISSING_EVIDENCE", detail: "Thiếu ảnh bàn giao" },
        { type: "CONTRADICTION", detail: "  " },
      ],
      requestMoreSources: ["d5", "D5", "D99"],
      confidenceNote: "  Độ tin cậy nên giảm. ",
    });

    expect(critique?.agreement).toBe("REVISE");
    expect(critique?.issues).toEqual([
      { type: "MISSING_EVIDENCE", detail: "Thiếu ảnh bàn giao" },
    ]);
    expect(critique?.requestMoreSources).toEqual(["D5", "D99"]);
    expect(critique?.confidenceNote).toBe("Độ tin cậy nên giảm.");
  });

  it("REVISE mà không nêu được vấn đề nào ⇒ hạ về AGREE", () => {
    const critique = normalizeCritique({
      agreement: "REVISE",
      issues: [{ type: "MISSING_EVIDENCE", detail: "   " }],
    });

    expect(critique?.agreement).toBe("AGREE");
  });

  it("loại vấn đề lạ ⇒ quy về OTHER, số vấn đề và nguồn xin thêm bị cắt trần", () => {
    const issues = Array.from({ length: CRITIC_MAX_ISSUES + 4 }, (_, i) => ({
      type: i === 0 ? "KHONG_CO_TRONG_DANH_SACH" : "WRONG_PARTY",
      detail: `vấn đề ${i}`,
    }));
    const sources = Array.from(
      { length: CRITIC_MAX_REQUEST_SOURCES + 3 },
      (_, i) => `D${i + 1}`,
    );

    const critique = normalizeCritique({
      agreement: "REVISE",
      issues,
      requestMoreSources: sources,
    });

    expect(critique?.issues).toHaveLength(CRITIC_MAX_ISSUES);
    expect(critique?.issues[0]).toEqual({
      type: "OTHER",
      detail: "vấn đề 0",
    });
    expect(critique?.requestMoreSources).toHaveLength(
      CRITIC_MAX_REQUEST_SOURCES,
    );
  });

  it("agreement lạ hoặc thiếu ⇒ null (bỏ bước Critic)", () => {
    expect(normalizeCritique({ agreement: "MAYBE" })).toBeNull();
    expect(normalizeCritique({ issues: [] })).toBeNull();
    expect(normalizeCritique(null)).toBeNull();
  });
});
