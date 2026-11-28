import {
  VN_OFFSET,
  VN_OFFSET_LABEL,
  formatVnDateTime,
  formatVnDateTimeWithZone,
  parseVnDateTime,
  toVnIsoIfUtc,
  toVnIsoString,
  withVnTimes,
} from "../../modules/assistant/domain/vn-time";

/**
 * Ca thật đã gặp trên màn hình admin: AI báo "đã giao 13:57:02" trong khi thẻ đơn
 * hiện 20:57:02 — lệch đúng 7 giờ vì prompt đưa nguyên chuỗi UTC `...Z`.
 */
describe("vn-time — quy đổi giờ Việt Nam (GMT+7)", () => {
  it("đổi mốc UTC của dispatch/order sang giờ Việt Nam đúng như admin thấy", () => {
    expect(formatVnDateTime("2026-11-28T13:57:02.000Z")).toBe(
      "28/11/2026 20:57:02",
    );
    expect(formatVnDateTime("2026-11-28T14:32:36.000Z")).toBe(
      "28/11/2026 21:32:36",
    );
    expect(formatVnDateTimeWithZone("2026-11-28T13:57:02.000Z")).toBe(
      `28/11/2026 20:57:02 (${VN_OFFSET_LABEL})`,
    );
  });

  it("cộng 7 giờ có thể sang ngày mới (không mất ngày)", () => {
    expect(formatVnDateTime("2026-11-28T18:00:00.000Z")).toBe(
      "29/11/2026 01:00:00",
    );
    expect(formatVnDateTime("2026-12-31T17:30:00.000Z")).toBe(
      "01/01/2027 00:30:00",
    );
  });

  it("chấp nhận Date và trả null với giá trị không hợp lệ", () => {
    expect(formatVnDateTime(new Date("2026-11-28T13:57:02.000Z"))).toBe(
      "28/11/2026 20:57:02",
    );
    for (const bad of [null, undefined, "", "không phải ngày", 0 / 0]) {
      expect(formatVnDateTime(bad)).toBeNull();
      expect(formatVnDateTimeWithZone(bad)).toBeNull();
      expect(toVnIsoString(bad)).toBeNull();
    }
  });

  it("toVnIsoString giữ nguyên thời điểm khi parse lại (chỉ đổi cách biểu diễn)", () => {
    const iso = toVnIsoString("2026-11-28T13:57:02.345Z");
    // Bỏ phần lẻ mili-giây cho gọn prompt, vẫn cùng giây.
    expect(iso).toBe(`2026-11-28T20:57:02${VN_OFFSET}`);
    expect(new Date(iso!).toISOString()).toBe("2026-11-28T13:57:02.000Z");
  });

  it("toVnIsoIfUtc chỉ đổi chuỗi ISO UTC, không cộng giờ hai lần", () => {
    expect(toVnIsoIfUtc("2026-11-28T13:57:02.000Z")).toBe(
      "2026-11-28T20:57:02+07:00",
    );
    // Đã là giờ Việt Nam ⇒ giữ nguyên.
    expect(toVnIsoIfUtc("2026-11-28T20:57:02+07:00")).toBe(
      "2026-11-28T20:57:02+07:00",
    );
    // Văn bản/ngày không kèm giờ ⇒ giữ nguyên.
    expect(toVnIsoIfUtc("2026-11-28")).toBe("2026-11-28");
    expect(toVnIsoIfUtc("đơn tạo lúc 13:57")).toBe("đơn tạo lúc 13:57");
  });

  it("parseVnDateTime đọc ngược chuỗi giờ Việt Nam (model trả lại nguyên văn prompt)", () => {
    expect(parseVnDateTime("01/01/2026 16:00:00 (GMT+7)")).toBe(
      "2026-01-01T09:00:00.000Z",
    );
    expect(parseVnDateTime("28/11/2026 20:57")).toBe(
      "2026-11-28T13:57:00.000Z",
    );
    // 01:00 ngày 29/11 giờ VN = 18:00 ngày 28/11 UTC.
    expect(parseVnDateTime("29/11/2026 01:00:00")).toBe(
      "2026-11-28T18:00:00.000Z",
    );
    // Rác / ngày không tồn tại / chuỗi ISO (đã xử lý ở nhánh khác).
    expect(parseVnDateTime("31/02/2026 10:00:00")).toBeNull();
    expect(parseVnDateTime("2026-01-01T09:00:00.000Z")).toBeNull();
    expect(parseVnDateTime(null)).toBeNull();
  });

  it("withVnTimes đổi mọi mốc UTC trong payload D1/D2/D3 mà không đụng field khác", () => {
    const payload = {
      orderId: "order-1",
      createdAt: "2026-11-28T13:00:00.000Z",
      promisedDeliveryAt: "2026-11-28T14:32:36.000Z",
      totalAmount: 130000,
      note: "khách dặn ít cay",
      timeline: [
        { occurredAt: "2026-11-28T13:05:00.000Z", status: "CONFIRMED" },
      ],
      deliveredAt: null,
    };

    expect(withVnTimes(payload)).toEqual({
      orderId: "order-1",
      createdAt: "2026-11-28T20:00:00+07:00",
      promisedDeliveryAt: "2026-11-28T21:32:36+07:00",
      totalAmount: 130000,
      note: "khách dặn ít cay",
      timeline: [
        { occurredAt: "2026-11-28T20:05:00+07:00", status: "CONFIRMED" },
      ],
      deliveredAt: null,
    });
    // Không sửa object gốc (snapshot còn dùng cho UI/normalize).
    expect(payload.createdAt).toBe("2026-11-28T13:00:00.000Z");
  });
});
