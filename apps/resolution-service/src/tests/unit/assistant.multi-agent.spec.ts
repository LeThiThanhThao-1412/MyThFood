import { Logger } from "@nestjs/common";
import { AssistantService } from "../../modules/assistant/application/assistant.service";
import { AgentTraceRecorder } from "../../modules/assistant/application/agents/agent-trace";
import {
  AI_CRITIC_SYSTEM_INSTRUCTION,
  AI_IMAGE_SYSTEM_INSTRUCTION,
  AI_PAIR_IMAGE_SYSTEM_INSTRUCTION,
  AI_PLANNER_SYSTEM_INSTRUCTION,
} from "../../modules/assistant/domain/assistant.prompt";
import { CaseContextSnapshot } from "../../modules/assistant/domain/assistant.types";
import {
  CaseCategory,
  CaseStatus,
  CaseType,
  Severity,
} from "../../modules/case/domain/case.enums";

const ADMIN_USER = { userId: "admin-1", roles: ["ADMIN"] };
const ORIGINAL_ENV = { ...process.env };

/**
 * Snapshot cho test đa tác nhân: D1 + D15 CÓ dữ liệu, D4 KHÔNG có dữ liệu.
 * D15 có dữ liệu nhưng KHÔNG nằm trong kế hoạch Planner ⇒ dùng để kiểm tra
 * `restrict()` cắt nguồn và Critic xin bổ sung ở vòng 2.
 */
function makeSnapshot(
  overrides: Partial<CaseContextSnapshot> = {},
): CaseContextSnapshot {
  return {
    generatedAt: "2026-11-20T00:00:00.000Z",
    case: {
      id: "case-1",
      caseNumber: "CASE-2026-000001",
      type: CaseType.COMPLAINT,
      category: CaseCategory.NOT_RECEIVED,
      severity: Severity.HIGH,
      status: CaseStatus.UNDER_REVIEW,
      orderId: "order-1",
      reporterId: "consumer-1",
      reporterType: "CONSUMER",
      respondentId: "driver-1",
      respondentType: "DRIVER",
      subject: "Chưa nhận được hàng",
      description: "Đơn báo đã giao nhưng khách chưa nhận",
      evidence: [],
      respondentResponse: null,
      respondentEvidence: [],
      respondentRespondedAt: null,
      createdAt: null,
      responseDeadline: null,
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
    ],
    missingSourceIds: ["D4"],
    criticalMissingSourceIds: [],
    // Thẻ <THUC_DON> dựng từ field dẫn xuất D15 này (không phải payload thô).
    menuItems: [
      {
        menuItemId: "item-1",
        name: "Cơm gà",
        description: "Cơm gà xối mỡ kèm canh rong biển",
        price: 40000,
        originalPrice: null,
        imageUrl: null,
        isAvailable: true,
        availabilityStatus: "AVAILABLE",
        outOfStockUntil: null,
        preparationTime: null,
        isFeatured: null,
        optionGroups: [],
        orderedQuantity: 2,
        orderUnitPrice: 40000,
        priceMismatch: false,
      },
    ],
    imagesAttached: 0,
    reporterImagesAttached: 0,
    respondentImagesAttached: 0,
    deliveryProofPhotoUrl: null,
    deliveryProofImageAttached: false,
    imagesSkipped: [],
    ...overrides,
  };
}

function textResponse(data: unknown, model = "deepseek-test") {
  return {
    data,
    rawText: JSON.stringify(data),
    model,
    endpoint: "https://api.deepseek.test/chat/completions",
    usage: { promptTokens: 100, outputTokens: 50, totalTokens: 150 },
    imagesUsed: 0,
  };
}

interface TextHandlers {
  planner?: unknown;
  critic?: unknown[];
  adjudicator?: unknown[];
}

/**
 * Client văn bản giả: phân biệt tác nhân theo `systemInstruction` (Planner /
 * Critic / còn lại = Adjudicator) và trả lần lượt từng phản hồi trong hàng đợi.
 */
function makeTextLlm(handlers: TextHandlers) {
  const calls = {
    planner: [] as any[],
    critic: [] as any[],
    adjudicator: [] as any[],
  };
  const pick = (
    queue: unknown[] | undefined,
    index: number,
    fallback: string,
  ) =>
    queue && queue.length > 0
      ? queue[Math.min(index, queue.length - 1)]
      : fallback;

  const generateJson = jest.fn(async (request: any) => {
    if (request.systemInstruction === AI_PLANNER_SYSTEM_INSTRUCTION) {
      calls.planner.push(request);
      return textResponse(
        pick(handlers.planner ? [handlers.planner] : [], 0, "{}"),
      );
    }
    if (request.systemInstruction === AI_CRITIC_SYSTEM_INSTRUCTION) {
      const index = calls.critic.length;
      calls.critic.push(request);
      return textResponse(
        pick(handlers.critic, index, JSON.stringify({ agreement: "AGREE" })),
      );
    }
    const index = calls.adjudicator.length;
    calls.adjudicator.push(request);
    return textResponse(pick(handlers.adjudicator, index, "{}"));
  });

  const client = {
    provider: "deepseek",
    model: "deepseek-test",
    enabled: true,
    hasApiKey: true,
    apiKeyEnv: "DEEPSEEK_API_KEY",
    apiBase: "https://api.deepseek.test",
    maxEvidenceImages: 4,
    assertReady: jest.fn(),
    generateJson,
  } as any;

  return { client, generateJson, calls };
}

/**
 * Phần "media" mà `CaseContextService.build()` trả về. Có ảnh/cặp ảnh thì client
 * vision được gọi thêm; không truyền ⇒ luồng chữ thuần như trước.
 */
interface ServiceMedia {
  images?: any[];
  pairs?: any;
  /** Câu trả lời của model vision cho một lượt so cặp ảnh. */
  pairReading?: unknown;
}

function makeService(
  visionRaw: unknown,
  handlers: TextHandlers,
  snapshot: CaseContextSnapshot = makeSnapshot(),
  media?: ServiceMedia,
) {
  const images = media?.images ?? [];
  const vision = {
    provider: "glm",
    assertReady: jest.fn(),
    // Phân biệt lượt ĐỌC ẢNH GỘP với lượt SO CẶP ẢNH bằng `systemInstruction`.
    generateJson: jest.fn(async (request: any) => {
      if (request.systemInstruction === AI_PAIR_IMAGE_SYSTEM_INSTRUCTION) {
        return textResponse(media?.pairReading ?? {}, "glm-test");
      }
      return {
        ...textResponse(visionRaw, "glm-test"),
        imagesUsed: request.images?.length ?? 0,
      };
    }),
    enabled: true,
    hasApiKey: true,
    apiKeyEnv: "GLM_API_KEY",
    apiBase: "https://example.invalid",
    model: "glm-test",
    visionModel: "glm-4.6v",
    maxEvidenceImages: 4,
  } as any;

  const contextService = {
    build: jest.fn().mockResolvedValue({
      snapshot,
      images,
      pairs: media?.pairs ?? null,
    }),
  } as any;

  const analysisRepo = {
    saveAnalysis: jest.fn().mockImplementation(async (input: any) => input),
    findByCaseId: jest.fn().mockResolvedValue(null),
    findAgentSteps: jest.fn().mockResolvedValue(null),
    saveAgentSteps: jest.fn().mockImplementation(async (input: any) => input),
  } as any;

  const caseRepo = {
    findByIdOrFail: jest
      .fn()
      .mockResolvedValue({ caseRespondentRespondedAt: null }),
  } as any;

  const caseService = {} as any;
  const text = makeTextLlm(handlers);

  const service = new AssistantService(
    contextService,
    vision,
    analysisRepo,
    caseRepo,
    caseService,
    text.client,
  );

  return { service, vision, text, analysisRepo };
}

const VALID_RAW = {
  summary: "Đơn được đánh dấu đã giao nhưng không có bằng chứng bàn giao.",
  reporterImages: {
    support: "SUPPORTS",
    analysis:
      "Ảnh chụp hộp hàng bị móp méo và nước lèo tràn ra ngoài. Khớp với mô tả khiếu nại của khách.",
  },
  respondentImages: {
    support: "NO_IMAGE",
    analysis: "Không có ảnh bằng chứng",
  },
  sideComparison:
    "Khách nói hàng bị đổ và ảnh của khách cho thấy hộp móp; tài xế chưa có ảnh đối chiếu.",
  suggestedVerdict: "VALID",
  suggestedFaultParty: "DRIVER",
  suggestedSeverity: "HIGH",
  confidence: 0.8,
  keyFindings: ["Dispatch ghi delivered lúc 19:05"],
  evidenceGaps: ["Thiếu ảnh bàn giao"],
  riskFlags: [],
  suggestedActions: [
    {
      type: "FINE",
      targetType: "DRIVER",
      amount: 150000,
      reason: "Giao thất bại nhưng đánh dấu thành công",
    },
  ],
  suggestedResolutionNote: "Chấp nhận khiếu nại, hoàn tiền cho khách.",
  followUpQuestions: ["Tài xế có ảnh bàn giao không?"],
};

const PLAN_D1 = {
  sourceIds: ["D1"],
  reason: "Chỉ cần chi tiết đơn hàng để xác định trạng thái giao.",
  focus: ["Kiểm tra thời điểm đánh dấu đã giao"],
};

const CRITIC_AGREE = {
  agreement: "AGREE",
  issues: [],
  requestMoreSources: [],
  confidenceNote: "",
};

// ============================================================================
// Bộ dữ liệu cho luồng CÓ ẢNH (Vision → cặp ảnh → chấm điểm tất định → Adjudicator → Critic)
// ============================================================================

const MENU_IMAGE_URL =
  "http://localhost:3010/api/v1/upload/menu-items/com-ga.jpg";
const PROOF_IMAGE_URL =
  "http://localhost:3010/api/v1/upload/delivery-proof/p1.jpg";
const REPORTER_IMAGE_URL =
  "http://localhost:3010/api/v1/upload/evidence/e1.jpg";

/** 3 ảnh gửi lượt đọc ảnh gộp: ảnh giao hàng → ảnh chuẩn món (D15) → ảnh khách. */
const MEDIA_IMAGES = [
  {
    mimeType: "image/jpeg",
    base64: "UFJPT0Y=",
    label: "ẢNH GIAO HÀNG",
    kind: "DELIVERY_PROOF",
  },
  {
    mimeType: "image/jpeg",
    base64: "TUVOVQ==",
    label: "ẢNH CHUẨN MÓN TỪ THỰC ĐƠN — Cơm gà — 40000",
    kind: "MENU_REFERENCE",
    refId: "item-1",
  },
  {
    mimeType: "image/jpeg",
    base64: "RVZJRA==",
    label: "Ảnh khách chụp",
    kind: "REPORTER",
  },
];

/** Một cặp ảnh [ảnh thực đơn của quán] ↔ [ảnh khách chụp] cho món Cơm gà. */
const MEDIA_PAIRS = {
  sets: [
    {
      target: {
        orderItemId: "#1",
        orderItemIds: ["#1"],
        menuItemId: "item-1",
        name: "Cơm gà",
        description: "Cơm gà xối mỡ kèm canh rong biển",
        orderedQuantity: 2,
        unitPrice: 40000,
        options: null,
        referenceUrl: MENU_IMAGE_URL,
        evidenceUrls: [REPORTER_IMAGE_URL],
      },
      reference: {
        mimeType: "image/jpeg",
        base64: "TUVOVQ==",
        label: "ẢNH CHUẨN MÓN TỪ THỰC ĐƠN — Cơm gà — 40000",
        kind: "MENU_REFERENCE",
        refId: "item-1",
      },
      evidence: [
        {
          mimeType: "image/jpeg",
          base64: "RVZJRA==",
          label: "Ảnh khách chụp",
          kind: "REPORTER",
        },
      ],
    },
  ],
  plannedTargets: 1,
  skipped: [],
  truncated: 0,
};

/** Cặp ảnh: khách chụp đúng món "Cơm gà" nhưng chỉ đếm được 1 phần (đặt 2). */
const PAIR_READING_OK = {
  nameSeen: "Cơm gà",
  quantitySeen: 1,
  sameDish: true,
  similarityPercent: 85,
  countable: true,
  boxes: 1,
  sealed: true,
  coverage: "all_items",
  note: "Ảnh khách có 1 hộp cơm gà",
};

/**
 * Kết quả model vision đọc 3 ảnh. Cố ý cho model phán SAI theo chiều "có lợi cho
 * tài xế": `matchesOrder: "MATCH"` và `reporterImages.support: "NEUTRAL"` — để
 * thấy rõ CODE chấm lại bằng kiểm kê (1/2 phần ⇒ MISMATCH + SUPPORTS).
 */
const IMAGE_FINDINGS_RAW = {
  deliveryProof: {
    visibleItems: "1 hộp cơm gà",
    matchesOrder: "MATCH",
    analysis: "Ảnh giao hàng chỉ có 1 hộp.",
    items: [{ name: "Cơm gà", quantity: 1, orderItemId: "#1" }],
    boxes: 1,
    countable: true,
    sealed: true,
    coverage: "all_items",
  },
  reporterImages: {
    visibleItems: "1 hộp cơm gà",
    support: "NEUTRAL",
    analysis: "Ảnh khách chụp 1 hộp cơm gà.",
    items: [{ name: "Cơm gà", quantity: 1, orderItemId: "#1" }],
    boxes: 1,
    countable: true,
    sealed: null,
    coverage: "all_items",
  },
  respondentImages: {
    visibleItems: "",
    support: "NO_IMAGE",
    analysis: "Không có ảnh",
  },
  sideComparison: "Cả hai ảnh đều chỉ có 1 hộp cơm gà.",
};

/**
 * Snapshot cho luồng ảnh: đơn 2 phần Cơm gà, 3 ảnh đã đính kèm (proof → món →
 * khách), ảnh chuẩn món nằm trong thực đơn (D15) ⇒ vòng 2 xin D15 sẽ thấy
 * `ảnh chuẩn:` trong thẻ `<THUC_DON>`.
 */
function makeMediaSnapshot(
  overrides: Partial<CaseContextSnapshot> = {},
): CaseContextSnapshot {
  const base = makeSnapshot();
  return makeSnapshot({
    case: {
      ...base.case,
      category: CaseCategory.MISSING_ITEM,
      subject: "Thiếu món",
      description: "Đặt 2 phần cơm gà nhưng chỉ nhận 1 phần",
    },
    orderItems: [
      {
        menuItemId: "item-1",
        name: "Cơm gà",
        quantity: 2,
        unitPrice: 40000,
        imageUrl: MENU_IMAGE_URL,
      },
    ],
    menuItems: [
      {
        menuItemId: "item-1",
        name: "Cơm gà",
        description: "Cơm gà xối mỡ kèm canh rong biển",
        price: 40000,
        originalPrice: null,
        imageUrl: MENU_IMAGE_URL,
        isAvailable: true,
        availabilityStatus: "AVAILABLE",
        outOfStockUntil: null,
        preparationTime: null,
        isFeatured: null,
        optionGroups: [],
        orderedQuantity: 2,
        orderUnitPrice: 40000,
        priceMismatch: false,
      },
    ],
    imagesAttached: 3,
    deliveryProofImageAttached: true,
    deliveryProofPhotoUrl: PROOF_IMAGE_URL,
    reporterImagesAttached: 1,
    respondentImagesAttached: 0,
    menuImagesAttached: 1,
    imagePlan: {
      deliveryProof: 1,
      menuReference: 1,
      reporter: 1,
      respondent: 0,
      review: 0,
    },
    imageOrder: ["DELIVERY_PROOF", "MENU_REFERENCE", "REPORTER"],
    ...overrides,
  });
}

describe("AssistantService — tầng đa tác nhân", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.AI_ASSISTANT_ENABLED = "true";
    process.env.DEEPSEEK_API_KEY = "test-key";
    process.env.AI_PII_HMAC_SECRET = "unit-test-secret";
    delete process.env.AI_TEXT_PROVIDER;
    delete process.env.AI_ADJUDICATOR_PROVIDER;
    delete process.env.AI_MULTI_AGENT;
    delete process.env.AI_AGENT_ROUNDS;
    delete process.env.AI_AGENT_TRACE;
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("Planner chọn D1 ⇒ Adjudicator chỉ thấy D1; Critic AGREE ⇒ dừng sau 1 vòng", async () => {
    // Danh mục của fixture happy path: D1 (bắt buộc — nguồn cốt lõi, có dữ liệu),
    // D4 (KHÔNG có dữ liệu ⇒ luôn được giữ để Adjudicator biết mình thiếu gì),
    // D15 (có dữ liệu nhưng KHÔNG nằm trong kế hoạch Planner ⇒ `restrict()` cắt).
    // Test này chỉ bắt buộc D1: `PLAN_D1` là kế hoạch duy nhất được trả về.
    const { service, vision, text, analysisRepo } = makeService(VALID_RAW, {
      planner: PLAN_D1,
      adjudicator: [VALID_RAW],
      critic: [CRITIC_AGREE],
    });

    const result = await service.analyzeCase("case-1", {}, ADMIN_USER as any);

    // Không có ảnh ⇒ không có lượt gọi client vision; Adjudicator chạy trên DeepSeek.
    expect(vision.generateJson).not.toHaveBeenCalled();
    expect(result.model).toBe("deepseek-test");
    expect(text.calls.planner).toHaveLength(1);
    expect(text.calls.adjudicator).toHaveLength(1);
    expect(text.calls.critic).toHaveLength(1);

    // Trọng tâm Planner được chuyển vào prompt Adjudicator.
    expect(text.calls.adjudicator[0].prompt).toContain(
      "Kiểm tra thời điểm đánh dấu đã giao",
    );
    // Danh mục gửi Planner KHÔNG chứa payload nguồn.
    expect(text.calls.planner[0].prompt).not.toContain("150000");

    // Nguồn đã đọc bị cắt theo kế hoạch Planner (D15 không được đọc).
    expect(result.sourcesUsed).toEqual(["D1 · Chi tiết đơn hàng"]);

    // Không hạ độ tin cậy khi Critic đồng thuận.
    expect(result.confidence).toBe(0.8);

    const transcript = result.agentTranscript!;
    expect(transcript.multiAgent).toBe(true);
    expect(transcript.rounds).toBe(1);
    expect(transcript.steps.map((step) => step.agentId)).toEqual([
      "PLANNER",
      "ADJUDICATOR",
      "CRITIC",
    ]);
    expect(transcript.steps.every((step) => step.status === "OK")).toBe(true);

    // Vết cũng được lưu sang bảng riêng.
    expect(analysisRepo.saveAgentSteps).toHaveBeenCalledTimes(1);
    expect(analysisRepo.saveAgentSteps.mock.calls[0][0].transcript.runId).toBe(
      transcript.runId,
    );
  });

  it("Critic REVISE + xin D15 ⇒ mở vòng 2 với nguồn bổ sung rồi mới AGREE", async () => {
    const revisedRaw = {
      ...VALID_RAW,
      summary: "Bản sửa vòng 2: đã đối chiếu thực đơn.",
      confidence: 0.85,
    };
    const { service, text } = makeService(VALID_RAW, {
      planner: PLAN_D1,
      adjudicator: [VALID_RAW, revisedRaw],
      critic: [
        {
          agreement: "REVISE",
          issues: [
            {
              type: "MISSING_EVIDENCE",
              detail: "Chưa đối chiếu thực đơn của quán (D15)",
            },
          ],
          requestMoreSources: ["D15"],
          confidenceNote: "Nên xem thực đơn trước khi kết luận",
        },
        CRITIC_AGREE,
      ],
    });

    const result = await service.analyzeCase("case-1", {}, ADMIN_USER as any);

    expect(text.calls.adjudicator).toHaveLength(2);
    expect(text.calls.critic).toHaveLength(2);

    // Vòng 1: Planner chỉ chọn D1 ⇒ thẻ <THUC_DON> (dẫn xuất từ D15) bị cắt.
    expect(text.calls.adjudicator[0].prompt).not.toContain("Cơm gà");

    // Vòng 2: prompt Adjudicator mang vấn đề Critic nêu + nguồn bổ sung D15.
    const secondPrompt = text.calls.adjudicator[1].prompt;
    expect(secondPrompt).toContain("Chưa đối chiếu thực đơn của quán (D15)");
    expect(secondPrompt).toContain(
      "Lưu ý của tác nhân phản biện: Nên xem thực đơn",
    );
    expect(secondPrompt).toContain("Cơm gà");
    expect(result.sourcesUsed).toEqual([
      "D1 · Chi tiết đơn hàng",
      "D15 · Thực đơn của quán",
    ]);

    // Kết quả cuối lấy từ vòng 2 và Critic vòng 2 đồng thuận ⇒ không hạ tin cậy.
    expect(result.confidence).toBe(0.85);
    expect(result.summary).toContain("Bản sửa vòng 2");

    const transcript = result.agentTranscript!;
    expect(transcript.rounds).toBe(2);
    expect(
      transcript.steps.map((step) => `${step.round}:${step.agentId}`),
    ).toEqual([
      "1:PLANNER",
      "1:ADJUDICATOR",
      "1:CRITIC",
      "2:ADJUDICATOR",
      "2:CRITIC",
    ]);

    // Token Adjudicator 2 vòng được cộng dồn.
    expect(result.usage.totalTokens).toBe(300);
    expect(result.warnings.join(" ")).toContain(
      "Critic xin thêm nguồn: D15 — đã bổ sung ở vòng 2",
    );
  });

  it("có ảnh: Vision đọc ảnh → so cặp → chấm điểm tất định → Adjudicator → Critic", async () => {
    const { service, vision, text } = makeService(
      IMAGE_FINDINGS_RAW,
      {
        planner: PLAN_D1,
        adjudicator: [VALID_RAW],
        critic: [CRITIC_AGREE],
      },
      makeMediaSnapshot(),
      {
        images: MEDIA_IMAGES,
        pairs: MEDIA_PAIRS,
        pairReading: PAIR_READING_OK,
      },
    );

    const result = await service.analyzeCase("case-1", {}, ADMIN_USER as any);

    // Vision: 1 lượt đọc ảnh gộp (3 ảnh) + 1 lượt so cặp; suy luận vẫn trên DeepSeek.
    expect(vision.generateJson).toHaveBeenCalledTimes(2);
    expect(
      vision.generateJson.mock.calls.map(
        (call: any[]) => call[0].systemInstruction,
      ),
    ).toEqual([AI_IMAGE_SYSTEM_INSTRUCTION, AI_PAIR_IMAGE_SYSTEM_INSTRUCTION]);
    expect(text.calls.adjudicator).toHaveLength(1);
    expect(text.calls.critic).toHaveLength(1);

    // Chấm điểm tất định: model nói MATCH/NEUTRAL nhưng kiểm kê đếm 1/2 phần ⇒
    // code ghi đè MISMATCH/SUPPORTS và đưa kết quả đó vào prompt Adjudicator.
    const prompt = text.calls.adjudicator[0].prompt as string;
    expect(prompt).toContain("<PHAN_TICH_ANH>");
    expect(prompt).toContain('"decision": "AUTO_APPROVE"');
    expect(prompt).toContain('"matchesOrder": "MISMATCH"');
    expect(prompt).toContain('"support": "SUPPORTS"');
    expect(prompt).toContain('"pairComparison"');

    expect(result.imagesAnalyzed).toBe(3);
    expect(result.deliveryProof.matchesOrder).toBe("MISMATCH");
    expect(result.reporterImages.support).toBe("SUPPORTS");
    expect(result.warnings.join(" ")).toContain(
      "Chấm lại ảnh giao hàng bằng kiểm kê: matchesOrder MATCH → MISMATCH",
    );
    expect(result.warnings.join(" ")).toContain(
      "Chấm lại ảnh khách chụp bằng cặp ảnh thực đơn: support NEUTRAL → SUPPORTS",
    );
    // Ảnh không được gửi lại cho Adjudicator (DeepSeek chỉ đọc chữ).
    expect(text.calls.adjudicator[0].images ?? []).toHaveLength(0);

    expect(result.agentTranscript!.rounds).toBe(1);
    expect(result.agentTranscript!.steps.map((step) => step.agentId)).toEqual([
      "PLANNER",
      "IMAGE_READER",
      "ADJUDICATOR",
      "CRITIC",
    ]);
  });

  it("vòng 2 xin D15: prompt mang ảnh chuẩn món; guard 'giao nhầm món' chạy LẠI trên bản Adjudicator vòng 2", async () => {
    const mediaBase = makeMediaSnapshot();
    const snapshot = makeMediaSnapshot({
      case: {
        ...mediaBase.case,
        category: CaseCategory.WRONG_ITEM,
        subject: "Giao nhầm món",
        description: "Đặt cơm gà nhưng nhận món khác",
      },
    });
    const round2Raw = {
      ...VALID_RAW,
      summary: "Bản vòng 2: khiếu nại không có căn cứ.",
      suggestedVerdict: "INVALID",
      suggestedFaultParty: "CUSTOMER",
      confidence: 0.8,
      suggestedActions: [],
    };
    const { service, text } = makeService(
      IMAGE_FINDINGS_RAW,
      {
        planner: PLAN_D1,
        adjudicator: [VALID_RAW, round2Raw],
        critic: [
          {
            agreement: "REVISE",
            issues: [
              {
                type: "MISSING_EVIDENCE",
                detail: "Chưa đối chiếu ảnh thực đơn của quán (D15)",
              },
            ],
            requestMoreSources: ["D15"],
            confidenceNote: "Cần xem ảnh chuẩn món trước khi bác khiếu nại",
          },
          CRITIC_AGREE,
        ],
      },
      snapshot,
      {
        images: MEDIA_IMAGES,
        pairs: MEDIA_PAIRS,
        pairReading: PAIR_READING_OK,
      },
    );

    const result = await service.analyzeCase("case-1", {}, ADMIN_USER as any);

    expect(text.calls.adjudicator).toHaveLength(2);
    // Vòng 1: Planner chỉ chọn D1 ⇒ chưa có thực đơn/ảnh chuẩn món.
    expect(text.calls.adjudicator[0].prompt).not.toContain("ảnh chuẩn:");
    // Vòng 2: D15 được bổ sung ⇒ phần ảnh thực đơn hiện rõ trong <THUC_DON>.
    const secondPrompt = text.calls.adjudicator[1].prompt as string;
    expect(secondPrompt).toContain(`ảnh chuẩn: ${MENU_IMAGE_URL}`);
    expect(secondPrompt).toContain("Cơm gà ×2: giá thực đơn");
    expect(secondPrompt).toContain(
      "Chưa đối chiếu ảnh thực đơn của quán (D15)",
    );

    // Bản nháp vòng 1 là VALID (guard chưa áp dụng vì không phải INVALID).
    expect(text.calls.critic[0].prompt).toContain(
      '"suggestedVerdict": "VALID"',
    );

    // Vòng 2: model chữ nói INVALID nhưng ảnh khách ỦNG HỘ + ảnh giao hàng
    // KHÔNG khớp món ⇒ guard tất định chạy lại và hạ xuống INCONCLUSIVE.
    expect(result.suggestedVerdict).toBe("INCONCLUSIVE");
    expect(result.suggestedFaultParty).toBe("INCONCLUSIVE");
    expect(result.confidence).toBe(0.6);
    expect(result.suggestedActions).toEqual([]);
    expect(result.suggestedResolutionNote).toContain(
      "Chưa đủ căn cứ để bác bỏ khiếu nại",
    );
    expect(result.warnings.join(" ")).toContain(
      "Bằng chứng mâu thuẫn: AI kết luận INVALID nhưng ảnh khách ủng hộ khiếu nại và ảnh giao hàng không khớp món đã đặt ⇒ hạ xuống INCONCLUSIVE",
    );
    expect(
      result.agentTranscript!.steps.map(
        (step) => `${step.round}:${step.agentId}`,
      ),
    ).toEqual([
      "1:PLANNER",
      "1:IMAGE_READER",
      "1:ADJUDICATOR",
      "1:CRITIC",
      "2:ADJUDICATOR",
      "2:CRITIC",
    ]);
  });

  it("vòng 2: guard 'trọng số bằng chứng' chạy LẠI trên bản Adjudicator vòng 2 (INCONCLUSIVE → INVALID)", async () => {
    const CONTRADICT_FINDINGS = {
      deliveryProof: {
        visibleItems: "1 hộp cơm gà nguyên vẹn",
        matchesOrder: "UNCLEAR",
        analysis: "Hộp còn nguyên, không móp.",
      },
      reporterImages: {
        visibleItems: "1 hộp cơm gà nguyên vẹn",
        support: "CONTRADICTS",
        analysis: "Hộp còn nguyên, không móp méo.",
      },
      respondentImages: {
        visibleItems: "",
        support: "NO_IMAGE",
        analysis: "Không có ảnh",
      },
      sideComparison:
        "Ảnh khách cho thấy hộp nguyên vẹn, ngược mô tả khiếu nại.",
    };
    const mediaBase = makeMediaSnapshot();
    const snapshot = makeMediaSnapshot({
      case: {
        ...mediaBase.case,
        category: CaseCategory.DAMAGED_ITEM,
        subject: "Hàng bị móp",
        description: "Hộp hàng bị móp méo và nước lèo tràn ra ngoài",
      },
    });
    const round2Raw = {
      ...VALID_RAW,
      summary: "Bản vòng 2: chưa đủ căn cứ kết luận.",
      suggestedVerdict: "INCONCLUSIVE",
      suggestedFaultParty: "INCONCLUSIVE",
      confidence: 0.5,
      suggestedActions: [],
    };
    const { service, text } = makeService(
      CONTRADICT_FINDINGS,
      {
        planner: PLAN_D1,
        adjudicator: [VALID_RAW, round2Raw],
        critic: [
          {
            agreement: "REVISE",
            issues: [
              {
                type: "MISSING_EVIDENCE",
                detail:
                  "Ảnh khách cho thấy hộp nguyên vẹn — cần xem lại kết luận",
              },
            ],
            requestMoreSources: [],
            confidenceNote: "Độ tin cậy nên thấp hơn",
          },
          CRITIC_AGREE,
        ],
      },
      snapshot,
      { images: MEDIA_IMAGES },
    );

    const result = await service.analyzeCase("case-1", {}, ADMIN_USER as any);

    expect(text.calls.adjudicator).toHaveLength(2);
    expect(text.calls.critic[0].prompt).toContain(
      '"suggestedVerdict": "VALID"',
    );

    // Model chữ vòng 2 nói INCONCLUSIVE; ảnh của chính bên khiếu nại mâu thuẫn
    // với thiệt hại đã nêu (DAMAGED_ITEM) ⇒ guard lật sang INVALID/CUSTOMER.
    expect(result.suggestedVerdict).toBe("INVALID");
    expect(result.suggestedFaultParty).toBe("CUSTOMER");
    expect(result.confidence).toBe(0.7);
    expect(result.suggestedResolutionNote).toContain(
      "Khiếu nại không có căn cứ: ảnh do bên khiếu nại tự cung cấp cho thấy tình trạng NGƯỢC",
    );
    expect(result.warnings.join(" ")).toContain(
      "Trọng số bằng chứng: ảnh của chính bên khiếu nại mâu thuẫn với thiệt hại đã nêu (DAMAGED_ITEM) ⇒ kết luận INVALID",
    );
    expect(result.agentTranscript!.rounds).toBe(2);
  });

  it("hết vòng mà Critic vẫn REVISE ⇒ không gọi lại Adjudicator, hạ độ tin cậy theo số vấn đề", async () => {
    process.env.AI_AGENT_ROUNDS = "1";
    const { service, text } = makeService(VALID_RAW, {
      planner: PLAN_D1,
      adjudicator: [VALID_RAW],
      critic: [
        {
          agreement: "REVISE",
          issues: [
            { type: "MISSING_EVIDENCE", detail: "Thiếu ảnh bàn giao" },
            { type: "OVERCONFIDENT", detail: "Chưa có căn cứ cho mức 80%" },
          ],
          requestMoreSources: ["D15"],
          confidenceNote: "Độ tin cậy nên thấp hơn",
        },
      ],
    });

    const result = await service.analyzeCase("case-1", {}, ADMIN_USER as any);

    // Hết vòng ⇒ không mở vòng 2 dù Critic xin thêm nguồn.
    expect(text.calls.adjudicator).toHaveLength(1);
    expect(text.calls.critic).toHaveLength(1);
    expect(result.agentTranscript!.rounds).toBe(1);

    // 0.8 − 2×0.05 = 0.7 (thang 0..1).
    expect(result.confidence).toBe(0.7);
    expect(result.warnings.join(" ")).toContain(
      "Critic chưa đồng thuận sau 1 vòng (2 vấn đề) — hạ độ tin cậy từ 80% xuống 70%",
    );
    expect(result.warnings.join(" ")).toContain(
      "Critic lưu ý độ tin cậy: Độ tin cậy nên thấp hơn",
    );
  });

  it("thiếu DEEPSEEK_API_KEY ⇒ tắt tầng đa tác nhân, quay lại luồng 1 lượt trên client vision", async () => {
    delete process.env.DEEPSEEK_API_KEY;
    const { service, vision, text } = makeService(VALID_RAW, {
      planner: PLAN_D1,
      adjudicator: [VALID_RAW],
      critic: [CRITIC_AGREE],
    });

    const health = service.getHealth();
    expect(health.multiAgent).toBe(false);
    expect(health.textProvider).toBe("deepseek");
    expect(health.textFallbackReason).toBe("MISSING_DEEPSEEK_API_KEY");

    const result = await service.analyzeCase("case-1", {}, ADMIN_USER as any);

    expect(text.generateJson).not.toHaveBeenCalled();
    expect(vision.generateJson).toHaveBeenCalledTimes(1);
    expect(result.model).toBe("glm-test");
    expect(result.agentTranscript).toBeUndefined();
    expect(result.sourcesUsed).toEqual([
      "D1 · Chi tiết đơn hàng",
      "D15 · Thực đơn của quán",
    ]);
  });

  it("thiếu DEEPSEEK_API_KEY ⇒ Logger.warn MỘT lần cho biết tầng đa tác nhân tự tắt", async () => {
    delete process.env.DEEPSEEK_API_KEY;
    const warn = jest
      .spyOn(Logger.prototype, "warn")
      .mockImplementation(() => undefined as any);
    const { service } = makeService(VALID_RAW, {
      planner: PLAN_D1,
      adjudicator: [VALID_RAW],
      critic: [CRITIC_AGREE],
    });

    await service.analyzeCase("case-1", {}, ADMIN_USER as any);
    await service.analyzeCase("case-1", {}, ADMIN_USER as any);

    const aboutFallback = warn.mock.calls
      .map((args) => args.join(" "))
      .filter((line) => line.includes("Tầng đa tác nhân tự tắt"));
    expect(aboutFallback).toHaveLength(1);
    expect(aboutFallback[0]).toContain("MISSING_DEEPSEEK_API_KEY");
    expect(aboutFallback[0]).toContain("thiếu DEEPSEEK_API_KEY");
  });

  it("AI_ADJUDICATOR_PROVIDER=vision ⇒ Planner/Critic vẫn trên DeepSeek, Adjudicator trên client vision", async () => {
    process.env.AI_ADJUDICATOR_PROVIDER = "vision";
    const { service, vision, text } = makeService(VALID_RAW, {
      planner: PLAN_D1,
      adjudicator: [VALID_RAW],
      critic: [CRITIC_AGREE],
    });

    const result = await service.analyzeCase("case-1", {}, ADMIN_USER as any);

    expect(text.calls.planner).toHaveLength(1);
    expect(text.calls.critic).toHaveLength(1);
    expect(text.calls.adjudicator).toHaveLength(0);
    expect(vision.generateJson).toHaveBeenCalledTimes(1);

    expect(result.model).toBe("glm-test");
    const adjudicatorStep = result.agentTranscript!.steps.find(
      (step) => step.agentId === "ADJUDICATOR",
    );
    expect(adjudicatorStep?.provider).toBe("glm");
    expect(adjudicatorStep?.model).toBe("glm-test");
  });

  it("PII lọt vào ngữ cảnh ⇒ PLANNER bị CHẶN, và ADJUDICATOR cũng bị CHẶN (không gọi model nào)", async () => {
    const base = makeSnapshot();
    const snapshot = makeSnapshot({
      case: {
        ...base.case,
        description: "Khách gọi 0901234567 báo đơn chưa tới",
      },
    });
    const { service, text, vision, analysisRepo } = makeService(
      VALID_RAW,
      {
        planner: PLAN_D1,
        adjudicator: [VALID_RAW],
        critic: [CRITIC_AGREE],
      },
      snapshot,
    );
    const recordSpy = jest.spyOn(AgentTraceRecorder.prototype, "record");

    await expect(
      service.analyzeCase("case-1", {}, ADMIN_USER as any),
    ).rejects.toThrow(/Chặn gọi ADJUDICATOR/);

    // Không một model nào (DeepSeek/GLM) được gọi ⇒ SĐT không rời khỏi service.
    expect(text.generateJson).not.toHaveBeenCalled();
    expect(vision.generateJson).not.toHaveBeenCalled();

    // Vết: PLANNER BLOCKED (PII) rồi ADJUDICATOR cũng BLOCKED (cùng chốt PII).
    const recorded = recordSpy.mock.calls.map(([outcome, meta]) => ({
      agentId: meta.agentId,
      status: outcome.status,
      warnings: outcome.warnings.join(" "),
    }));
    expect(recorded.map((item) => `${item.agentId}:${item.status}`)).toEqual([
      "PLANNER:BLOCKED",
      "ADJUDICATOR:BLOCKED",
    ]);
    for (const step of recorded) {
      expect(step.warnings).not.toContain("0901234567");
    }
    expect(recorded[1]?.warnings).toMatch(/value:phone/);

    // Không có kết quả nào được lưu khi lượt phân tích bị chặn.
    expect(analysisRepo.saveAnalysis).not.toHaveBeenCalled();
    expect(analysisRepo.saveAgentSteps).not.toHaveBeenCalled();
  });

  it("PLANNER bị chặn vì PII nhưng ngữ cảnh đã sạch ⇒ Adjudicator vẫn chặn nếu có PII ở nguồn khác", async () => {
    // Mô phỏng lỗ hổng ẩn danh: đầu vụ việc sạch (Planner không bị chặn) nhưng
    // payload nguồn D1 còn SĐT ⇒ chốt PII ở Adjudicator phải bắt được.
    const snapshot = makeSnapshot({
      sources: [
        {
          id: "D1",
          name: "Chi tiết đơn hàng",
          available: true,
          payload: { id: "order-1", note: "Gọi 0901234567 khi tới" },
        },
        {
          id: "D4",
          name: "Vết GPS của tài xế",
          available: false,
          detail: "Không có",
        },
      ],
      menuItems: [],
    });
    const { service, text } = makeService(
      VALID_RAW,
      {
        planner: PLAN_D1,
        adjudicator: [VALID_RAW],
        critic: [CRITIC_AGREE],
      },
      snapshot,
    );

    const error: any = await service
      .analyzeCase("case-1", {}, ADMIN_USER as any)
      .catch((err) => err);

    expect(String(error?.message ?? "")).toMatch(/Chặn gọi ADJUDICATOR/);
    // Thông báo lỗi chỉ nêu mã vi phạm, không in lại SĐT.
    expect(String(error?.message ?? "")).toMatch(/value:phone/);
    expect(String(error?.message ?? "")).not.toContain("0901234567");

    // Planner chạy bình thường (danh mục không chứa payload), chỉ Adjudicator bị chặn.
    expect(text.calls.planner).toHaveLength(1);
    expect(text.calls.adjudicator).toHaveLength(0);
    expect(text.calls.critic).toHaveLength(0);
  });

  it("AI_MULTI_AGENT=false ⇒ luôn dùng luồng 1 lượt dù có key DeepSeek", async () => {
    process.env.AI_MULTI_AGENT = "false";
    const { service, vision, text } = makeService(VALID_RAW, {
      planner: PLAN_D1,
      adjudicator: [VALID_RAW],
      critic: [CRITIC_AGREE],
    });

    const result = await service.analyzeCase("case-1", {}, ADMIN_USER as any);

    expect(service.getHealth().multiAgent).toBe(false);
    expect(text.generateJson).not.toHaveBeenCalled();
    expect(vision.generateJson).toHaveBeenCalledTimes(1);
    expect(result.agentTranscript).toBeUndefined();
  });

  describe("getAgentSteps", () => {
    it("ưu tiên bảng case_ai_agent_steps khi đã có vết", async () => {
      process.env.AI_MULTI_AGENT = "false";
      const { service, analysisRepo } = makeService(VALID_RAW, {});
      const view = {
        caseId: "case-1",
        runId: "run-1",
        startedAt: "2026-11-20T00:00:00.000Z",
        finishedAt: "2026-11-20T00:00:01.000Z",
        rounds: 1,
        steps: [],
      };
      analysisRepo.findAgentSteps.mockResolvedValue(view);

      await expect(service.getAgentSteps("case-1")).resolves.toEqual(view);
      expect(analysisRepo.findByCaseId).not.toHaveBeenCalled();
    });

    it("bảng chưa có/chưa migrate ⇒ lùi về agentTranscript trong payload bản phân tích", async () => {
      process.env.AI_MULTI_AGENT = "false";
      const transcript = {
        runId: "run-2",
        multiAgent: true,
        startedAt: "2026-11-20T00:00:00.000Z",
        finishedAt: "2026-11-20T00:00:01.000Z",
        rounds: 2,
        steps: [],
      };
      const { service, analysisRepo } = makeService(VALID_RAW, {});
      analysisRepo.findAgentSteps.mockRejectedValue(
        new Error('relation "case_ai_agent_steps" does not exist'),
      );
      analysisRepo.findByCaseId.mockResolvedValue({
        caseId: "case-1",
        caseNumber: "CASE-2026-000001",
        source: "MANUAL",
        createdAt: "2026-11-20T00:00:00.000Z",
        suggestion: { agentTranscript: transcript },
      });

      const view = await service.getAgentSteps("case-1");

      expect(view).toEqual({
        caseId: "case-1",
        runId: "run-2",
        startedAt: transcript.startedAt,
        finishedAt: transcript.finishedAt,
        rounds: 2,
        steps: [],
      });
    });

    it("không có vết ở đâu ⇒ trả view rỗng thay vì ném lỗi", async () => {
      process.env.AI_MULTI_AGENT = "false";
      const { service } = makeService(VALID_RAW, {});

      await expect(service.getAgentSteps("case-1")).resolves.toEqual({
        caseId: "case-1",
        runId: null,
        startedAt: null,
        finishedAt: null,
        rounds: 0,
        steps: [],
      });
    });
  });
});
