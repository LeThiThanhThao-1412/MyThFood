/**
 * Chính sách ẩn danh PII cho ngữ cảnh gửi LLM.
 *
 * Nguyên tắc: giữ **dữ liệu nghiệp vụ** (tên món/quán, giá, mã khuyến mãi,
 * rating, nội dung đánh giá đã scrub) và loại bỏ **dữ liệu cá nhân** (tên
 * người, SĐT, email, CCCD, địa chỉ, toạ độ, thông tin thanh toán).
 *
 * Danh sách key được khai báo theo dạng đã chuẩn hoá (bỏ `_`, `-`, khoảng
 * trắng, lowercase) để bắt được cả camelCase lẫn snake_case.
 */

export type PiiMode = "off" | "shadow" | "enforce";

/** Chuẩn hoá tên key: `full_name` / `full-name` / `fullName` → `fullname`. */
export function normalizeKey(key: string): string {
  return key.replace(/[_\-\s]/g, "").toLowerCase();
}

/** Key bị loại bỏ hoàn toàn khỏi ngữ cảnh. */
const BLOCKED_EXACT = new Set<string>([
  "fullname",
  "displayname",
  "username",
  "consumername",
  "customername",
  "drivername",
  "ownername",
  "recipientname",
  "contactname",
  "phone",
  "phonenumber",
  "contactphone",
  "merchantphone",
  "email",
  "merchantemail",
  "avatar",
  "avatars",
  "dateofbirth",
  "dob",
  "gender",
  "idcard",
  "idcardnumber",
  "cccd",
  "cmnd",
  "driverlicense",
  "driverlicensenumber",
  "vehicleregistrationnumber",
  "licenseplate",
  "insurance",
  "insurancenumber",
  "criminalrecordurl",
  "address",
  "addresses",
  "deliveryaddress",
  "pickupaddress",
  "homeaddress",
  "merchantaddress",
  "paymentmethods",
  "paymentmethoddetail",
  "bankaccount",
  "bankaccountnumber",
  "accountnumber",
  "stripepaymentintentid",
  "stripetransfermerchantid",
  "stripetransferdriverid",
  "transactionid",
  "password",
  "passwordhash",
  "accesstoken",
  "refreshtoken",
  "apikey",
  "secret",
  "otp",
  "latitude",
  "longitude",
  "lat",
  "lng",
  "deliverylatitude",
  "deliverylongitude",
  "currentlatitude",
  "currentlongitude",
  "merchantlatitude",
  "merchantlongitude",
  "pickuplatitude",
  "pickuplongitude",
  "ipaddress",
  "deviceid",
]);

const BLOCKED_SUFFIXES = [
  "phone",
  "phonenumber",
  "email",
  "address",
  "addresses",
  "fullname",
  "avatar",
  "dateofbirth",
  "idcardnumber",
  "bankaccount",
  "accountnumber",
  "password",
  "token",
  "secret",
  "apikey",
];

export function isBlockedKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (BLOCKED_EXACT.has(normalized)) return true;
  return BLOCKED_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/**
 * Key chứa ID người dùng → thay bằng pseudonym ổn định, không đưa UUID thật.
 * `orderId` / `caseId` / `menuItemId`… là mã chứng từ nghiệp vụ nên giữ nguyên.
 */
export function idPrefixForKey(key: string): string | null {
  const normalized = normalizeKey(key);
  if (normalized.endsWith("consumerid") || normalized.endsWith("customerid")) {
    return "KH";
  }
  if (normalized.endsWith("driverid")) return "TX";
  if (normalized.endsWith("merchantid")) return "NH";
  if (
    normalized.endsWith("userid") ||
    normalized === "reporterid" ||
    normalized === "respondentid" ||
    normalized === "actorid" ||
    normalized === "senderid" ||
    normalized === "ownerid" ||
    normalized === "createdby" ||
    normalized === "reviewedby" ||
    normalized === "changedby"
  ) {
    return "ND";
  }
  return null;
}

/**
 * Key mà giá trị KHÔNG được chạy regex PII (mã đơn, UUID, URL ảnh, mã KM…).
 * Tránh việc regex 9–12 chữ số cắt nhầm một phần UUID/mã đơn.
 */
export const NO_TEXT_SCRUB_KEYS = new Set<string>(
  [
    "id",
    "orderid",
    "caseid",
    "menuitemid",
    "promotionid",
    "flashsaleid",
    "flashsaleitemid",
    "reviewid",
    "conversationid",
    "batchid",
    "orderNumber",
    "casenumber",
    "code",
    "url",
    "imageurl",
    "images",
    "photoUrl",
    "deliveryproofphotourl",
    "menuItemName",
    // Vết tác nhân: `runId` là UUID, `inputDigest` là hex — regex SĐT có thể
    // khớp nhầm một đoạn số bên trong (vd `…-4b00-8729-5513…`) và cắt nát mã.
    "runid",
    "inputdigest",
    "outputdigest",
  ].map(normalizeKey),
);

/**
 * Mẫu PII trong văn bản tự do (mô tả, chat, đánh giá, ghi chú).
 *
 * Biên regex của hai mẫu **toàn chữ số** (`phone`, `nationalId`) siết bằng
 * lookaround chữ-số: một dãy số nằm dính trong token chữ/số khác (UUID, mã đơn,
 * hash) không bị coi là PII. Riêng UUID toàn chữ số (các nhóm ngăn bởi `-`) vẫn
 * lọt qua biên này, nên `findPiiHits()` lọc thêm bằng `isTechnicalTokenSpan()`.
 */
export const PII_TEXT_PATTERNS: Array<{
  kind: string;
  pattern: RegExp;
  replacement: string;
}> = [
  {
    kind: "email",
    pattern: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
    replacement: "[EMAIL_ẨN]",
  },
  {
    kind: "phone",
    // Đầu: không đứng sau chữ/số/`+`; cuối: không nối tiếp chữ/số.
    pattern: /(?<![\d+A-Za-z])(?:\+84|0)(?:[\s.\-]?\d){9,10}(?![\dA-Za-z])/g,
    replacement: "[SĐT_ẨN]",
  },
  {
    kind: "nationalId",
    pattern: /(?<![\dA-Za-z])\d{12}(?![\dA-Za-z])/g,
    replacement: "[CCCD_ẨN]",
  },
  {
    kind: "bankAccount",
    pattern:
      /(?:stk|số tài khoản|so tai khoan|tài khoản|tai khoan|account)\s*[:#]?\s*\d{8,19}/gi,
    replacement: "[STK_ẨN]",
  },
];

/** UUID chuẩn 8-4-4-4-12 (kể cả UUID toàn chữ số). */
const UUID_TOKEN_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Chuỗi hex dài ≥ 12 ký tự, có cả chữ và số (digest HMAC, hash rút gọn…). */
const HEX_TOKEN_PATTERN = /^(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{12,}$/i;

/** Ký tự thuộc cùng một "token kỹ thuật" (chữ, số, `-`, `_`). */
const TOKEN_CHAR_PATTERN = /[0-9A-Za-z_-]/;

/**
 * Match `[start, end)` có nằm trọn trong một token kỹ thuật (UUID/hex) không.
 *
 * Vì sao cần: `runId` (`b0e22c4a-378f-4b00-8729-5513b1ef578f`) chứa đoạn
 * `00-8729-5513` khớp regex SĐT; UUID toàn chữ số còn khớp cả CCCD. Chặn theo
 * *token* thay vì theo *tên key* để văn bản tự do (log, tóm tắt, prompt) cũng
 * được bảo vệ, không chỉ các field đã khai báo trong `NO_TEXT_SCRUB_KEYS`.
 */
export function isTechnicalTokenSpan(
  text: string,
  start: number,
  end: number,
): boolean {
  let left = start;
  let right = end;
  while (left > 0 && TOKEN_CHAR_PATTERN.test(text[left - 1] as string)) {
    left -= 1;
  }
  while (
    right < text.length &&
    TOKEN_CHAR_PATTERN.test(text[right] as string)
  ) {
    right += 1;
  }
  const token = text.slice(left, right);
  return UUID_TOKEN_PATTERN.test(token) || HEX_TOKEN_PATTERN.test(token);
}

/** Loại PII mà mẫu chỉ gồm chữ số ⇒ phải kiểm tra token kỹ thuật. */
const TOKEN_GUARDED_KINDS = new Set(["phone", "nationalId"]);

export interface PiiTextHit {
  kind: string;
  start: number;
  end: number;
}

/**
 * Tìm mọi đoạn PII trong văn bản tự do (nguồn sự thật cho cả `redactText` lẫn
 * `assertPromptPiiFree`). Không trả giá trị khớp — chỉ vị trí + loại.
 */
export function findPiiHits(text: string): PiiTextHit[] {
  if (typeof text !== "string" || text.length === 0) return [];
  const hits: PiiTextHit[] = [];
  for (const rule of PII_TEXT_PATTERNS) {
    const flags = rule.pattern.flags.includes("g")
      ? rule.pattern.flags
      : `${rule.pattern.flags}g`;
    const pattern = new RegExp(rule.pattern.source, flags);
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const value = match[0];
      if (value.length === 0) {
        pattern.lastIndex += 1;
        continue;
      }
      const start = match.index;
      const end = start + value.length;
      if (
        TOKEN_GUARDED_KINDS.has(rule.kind) &&
        isTechnicalTokenSpan(text, start, end)
      ) {
        continue;
      }
      hits.push({ kind: rule.kind, start, end });
    }
  }
  return hits;
}

/** Chuỗi thay thế của một loại PII (dùng khi redact theo span). */
export function piiReplacement(kind: string): string {
  return (
    PII_TEXT_PATTERNS.find((rule) => rule.kind === kind)?.replacement ??
    "[PII_ẨN]"
  );
}
