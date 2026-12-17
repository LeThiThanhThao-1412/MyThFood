import { createHmac } from "crypto";
import {
  findPiiHits,
  isBlockedKey,
  NO_TEXT_SCRUB_KEYS,
  normalizeKey,
} from "./pii-policy";
import { createPiiContext, piiReport, redactPayload } from "./pii-redactor";
import type { AiAgentPiiStamp } from "../../domain/agent.types";

/** Mốc thay thế do `pii-redactor` sinh ra — không bao giờ tính là PII. */
const PLACEHOLDER_PATTERN = /^\[(?:EMAIL|SĐT|CCCD|STK)_ẨN\]$/;

/** Pseudonym dạng `KH-AB12CD`, `TX-…`, `NH-…`, `ND-…` — không phải PII. */
const PSEUDONYM_PATTERN = /^(?:KH|TX|NH|ND)-[0-9A-F]{6}$/;

export interface PromptPiiCheck {
  /** `true` = không tìm thấy PII nào trong object/prompt. */
  ok: boolean;
  /** Danh sách mô tả vi phạm — chỉ chứa `key:<tên>` / `value:<loại>`, KHÔNG chứa giá trị. */
  violations: string[];
}

/**
 * Ẩn danh output của tác nhân với chế độ **enforce** (bất kể `AI_PII_MODE`).
 *
 * Vì sao luôn `enforce`: output tác nhân đi vào DB (chữ ký), prompt của tác nhân
 * kế tiếp (provider thứ hai) và API admin. Một lần `AI_PII_MODE=off` để debug
 * không được phép biến bảng vết thành nơi rò SĐT/email.
 */
export function scrubAgentOutput<T>(value: T): {
  value: T;
  pii: AiAgentPiiStamp;
} {
  const ctx = createPiiContext("enforce");
  const clean = redactPayload(value, ctx);
  const report = piiReport(ctx);
  return {
    value: clean,
    pii: {
      mode: "enforce",
      redactedFields: report.redactedFields,
      redactedKinds: report.redactedKinds,
      pseudonymizedIds: report.pseudonymizedIds,
    },
  };
}

/**
 * Chốt chặn PII trước khi một prompt rời sang provider khác.
 *
 * Hai lớp:
 * 1. **Key**: object đầu vào (ngữ cảnh, bản nháp, critique…) không được còn key
 *    thuộc blocklist (`phone`, `email`, `address`, `*token*`…). Miễn trừ các key
 *    trong `NO_TEXT_SCRUB_KEYS` (mã đơn, URL ảnh…) vì giá trị của chúng không
 *    phải văn bản tự do.
 * 2. **Value**: chuỗi tự do không được khớp mẫu SĐT/email/CCCD/STK — trừ khi
 *    đã là placeholder `[SĐT_ẨN]` hoặc pseudonym.
 *
 * Vi phạm chỉ báo `key:<tên>` / `value:<loại>`, không bao giờ in giá trị — log
 * và bảng vết không được trở thành nguồn rò rỉ thứ hai.
 */
export function assertPromptPiiFree(input: {
  object?: unknown;
  prompt?: string;
}): PromptPiiCheck {
  const violations = new Set<string>();
  if (input.object !== undefined) {
    collectFromObject(input.object, violations, 0);
  }
  if (typeof input.prompt === "string" && input.prompt.length > 0) {
    scanText(input.prompt, violations);
  }
  const list = [...violations].sort();
  return { ok: list.length === 0, violations: list };
}

function collectFromObject(
  value: unknown,
  out: Set<string>,
  depth: number,
): void {
  if (depth > 12 || value === null || value === undefined) return;
  if (typeof value === "string") {
    scanText(value, out);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFromObject(item, out, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const normalized = normalizeKey(key);
    // Key "kỹ thuật" (mã đơn, URL ảnh…): giá trị không phải văn bản tự do ⇒ bỏ qua.
    if (NO_TEXT_SCRUB_KEYS.has(normalized)) continue;
    if (isBlockedKey(key)) {
      out.add(`key:${normalized}`);
      continue;
    }
    collectFromObject(child, out, depth + 1);
  }
}

function scanText(text: string, out: Set<string>): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  if (PLACEHOLDER_PATTERN.test(trimmed) || PSEUDONYM_PATTERN.test(trimmed))
    return;
  for (const hit of findPiiHits(text)) out.add(`value:${hit.kind}`);
}

/**
 * Chuỗi hoá **ổn định** (khoá object sắp xếp theo alphabet) để băm đầu vào.
 *
 * Không dùng `JSON.stringify` trần vì thứ tự khoá phụ thuộc thứ tự gán ⇒ hai lần
 * chạy cùng dữ liệu có thể ra digest khác nhau, không so sánh được.
 */
export function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "null";
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`)
      .join(",")}}`;
  }
  return "null";
}

/**
 * Mã băm đầu vào của một bước tác nhân: HMAC-SHA256 (12 ký tự hex, in hoa) của
 * object đầu vào **đã ẩn danh**.
 *
 * Cố ý băm object (không băm chuỗi prompt): cùng một ngữ cảnh nhưng khác `agentId`
 * hay `round` phải ra cùng digest, nhờ vậy có thể đối chiếu "hai lượt đọc cùng một
 * dữ liệu" mà không cần lưu prompt. Khoá HMAC dùng chung với pseudonym PII
 * (`AI_PII_HMAC_SECRET`).
 */
export function inputDigest(redactedInput: unknown): string {
  const secret =
    process.env.AI_PII_HMAC_SECRET ??
    process.env.SERVICE_API_KEY ??
    "mythfood-pii";
  return createHmac("sha256", secret)
    .update(stableStringify(redactedInput))
    .digest("hex")
    .slice(0, 12)
    .toUpperCase();
}

/** Tóm tắt đầu ra ngắn gọn (đã ẩn danh) để lưu vết thay vì cả output thô. */
export function summarizeOutput(value: unknown, maxChars = 320): string {
  const text = typeof value === "string" ? value : stableStringify(value);
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars)}…` : flat;
}
