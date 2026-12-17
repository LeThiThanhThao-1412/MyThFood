"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { resolutionApi } from "@mythfood/api-client";
import type {
  AiAgentStep,
  AiAgentTranscript,
  AiDecisionOutcome,
  AiImageReadStatus,
  AiSideImageAnalysis,
  AssistantHealth,
  CaseAiAgentStepsView,
  CaseAiAnalysisRecord,
  CaseAiAutoStatus,
  CaseAiContext,
  CaseAiSuggestion,
} from "@mythfood/api-client";
import { formatDateTime, formatVnd } from "../lib/format";

const VERDICT_LABEL: Record<string, string> = {
  VALID: "✅ Khiếu nại/tố cáo CÓ căn cứ",
  INVALID: "❌ Khiếu nại/tố cáo KHÔNG có căn cứ",
  INCONCLUSIVE: "❓ CHƯA ĐỦ căn cứ để kết luận",
};

const VERDICT_TONE: Record<string, string> = {
  VALID: "bg-green-100 text-green-700",
  INVALID: "bg-red-100 text-red-700",
  INCONCLUSIVE: "bg-amber-100 text-amber-700",
};

const FAULT_LABEL: Record<string, string> = {
  CUSTOMER: "Khách hàng",
  DRIVER: "Tài xế",
  MERCHANT: "Nhà hàng",
  SYSTEM: "Hệ thống",
  INCONCLUSIVE: "Không xác định",
};

const ACTION_LABEL: Record<string, string> = {
  NO_ACTION: "🚫 Không xử phạt",
  WARNING: "⚠️ Cảnh cáo",
  FINE: "💰 Phạt tiền",
  COMPENSATION: "🤝 Bồi thường",
  SUSPEND: "⏸️ Tạm khóa",
  BAN: "🚫 Khóa vĩnh viễn",
  REPUTATION_DEDUCTION: "⭐ Trừ uy tín",
  RESTRICT_ACTIVITY: "🔒 Hạn chế hoạt động",
};

const TARGET_LABEL: Record<string, string> = {
  CONSUMER: "Khách hàng",
  DRIVER: "Tài xế",
  MERCHANT: "Nhà hàng",
};

const SEVERITY_BADGE: Record<string, string> = {
  LOW: "bg-gray-100 text-gray-600",
  MEDIUM: "bg-amber-100 text-amber-700",
  HIGH: "bg-orange-100 text-orange-700",
  CRITICAL: "bg-red-100 text-red-700",
};

/** Nhãn tiếng Việt cho mức độ — trước đây panel in thẳng `LOW`/`CRITICAL`. */
const SEVERITY_LABEL: Record<string, string> = {
  LOW: "Thấp",
  MEDIUM: "Trung bình",
  HIGH: "Cao",
  CRITICAL: "Nghiêm trọng",
};

/** Kết luận của phép đếm món tự động (đối chiếu số phần, không phải AI tự phán). */
const INVENTORY_VERDICT_LABEL: Record<string, string> = {
  MATCH: "✅ đủ món",
  MISSING: "❌ thiếu món",
  EXTRA: "➕ thừa món",
  UNCLEAR: "❔ chưa rõ",
};

/** Hệ thống có tự duyệt/tự bác được không — admin biết mức độ tin của kết quả đối chiếu. */
const MATCH_DECISION_LABEL: Record<string, string> = {
  AUTO_APPROVE: "✅ Đối chiếu ảnh: đủ căn cứ tự duyệt",
  AUTO_REJECT: "❌ Đối chiếu ảnh: đủ căn cứ tự bác",
  NEEDS_REVIEW: "👀 Đối chiếu ảnh: cần admin xem",
};

const IMAGE_SUPPORT_LABEL: Record<string, string> = {
  SUPPORTS: "✅ Ảnh ủng hộ lời trình bày",
  CONTRADICTS: "⚠️ Ảnh ngược lời trình bày",
  NEUTRAL: "➖ Ảnh chưa kết luận được",
  NO_IMAGE: "— Không có ảnh",
};

const IMAGE_SUPPORT_TONE: Record<string, string> = {
  SUPPORTS: "bg-green-50 text-green-700",
  CONTRADICTS: "bg-red-50 text-red-700",
  NEUTRAL: "bg-gray-50 text-gray-600",
  NO_IMAGE: "bg-gray-50 text-gray-500",
};

/**
 * Tiêu đề banner chẩn đoán ảnh theo từng trạng thái.
 *
 * `OK`/`NO_IMAGES` không hiện banner (không có gì để báo).
 */
const IMAGE_READ_TITLE: Partial<Record<AiImageReadStatus, string>> = {
  VISION_OVERLOADED: "⏳ Trợ lý AI đang quá tải — chưa phân tích được ảnh",
  VISION_DISABLED: "⚠️ Chưa bật chức năng đọc ảnh bằng AI",
  VISION_ERROR: "⚠️ Trợ lý AI gặp lỗi khi đọc ảnh — chưa phân tích được ảnh",
  DOWNLOAD_FAILED: "⚠️ Không tải được ảnh bằng chứng để AI xem",
};

const IMAGE_READ_TONE: Partial<Record<AiImageReadStatus, string>> = {
  VISION_OVERLOADED: "bg-amber-50 border-amber-200 text-amber-800",
  DOWNLOAD_FAILED: "bg-red-50 border-red-200 text-red-700",
  VISION_DISABLED: "bg-orange-50 border-orange-200 text-orange-800",
  VISION_ERROR: "bg-orange-50 border-orange-200 text-orange-800",
};

/**
 * Việc người dùng nên làm theo từng trạng thái đọc ảnh.
 *
 * Backend có trả `hint` nhưng đó là hướng dẫn cho kỹ thuật (tên biến cấu hình,
 * tên mô hình, khởi động lại service) — panel thay bằng câu nghiệp vụ.
 */
const IMAGE_READ_HINT: Partial<Record<AiImageReadStatus, string>> = {
  VISION_OVERLOADED:
    "Trợ lý AI đang bận — đợi ít phút rồi bấm “↻ Phân tích lại”.",
  VISION_DISABLED:
    "Chức năng đọc ảnh bằng AI chưa được bật — báo quản trị hệ thống.",
  VISION_ERROR:
    "Bấm “↻ Phân tích lại”; nếu vẫn lỗi, báo quản trị hệ thống kiểm tra.",
  DOWNLOAD_FAILED: "Báo quản trị hệ thống kiểm tra.",
};

/** Mức đóng góp của một phát hiện chi tiết. */
const FINDING_WEIGHT_LABEL: Record<string, string> = {
  STRONG: "Bằng chứng mạnh",
  MEDIUM: "Bằng chứng vừa",
  WEAK: "Bằng chứng yếu",
};

const FINDING_WEIGHT_TONE: Record<string, string> = {
  STRONG: "bg-emerald-100 text-emerald-700",
  MEDIUM: "bg-amber-100 text-amber-700",
  WEAK: "bg-gray-100 text-gray-600",
};

/** Trạng thái một nguồn dữ liệu trong `sourceAssessment`. */
const SOURCE_STATUS_LABEL: Record<string, string> = {
  USED: "đã dùng",
  MISSING: "thiếu",
  CONTRADICTS: "mâu thuẫn",
  NOT_RELEVANT: "không liên quan",
};

/** Trạng thái vụ việc backend trả sau khi duyệt — trước đây panel in thẳng enum. */
const CASE_STATUS_LABEL: Record<string, string> = {
  OPEN: "Đang mở",
  UNDER_REVIEW: "Đang xem xét",
  WAITING_EVIDENCE: "Chờ bổ sung bằng chứng",
  RESOLVED: "Đã xử lý",
  REJECTED: "Đã bác",
  WITHDRAWN: "Đã rút",
  ESCALATED: "Đã chuyển cấp",
  CLOSED: "Đã đóng",
};

/** Tên tiếng Việt của từng bước AI thực hiện (thuần nghiệp vụ, không nêu tên công nghệ). */
const AGENT_LABEL: Record<string, string> = {
  PLANNER: "🧭 Chọn dữ liệu cần kiểm tra",
  IMAGE_READER: "📷 Đọc ảnh bằng chứng",
  PAIR_COMPARATOR: "🖼️ So ảnh món chuẩn với ảnh khách chụp",
  ADJUDICATOR: "⚖️ Phân tích chính",
  CRITIC: "🔍 Kiểm tra chéo (phản biện)",
};

/** Trạng thái một bước xử lý (`AiAgentStepStatus`) — nói bằng lời người làm nghiệp vụ đọc được. */
const AGENT_STATUS_LABEL: Record<string, string> = {
  OK: "xong",
  FAILED: "lỗi",
  SKIPPED: "bỏ qua",
  BLOCKED: "dừng vì còn thông tin cá nhân chưa che",
};

const AGENT_STATUS_TONE: Record<string, string> = {
  OK: "bg-green-100 text-green-700",
  FAILED: "bg-red-100 text-red-700",
  SKIPPED: "bg-gray-100 text-gray-600",
  BLOCKED: "bg-amber-100 text-amber-700",
};

/**
 * Mã nguồn dữ liệu (D1..D19) → tên ngắn tiếng Việt.
 *
 * AI được dặn trích mã nguồn (D1, D15...) để truy vết, nhưng admin đọc "D15"
 * thì không biết đó là dữ liệu gì. Panel thay hẳn mã bằng tên ngắn — mã nội bộ
 * chỉ dành cho kỹ thuật, không hiển thị cho người làm nghiệp vụ.
 */
const SOURCE_NAME: Record<string, string> = {
  D1: "chi tiết đơn hàng",
  D2: "tiến trình trạng thái đơn",
  D3: "chuyến điều phối",
  D4: "vết GPS tài xế",
  D5: "đánh giá của khách cho đơn",
  D6: "giao dịch thanh toán",
  D7: "chat khách ↔ tài xế",
  D8: "lịch sử ví các bên",
  D9: "lịch sử đơn của khách",
  D10: "lịch sử đơn của tài xế",
  D11: "hồ sơ công khai của tài xế",
  D12: "hồ sơ nhà hàng",
  D13: "hồ sơ khách hàng",
  D14: "lịch sử khiếu nại trước đó",
  D15: "thực đơn nhà hàng",
  D16: "khuyến mãi áp dụng cho đơn",
  D17: "đánh giá nhà hàng",
  D18: "đánh giá tài xế",
  D19: "hồ sơ năng lực tài xế",
};

/**
 * Thay mã nguồn trong câu do AI viết bằng tên dễ hiểu.
 *
 * Mã nội bộ (D1, D15…) không hiện ra với người làm nghiệp vụ: mọi lần xuất hiện
 * đều được thay bằng tên nguồn dữ liệu bằng tiếng Việt.
 */
function humanizeSources(text: string): string {
  if (!text) return text;
  return text.replace(/\bD(\d{1,2})\b/g, (code) => SOURCE_NAME[code] ?? code);
}

/** Độ tự tin 0–100 → mức bằng chữ, để admin khỏi phải tự đoán ngưỡng. */
function confidenceLevel(value: number): string {
  if (value >= 70) return "cao";
  if (value >= 40) return "trung bình";
  return "thấp";
}

/**
 * Dòng "D5 · Đánh giá của đơn" (backend dựng) → "Đánh giá của đơn".
 *
 * Danh sách nguồn ở mục cảnh báo được backend trả dưới dạng `mã · tên`; panel
 * chỉ hiển thị phần tên để người nghiệp vụ đọc được.
 */
function humanizeSourceLine(line: string): string {
  const match = /^(D\d{1,2})\s*·\s*(.+)$/.exec(line);
  return match ? match[2] : line;
}

/**
 * Đổi thông báo lỗi kỹ thuật từ backend thành câu nghiệp vụ hiểu được.
 *
 * Người duyệt hồ sơ không cần biết lớp ẩn danh, tên bước xử lý hay tên biến cấu
 * hình — chỉ cần biết việc gì đang chặn và cần làm gì tiếp theo. Chi tiết gốc
 * vẫn nằm trong log của hệ thống để kỹ thuật tra cứu.
 */
function friendlyError(message: string | undefined, fallback: string): string {
  const raw = (message ?? "").trim();
  if (!raw) return fallback;
  if (/Chặn gọi ADJUDICATOR|AI_PII_MODE|\bPII\b/i.test(raw)) {
    return "Chưa thể phân tích: hồ sơ còn thông tin cá nhân chưa được che. Vui lòng báo quản trị hệ thống kiểm tra.";
  }
  if (
    /AI_ASSISTANT_ENABLED|AI_PROVIDER|AI_TEXT_PROVIDER|API key|apiKey/i.test(
      raw,
    )
  ) {
    return "Trợ lý AI chưa sẵn sàng cho hệ thống này. Vui lòng báo quản trị hệ thống.";
  }
  return raw;
}

/**
 * Lý do ảnh không gửi được cho AI — backend trả chuỗi kỹ thuật (URL, HTTP 404,
 * dung lượng…), panel chỉ giữ lại ý chính người nghiệp vụ hiểu được.
 */
function friendlySkipReason(reason: string): string {
  if (/dung lượng|\bMB\b|bytes|quá lớn|size/i.test(reason)) {
    return "ảnh vượt giới hạn dung lượng";
  }
  if (/định dạng|content-type|mime|heic|heif|không phải ảnh/i.test(reason)) {
    return "định dạng ảnh không hỗ trợ";
  }
  return "không tải được ảnh";
}

/** "Đánh giá của đơn — Không có bản ghi nào" → "Đánh giá của đơn". */
function sourceNameOnly(line: string): string {
  return humanizeSourceLine(line).split(" — ")[0].trim();
}

/** Câu cảnh báo ảnh không tải được — dùng chung để lọc trùng với chẩn đoán ảnh. */
const IMAGE_DOWNLOAD_WARNING =
  "Một số ảnh trong hồ sơ chưa tải được để AI xem.";

/**
 * Rút gọn một cảnh báo của AI thành một câu nghiệp vụ ngắn (hoặc bỏ đi).
 *
 * `suggestion.warnings` là nhật ký chẩn đoán của backend: có tên bước xử lý
 * (Planner, Critic, EvidencePlanner), tên biến cấu hình, URL ảnh lỗi kèm mã
 * lỗi mạng, số token/ký tự… Người duyệt hồ sơ chỉ cần biết ý chính nên mỗi
 * nhóm được quy về một câu vắn tắt; cảnh báo thuần kỹ thuật (chuẩn hoá dữ
 * liệu, cắt bớt câu chữ, hạn mức nội bộ) trả `null` để không hiện.
 */
function shortWarning(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;

  // Hết dữ liệu cá nhân chưa che ⇒ dừng bước xử lý: đây là điều người duyệt
  // cần biết (bản phân tích có thể chưa được kiểm tra chéo).
  if (/Chặn gọi ADJUDICATOR|AI_PII_MODE|\bPII\b/i.test(text)) {
    return "Chưa chạy được bước kiểm tra sau vì hồ sơ còn thông tin cá nhân chưa được che — báo quản trị hệ thống.";
  }
  // Chưa so được ảnh mẫu món: xét trước nhóm "bỏ bớt cho gọn" vì câu của
  // backend mở đầu bằng "Bỏ N cặp ảnh vì vượt ngân sách…" (vẫn là tin cần biết).
  if (/Không đọc được cặp ảnh|AI_PAIRWISE_BUDGET_MS/i.test(text)) {
    return "Chưa so được hết ảnh mẫu món với ảnh khách chụp.";
  }
  // Thuần kỹ thuật: cắt bớt câu chữ, chuẩn hoá trường dữ liệu, hạn mức nội bộ.
  if (
    /quá dài — đã cắt|không hợp lệ|^Bỏ |^Cắt |^Model đề xuất|^confidence không phải số|\[image-match|^Không ghi đè kết luận|^Chấm lại ảnh|^Critic xin thêm nguồn/i.test(
      text,
    )
  ) {
    return null;
  }

  // Kiểm tra theo tiền tố bước xử lý TRƯỚC: nội dung Critic/Planner có thể
  // nhắc tới "ảnh", "không tải được"… nên nếu xét ảnh trước sẽ phân loại sai.
  if (/hạ độ tin cậy/i.test(text)) {
    const match = /xuống (\d+)%/.exec(text);
    return match
      ? `Sau kiểm tra chéo, AI hạ độ tin cậy xuống ${match[1]}%.`
      : "Sau kiểm tra chéo, AI hạ độ tin cậy của bản phân tích.";
  }
  if (/^Planner không đọc được/i.test(text)) {
    const match =
      /^Planner không đọc được (\d+) nguồn(?: \([^)]*\))?:\s*([^.]+)\./.exec(
        text,
      );
    return match
      ? `AI chưa đọc được ${match[1]} nguồn dữ liệu (${match[2].split(" — ")[0].trim()}).`
      : "AI chưa đọc được một số nguồn dữ liệu trong hồ sơ.";
  }
  if (/^Critic không trả được ý kiến/i.test(text)) {
    return "Lượt kiểm tra chéo của AI không chạy được — bản phân tích chỉ dựa trên một lượt đọc.";
  }
  if (/^Critic/i.test(text)) {
    return "Lượt kiểm tra chéo của AI chưa đồng ý hoàn toàn — nên xem lại kỹ trước khi duyệt.";
  }
  if (/^EvidencePlanner/i.test(text)) {
    return "AI đã đọc các nguồn dữ liệu cần thiết cho vụ việc.";
  }

  if (/ảnh chuẩn món|Ngân sách ảnh|không đính kèm được ảnh/i.test(text)) {
    return "AI chưa xem được ảnh mẫu món để đối chiếu.";
  }
  if (
    /không tải được|Không đọc được \d+ ảnh|Model vision không dùng được/i.test(
      text,
    )
  ) {
    return IMAGE_DOWNLOAD_WARNING;
  }
  if (/Bằng chứng mâu thuẫn/i.test(text)) {
    return "Bằng chứng mâu thuẫn — AI đã hạ mức kết luận để admin xem lại.";
  }
  if (/không nằm trong vụ việc/i.test(text)) {
    return "Bên bị quy lỗi không nằm trong phạm vi khiếu nại — cần xem lại.";
  }
  if (/ảnh của chính bên khiếu nại mâu thuẫn/i.test(text)) {
    return "Ảnh của bên khiếu nại mâu thuẫn với lời khai.";
  }

  return null;
}

/**
 * Bản sao gợi ý với mọi câu do AI viết đã mở rộng mã nguồn.
 *
 * Chỉ đụng tới các trường văn bản tự do; enum/URL/số liệu giữ nguyên để phần
 * hiển thị và luồng duyệt không bị ảnh hưởng.
 */
function humanizeSuggestion(suggestion: CaseAiSuggestion): CaseAiSuggestion {
  const text = humanizeSources;
  return {
    ...suggestion,
    summary: text(suggestion.summary),
    sideComparison: text(suggestion.sideComparison),
    keyFindings: (suggestion.keyFindings ?? []).map(text),
    evidenceGaps: (suggestion.evidenceGaps ?? []).map(text),
    riskFlags: (suggestion.riskFlags ?? []).map(text),
    suggestedActions: (suggestion.suggestedActions ?? []).map((action) => ({
      ...action,
      reason: text(action.reason),
    })),
    suggestedResolutionNote: text(suggestion.suggestedResolutionNote),
    followUpQuestions: (suggestion.followUpQuestions ?? []).map(text),
    respondentQuestions: (suggestion.respondentQuestions ?? []).map(text),
    warnings: (suggestion.warnings ?? []).map(text),
    // Giữ nguyên `undefined` cho bản phân tích cũ: panel dựa vào việc thiếu
    // `reporterImages`/`respondentImages` để nhận biết bản ghi chưa có mục ảnh.
    reporterImages: suggestion.reporterImages
      ? {
          ...suggestion.reporterImages,
          analysis: text(suggestion.reporterImages.analysis ?? ""),
        }
      : suggestion.reporterImages,
    respondentImages: suggestion.respondentImages
      ? {
          ...suggestion.respondentImages,
          analysis: text(suggestion.respondentImages.analysis ?? ""),
        }
      : suggestion.respondentImages,
    deliveryProof: suggestion.deliveryProof
      ? {
          ...suggestion.deliveryProof,
          itemsSeen: suggestion.deliveryProof.itemsSeen
            ? text(suggestion.deliveryProof.itemsSeen)
            : suggestion.deliveryProof.itemsSeen,
          analysis: suggestion.deliveryProof.analysis
            ? text(suggestion.deliveryProof.analysis)
            : suggestion.deliveryProof.analysis,
        }
      : suggestion.deliveryProof,
    sourceAssessment: suggestion.sourceAssessment?.map((item) => ({
      ...item,
      note: text(item.note),
    })),
    detailedFindings: suggestion.detailedFindings?.map((item) => ({
      ...item,
      signal: text(item.signal),
      facts: text(item.facts),
      interpretation: text(item.interpretation),
    })),
    contradictions: suggestion.contradictions?.map((item) => ({
      ...item,
      between: text(item.between),
      detail: text(item.detail),
    })),
    timelineHighlights: suggestion.timelineHighlights?.map((item) => ({
      ...item,
      event: text(item.event),
    })),
    whatWouldChangeVerdict: suggestion.whatWouldChangeVerdict?.map((item) => ({
      ...item,
      missingData: text(item.missingData),
    })),
    imageMatch: suggestion.imageMatch?.map((item) => ({
      ...item,
      reason: text(item.reason),
      missingText: text(item.missingText),
      extraText: text(item.extraText),
      wrongItemsText: item.wrongItemsText
        ? text(item.wrongItemsText)
        : item.wrongItemsText,
    })),
  };
}

/** AI chạy nền khi khiếu nại được tạo — chờ bao lâu thì ngừng hỏi lại. */
const POLL_INTERVAL_MS = 8000;
// Auto-analysis giờ chạy 2 lượt (đọc ảnh → suy luận) nên chờ tối đa ~5 phút.
const POLL_MAX_ATTEMPTS = 40;

type LoadState = "loading" | "ready" | "error";

/**
 * Khối trợ lý AI của một vụ việc.
 *
 * Luồng mới (admin chỉ đọc & duyệt): khi khiếu nại được tạo, backend tự cho AI
 * phân tích và lưu lại; panel này đọc bản đã lưu, nếu AI còn đang chạy thì tự
 * chờ (poll) — admin không phải bấm gì, chỉ bấm khi muốn phân tích lại.
 *
 * Vẫn giữ nguyên tắc human-in-the-loop: AI chỉ đề xuất, admin duyệt/bỏ qua, và
 * vẫn là người ban hành phán quyết ở các khối bên dưới.
 */
export default function CaseAiAssistant({ caseId }: { caseId: string }) {
  const [health, setHealth] = useState<AssistantHealth | null>(null);
  const [healthState, setHealthState] = useState<LoadState>("loading");
  const [record, setRecord] = useState<CaseAiAnalysisRecord | null>(null);
  const [analysisState, setAnalysisState] = useState<LoadState>("loading");
  /** AI đang phân tích nền (chưa có bản lưu) ⇒ hiển thị trạng thái chờ. */
  const [autoRunning, setAutoRunning] = useState(false);
  const [context, setContext] = useState<CaseAiContext | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [manualLoading, setManualLoading] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewNote, setReviewNote] = useState("");
  /** Kết quả sau khi duyệt: đã áp dụng phán quyết/hình phạt/thông báo gì. */
  const [outcome, setOutcome] = useState<AiDecisionOutcome | null>(null);
  const [error, setError] = useState("");
  /** Chẩn đoán lần tự phân tích gần nhất (backend giữ trong RAM). */
  const [auto, setAuto] = useState<CaseAiAutoStatus | null>(null);
  const pollRef = useRef<number | null>(null);

  const canAnalyze =
    healthState === "ready" && !!health?.enabled && !!health?.hasApiKey;

  useEffect(() => {
    let alive = true;
    resolutionApi
      .assistantHealth()
      .then((res) => {
        if (!alive) return;
        setHealth(res?.data ?? null);
        setHealthState("ready");
      })
      .catch(() => {
        if (!alive) return;
        setHealth(null);
        setHealthState("error");
      });
    return () => {
      alive = false;
    };
  }, []);

  const loadStored = useCallback(async () => {
    const res = await resolutionApi.getCaseAiAnalysis(caseId);
    // Trạng thái lần tự phân tích gần nhất: nói rõ vì sao chưa có bản phân tích.
    setAuto(res?.auto ?? null);
    return res?.data ?? null;
  }, [caseId]);

  /**
   * Đọc bản phân tích đã lưu. Chưa có ⇒ nếu AI đang bật thì chờ (poll) vì backend
   * vừa cho AI chạy nền lúc khiếu nại được tạo.
   */
  useEffect(() => {
    let alive = true;

    const stopPolling = () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };

    stopPolling();
    setRecord(null);
    setError("");
    setOutcome(null);
    setAutoRunning(false);
    setAnalysisState("loading");

    loadStored()
      .then((data) => {
        if (!alive) return;
        setRecord(data);
        setAnalysisState("ready");
        if (data || !canAnalyze || !health?.autoAnalyze) return;

        setAutoRunning(true);
        let attempts = 0;
        pollRef.current = window.setInterval(async () => {
          attempts += 1;
          try {
            const next = await loadStored();
            if (!alive) return;
            if (next) {
              setRecord(next);
              setAutoRunning(false);
              stopPolling();
            } else if (attempts >= POLL_MAX_ATTEMPTS) {
              setAutoRunning(false);
              stopPolling();
            }
          } catch {
            if (!alive) return;
            setAutoRunning(false);
            stopPolling();
          }
        }, POLL_INTERVAL_MS);
      })
      .catch((e: any) => {
        if (!alive) return;
        setAnalysisState("error");
        setError(friendlyError(e?.message, "Không đọc được bản phân tích AI"));
      });

    return () => {
      alive = false;
      stopPolling();
    };
  }, [caseId, loadStored, canAnalyze, health?.autoAnalyze]);

  const runAnalysis = useCallback(async () => {
    setManualLoading(true);
    setError("");
    try {
      await resolutionApi.analyzeCase(caseId, {});
      const stored = await loadStored();
      setRecord(stored);
      setAnalysisState("ready");
      setAutoRunning(false);
    } catch (e: any) {
      setError(friendlyError(e?.message, "Không gọi được trợ lý AI"));
    } finally {
      setManualLoading(false);
    }
  }, [caseId, loadStored]);

  const submitReview = useCallback(
    async (decision: "ACCEPTED" | "REJECTED") => {
      setReviewing(true);
      setError("");
      setOutcome(null);
      try {
        const res = await resolutionApi.reviewCaseAiAnalysis(caseId, {
          decision,
          note: reviewNote.trim() || undefined,
        });
        const result = res?.data ?? null;
        if (result?.analysis) setRecord(result.analysis);
        if (result?.outcome) setOutcome(result.outcome);
        setReviewNote("");
      } catch (e: any) {
        setError(friendlyError(e?.message, "Không lưu được quyết định duyệt"));
      } finally {
        setReviewing(false);
      }
    },
    [caseId, reviewNote],
  );

  const loadContext = useCallback(async () => {
    if (context) {
      setContext(null);
      return;
    }
    setContextLoading(true);
    setError("");
    try {
      const res = await resolutionApi.getCaseAiContext(caseId);
      setContext(res?.data ?? null);
    } catch (e: any) {
      setError(friendlyError(e?.message, "Không tải được dữ liệu ngữ cảnh"));
    } finally {
      setContextLoading(false);
    }
  }, [caseId, context]);

  /**
   * Nạp ngữ cảnh AI nhận đúng MỘT lần, chỉ khi admin cần xem ảnh gốc.
   *
   * Không gọi sẵn khi mở panel: endpoint này dựng lại toàn bộ ngữ cảnh (đọc ảnh,
   * đếm token) — không tốn token model nhưng vẫn là một request nặng, và phần
   * lớn lượt xem chỉ cần đọc kết luận.
   */
  const ensureContext = useCallback(async () => {
    if (context || contextLoading) return;
    setContextLoading(true);
    try {
      const res = await resolutionApi.getCaseAiContext(caseId);
      setContext(res?.data ?? null);
    } catch {
      // Im lặng: khối ảnh vẫn hiển thị được số đếm ảnh từ bản phân tích.
    } finally {
      setContextLoading(false);
    }
  }, [caseId, context, contextLoading]);

  return (
    <div className="border border-indigo-100 bg-indigo-50/40 rounded-xl p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-indigo-700 uppercase">
            🤖 Trợ lý AI điều tra
          </p>
          <p className="text-[11px] text-gray-500">
            AI đọc hồ sơ &amp; đề xuất — admin xem qua rồi duyệt.
            {health?.multiAgent
              ? ` · AI kiểm tra chéo tối đa ${health.agentRounds ?? 2} vòng`
              : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={loadContext}
            disabled={contextLoading}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50"
          >
            {contextLoading
              ? "Đang tải..."
              : context
                ? "Ẩn dữ liệu AI đã đọc"
                : "Xem dữ liệu AI đã đọc"}
          </button>
          <button
            onClick={runAnalysis}
            disabled={manualLoading || !canAnalyze}
            title={
              canAnalyze
                ? "Chạy lại phân tích cho vụ việc này"
                : "Trợ lý AI chưa được bật cho hệ thống này — liên hệ quản trị hệ thống."
            }
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {manualLoading ? "⏳ Đang phân tích..." : "↻ Phân tích lại"}
          </button>
        </div>
      </div>

      {healthState === "loading" && (
        <p className="text-[11px] text-gray-500">Đang kiểm tra trợ lý AI...</p>
      )}

      {healthState === "error" && (
        <p className="text-[11px] text-gray-600 bg-gray-50 border border-gray-100 rounded-lg px-2 py-1">
          Chưa kết nối được với trợ lý AI — vui lòng tải lại trang. Nếu vẫn
          không được, báo quản trị hệ thống.
        </p>
      )}

      {healthState === "ready" && !health?.enabled && (
        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1">
          Trợ lý AI đang tắt cho hệ thống này. Liên hệ quản trị hệ thống nếu cần
          bật để phân tích vụ việc.
        </p>
      )}

      {healthState === "ready" && health?.enabled && !health?.hasApiKey && (
        <p className="text-[11px] text-red-700 bg-red-50 border border-red-100 rounded-lg px-2 py-1">
          Trợ lý AI chưa được cấu hình để phân tích. Liên hệ quản trị hệ thống
          để bổ sung — trong lúc chờ, vụ việc vẫn xử lý thủ công bình thường.
        </p>
      )}

      {healthState === "ready" &&
        health?.enabled &&
        health?.multiAgent === false &&
        health?.textFallbackReason === "MISSING_DEEPSEEK_API_KEY" && (
          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1">
            Trợ lý AI đang chạy ở chế độ cơ bản: mỗi vụ việc chỉ phân tích một
            lượt, chưa có bước kiểm tra chéo. Liên hệ quản trị hệ thống nếu cần
            bật chế độ đầy đủ.
          </p>
        )}

      {error && (
        <p className="text-[11px] text-red-600 bg-red-50 border border-red-100 rounded-lg px-2 py-1">
          ⚠️ {error}
        </p>
      )}

      {outcome && (
        <div
          className={`text-[11px] rounded-lg border px-2 py-1 ${
            outcome.applied
              ? "text-green-700 bg-green-50 border-green-100"
              : "text-gray-600 bg-gray-50 border-gray-100"
          }`}
        >
          {outcome.applied ? "✅ " : "ℹ️ "}
          {outcome.summary}
          {outcome.caseStatus
            ? ` · Trạng thái vụ việc: ${
                CASE_STATUS_LABEL[outcome.caseStatus] ?? outcome.caseStatus
              }`
            : ""}
          {outcome.evidenceRequestedFrom.length > 0
            ? ` · Đã yêu cầu bổ sung: ${outcome.evidenceRequestedFrom
                .map((p) =>
                  p === "REPORTER" ? "khách hàng" : "tài xế/nhà hàng",
                )
                .join(", ")}`
            : ""}
        </div>
      )}

      {context && <ContextViewer context={context} />}

      {analysisState === "loading" && !record && (
        <p className="text-[11px] text-gray-500">Đang đọc kết quả AI...</p>
      )}

      {autoRunning && !record && (
        <div className="bg-white rounded-xl border border-indigo-100 p-3 space-y-2">
          <div className="h-2 w-1/3 bg-gray-100 rounded animate-pulse" />
          <div className="h-2 w-4/5 bg-gray-100 rounded animate-pulse" />
          <p className="text-[11px] text-indigo-700">
            AI đang tự phân tích vụ việc này (chạy nền từ lúc khiếu nại được
            tạo): đọc ảnh bằng chứng trước, rồi đối chiếu với món đã đặt. Panel
            tự cập nhật khi xong — thường 1–2 phút.
          </p>
        </div>
      )}

      {!autoRunning && analysisState === "ready" && !record && (
        <div className="text-[11px] text-gray-600 bg-white border border-gray-100 rounded-lg px-2 py-1 space-y-1">
          <p>
            Chưa có bản phân tích nào cho vụ việc này.
            {auto?.status === "RUNNING"
              ? " AI đang phân tích (chạy nền) — chờ thêm rồi tải lại."
              : auto?.status === "FAILED"
                ? " Lượt tự phân tích gần nhất không thành công — bấm “↻ Phân tích lại” để thử lại."
                : health?.autoAnalyze
                  ? canAnalyze
                    ? " AI sẽ tự phân tích khi có khiếu nại mới, hoặc bấm “↻ Phân tích lại”."
                    : " Trợ lý AI chưa được bật cho hệ thống này."
                  : " Hệ thống đang tắt tự phân tích — bấm “↻ Phân tích lại” khi cần."}
          </p>
          {auto?.attemptedAt &&
            (auto.status === "FAILED" || auto.status === "SKIPPED") && (
              <p className="text-[10px] text-gray-500">
                Lần thử gần nhất: {formatDateTime(auto.attemptedAt)}
              </p>
            )}
        </div>
      )}

      {record && (
        <>
          {record.stale && (
            <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1">
              ⏳ Vụ việc có <b>cập nhật mới sau bản phân tích này</b> (phản
              hồi/bằng chứng bổ sung của một bên) — bấm <b>“↻ Phân tích lại”</b>{" "}
              để AI đọc phần mới.
            </p>
          )}
          <AnalysisCard
            record={record}
            context={context}
            contextLoading={contextLoading}
            reviewing={reviewing}
            reviewNote={reviewNote}
            onReviewNoteChange={setReviewNote}
            onApprove={() => submitReview("ACCEPTED")}
            onReject={() => submitReview("REJECTED")}
            onRetry={runAnalysis}
            onNeedContext={ensureContext}
            traceAvailable={!!health?.multiAgent}
          />
        </>
      )}
    </div>
  );
}

/**
 * Thẻ kết quả AI — bám đúng mẫu phản hồi ngắn mà admin cần đọc:
 * kết quả + độ tự tin → tóm tắt nhanh → phát hiện chính → thiếu bằng chứng →
 * rủi ro → yêu cầu bổ sung (khách/tài xế) → ghi chú phán quyết → duyệt/bỏ qua.
 */
function AnalysisCard({
  record,
  context,
  contextLoading,
  reviewing,
  reviewNote,
  onReviewNoteChange,
  onApprove,
  onReject,
  onRetry,
  onNeedContext,
  traceAvailable,
}: {
  record: CaseAiAnalysisRecord;
  context?: CaseAiContext | null;
  contextLoading?: boolean;
  reviewing: boolean;
  reviewNote: string;
  onReviewNoteChange: (value: string) => void;
  onApprove: () => void;
  onReject: () => void;
  /** Bấm "Phân tích lại" ngay trong cảnh báo (ảnh quá tải / model lỗi). */
  onRetry?: () => void;
  /** Nạp ngữ cảnh AI nhận khi admin muốn xem ảnh gốc (không tốn token). */
  onNeedContext?: () => void;
  /** Tầng đa tác nhân đang bật ⇒ hiện khối vết (kể cả khi payload chưa có transcript). */
  traceAvailable?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [copiedQuestion, setCopiedQuestion] = useState<string | null>(null);
  /** Ảnh đang xem lớn — không cần thư viện lightbox cho một panel nội bộ. */
  const [zoom, setZoom] = useState<{ url: string; label: string } | null>(null);
  const suggestion: CaseAiSuggestion = humanizeSuggestion(record.suggestion);
  const review = record.review;
  const confidence = Math.round((Number(suggestion.confidence) || 0) * 100);
  const lowConfidence =
    suggestion.suggestedVerdict === "INCONCLUSIVE" || confidence < 50;
  /**
   * Bản phân tích cũ (tạo trước khi có mục ảnh) không có dữ liệu ảnh ⇒ phải nói
   * rõ là "không có dữ liệu", không được hiển thị nhầm thành "không có ảnh".
   */
  const hasImageData =
    !!suggestion.reporterImages && !!suggestion.respondentImages;
  /** Bản cũ gộp chung ảnh hai bên (trước khi tách theo bên). */
  const legacyImageAnalysis: string = (suggestion as any).imageAnalysis ?? "";
  /**
   * Vì sao ảnh giao hàng **có trên hệ thống** nhưng không được gửi cho model
   * (404, quá dung lượng, content-type không phải ảnh…).
   *
   * Trước đây panel chỉ nói "Ảnh có nhưng chưa gửi được cho AI" mà không nêu
   * lý do, admin không biết ảnh hỏng hay do giới hạn gửi model. Lý do lấy từ
   * `context.imageSkipReasons` do backend ghi lại khi tải ảnh.
   */
  const proofPhotoUrl = suggestion.deliveryProof?.photoUrl ?? "";
  const proofSkipReason =
    !suggestion.deliveryProof?.analyzed && proofPhotoUrl
      ? (context?.imageSkipReasons?.find((item) => item.url === proofPhotoUrl)
          ?.reason ?? "")
      : "";
  /**
   * Các bước AI đã thực hiện: payload bản phân tích đã có sẵn; chỉ khi bản ghi
   * cũ/không có thì mới hỏi `GET /assistant/cases/:id/agent-steps` (lười — lúc
   * admin mở khối, không gọi khi mở panel).
   */
  const [stepsView, setStepsView] = useState<CaseAiAgentStepsView | null>(null);
  const [stepsLoading, setStepsLoading] = useState(false);
  const [stepsError, setStepsError] = useState("");
  const transcript = suggestion.agentTranscript ?? null;
  const loadAgentSteps = useCallback(async () => {
    if (transcript || stepsView || stepsLoading) return;
    setStepsLoading(true);
    setStepsError("");
    try {
      const res = await resolutionApi.getCaseAiAgentSteps(record.caseId);
      setStepsView(res?.data ?? null);
    } catch (e: any) {
      setStepsError(friendlyError(e?.message, "Không tải được các bước xử lý"));
    } finally {
      setStepsLoading(false);
    }
  }, [transcript, stepsView, stepsLoading, record.caseId]);

  const copyNote = useCallback(async () => {
    const text = suggestion.suggestedResolutionNote ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }, [suggestion.suggestedResolutionNote]);

  /**
   * URL ảnh gốc của hai bên: bản phân tích **không** mang URL ảnh khách/quán,
   * chỉ có số đếm. URL thật nằm trong ngữ cảnh AI nhận (`case.evidence` /
   * `case.respondentEvidence`) — nên chỉ hiện thumbnail khi admin đã nạp ngữ cảnh.
   */
  const reporterPhotoUrls = (context?.case?.evidence ?? []).filter((url) =>
    /^https?:\/\//i.test(url),
  );
  const respondentPhotoUrls = (context?.case?.respondentEvidence ?? []).filter(
    (url) => /^https?:\/\//i.test(url),
  );

  const copyQuestion = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedQuestion(text);
      window.setTimeout(() => setCopiedQuestion(null), 2000);
    } catch {
      setCopiedQuestion(null);
    }
  }, []);

  /**
   * Gom MỌI cảnh báo về một khối đặt **trước** phần duyệt.
   *
   * Mỗi cảnh báo là MỘT câu vắn tắt bằng ngôn ngữ nghiệp vụ: nhật ký chẩn đoán
   * của AI (`warnings`) rút gọn qua `shortWarning`, cảnh báo trùng nội dung chỉ
   * hiện một lần, phần chi tiết kỹ thuật vẫn nằm trong log hệ thống. Người duyệt
   * chỉ cần biết "có gì đáng lưu ý" trước khi bấm duyệt.
   */
  const alerts: {
    key: string;
    tone: string;
    text: string;
    retry?: boolean;
  }[] = [];
  const shownAlerts = new Set<string>();
  const pushAlert = (alert: {
    key: string;
    tone: string;
    text: string;
    retry?: boolean;
  }) => {
    const text = alert.text.trim();
    if (!text || shownAlerts.has(text)) return;
    shownAlerts.add(text);
    alerts.push({ ...alert, text, key: `${alert.key}-${alerts.length}` });
  };

  const diagnostics = suggestion.imageDiagnostics;
  /** Khối chẩn đoán ảnh đã báo lỗi ⇒ các cảnh báo ảnh khác nói lại chỉ gây trùng. */
  const imageFailed =
    diagnostics &&
    diagnostics.status !== "OK" &&
    diagnostics.status !== "NO_IMAGES";

  if (diagnostics && imageFailed) {
    pushAlert({
      key: "image-read",
      tone:
        IMAGE_READ_TONE[diagnostics.status] ??
        "bg-amber-50 border-amber-200 text-amber-800",
      text: [
        IMAGE_READ_TITLE[diagnostics.status] ?? "Chưa đọc được ảnh bằng chứng",
        diagnostics.attached > 0
          ? `Đã gửi ${diagnostics.attached} ảnh, AI xem được ${diagnostics.analyzed} ảnh.`
          : "",
        IMAGE_READ_HINT[diagnostics.status] ?? "",
      ]
        .filter(Boolean)
        .join(" "),
      retry:
        diagnostics.status === "VISION_OVERLOADED" ||
        diagnostics.status === "VISION_ERROR",
    });
  }

  if (lowConfidence) {
    pushAlert({
      key: "confidence",
      tone: "bg-amber-50 border-amber-200 text-amber-800",
      text:
        suggestion.suggestedVerdict === "INCONCLUSIVE"
          ? "AI chưa đủ căn cứ để kết luận — nên bổ sung bằng chứng bên dưới trước khi phán quyết."
          : "AI đã kết luận nhưng độ tự tin thấp — nên đối chiếu ảnh và dữ liệu hệ thống trước khi duyệt.",
    });
  }

  if (!hasImageData) {
    pushAlert({
      key: "legacy",
      tone: "bg-gray-50 border-gray-200 text-gray-600",
      text: legacyImageAnalysis
        ? `Bản phân tích này gộp chung ảnh hai bên (bản cũ): ${legacyImageAnalysis} — bấm “↻ Phân tích lại” để tách riêng từng bên.`
        : "Bản phân tích này được tạo trước khi có mục phân tích ảnh nên không có dữ liệu ảnh — bấm “↻ Phân tích lại”.",
    });
  }

  // Ảnh giao hàng chưa gửi được cho AI: chỉ báo khi chẩn đoán ảnh không nói thay.
  if (!imageFailed && proofPhotoUrl && !suggestion.deliveryProof?.analyzed) {
    pushAlert({
      key: "proof",
      tone: "bg-amber-50 border-amber-200 text-amber-800",
      text: `Ảnh giao hàng có trên hệ thống nhưng chưa gửi được cho AI${
        proofSkipReason ? ` (${friendlySkipReason(proofSkipReason)})` : ""
      }.`,
    });
  }

  if (
    !imageFailed &&
    hasImageData &&
    suggestion.reporterImages.attached > 0 &&
    suggestion.reporterImages.analyzed === 0
  ) {
    pushAlert({
      key: "reporter-images",
      tone: "bg-amber-50 border-amber-200 text-amber-800",
      text: `Khách gửi ${suggestion.reporterImages.attached} ảnh nhưng AI chưa xem được ảnh nào.`,
    });
  }

  if (
    !imageFailed &&
    context?.imagesAvailable &&
    (context.imagesAvailable.reporter ?? 0) === 0
  ) {
    pushAlert({
      key: "no-evidence",
      tone: "bg-amber-50 border-amber-200 text-amber-800",
      text: "Bên khiếu nại không có ảnh bằng chứng nào trong vụ việc.",
    });
  }

  if (suggestion.evidenceWeight?.reporterSelfContradiction) {
    pushAlert({
      key: "self-contradiction",
      tone: "bg-red-50 border-red-200 text-red-700",
      text: "Ảnh của bên khiếu nại mâu thuẫn với lời khai của chính họ.",
    });
  }

  for (const warning of suggestion.warnings ?? []) {
    const text = shortWarning(warning);
    if (!text) continue;
    // Chẩn đoán ảnh đã nói "không tải được ảnh" rồi ⇒ không nhắc lại lần nữa.
    if (imageFailed && text === IMAGE_DOWNLOAD_WARNING) continue;
    pushAlert({
      key: "warning",
      tone: "bg-amber-50 border-amber-200 text-amber-800",
      text,
    });
  }

  if ((suggestion.sourcesMissing ?? []).length > 0) {
    const missing = suggestion.sourcesMissing;
    pushAlert({
      key: "sources-missing",
      tone: "bg-gray-50 border-gray-200 text-gray-600",
      text: `Thiếu ${missing.length} nguồn dữ liệu: ${missing
        .slice(0, 3)
        .map(sourceNameOnly)
        .join(", ")}${missing.length > 3 ? ", …" : ""}`,
    });
  }

  return (
    <div className="bg-white rounded-xl border border-indigo-100 p-3 space-y-3">
      {/* ❶ KẾT LUẬN — gộp 4 ô rời thành một khối: đọc một chỗ là biết AI kết
          luận gì, bên nào có lỗi, mức độ nào, vì sao (trước đây là 4 ô ngang
          hàng nhau nên không có trọng tâm). */}
      <Section step={1} icon="⚖️" title="Kết luận của AI">
        <div
          className={`rounded-xl px-3 py-2 ${
            VERDICT_TONE[suggestion.suggestedVerdict] ||
            "bg-gray-100 text-gray-600"
          }`}
        >
          <p className="text-[15px] font-bold leading-snug">
            {VERDICT_LABEL[suggestion.suggestedVerdict] ||
              suggestion.suggestedVerdict}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Chip tone="bg-white/70 text-gray-700">
              Bên có lỗi:{" "}
              <b>
                {FAULT_LABEL[suggestion.suggestedFaultParty] ||
                  "Không xác định"}
              </b>
            </Chip>
            <Chip
              tone={
                SEVERITY_BADGE[suggestion.suggestedSeverity] ||
                "bg-gray-100 text-gray-600"
              }
            >
              Mức độ:{" "}
              <b>
                {SEVERITY_LABEL[suggestion.suggestedSeverity] ||
                  suggestion.suggestedSeverity}
              </b>
            </Chip>
            <Chip tone="bg-white/70 text-gray-700">
              AI tự tin <b>{confidence}%</b> · {confidenceLevel(confidence)}
            </Chip>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/70">
            <div
              className={`h-1.5 rounded-full ${
                confidence >= 70
                  ? "bg-green-500"
                  : confidence >= 40
                    ? "bg-amber-500"
                    : "bg-red-500"
              }`}
              style={{ width: `${Math.min(100, Math.max(0, confidence))}%` }}
            />
          </div>
          <p className="mt-1 text-[10.5px] leading-snug text-gray-600">
            Cách đọc: <b>≥ 70%</b> là đủ chắc để đề xuất xử phạt · <b>40–69%</b>{" "}
            nên đối chiếu ảnh/dữ liệu trước khi duyệt · <b>&lt; 40%</b> chỉ nên
            coi là gợi ý.
          </p>
          {suggestion.summary && (
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-gray-700">
              <span className="font-semibold">Vì sao AI kết luận vậy:</span>{" "}
              {suggestion.summary}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-gray-500">
          <Chip tone="bg-gray-50 text-gray-500">
            {record.source === "AUTO"
              ? "AI tự phân tích"
              : "Admin bấm phân tích"}
          </Chip>
          <span>Phân tích lúc {formatDateTime(record.createdAt)}</span>
          {suggestion.imagesAnalyzed > 0 && (
            <span>· đã đọc {suggestion.imagesAnalyzed} ảnh</span>
          )}
        </div>
      </Section>

      {/* ⚠️ CẢNH BÁO — một khối duy nhất, đặt ngay dưới kết luận và TRƯỚC phần
          duyệt: admin không thể bấm duyệt mà không thấy lý do nên chậm lại. */}
      {alerts.length > 0 && (
        <Section icon="⚠️" title="Cần biết trước khi duyệt">
          <div className="space-y-1">
            {alerts.map((alert) => (
              <p
                key={alert.key}
                className={`rounded-lg border px-2 py-1 text-[11.5px] leading-relaxed ${alert.tone}`}
              >
                {alert.text}
              </p>
            ))}
            {alerts.some((alert) => alert.retry) && onRetry && (
              <button
                onClick={onRetry}
                className="text-[11px] font-semibold text-indigo-600 hover:underline"
              >
                ↻ Phân tích lại ngay
              </button>
            )}
          </div>
        </Section>
      )}

      {/* (Độ mạnh bằng chứng chuyển xuống ❸ Đối chiếu hai bên; tóm tắt chuyển
          lên ❶ Kết luận — trước đây hai khối này nằm giữa panel nên admin đọc
          "kết luận" rồi bị ngắt mạch trước khi tới phần ảnh.) */}

      {/* ❷ ẢNH AI ĐÃ ĐỌC — gộp ảnh giao hàng + ảnh hai bên thành MỘT khối, mỗi
          bên một hàng, ảnh bấm được để xem lớn. */}
      {(hasImageData || !!suggestion.deliveryProof?.photoUrl) && (
        <Section
          step={2}
          icon="📷"
          title="Ảnh AI đã đọc"
          hint={
            suggestion.imagesAnalyzed > 0
              ? `AI đã đọc ${suggestion.imagesAnalyzed} ảnh`
              : undefined
          }
        >
          <div className="space-y-1.5">
            {suggestion.deliveryProof?.photoUrl && (
              <div className="rounded-lg border border-blue-100 bg-blue-50/60 px-2 py-1">
                <div className="flex items-start gap-2">
                  <EvidenceThumb
                    url={suggestion.deliveryProof.photoUrl}
                    label="Ảnh giao hàng của tài xế"
                    onZoom={() =>
                      setZoom({
                        url: suggestion.deliveryProof.photoUrl as string,
                        label:
                          "Ảnh giao hàng của tài xế (chụp ngay trước khi bấm giao thành công)",
                      })
                    }
                  />
                  <div className="min-w-0 flex-1 space-y-0.5 text-[11.5px] leading-relaxed text-gray-700">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">
                        Tài xế · ảnh giao hàng
                      </span>
                      <Chip
                        tone={
                          suggestion.deliveryProof.analyzed
                            ? "bg-green-100 text-green-700"
                            : "bg-amber-100 text-amber-700"
                        }
                      >
                        {suggestion.deliveryProof.analyzed
                          ? "AI đã đọc ảnh"
                          : "AI chưa đọc ảnh này"}
                      </Chip>
                      {suggestion.deliveryProof.analyzed &&
                        suggestion.deliveryProof.matchesOrder && (
                          <Chip
                            tone={
                              suggestion.deliveryProof.matchesOrder === "MATCH"
                                ? "bg-green-100 text-green-700"
                                : suggestion.deliveryProof.matchesOrder ===
                                    "MISMATCH"
                                  ? "bg-red-100 text-red-700"
                                  : "bg-gray-100 text-gray-600"
                            }
                          >
                            {suggestion.deliveryProof.matchesOrder === "MATCH"
                              ? "ảnh khớp món đã đặt"
                              : suggestion.deliveryProof.matchesOrder ===
                                  "MISMATCH"
                                ? "ảnh KHÔNG khớp món đã đặt"
                                : "chưa xác định khớp món"}
                          </Chip>
                        )}
                    </div>
                    {suggestion.deliveryProof.itemsSeen && (
                      <p>
                        <b>Nhìn thấy:</b> {suggestion.deliveryProof.itemsSeen}
                      </p>
                    )}
                    {suggestion.deliveryProof.analysis && (
                      <p className="text-gray-600">
                        {suggestion.deliveryProof.analysis}
                      </p>
                    )}
                    {proofSkipReason && (
                      <p className="text-[10px] text-amber-700">
                        Lý do chưa gửi AI: {friendlySkipReason(proofSkipReason)}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {hasImageData && (
              <>
                <SideImageBlock
                  label="Khách hàng · ảnh khiếu nại"
                  data={suggestion.reporterImages}
                  urls={reporterPhotoUrls}
                  analyzedUrls={context?.reporterImageUrls}
                  skipReasons={context?.imageSkipReasons}
                  onZoom={(url, label) => setZoom({ url, label })}
                />
                <SideImageBlock
                  label="Bên bị khiếu nại · ảnh phản hồi"
                  data={suggestion.respondentImages}
                  urls={respondentPhotoUrls}
                  analyzedUrls={context?.respondentImageUrls}
                  skipReasons={context?.imageSkipReasons}
                  onZoom={(url, label) => setZoom({ url, label })}
                />
              </>
            )}

            {(suggestion.menuImagesAnalyzed ?? 0) > 0 && (
              <p className="text-[11px] text-gray-600">
                🍽️ Đã gửi <b>{suggestion.menuImagesAnalyzed}</b> ảnh mẫu món
                trong thực đơn để đối chiếu với ảnh khách chụp.
              </p>
            )}

            {!context && onNeedContext && (
              <button
                onClick={onNeedContext}
                disabled={contextLoading}
                className="text-[11px] font-semibold text-indigo-600 hover:underline disabled:opacity-50"
              >
                {contextLoading
                  ? "Đang tải ảnh gốc..."
                  : "🖼️ Xem ảnh gốc AI đã nhận"}
              </button>
            )}
          </div>
        </Section>
      )}

      {/* ❸ ĐỐI CHIẾU & CĂN CỨ — lời khai vs ảnh của hai bên, kèm độ mạnh bằng
          chứng (chuyển từ đầu panel xuống đây vì đây mới là phần "căn cứ"). */}
      <Section step={3} icon="⚖️" title="Đối chiếu & căn cứ kết luận">
        {suggestion.sideComparison && (
          <p className="text-[12.5px] leading-relaxed text-gray-700">
            {suggestion.sideComparison}
          </p>
        )}

        {suggestion.evidenceWeight && (
          <div className="rounded-lg border border-gray-100 bg-gray-50/70 px-2 py-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-600">
                Độ mạnh bằng chứng
              </span>
              <Chip
                tone={
                  suggestion.evidenceWeight.objective >= 50
                    ? "bg-green-100 text-green-700"
                    : "bg-amber-100 text-amber-700"
                }
              >
                {suggestion.evidenceWeight.objective >= 50
                  ? "đủ căn cứ kết luận"
                  : "chưa đủ căn cứ"}
              </Chip>
            </div>
            <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-white">
              <div
                className="bg-emerald-500"
                style={{ width: `${suggestion.evidenceWeight.images}%` }}
                title={`Ảnh ${suggestion.evidenceWeight.images}%`}
              />
              <div
                className="bg-sky-500"
                style={{ width: `${suggestion.evidenceWeight.system}%` }}
                title={`Dữ liệu hệ thống ${suggestion.evidenceWeight.system}%`}
              />
              <div
                className="bg-gray-300"
                style={{ width: `${suggestion.evidenceWeight.testimony}%` }}
                title={`Lời khai ${suggestion.evidenceWeight.testimony}%`}
              />
            </div>
            <div className="mt-1 space-y-0.5 text-[11px] text-gray-700">
              <p className="flex items-center justify-between gap-2">
                <span>
                  <span className="mr-1 inline-block h-2 w-2 rounded-full bg-emerald-500" />
                  Ảnh (ảnh giao hàng + ảnh hai bên)
                </span>
                <b>{Math.round(suggestion.evidenceWeight.images)}%</b>
              </p>
              <p className="flex items-center justify-between gap-2">
                <span>
                  <span className="mr-1 inline-block h-2 w-2 rounded-full bg-sky-500" />
                  Dữ liệu hệ thống (đơn, GPS, mốc thời gian, tiền)
                </span>
                <b>{Math.round(suggestion.evidenceWeight.system)}%</b>
              </p>
              <p className="flex items-center justify-between gap-2">
                <span>
                  <span className="mr-1 inline-block h-2 w-2 rounded-full bg-gray-300" />
                  Lời khai hai bên (không tính là bằng chứng khách quan)
                </span>
                <b>{Math.round(suggestion.evidenceWeight.testimony)}%</b>
              </p>
            </div>
            <p className="mt-1 text-[10.5px] leading-snug text-gray-500">
              Ảnh + dữ liệu hệ thống ={" "}
              <b>{Math.round(suggestion.evidenceWeight.objective)}%</b>{" "}
              {suggestion.evidenceWeight.objective >= 50
                ? "→ đủ căn cứ kết luận (ngưỡng 50%)."
                : "→ chưa đủ căn cứ (cần ≥ 50%), nên bổ sung bằng chứng trước khi duyệt."}
            </p>
          </div>
        )}

        {/* Khối ghép cặp ảnh: chỉ hiện khi backend trả `pairComparison`/`imageMatch`. */}
        <PairComparisonBlock
          pairComparison={suggestion.pairComparison}
          imageMatch={suggestion.imageMatch}
        />

        <div className="space-y-1">
          <Bullets
            title="Phát hiện chính"
            items={suggestion.keyFindings}
            tone="text-green-600"
          />
          <Bullets
            title="Thiếu bằng chứng"
            items={suggestion.evidenceGaps}
            tone="text-amber-600"
          />
          <Bullets
            title="Dấu hiệu rủi ro"
            items={suggestion.riskFlags}
            tone="text-red-600"
          />
        </div>
      </Section>

      {/* ❹ VIỆC ADMIN NÊN LÀM — hình phạt đề xuất + yêu cầu bổ sung, đặt NGAY
          TRƯỚC nút duyệt vì đây chính là thứ được áp dụng khi bấm duyệt. */}
      <Section step={4} icon="🛠️" title="Việc admin nên làm">
        {(suggestion.suggestedActions ?? []).length > 0 &&
          suggestion.suggestedActions.map((action, index) => (
            <div
              key={index}
              className="space-y-0.5 rounded-lg bg-indigo-50/60 px-2 py-1 text-[12px] leading-relaxed text-gray-700"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold">
                  {ACTION_LABEL[action.type] || action.type}
                </span>
                <span className="text-gray-400">áp dụng cho</span>
                <Chip tone="bg-white text-gray-700">
                  {TARGET_LABEL[action.targetType] || action.targetType}
                </Chip>
                {action.amount ? (
                  <Chip tone="bg-amber-100 text-amber-700">
                    {formatVnd(action.amount)}
                  </Chip>
                ) : null}
                {action.durationDays ? (
                  <Chip tone="bg-gray-100 text-gray-600">
                    {action.durationDays} ngày
                  </Chip>
                ) : null}
              </div>
              <p className="text-[11px] text-gray-500">
                Lý do: {action.reason}
              </p>
            </div>
          ))}
        {(suggestion.suggestedActions ?? []).length === 0 && (
          <p className="rounded-lg bg-gray-50 px-2 py-1 text-[11.5px] text-gray-500">
            AI chưa đề xuất hình phạt/khắc phục nào cho vụ việc này.
          </p>
        )}

        {(suggestion.followUpQuestions.length > 0 ||
          suggestion.respondentQuestions.length > 0) && (
          <div className="space-y-1.5">
            <QuestionList
              title="Yêu cầu bổ sung · Khách hàng"
              items={suggestion.followUpQuestions}
              copiedQuestion={copiedQuestion}
              onCopy={copyQuestion}
            />
            <QuestionList
              title="Yêu cầu bổ sung · Bên bị khiếu nại"
              items={suggestion.respondentQuestions}
              copiedQuestion={copiedQuestion}
              onCopy={copyQuestion}
            />
          </div>
        )}
      </Section>

      {((suggestion.detailedFindings?.length ?? 0) > 0 ||
        (suggestion.contradictions?.length ?? 0) > 0 ||
        (suggestion.whatWouldChangeVerdict?.length ?? 0) > 0 ||
        (suggestion.sourceAssessment?.length ?? 0) > 0 ||
        (suggestion.timelineHighlights?.length ?? 0) > 0) && (
        <details className="text-[12px] text-gray-600">
          <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-gray-400">
            🔎 Lý luận chi tiết của AI (nguồn &amp; mốc thời gian)
          </summary>
          <div className="mt-2 space-y-2">
            {(suggestion.detailedFindings?.length ?? 0) > 0 && (
              <div className="space-y-1">
                {suggestion.detailedFindings!.map((finding, index) => (
                  <div
                    key={`finding-${index}`}
                    className="space-y-0.5 rounded-lg border border-gray-100 bg-gray-50 px-2 py-1"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11.5px] font-semibold text-gray-700">
                        {finding.signal}
                      </span>
                      <Chip
                        tone={
                          FINDING_WEIGHT_TONE[finding.weight] ??
                          "bg-gray-100 text-gray-600"
                        }
                      >
                        {FINDING_WEIGHT_LABEL[finding.weight] ?? finding.weight}
                      </Chip>
                    </div>
                    <p>
                      <span className="text-[10px] font-semibold uppercase text-gray-400">
                        Dữ kiện:{" "}
                      </span>
                      {finding.facts}
                    </p>
                    <p className="text-gray-600">
                      <span className="text-[10px] font-semibold uppercase text-gray-400">
                        Ý nghĩa:{" "}
                      </span>
                      {finding.interpretation}
                    </p>
                    <p className="text-[10px] text-gray-400">
                      Nguồn: {SOURCE_NAME[finding.source] ?? finding.source}
                    </p>
                  </div>
                ))}
              </div>
            )}
            {(suggestion.contradictions?.length ?? 0) > 0 && (
              <div>
                <p className="text-[11px] font-semibold uppercase text-gray-400">
                  Mâu thuẫn
                </p>
                <ul className="list-disc pl-4">
                  {suggestion.contradictions!.map((item, index) => (
                    <li key={`contradiction-${index}`}>
                      <b>{item.between}</b>: {item.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {(suggestion.whatWouldChangeVerdict?.length ?? 0) > 0 && (
              <div>
                <p className="text-[11px] font-semibold uppercase text-gray-400">
                  Dữ liệu có thể lật kết luận
                </p>
                <ul className="list-disc pl-4">
                  {suggestion.whatWouldChangeVerdict!.map((item, index) => (
                    <li key={`change-${index}`}>
                      Nếu có <b>{item.missingData}</b> → có thể đổi thành:{" "}
                      <b>
                        {VERDICT_LABEL[item.couldChangeTo] ??
                          item.couldChangeTo}
                      </b>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {(suggestion.timelineHighlights?.length ?? 0) > 0 && (
              <div>
                <p className="text-[11px] font-semibold uppercase text-gray-400">
                  Mốc quan trọng
                </p>
                <ul className="list-disc pl-4">
                  {suggestion.timelineHighlights!.map((item, index) => (
                    <li key={`time-${index}`}>
                      <span className="text-gray-400">
                        {formatDateTime(item.at)}
                      </span>{" "}
                      · {SOURCE_NAME[item.source] ?? item.source} — {item.event}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {(suggestion.sourceAssessment?.length ?? 0) > 0 && (
              <div>
                <p className="text-[11px] font-semibold uppercase text-gray-400">
                  Đánh giá nguồn dữ liệu
                </p>
                <ul className="list-disc pl-4">
                  {suggestion.sourceAssessment!.map((item, index) => (
                    <li key={`source-${index}`}>
                      <b>{SOURCE_NAME[item.sourceId] ?? "Dữ liệu vụ việc"}</b>{" "}
                      <span
                        className={
                          item.status === "USED"
                            ? "text-green-600"
                            : item.status === "CONTRADICTS"
                              ? "text-amber-600"
                              : item.status === "MISSING"
                                ? "text-red-600"
                                : "text-gray-400"
                        }
                      >
                        {SOURCE_STATUS_LABEL[item.status] ?? item.status}
                      </span>
                      : {item.note}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </details>
      )}

      <details className="text-[11px] text-gray-500">
        <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-gray-400">
          🔎 Dữ liệu AI đã đối chiếu
        </summary>
        <div className="mt-1 space-y-1">
          {context?.menuItems && context.menuItems.length > 0 && (
            <div>
              <p className="font-semibold text-indigo-600">Món &amp; giá</p>
              <ul className="list-disc pl-4">
                {context.menuItems.map((item, index) => (
                  <li key={`menu-${index}`}>
                    {item.name} ×{item.orderedQuantity}: thực đơn{" "}
                    {formatVnd(item.price ?? 0)} · đơn{" "}
                    {formatVnd(item.orderUnitPrice ?? 0)}
                    {item.priceMismatch ? " · ⚠ lệch giá" : ""}
                    {item.isAvailable === false ? " · hết hàng" : ""}
                    {item.imageUrl ? " · có ảnh mẫu" : " · không có ảnh"}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {context?.imagesAvailable && (
            <p>
              <span className="font-semibold text-indigo-600">
                Ảnh trong hồ sơ:
              </span>{" "}
              giao hàng {context.imagesAvailable.deliveryProof ?? 0} · mẫu món{" "}
              {context.imagesAvailable.menuReference ?? 0} · khách gửi{" "}
              {context.imagesAvailable.reporter ?? 0} · quán gửi{" "}
              {context.imagesAvailable.respondent ?? 0} · ảnh đánh giá{" "}
              {context.imagesAvailable.review ?? 0}
              {context.imagesAttached > 0
                ? ` · AI đã xem ${context.imagesAttached} ảnh`
                : " · AI chưa xem ảnh nào"}
            </p>
          )}
          {context?.pii && context.pii.mode !== "off" && (
            <p>Thông tin cá nhân trong hồ sơ đã được che trước khi AI đọc.</p>
          )}
          <p>
            <span className="font-semibold text-green-600">Đã dùng:</span>{" "}
            {(suggestion.sourcesUsed ?? [])
              .map(humanizeSourceLine)
              .join("; ") || "—"}
          </p>
          <p>
            <span className="font-semibold text-red-500">Còn thiếu:</span>{" "}
            {(suggestion.sourcesMissing ?? [])
              .map(humanizeSourceLine)
              .join("; ") || "—"}
          </p>
        </div>
      </details>

      {/* 🧩 CÁC BƯỚC AI ĐÃ THỰC HIỆN — chỉ quan sát, nói bằng ngôn ngữ nghiệp vụ
          (không nêu tên bước kỹ thuật). Đóng mặc định để không làm loãng đường
          đọc ❶→❺. */}
      {(transcript ||
        stepsView ||
        stepsError ||
        stepsLoading ||
        traceAvailable) && (
        <details
          className="text-[11px] text-gray-500"
          onToggle={(event) => {
            if ((event.currentTarget as HTMLDetailsElement).open) {
              void loadAgentSteps();
            }
          }}
        >
          <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-gray-400">
            🧩 Các bước AI đã thực hiện (chọn dữ liệu → đọc ảnh → phân tích →
            kiểm tra chéo)
          </summary>
          <div className="mt-1">
            <AgentTraceBlock
              transcript={transcript}
              view={stepsView}
              loading={stepsLoading}
              error={stepsError}
            />
          </div>
        </details>
      )}

      {/* ❺ GHI CHÚ & DUYỆT — nằm CUỐI panel: nút duyệt là bước cuối của đường đọc
          ❶→❺, và thanh duyệt dính đáy drawer nên admin cuộn tới đâu vẫn bấm được. */}
      <Section step={5} icon="✅" title="Ghi chú & duyệt">
        {suggestion.suggestedResolutionNote && (
          <div>
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                Ghi chú phán quyết đề xuất
              </p>
              <button
                onClick={copyNote}
                className="text-[11px] text-indigo-600 hover:underline"
              >
                {copied ? "Đã sao chép ✓" : "Sao chép"}
              </button>
            </div>
            <p className="text-[12.5px] leading-relaxed text-gray-700">
              {suggestion.suggestedResolutionNote}
            </p>
          </div>
        )}
      </Section>

      {/* Admin duyệt / bỏ qua: ghi vết ai đã xem gợi ý, lúc nào. */}
      <div className="sticky bottom-0 z-10 -mx-3 space-y-2 border-t border-indigo-100 bg-white/95 px-3 py-2 backdrop-blur">
        {review ? (
          <p className="rounded-lg border border-gray-100 bg-gray-50 px-2 py-1 text-[11.5px] text-gray-600">
            {review.decision === "ACCEPTED" ? "✅ Đã duyệt" : "✖️ Đã bỏ qua"}{" "}
            bởi <b>{review.by}</b> lúc {formatDateTime(review.at)}
            {review.note ? ` — “${review.note}”` : ""}
          </p>
        ) : (
          <>
            <input
              value={reviewNote}
              onChange={(e) => onReviewNoteChange(e.target.value)}
              placeholder="Ghi chú khi duyệt (không bắt buộc)"
              className="w-full rounded-lg border border-gray-200 px-2 py-1 text-[11.5px]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={onApprove}
                disabled={reviewing}
                className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50"
              >
                {reviewing ? "Đang lưu..." : "✅ Duyệt & áp dụng"}
              </button>
              <button
                onClick={onReject}
                disabled={reviewing}
                className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              >
                ✖️ Bỏ qua
              </button>
              <span className="text-[11px] leading-snug text-gray-500">
                Duyệt = áp dụng <b>phán quyết + hình phạt</b> của AI vào vụ việc
                và thông báo cho các bên (bên thiếu bằng chứng sẽ được yêu cầu
                bổ sung).
              </span>
            </div>
          </>
        )}
      </div>

      {/* Xem ảnh lớn: render cuối card nhưng dùng `fixed` nên không chiếm chỗ. */}
      {zoom && <Lightbox item={zoom} onClose={() => setZoom(null)} />}
    </div>
  );
}

/**
 * Một khối trong đường đọc ❶→❺ của panel.
 *
 * Panel trước đây là ~15 khối ngang hàng nhau (cùng cỡ tiêu đề, cùng khoảng cách)
 * nên admin không biết đọc đâu trước. Giờ mỗi khối có số thứ tự, tiêu đề 11px
 * in hoa và nội dung 11.5–12.5px — mắt đi theo đúng một đường.
 */
function Section({
  step,
  icon,
  title,
  hint,
  children,
}: {
  /** Số thứ tự hiển thị; bỏ trống cho khối không nằm trong dãy ❶→❺ (cảnh báo). */
  step?: number;
  icon: string;
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-1.5">
      <div className="flex items-baseline gap-1.5">
        {step !== undefined && (
          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-[10px] font-bold text-white">
            {step}
          </span>
        )}
        <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
          {icon} {title}
        </p>
        {hint && <span className="text-[10px] text-gray-400">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

/** Nhãn trạng thái dùng chung — một cỡ chữ, một bo góc cho cả panel. */
function Chip({ tone, children }: { tone: string; children: ReactNode }) {
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone}`}
    >
      {children}
    </span>
  );
}

/**
 * Ảnh bằng chứng bấm được để xem lớn.
 *
 * Trước đây panel chỉ hiện ảnh giao hàng (16px vuông, không bấm được) và **không**
 * hiện ảnh khách/quán — admin phải mở tab khác để tự đối chiếu.
 */
function EvidenceThumb({
  url,
  label,
  note,
  onZoom,
}: {
  url: string;
  label: string;
  /** Nhãn nhỏ phủ đáy ảnh: "đã đọc" / "bỏ qua" ... */
  note?: string;
  onZoom?: () => void;
}) {
  const shell =
    "relative block h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-gray-200";
  const content = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={label} className="h-24 w-24 object-cover" />
      {note && (
        <span className="absolute inset-x-0 bottom-0 bg-black/60 text-center text-[10px] leading-tight text-white">
          {note}
        </span>
      )}
    </>
  );

  if (!onZoom) return <span className={shell}>{content}</span>;

  return (
    <button
      type="button"
      onClick={onZoom}
      title={`Bấm để xem lớn: ${label}`}
      className={`${shell} focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400`}
    >
      {content}
    </button>
  );
}

/**
 * Xem ảnh lớn: Esc hoặc bấm nền để đóng.
 *
 * Dùng `role="dialog"` + `aria-modal` vì panel nằm trong drawer — trình đọc màn
 * hình cần biết tiêu điểm đã chuyển sang ảnh.
 */
function Lightbox({
  item,
  onClose,
}: {
  item: { url: string; label: string };
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.label}
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-2 bg-black/80 p-4"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={item.url}
        alt={item.label}
        className="max-h-[88vh] max-w-[92vw] rounded-lg object-contain"
      />
      <p className="max-w-full break-all text-center text-[11px] text-white/85">
        {item.label}
      </p>
      <p className="text-[10px] text-white/60">
        Bấm ra ngoài hoặc nhấn Esc để đóng
      </p>
    </div>
  );
}

/** Khối ảnh bằng chứng của MỘT bên: nhãn, badge, số ảnh, thumbnail, nhận xét. */
function SideImageBlock({
  label,
  data,
  urls,
  analyzedUrls,
  skipReasons,
  onZoom,
}: {
  label: string;
  data: AiSideImageAnalysis;
  /**
   * URL ảnh gốc của bên này (lấy từ ngữ cảnh AI nhận). Rỗng ⇒ chỉ hiện số đếm —
   * bản phân tích không mang URL nên phải chờ admin nạp ngữ cảnh.
   */
  urls?: string[];
  /** URL thực sự đã gửi cho model ⇒ gắn nhãn "đã đọc" trên thumbnail. */
  analyzedUrls?: string[];
  /** Ảnh có nhưng bị bỏ qua khi gửi model (quá dung lượng / tải lỗi...). */
  skipReasons?: { url: string; reason: string }[];
  onZoom?: (url: string, label: string) => void;
}) {
  const tone = IMAGE_SUPPORT_TONE[data.support] ?? "bg-gray-50 text-gray-600";
  const photos = (urls ?? []).slice(0, 8);

  return (
    <div className="rounded-lg border border-gray-100 bg-white px-2 py-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11.5px] font-semibold text-gray-700">
          {label}
        </span>
        <Chip tone={tone}>
          {IMAGE_SUPPORT_LABEL[data.support] ?? data.support}
        </Chip>
        <span className="text-[10px] text-gray-500">
          {data.analyzed > 0
            ? `AI đã đọc ${data.analyzed}/${data.attached} ảnh`
            : data.attached > 0
              ? `đã gửi ${data.attached} ảnh nhưng AI chưa đọc được ảnh nào`
              : "không có ảnh"}
        </span>
      </div>

      {photos.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {photos.map((url, index) => {
            const analyzed = (analyzedUrls ?? []).includes(url);
            const skip = skipReasons?.find((item) => item.url === url)?.reason;
            const photoLabel = `${label} — ảnh ${index + 1}${
              skip ? ` (bỏ qua: ${skip})` : ""
            }`;
            return (
              <EvidenceThumb
                key={`${label}-${index}`}
                url={url}
                label={photoLabel}
                note={analyzed ? "đã đọc" : skip ? "bỏ qua" : undefined}
                onZoom={onZoom ? () => onZoom(url, photoLabel) : undefined}
              />
            );
          })}
        </div>
      )}

      <p className="mt-0.5 text-[11.5px] leading-relaxed text-gray-700">
        {data.analysis || "AI chưa nêu nhận xét cho phần ảnh này."}
      </p>
      {photos.length > 0 && !analyzedUrls && (
        <p className="text-[10px] text-gray-500">
          Bấm “🖼️ Xem ảnh gốc AI đã nhận” ở trên để biết ảnh nào AI đã xem.
        </p>
      )}
    </div>
  );
}

/**
 * Câu hỏi cần gửi cho MỘT bên, kèm nút sao chép từng câu.
 *
 * Admin thường copy từng câu sang Zalo/hộp thư để hỏi khách, nên sao chép một
 * phát cả khối là không dùng được.
 */
function QuestionList({
  title,
  items,
  copiedQuestion,
  onCopy,
}: {
  title: string;
  items: string[];
  copiedQuestion: string | null;
  onCopy: (text: string) => void;
}) {
  if (items.length === 0) return null;

  return (
    <div className="rounded-lg border border-gray-100 bg-gray-50/70 px-2 py-1">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        {title}
      </p>
      <ol className="list-decimal space-y-0.5 pl-4 text-[11.5px] leading-relaxed text-gray-700">
        {items.map((item, index) => (
          <li key={`${title}-${index}`}>
            {item}
            <button
              onClick={() => onCopy(item)}
              className="ml-1 text-[10px] font-semibold text-indigo-600 hover:underline"
            >
              {copiedQuestion === item ? "đã chép ✓" : "chép"}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * 🔗 GHÉP CẶP ẢNH [thực đơn] ↔ [khách chụp] — do **code** tổng hợp, không phải
 * model tự phán, nên admin đọc thẳng "thiếu món nào, mấy phần".
 *
 * Tự ẩn khi backend chưa trả `pairComparison`/`imageMatch` (hiện bước merge của
 * assistant-service lọc mất hai trường này) — bật lại ở backend là panel hiện
 * ngay, không phải sửa UI.
 */
function PairComparisonBlock({
  pairComparison,
  imageMatch,
}: {
  pairComparison?: CaseAiSuggestion["pairComparison"];
  imageMatch?: CaseAiSuggestion["imageMatch"];
}) {
  const matches = imageMatch ?? [];
  if (!pairComparison && matches.length === 0) return null;

  const pairs = pairComparison?.pairs ?? 0;
  const readable = pairComparison?.readable ?? 0;
  const wrongItems = pairComparison?.wrongItems ?? [];
  const missingPairs = pairComparison?.missingPairs ?? [];
  const details = pairComparison?.details ?? [];

  return (
    <details className="rounded-lg border border-indigo-100 bg-indigo-50/40 px-2 py-1 text-[11.5px] leading-relaxed text-gray-700">
      <summary className="cursor-pointer font-semibold text-indigo-700">
        🖼️ So sánh ảnh món chuẩn với ảnh khách chụp
        {pairComparison ? ` (đã so được ${readable}/${pairs} cặp ảnh)` : ""}
      </summary>
      <div className="mt-1 space-y-1">
        {pairComparison && pairComparison.similarityAvg != null && (
          <p>
            Độ giống trung bình giữa ảnh mẫu món và ảnh khách chụp:{" "}
            <b>{pairComparison.similarityAvg}%</b>
            {pairComparison.canOverride
              ? " — đủ rõ để hệ thống lật kết luận của AI."
              : " — chưa đủ rõ để lật kết luận của AI."}
          </p>
        )}
        {wrongItems.length > 0 && (
          <p className="text-red-700">Nhận sai món: {wrongItems.join(", ")}</p>
        )}
        {missingPairs.length > 0 && (
          <p className="text-amber-700">
            Không ghép được cặp ảnh cho: {missingPairs.join(", ")}
          </p>
        )}

        {matches.map((item, index) => (
          <div
            key={`match-${item.side}-${index}`}
            className="rounded-md border border-gray-100 bg-white px-1.5 py-1"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <b>
                {item.side === "DELIVERY_PROOF"
                  ? "Ảnh giao hàng"
                  : "Ảnh khách chụp"}
              </b>
              <Chip
                tone={
                  item.verdict === "MATCH"
                    ? "bg-green-100 text-green-700"
                    : item.verdict === "MISSING"
                      ? "bg-red-100 text-red-700"
                      : item.verdict === "EXTRA"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-gray-100 text-gray-600"
                }
              >
                {INVENTORY_VERDICT_LABEL[item.verdict] ?? item.verdict}
              </Chip>
              <Chip tone="bg-gray-100 text-gray-600">
                {MATCH_DECISION_LABEL[item.decision] ?? item.decision}
              </Chip>
              <span className="text-[10px] text-gray-500">
                đếm được {item.matchedQuantity}/{item.totalQuantity} phần
                {item.matchScore != null
                  ? ` · điểm khớp ${item.matchScore}%`
                  : ""}
                {item.pairCount != null && item.pairsTotal != null
                  ? ` · ghép được ${item.pairCount}/${item.pairsTotal} cặp ảnh`
                  : ""}
              </span>
            </div>
            <p>{item.reason}</p>
            {item.missingText && (
              <p className="text-amber-700">Thiếu: {item.missingText}</p>
            )}
            {item.extraText && (
              <p className="text-sky-700">Thừa: {item.extraText}</p>
            )}
            {item.wrongItemsText && (
              <p className="text-red-700">Sai món: {item.wrongItemsText}</p>
            )}
            {item.refundCap != null && (
              <p className="text-[10px] text-gray-500">
                Trần hoàn đề xuất: {formatVnd(item.refundCap)}
              </p>
            )}
          </div>
        ))}

        {details.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-4 text-[11px]">
            {details.map((detail) => (
              <li key={detail.orderItemId}>
                {detail.name}: đặt {detail.orderedQuantity} phần · AI thấy{" "}
                {detail.quantitySeen} phần
                {detail.sameDish ? "" : " · KHÁC món đã đặt"}
                {detail.similarityPercent != null
                  ? ` · giống ${detail.similarityPercent}%`
                  : ""}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

/**
 * Các bước AI đã thực hiện (chỉ để đọc — không sửa gì từ đây).
 *
 * Chỉ hiển thị thông tin người làm nghiệp vụ cần: bước nào đã làm, kết quả tóm
 * tắt, cảnh báo (nếu có), thời gian xử lý. Không hiển thị tên nhà cung cấp /
 * tên mô hình, số token, mã băm hay ký tự đầu vào — những thứ đó chỉ có ý nghĩa
 * với kỹ thuật và nằm trong log.
 */
function AgentTraceBlock({
  transcript,
  view,
  loading,
  error,
}: {
  transcript?: AiAgentTranscript | null;
  view?: CaseAiAgentStepsView | null;
  loading?: boolean;
  error?: string;
}) {
  const steps: AiAgentStep[] = transcript?.steps ?? view?.steps ?? [];
  const rounds = transcript?.rounds ?? view?.rounds ?? 0;
  const finishedAt = transcript?.finishedAt ?? view?.finishedAt ?? null;

  if (steps.length === 0) {
    if (loading) {
      return (
        <p className="text-[11px] text-gray-500">
          ⏳ Đang tải các bước xử lý...
        </p>
      );
    }
    if (error) {
      return <p className="text-[11px] text-red-500">⚠️ {error}</p>;
    }
    return (
      <p className="text-[11px] text-gray-500">
        Bản phân tích này chưa có thông tin các bước xử lý (bản ghi cũ hoặc lượt
        phân tích chỉ chạy một bước).
      </p>
    );
  }

  return (
    <div className="space-y-1.5">
      <p className="text-[11px] text-gray-500">
        <span className="font-semibold text-indigo-600">Đã thực hiện:</span>{" "}
        {steps.length} bước · {rounds} vòng kiểm tra
        {finishedAt ? ` · xong lúc ${formatDateTime(finishedAt)}` : ""}
      </p>
      <ol className="space-y-1">
        {steps.map((step) => (
          <li
            key={`${step.seq}-${step.round}-${step.agentId}`}
            className="rounded-lg border border-gray-100 bg-white px-2 py-1 text-[11px] leading-relaxed"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-gray-700">
                {step.seq}. {AGENT_LABEL[step.agentId] ?? step.agentId}
              </span>
              <Chip tone="bg-indigo-50 text-indigo-700">vòng {step.round}</Chip>
              <Chip
                tone={
                  AGENT_STATUS_TONE[step.status] ?? "bg-gray-100 text-gray-600"
                }
              >
                {AGENT_STATUS_LABEL[step.status] ?? step.status}
              </Chip>
              <span className="text-[10px] text-gray-400">
                {Math.max(1, Math.round(step.durationMs / 1000))} giây
              </span>
            </div>
            {step.outputSummary && (
              <p className="mt-0.5 text-gray-600">
                <b>Kết quả:</b>{" "}
                {step.outputSummary.length > 260
                  ? `${step.outputSummary.slice(0, 260)}…`
                  : step.outputSummary}
              </p>
            )}
            {(step.warnings ?? []).length > 0 && (
              <p className="mt-0.5 text-amber-700">
                <b>Cảnh báo:</b>{" "}
                {(step.warnings ?? [])
                  .map((warning) => humanizeSources(warning))
                  .join(" | ")}
              </p>
            )}
          </li>
        ))}
      </ol>
      <p className="text-[10px] text-gray-400">
        Mỗi bước chỉ hiển thị tóm tắt kết quả, không hiển thị nội dung chi tiết.
      </p>
    </div>
  );
}

function ContextViewer({ context }: { context: CaseAiContext }) {
  const sources = context.sources ?? [];
  const available = sources.filter((s) => s.available).length;
  const critical = context.criticalMissingSourceIds ?? [];

  return (
    <div className="bg-white rounded-lg border border-gray-100 p-2 space-y-1 max-h-64 overflow-y-auto">
      <p className="text-[11px] font-semibold uppercase text-gray-400">
        Nguồn dữ liệu AI đã đọc ({available}/{sources.length} dùng được ·{" "}
        {context.imagesAttached} ảnh đã gửi
        {context.imagesAvailable
          ? ` · có sẵn ${context.imagesAvailable.reporter ?? 0} ảnh khách, ${context.imagesAvailable.respondent ?? 0} ảnh quán`
          : ""}
        {critical.length > 0
          ? ` · thiếu ${critical.length} nguồn trọng yếu`
          : ""}
        )
      </p>
      {sources.map((source) => {
        const isCritical = critical.includes(source.id);
        return (
          <p key={source.id} className="text-[11px] text-gray-600">
            <span
              className={
                source.available
                  ? "font-semibold text-green-600"
                  : isCritical
                    ? "font-semibold text-red-600"
                    : "text-gray-400"
              }
            >
              {source.available ? "CÓ" : isCritical ? "THIẾU⚠" : "KHÔNG"}
            </span>{" "}
            {source.name}
            {source.detail ? ` — ${source.detail}` : ""}
          </p>
        );
      })}
      {context.imagesSkipped?.length > 0 && (
        <div className="text-[11px] text-amber-600 space-y-0.5">
          <p>
            Ảnh không gửi kèm: {context.imagesSkipped.length} (quá giới hạn, quá
            dung lượng hoặc tải lỗi)
          </p>
          {(context.imageSkipReasons ?? []).slice(0, 3).map((item) => (
            <p key={item.url} className="text-[10px] text-amber-700">
              • {friendlySkipReason(item.reason)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Danh sách gạch đầu dòng ngắn — mỗi mục đã được backend giới hạn độ dài. */
function Bullets({
  title,
  items,
  tone,
  numbered,
}: {
  title: string;
  items?: string[];
  tone: string;
  numbered?: boolean;
}) {
  if (!items || items.length === 0) return null;
  return (
    <div>
      <p
        className={`text-[11px] font-semibold uppercase tracking-wide ${tone}`}
      >
        {title}
      </p>
      <ul
        className={`ml-4 text-[12px] text-gray-700 space-y-0.5 ${
          numbered ? "list-decimal" : "list-disc"
        }`}
      >
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
