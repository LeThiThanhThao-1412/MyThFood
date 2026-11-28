/**
 * Quy ước thời gian của trợ lý AI — **giờ Việt Nam (UTC+7)**.
 *
 * Vì sao cần: DB lưu `timestamptz`, API trả ISO UTC (`...Z`) và
 * `Date#toISOString()` **luôn** là UTC bất kể biến môi trường `TZ` của container.
 * Admin-portal lại hiển thị theo `Asia/Ho_Chi_Minh` (`apps/admin-portal/src/lib/format.ts`),
 * nên nếu prompt đưa nguyên chuỗi `Z` thì model đọc đúng phần giờ UTC và lệch
 * **7 giờ** so với màn hình admin (vd `13:57:02Z` bị viết là 13:57:02 trong khi
 * admin thấy 20:57:02).
 *
 * Ở đây dùng offset cố định +07:00 thay vì `Intl.DateTimeFormat`: Việt Nam không
 * có DST từ 1975 nên kết quả luôn đúng, và không phụ thuộc tzdata/ICU của runtime
 * (image slim có thể thiếu, khi đó Intl có thể trả giờ UTC mà không báo lỗi).
 */
export const VN_TIMEZONE = "Asia/Ho_Chi_Minh";
/** Nhãn hiển thị cho admin/model đọc. */
export const VN_OFFSET_LABEL = "GMT+7";
/** Hậu tố ISO 8601 của giờ Việt Nam. */
export const VN_OFFSET = "+07:00";

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

const pad = (value: number): string => String(value).padStart(2, "0");

/** Chuỗi ISO UTC đầy đủ (có `Z`) — chỉ khớp khi **toàn bộ** chuỗi là mốc thời gian. */
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,9})?Z$/;

/** Giờ Việt Nam dạng hiển thị `dd/mm/yyyy HH:mm[:ss]` (model có thể trả lại nguyên chuỗi này). */
const VN_DISPLAY =
  /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/;

const toDate = (value: unknown): Date | null => {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value as string);
  return Number.isFinite(date.getTime()) ? date : null;
};

/** Mốc đã cộng 7 giờ, đọc theo UTC để không phụ thuộc `TZ` của tiến trình. */
const shiftToVn = (date: Date): Date => new Date(date.getTime() + VN_OFFSET_MS);

const vnDay = (date: Date): string =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

const vnClock = (date: Date): string =>
  `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;

/**
 * `"2026-11-28T13:57:02Z"` → `"28/11/2026 20:57:02"` (giờ Việt Nam).
 * Trả `null` khi giá trị không phải mốc thời gian hợp lệ.
 */
export function formatVnDateTime(value: unknown): string | null {
  const date = toDate(value);
  if (!date) return null;
  const local = shiftToVn(date);
  return (
    `${pad(local.getUTCDate())}/${pad(local.getUTCMonth() + 1)}/${local.getUTCFullYear()} ` +
    vnClock(local)
  );
}

/**
 * `"2026-11-28T13:57:02Z"` → `"28/11/2026 20:57:02 (GMT+7)"`.
 * Dùng trong `<DONG_THOI_GIAN>` / `<TIN_HIEU_GPS>` để model không phải tự đổi múi giờ.
 */
export function formatVnDateTimeWithZone(value: unknown): string | null {
  const text = formatVnDateTime(value);
  return text ? `${text} (${VN_OFFSET_LABEL})` : null;
}

/**
 * `"2026-11-28T13:57:02.123Z"` → `"2026-11-28T20:57:02+07:00"`.
 * Vẫn là ISO 8601 hợp lệ nên `new Date(...)` parse lại đúng thời điểm (bỏ phần lẻ
 * mili-giây cho gọn prompt — ngữ cảnh điều tra chỉ cần tới giây).
 */
export function toVnIsoString(value: unknown): string | null {
  const date = toDate(value);
  if (!date) return null;
  const local = shiftToVn(date);
  return `${vnDay(local)}T${vnClock(local)}${VN_OFFSET}`;
}

/**
 * Đổi chuỗi ISO UTC (`...Z`) thành ISO giờ Việt Nam. Chuỗi khác (kể cả `+07:00`
 * hoặc văn bản thường) được giữ nguyên — **không** cộng giờ hai lần.
 */
export function toVnIsoIfUtc(value: string): string {
  const trimmed = value.trim();
  if (!ISO_UTC.test(trimmed)) return value;
  return toVnIsoString(trimmed) ?? value;
}

/**
 * Đọc `"01/01/2026 16:00:00 (GMT+7)"` (model hay trả lại đúng chuỗi giờ Việt Nam
 * trong prompt) ⇒ ISO UTC. Trả `null` nếu không phải dạng này hoặc ngày không tồn tại.
 */
export function parseVnDateTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = VN_DISPLAY.exec(value.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const hour = Number(match[4] ?? 0);
  const minute = Number(match[5] ?? 0);
  const second = Number(match[6] ?? 0);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const date = new Date(
    Date.UTC(year, month - 1, day, hour - 7, minute, second),
  );
  if (!Number.isFinite(date.getTime())) return null;
  // Chặn ngày không tồn tại (31/02 bị `Date` tự cuộn sang tháng sau).
  const local = shiftToVn(date);
  if (
    local.getUTCDate() !== day ||
    local.getUTCMonth() !== month - 1 ||
    local.getUTCFullYear() !== year ||
    local.getUTCHours() !== hour ||
    local.getUTCMinutes() !== minute ||
    local.getUTCSeconds() !== second
  ) {
    return null;
  }
  return date.toISOString();
}

/**
 * Deep-convert mọi mốc ISO UTC trong một cấu trúc JSON sang giờ Việt Nam.
 * Dùng cho payload gửi model (D1/D2/D3/D7…) để không phải sửa tay từng field.
 */
export function withVnTimes<T>(value: T): T {
  if (typeof value === "string") return toVnIsoIfUtc(value) as unknown as T;
  if (value instanceof Date) return toVnIsoString(value) as unknown as T;
  if (Array.isArray(value)) {
    return value.map((item) => withVnTimes(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>,
    )) {
      out[key] = withVnTimes(item);
    }
    return out as unknown as T;
  }
  return value;
}
