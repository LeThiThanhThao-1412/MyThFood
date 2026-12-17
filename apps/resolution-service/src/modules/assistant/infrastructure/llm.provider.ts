import { Provider } from "@nestjs/common";
import { GeminiClient } from "./gemini.client";
import { GlmClient } from "./glm.client";
import { DeepSeekClient } from "./deepseek.client";
import {
  ASSISTANT_LLM,
  ASSISTANT_TEXT_LLM,
  AssistantLlmClient,
  TextLlmFallbackReason,
} from "./llm.types";

/**
 * Nhà cung cấp LLM đang chọn theo `AI_PROVIDER` (mặc định `glm` = Zhipu).
 *
 * Tách khỏi `assistant.module.ts` để test DI được mà không cần DB/service ngoài.
 */
export function resolveLlmProvider(): "glm" | "gemini" {
  return (process.env.AI_PROVIDER ?? "glm").trim().toLowerCase() === "gemini"
    ? "gemini"
    : "glm";
}

export type TextProviderName = "deepseek" | "glm" | "gemini";

export interface TextLlmResolution {
  /** Provider thực tế sẽ phục vụ các tác nhân văn bản. */
  provider: TextProviderName;
  /** `null` = DeepSeek đang chạy bình thường. */
  fallbackReason: TextLlmFallbackReason;
}

/**
 * Chọn provider cho các tác nhân **văn bản** (EvidencePlanner / Adjudicator / Critic).
 *
 * - `AI_TEXT_PROVIDER` trống hoặc `deepseek` (mặc định): dùng DeepSeek — nhưng chỉ
 *   khi có `DEEPSEEK_API_KEY`; thiếu key thì **tự lùi** về provider vision hiện
 *   hành (`AI_PROVIDER`) và báo `MISSING_DEEPSEEK_API_KEY` để `/assistant/health`
 *   hiển thị đúng cho admin.
 * - `glm` / `gemini`: chủ động dùng provider đó cho đường chữ (`TEXT_PROVIDER_GLM`).
 * - Giá trị khác: lùi về provider vision, báo `UNSUPPORTED_PROVIDER`.
 *
 * Vì sao lùi chứ không ném lỗi: phân tích vụ việc vẫn phải chạy được (và các
 * tác nhân văn bản vẫn có model để dùng) ngay cả khi DeepSeek chưa được cấu hình.
 */
export function resolveTextLlmProvider(): TextLlmResolution {
  const raw = (process.env.AI_TEXT_PROVIDER ?? "").trim().toLowerCase();

  if (raw === "" || raw === "deepseek") {
    if ((process.env.DEEPSEEK_API_KEY ?? "").trim().length === 0) {
      return {
        provider: resolveLlmProvider(),
        fallbackReason: "MISSING_DEEPSEEK_API_KEY",
      };
    }
    return { provider: "deepseek", fallbackReason: null };
  }

  if (raw === "glm" || raw === "gemini") {
    return { provider: raw, fallbackReason: "TEXT_PROVIDER_GLM" };
  }

  return {
    provider: resolveLlmProvider(),
    fallbackReason: "UNSUPPORTED_PROVIDER",
  };
}

/**
 * Adjudicator có dùng provider văn bản (DeepSeek) không.
 *
 * Mặc định **có** (quyết định (c)); đặt `AI_ADJUDICATOR_PROVIDER=vision` để quay
 * lại dùng đúng client vision (GLM/Gemini) cho lượt suy luận chính.
 */
export function adjudicatorUsesTextProvider(): boolean {
  const raw = (process.env.AI_ADJUDICATOR_PROVIDER ?? "").trim().toLowerCase();
  if (raw === "" || raw === "text" || raw === "deepseek") return true;
  return false;
}

/** Provider DI cho token `ASSISTANT_LLM`: cắm đúng client theo `AI_PROVIDER`. */
export const assistantLlmProvider: Provider = {
  provide: ASSISTANT_LLM,
  inject: [GeminiClient, GlmClient],
  useFactory: (gemini: GeminiClient, glm: GlmClient): AssistantLlmClient =>
    resolveLlmProvider() === "gemini" ? gemini : glm,
};

/**
 * Provider DI cho token `ASSISTANT_TEXT_LLM`: cắm client văn bản theo
 * `resolveTextLlmProvider()` (DeepSeek mặc định, lùi về GLM/Gemini khi thiếu key).
 */
export const assistantTextLlmProvider: Provider = {
  provide: ASSISTANT_TEXT_LLM,
  inject: [DeepSeekClient, GeminiClient, GlmClient],
  useFactory: (
    deepseek: DeepSeekClient,
    gemini: GeminiClient,
    glm: GlmClient,
  ): AssistantLlmClient => {
    const { provider } = resolveTextLlmProvider();
    if (provider === "deepseek") return deepseek;
    return provider === "gemini" ? gemini : glm;
  },
};
