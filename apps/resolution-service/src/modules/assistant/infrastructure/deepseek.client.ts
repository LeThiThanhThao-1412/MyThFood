import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { HttpService } from "@nestjs/axios";
import { firstValueFrom } from "rxjs";
import {
  AssistantLlmClient,
  LlmJsonRequest,
  LlmJsonResponse,
  LlmUsage,
} from "./llm.types";
import {
  envNumber,
  isRetryableStatus,
  retryDelayMs,
  shorten,
  sleep,
} from "./llm.retry";

/**
 * Client gọi DeepSeek qua API tương thích OpenAI (`POST {apiBase}/chat/completions`).
 *
 * Vì sao thêm DeepSeek (tầng đa tác nhân):
 * - **Chỉ đọc chữ**: DeepSeek không nhận ảnh ⇒ mọi lượt đọc ảnh bằng chứng vẫn do
 *   client vision (GLM/Gemini, token `ASSISTANT_LLM`) đảm nhận. Client này là
 *   provider cho các tác nhân **văn bản** (EvidencePlanner / Adjudicator / Critic).
 * - Rẻ và nhanh hơn cho các lượt suy luận chữ ngắn ⇒ Planner/Critic chạy được
 *   nhiều vòng mà không đội chi phí.
 * - Có `response_format: { type: "json_object" }` — nhưng DeepSeek **yêu cầu
 *   prompt phải chứa chữ "json"** thì mới trả JSON hợp lệ. `withSchemaHint()`
 *   luôn chèn câu chứa chữ JSON; `ensureJsonKeyword()` kiểm tra lại lần cuối
 *   (unit test khoá hành vi này cho cả prompt Adjudicator và Critic).
 * - Có tham số `thinking: { type: "disabled" }` để tắt suy luận dài. Một số bản
 *   model/endpoint không nhận tham số này (HTTP 400) ⇒ client tự gọi lại **1 lần**
 *   không kèm `thinking` và ghi chú lại, không làm hỏng lượt phân tích.
 * - Khi tắt thinking, `max_tokens` giữ đúng theo yêu cầu; khi bật thinking phải
 *   nâng sàn token đủ chỗ cho phần suy luận (nếu không JSON bị cắt giữa chừng).
 *
 * Key lấy từ `DEEPSEEK_API_KEY`. Thiếu key ⇒ provider DI lùi về GLM (xem
 * `llm.provider.ts`), client này không bao giờ được chọn khi thiếu key.
 */
const DEEPSEEK_DEFAULT_BASE = "https://api.deepseek.com";
const DEEPSEEK_DEFAULT_MODEL = "deepseek-flash";

/**
 * Model dự phòng mặc định khi model chính không dùng được (bị gỡ, quá tải).
 * Cùng họ DeepSeek nên schema/JSON mode tương thích.
 */
const DEEPSEEK_DEFAULT_FALLBACKS = ["deepseek-v4-pro"];

/** Sàn token cho lượt bật thinking — phần suy luận cũng trừ vào `max_tokens`. */
const THINKING_MIN_TOKENS = 8192;

/** Trần token an toàn cho model chữ (tránh 400 do vượt giới hạn model). */
const MAX_TOKENS_CEILING = 16384;

type DeepSeekThinking = "auto" | "disabled" | "enabled";

interface DeepSeekCallOptions {
  /** Thêm câu "chỉ trả JSON" vào system (lượt thử lại khi JSON hỏng). */
  strictJson?: boolean;
  /** Tắt thinking ở lượt này bất kể cấu hình. */
  noThinking?: boolean;
  /** Bỏ hẳn tham số `thinking` (endpoint/model không nhận tham số này). */
  omitThinking?: boolean;
}

@Injectable()
export class DeepSeekClient implements AssistantLlmClient {
  private readonly logger = new Logger(DeepSeekClient.name);

  constructor(private readonly httpService: HttpService) {}

  readonly provider = "deepseek";

  /** Tên biến môi trường chứa key — hiển thị ở `/assistant/health`. */
  readonly apiKeyEnv = "DEEPSEEK_API_KEY";

  get apiKey(): string {
    return (process.env.DEEPSEEK_API_KEY ?? "").trim();
  }

  get hasApiKey(): boolean {
    return this.apiKey.length > 0;
  }

  /** Model chữ mặc định (`DEEPSEEK_MODEL`, mặc định `deepseek-flash`). */
  get model(): string {
    return (process.env.DEEPSEEK_MODEL ?? "").trim() || DEEPSEEK_DEFAULT_MODEL;
  }

  /**
   * DeepSeek không nhận ảnh ⇒ không có model vision. Trả `undefined` để
   * `/assistant/health` và tầng trên biết provider này chỉ đọc chữ.
   */
  get visionModel(): string | undefined {
    return undefined;
  }

  get apiBase(): string {
    const raw =
      (process.env.DEEPSEEK_API_BASE ?? "").trim() || DEEPSEEK_DEFAULT_BASE;
    return raw.replace(/\/+$/, "");
  }

  get enabled(): boolean {
    return (
      (process.env.AI_ASSISTANT_ENABLED ?? "false").trim().toLowerCase() ===
      "true"
    );
  }

  get maxEvidenceImages(): number {
    return envNumber("AI_ASSISTANT_MAX_IMAGES", 4, 0, 8);
  }

  private get timeoutMs(): number {
    return envNumber("DEEPSEEK_TIMEOUT_MS", 90000, 1000);
  }

  /** Số lần gọi **mỗi** model (tính cả lần đầu). */
  get maxAttempts(): number {
    return envNumber("DEEPSEEK_MAX_ATTEMPTS", 2, 1, 5);
  }

  private get retryBaseMs(): number {
    return envNumber("DEEPSEEK_RETRY_BASE_MS", 1200, 0, 30000);
  }

  /**
   * Chế độ suy nghĩ: `disabled` (mặc định — trả JSON ngay, nhanh, rẻ),
   * `enabled` (suy luận dài), `auto` (không gửi tham số `thinking`).
   *
   * Vì sao mặc định **`disabled`** (và `.env.example` cũng đặt `disabled`):
   * - `reasoning_content` bị tính chung vào `max_tokens`. Chỉ khi client *gửi*
   *   `thinking: { type: "enabled" }` thì `maxTokensFor()` mới nâng sàn lên
   *   `THINKING_MIN_TOKENS`; với `auto` (bỏ hẳn tham số) server có thể tự bật
   *   suy luận mà client không biết ⇒ phần suy luận ăn hết chỗ, JSON bị cắt
   *   (`finish_reason=length`, `content` rỗng) ⇒ tốn thêm 1 lượt gọi retry.
   * - Tác nhân văn bản chỉ cần trả JSON ngắn theo schema: suy luận dài không
   *   thêm năng lực, chỉ đội latency/token.
   * - Tương thích model dự phòng (`deepseek-v4-pro`): nếu model/endpoint không
   *   nhận tham số `thinking`, `postModel()` tự gọi lại 1 lần không kèm tham số
   *   này (HTTP 400 có chữ "thinking") — nên `disabled` không làm hỏng lượt gọi.
   */
  get thinking(): DeepSeekThinking {
    const raw = (process.env.DEEPSEEK_THINKING ?? "").trim().toLowerCase();
    if (raw === "disabled" || raw === "enabled" || raw === "auto") return raw;
    return "disabled";
  }

  /**
   * Model dự phòng (`DEEPSEEK_FALLBACK_MODELS`, mặc định `deepseek-v4-pro`).
   * Đặt `none` để tắt chuỗi dự phòng.
   */
  get fallbackModels(): string[] {
    const raw = (process.env.DEEPSEEK_FALLBACK_MODELS ?? "").trim();
    if (raw.toLowerCase() === "none") return [];
    const list = raw
      ? raw.split(",").map((m) => m.trim())
      : [...DEEPSEEK_DEFAULT_FALLBACKS];
    return [...new Set(list.filter((m) => m.length > 0))];
  }

  assertReady(): void {
    if (!this.enabled) {
      throw new ServiceUnavailableException(
        "Trợ lý AI đang tắt (AI_ASSISTANT_ENABLED=false).",
      );
    }
    if (!this.hasApiKey) {
      throw new ServiceUnavailableException(
        "Thiếu DEEPSEEK_API_KEY — thêm key vào .env rồi restart service.",
      );
    }
  }

  async generateJson<T>(request: LlmJsonRequest): Promise<LlmJsonResponse<T>> {
    this.assertReady();

    const images = request.images ?? [];
    if (images.length === 0) {
      return {
        ...(await this.callWithJsonRetry<T>(request, {})),
        imagesUsed: 0,
      };
    }

    // DeepSeek chỉ đọc chữ: bỏ ảnh, đi đường chữ và nói rõ vì sao bỏ ảnh để tầng
    // trên không hiểu nhầm là model đã nhìn ảnh.
    const response = await this.callWithJsonRetry<T>(
      { ...request, images: [] },
      {},
    );
    return {
      ...response,
      imagesUsed: 0,
      imageFailure: {
        reason: "VISION_DISABLED",
        detail: "deepseek text-only (không nhận ảnh)",
        modelsTried: [],
        retryable: false,
      },
      notes: [
        ...(response.notes ?? []),
        `Không phân tích ${images.length} ảnh bằng chứng (DeepSeek chỉ đọc chữ) — kết quả chỉ dựa trên dữ liệu chữ.`,
      ],
    };
  }

  /**
   * Gọi model; nếu model trả **JSON hỏng** thì thử lại **một lần** với:
   * tắt thinking + nhắc chỉ trả JSON.
   */
  private async callWithJsonRetry<T>(
    request: LlmJsonRequest,
    options: DeepSeekCallOptions,
  ): Promise<LlmJsonResponse<T>> {
    try {
      return await this.callModels<T>(request, options);
    } catch (err: any) {
      if (!this.isJsonError(err)) throw err;

      this.logger.warn(
        "DeepSeek trả JSON không hợp lệ — thử lại 1 lần với “chỉ JSON” và tắt thinking.",
      );
      return this.callModels<T>(request, {
        ...options,
        strictJson: true,
        noThinking: true,
      });
    }
  }

  /** Thử lần lượt các model: model chính trước, rồi tới model dự phòng. */
  private async callModels<T>(
    request: LlmJsonRequest,
    options: DeepSeekCallOptions,
  ): Promise<LlmJsonResponse<T>> {
    const primary = this.model;
    const chain = [
      primary,
      ...this.fallbackModels.filter((m) => m !== primary),
    ];
    const endpoint = `${this.apiBase}/chat/completions`;
    let lastError: any = null;

    for (let index = 0; index < chain.length; index += 1) {
      const model = chain[index] as string;
      const isLast = index === chain.length - 1;

      let result: { payload: any; notes: string[] };
      try {
        result = await this.postModel(model, endpoint, request, options);
      } catch (err: any) {
        lastError = err;

        // Key sai/bị thu hồi ⇒ lỗi cấu hình: đổi model cũng vô ích.
        if (this.isKeyProblem(err)) {
          throw this.toHttpException(err, chain.slice(0, index + 1));
        }
        // Lỗi nội dung JSON: đổi model không chắc sửa được — để tầng retry JSON lo.
        if (this.isJsonError(err)) throw err;

        if (isLast || !this.shouldTryNextModel(err)) {
          throw this.toHttpException(err, chain.slice(0, index + 1));
        }
        this.logger.warn(
          `DeepSeek "${model}" không dùng được (${this.describeError(err)}) — ` +
            `chuyển sang model dự phòng "${chain[index + 1]}".`,
        );
        continue;
      }

      const payload = result.payload ?? {};
      const finishReason = payload?.choices?.[0]?.finish_reason;
      const rawText = this.extractContent(payload, model);
      const data = this.parseJson<T>(rawText, model, finishReason);

      return {
        data,
        rawText,
        model,
        endpoint,
        usage: this.toUsage(payload),
        ...(result.notes.length > 0 ? { notes: result.notes } : {}),
      };
    }

    throw this.toHttpException(lastError, chain);
  }

  /**
   * Gọi 1 model; nếu model/endpoint không nhận tham số `thinking` (HTTP 400) thì
   * gọi lại **một lần** không kèm tham số đó và ghi chú lại.
   */
  private async postModel(
    model: string,
    endpoint: string,
    request: LlmJsonRequest,
    options: DeepSeekCallOptions,
  ): Promise<{ payload: any; notes: string[] }> {
    const notes: string[] = [];
    let omitThinking = options.omitThinking === true;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const body = this.buildBody(model, request, { ...options, omitThinking });
      try {
        const response = await this.postWithRetry(endpoint, body);
        return { payload: response?.data ?? {}, notes };
      } catch (err: any) {
        if (!omitThinking && this.isThinkingRejected(err)) {
          omitThinking = true;
          notes.push(
            "DeepSeek không nhận tham số thinking — đã gọi lại không kèm tham số này.",
          );
          continue;
        }
        throw err;
      }
    }

    throw new ServiceUnavailableException("Không gọi được DeepSeek.");
  }

  /** Dựng body theo chuẩn OpenAI chat/completions. */
  private buildBody(
    model: string,
    request: LlmJsonRequest,
    options: DeepSeekCallOptions,
  ): Record<string, unknown> {
    const thinking = options.omitThinking ? null : this.thinkingParam(options);
    const body: Record<string, unknown> = {
      model,
      messages: [
        {
          role: "system",
          content: this.withSchemaHint(request, options.strictJson),
        },
        { role: "user", content: request.prompt },
      ],
      // JSON cứng. DeepSeek chỉ tôn trọng json_object khi prompt có chữ "json"
      // — `withSchemaHint` bảo đảm điều đó (xem `ensureJsonKeyword`).
      response_format: { type: "json_object" },
      max_tokens: this.maxTokensFor(request, thinking),
    };
    // Khi bật thinking, nhiệt độ do model tự quyết ⇒ không gửi `temperature`.
    if (!thinking || thinking.type === "disabled") {
      body.temperature = request.temperature ?? 0.2;
    }
    if (thinking) body.thinking = thinking;
    return body;
  }

  private thinkingParam(options: DeepSeekCallOptions): { type: string } | null {
    if (options.noThinking) return { type: "disabled" };
    switch (this.thinking) {
      case "auto":
        return null;
      case "enabled":
        return { type: "enabled" };
      default:
        return { type: "disabled" };
    }
  }

  /**
   * Token đầu ra: tắt thinking ⇒ đúng theo yêu cầu; bật thinking ⇒ nâng sàn để
   * phần suy luận không ăn hết chỗ của JSON (bị cắt ⇒ JSON hỏng).
   */
  private maxTokensFor(
    request: LlmJsonRequest,
    thinking: { type: string } | null,
  ): number {
    const requested = request.maxOutputTokens ?? 4096;
    if (thinking && thinking.type === "enabled") {
      return Math.min(
        MAX_TOKENS_CEILING,
        Math.max(requested, THINKING_MIN_TOKENS),
      );
    }
    return Math.min(MAX_TOKENS_CEILING, requested);
  }

  /**
   * Thêm danh sách field của JSON Schema vào system instruction và bảo đảm
   * prompt có chữ "json" (điều kiện bắt buộc của `response_format: json_object`).
   */
  private withSchemaHint(request: LlmJsonRequest, strictJson = false): string {
    const fields = this.renderSchema(request.schema);
    const required = Array.isArray((request.schema as any)?.required)
      ? ((request.schema as any).required as string[])
      : [];

    const parts: string[] = [request.systemInstruction];
    if (fields) {
      parts.push(
        "BẮT BUỘC trả về MỘT object JSON đúng các field sau, giữ nguyên tên field, " +
          "không thêm field khác, không bọc trong markdown:\n" +
          `{ ${fields} }\n` +
          (required.length ? `Field bắt buộc: ${required.join(", ")}.` : ""),
      );
    }
    if (strictJson) {
      parts.push(
        "LẦN TRƯỚC BẠN ĐÃ TRẢ JSON KHÔNG HỢP LỆ. Lần này chỉ trả về DUY NHẤT một object JSON " +
          "hợp lệ: không markdown, không giải thích, không bỏ dở giữa chừng, không thêm chữ ngoài JSON.",
      );
    }

    return this.ensureJsonKeyword(parts.join("\n\n"), request.prompt);
  }

  /** Chèn câu nhắc JSON nếu cả system lẫn prompt đều không có chữ "json". */
  private ensureJsonKeyword(system: string, prompt: string): string {
    if (/json/i.test(system) || /json/i.test(prompt ?? "")) return system;
    return (
      `${system}\n\n` +
      "Trả về đúng một object JSON hợp lệ, không thêm chữ nào ngoài JSON."
    );
  }

  /** Mô tả JSON Schema bằng chữ (đệ quy tối đa 2 cấp để prompt không phình). */
  private renderSchema(schema: Record<string, unknown>, depth = 0): string {
    const properties = (schema as any)?.properties as
      | Record<string, any>
      | undefined;
    if (!properties) return "";

    return Object.entries(properties)
      .map(([key, raw]) => {
        const value = raw as any;
        const type = Array.isArray(value?.enum)
          ? `enum(${value.enum.join("|")})`
          : String(value?.type ?? "any");

        let nested = "";
        if (depth < 2 && value?.type === "array" && value?.items?.properties) {
          nested = ` [{ ${this.renderSchema(value.items, depth + 1)} }]`;
        } else if (depth < 2 && value?.properties) {
          nested = ` { ${this.renderSchema(value, depth + 1)} }`;
        }
        return `"${key}": ${type}${nested}`;
      })
      .join(", ");
  }

  /** Lấy câu trả lời của model (bỏ qua `reasoning_content`). */
  private extractContent(payload: any, model: string): string {
    const choice = payload?.choices?.[0];
    const content = choice?.message?.content;
    const text = typeof content === "string" ? content.trim() : "";

    if (!text) {
      const finishReason = choice?.finish_reason ?? "n/a";
      const reasoning = String(choice?.message?.reasoning_content ?? "").trim();
      throw this.jsonError(
        `DeepSeek "${model}" không trả về nội dung (finish_reason=${finishReason}).` +
          (reasoning
            ? " Model chỉ kịp trả phần suy luận — đặt DEEPSEEK_THINKING=disabled hoặc tăng max_tokens."
            : ""),
      );
    }

    if (choice?.finish_reason && choice.finish_reason !== "stop") {
      this.logger.warn(
        `DeepSeek finish_reason=${choice.finish_reason} — JSON có thể không đầy đủ`,
      );
    }

    return text;
  }

  /** Parse JSON; cắt khối ```json … ``` hoặc văn bản thừa nếu có. */
  private parseJson<T>(
    rawText: string,
    model: string,
    finishReason?: string,
  ): T {
    try {
      return JSON.parse(rawText) as T;
    } catch {
      const start = rawText.indexOf("{");
      const end = rawText.lastIndexOf("}");
      if (start >= 0 && end > start) {
        try {
          const sliced = JSON.parse(rawText.slice(start, end + 1)) as T;
          this.logger.warn("DeepSeek trả JSON kèm văn bản thừa — đã tự cắt.");
          return sliced;
        } catch {
          /* rơi xuống dưới */
        }
      }
      throw this.jsonError(
        `DeepSeek "${model}" trả về nội dung không phải JSON hợp lệ ` +
          `(finish_reason=${finishReason ?? "n/a"}, ${rawText.length} ký tự). ` +
          `Đoạn đầu: ${shorten(rawText, 140)}`,
      );
    }
  }

  private toUsage(payload: any): LlmUsage {
    return {
      promptTokens: payload?.usage?.prompt_tokens ?? null,
      outputTokens: payload?.usage?.completion_tokens ?? null,
      totalTokens: payload?.usage?.total_tokens ?? null,
    };
  }

  /** Gọi endpoint, thử lại khi lỗi tạm thời (429/5xx/lỗi mạng). */
  private async postWithRetry(
    endpoint: string,
    body: Record<string, unknown>,
  ): Promise<any> {
    let lastError: any = null;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      try {
        return await firstValueFrom(
          this.httpService.post(endpoint, body, {
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${this.apiKey}`,
            },
            timeout: this.timeoutMs,
          }),
        );
      } catch (err: any) {
        lastError = err;

        if (
          this.isKeyProblem(err) ||
          !isRetryableStatus(err?.response?.status)
        ) {
          throw err;
        }
        if (attempt >= this.maxAttempts) break;

        const waitMs = retryDelayMs(
          this.retryBaseMs,
          attempt,
          this.headersOf(err),
        );
        this.logger.warn(
          `DeepSeek lỗi tạm thời (${this.describeError(err)}) — ` +
            `thử lại ${attempt + 1}/${this.maxAttempts} sau ${waitMs}ms.`,
        );
        await sleep(waitMs);
      }
    }

    throw lastError;
  }

  /** Lỗi nội dung do JSON hỏng/model trả rỗng — chỉ retry đúng loại này. */
  private jsonError(message: string): BadGatewayException {
    const error = new BadGatewayException(message) as BadGatewayException & {
      isJsonError?: boolean;
    };
    error.isJsonError = true;
    return error;
  }

  private isJsonError(err: any): boolean {
    return err?.isJsonError === true;
  }

  private headersOf(err: any): Record<string, unknown> | undefined {
    const headers = err?.response?.headers;
    return headers && typeof headers === "object" ? headers : undefined;
  }

  private messageOf(err: any): string {
    return String(
      err?.response?.data?.error?.message ??
        err?.response?.data?.message ??
        err?.message ??
        "",
    );
  }

  /** Key sai/bị thu hồi: HTTP 401/403 hoặc thông báo xác thực. */
  private isKeyProblem(err: any): boolean {
    const status = Number(err?.response?.status);
    if (status === 401 || status === 403) return true;
    return /api[\s_-]?key|unauthor|forbidden|authentication/i.test(
      this.messageOf(err),
    );
  }

  /** Endpoint/model không nhận tham số `thinking` ⇒ gọi lại không kèm tham số. */
  private isThinkingRejected(err: any): boolean {
    if (Number(err?.response?.status) !== 400) return false;
    return /thinking/i.test(this.messageOf(err));
  }

  /** Lỗi thuộc về *model* ⇒ nên thử model kế tiếp trong chuỗi dự phòng. */
  private shouldTryNextModel(err: any): boolean {
    const status = Number(err?.response?.status);
    if (status === 404 || status === 402) return true;
    if (isRetryableStatus(status)) return true;
    return /model[\s\S]*(not\s*exist|not\s*found|does not exist|invalid)|invalid[\s\S]*model|model_not_found/i.test(
      this.messageOf(err),
    );
  }

  private describeError(err: any): string {
    const status = Number(err?.response?.status);
    if (Number.isFinite(status) && status > 0) return String(status);
    const transport =
      /ECONN|EAI_AGAIN|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|socket|timeout/i.test(
        String(err?.code ?? err?.message ?? ""),
      );
    return transport ? "mạng" : "lỗi";
  }

  /** Chuyển lỗi HTTP thành exception đọc được cho admin. */
  private toHttpException(err: any, triedModels: string[]): Error {
    const status = Number(err?.response?.status) || 0;
    const rawMessage = this.messageOf(err);
    const message = shorten(rawMessage || "unknown error");
    const triedNote =
      triedModels.length > 1 ? ` | models: ${triedModels.join(" → ")}` : "";

    this.logger.error(
      `DeepSeek call failed (${status || "n/a"})${triedNote}: ${message}`,
    );

    const offendingModel = triedModels[triedModels.length - 1] ?? this.model;

    if (this.isKeyProblem(err)) {
      return new ServiceUnavailableException(
        `DEEPSEEK_API_KEY không hợp lệ hoặc đã bị thu hồi: ${message}`,
      );
    }
    if (status === 402 || /insufficient\s*balance|余额不足/i.test(rawMessage)) {
      return new ServiceUnavailableException(
        `Tài khoản DeepSeek hết số dư (402): ${message} — nạp thêm hoặc đặt AI_TEXT_PROVIDER=glm để quay lại GLM.`,
      );
    }
    if (
      status === 404 ||
      /model[\s\S]*(not\s*exist|not\s*found|does not exist)|model_not_found/i.test(
        rawMessage,
      )
    ) {
      return new ServiceUnavailableException(
        `Không tìm thấy model DeepSeek "${offendingModel}" (${status || "n/a"}): ${message} — ` +
          "kiểm tra DEEPSEEK_MODEL/DEEPSEEK_FALLBACK_MODELS (hoặc đặt AI_TEXT_PROVIDER=glm).",
      );
    }
    if (status === 429) {
      return new ServiceUnavailableException(
        `DeepSeek vượt hạn mức (429): ${message} — đợi ít phút rồi thử lại.`,
      );
    }
    if (status >= 500) {
      return new ServiceUnavailableException(
        `DeepSeek tạm thời quá tải (${status}): ${message} — đợi 30–60 giây rồi thử lại.`,
      );
    }
    return new ServiceUnavailableException(
      `Không gọi được DeepSeek: ${message}`,
    );
  }
}
