import { Test } from "@nestjs/testing";
import { HttpModule } from "@nestjs/axios";
import { GeminiClient } from "../../modules/assistant/infrastructure/gemini.client";
import { GlmClient } from "../../modules/assistant/infrastructure/glm.client";
import { DeepSeekClient } from "../../modules/assistant/infrastructure/deepseek.client";
import {
  adjudicatorUsesTextProvider,
  assistantLlmProvider,
  assistantTextLlmProvider,
  resolveTextLlmProvider,
} from "../../modules/assistant/infrastructure/llm.provider";
import {
  ASSISTANT_LLM,
  ASSISTANT_TEXT_LLM,
  AssistantLlmClient,
} from "../../modules/assistant/infrastructure/llm.types";

const ORIGINAL_ENV = { ...process.env };

/**
 * Kiểm tra DI thật của Nest: `AI_PROVIDER` phải cắm đúng client vào token
 * `ASSISTANT_LLM` mà `AssistantService` inject.
 */
describe("AssistantModule — chọn provider theo AI_PROVIDER", () => {
  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  async function resolve(): Promise<AssistantLlmClient> {
    const moduleRef = await Test.createTestingModule({
      imports: [HttpModule],
      providers: [GeminiClient, GlmClient, assistantLlmProvider],
    }).compile();
    return moduleRef.get<AssistantLlmClient>(ASSISTANT_LLM);
  }

  it("mặc định (không đặt AI_PROVIDER) ⇒ dùng GLM", async () => {
    process.env = { ...ORIGINAL_ENV };
    delete process.env.AI_PROVIDER;

    const client = await resolve();
    expect(client.provider).toBe("glm");
    expect(client.model).toBe("glm-4.6v");
  });

  it("AI_PROVIDER=gemini ⇒ dùng Gemini", async () => {
    process.env.AI_PROVIDER = "gemini";

    const client = await resolve();
    expect(client.provider).toBe("gemini");
  });

  it("chấp nhận chữ hoa và khoảng trắng thừa", async () => {
    process.env.AI_PROVIDER = "  GLM  ";

    const client = await resolve();
    expect(client.provider).toBe("glm");
  });
});

/**
 * Chọn provider cho **đường chữ** (Planner/Adjudicator/Critic): DeepSeek mặc
 * định, tự lùi về provider vision khi thiếu key để phân tích không bị chết.
 */
describe("resolveTextLlmProvider — chọn provider văn bản", () => {
  beforeAll(() => {
    process.env = { ...ORIGINAL_ENV };
    delete process.env.AI_TEXT_PROVIDER;
    delete process.env.AI_PROVIDER;
    delete process.env.DEEPSEEK_API_KEY;
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it("mặc định có DEEPSEEK_API_KEY ⇒ deepseek, không lùi", () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    expect(resolveTextLlmProvider()).toEqual({
      provider: "deepseek",
      fallbackReason: null,
    });
  });

  it("thiếu DEEPSEEK_API_KEY ⇒ lùi về provider vision và báo rõ lý do", () => {
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.AI_PROVIDER;
    expect(resolveTextLlmProvider()).toEqual({
      provider: "glm",
      fallbackReason: "MISSING_DEEPSEEK_API_KEY",
    });

    process.env.AI_PROVIDER = "gemini";
    expect(resolveTextLlmProvider()).toEqual({
      provider: "gemini",
      fallbackReason: "MISSING_DEEPSEEK_API_KEY",
    });
  });

  it("AI_TEXT_PROVIDER=glm|gemini ⇒ chủ động dùng provider đó cho đường chữ", () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    process.env.AI_TEXT_PROVIDER = "  GLM ";
    expect(resolveTextLlmProvider()).toEqual({
      provider: "glm",
      fallbackReason: "TEXT_PROVIDER_GLM",
    });

    process.env.AI_TEXT_PROVIDER = "gemini";
    expect(resolveTextLlmProvider()).toEqual({
      provider: "gemini",
      fallbackReason: "TEXT_PROVIDER_GLM",
    });
  });

  it("giá trị lạ ⇒ lùi về provider vision, báo UNSUPPORTED_PROVIDER", () => {
    process.env.AI_TEXT_PROVIDER = "openai";
    delete process.env.AI_PROVIDER;
    expect(resolveTextLlmProvider()).toEqual({
      provider: "glm",
      fallbackReason: "UNSUPPORTED_PROVIDER",
    });
  });

  it("adjudicatorUsesTextProvider: mặc định bật, chỉ tắt khi đặt 'vision'", () => {
    delete process.env.AI_ADJUDICATOR_PROVIDER;
    expect(adjudicatorUsesTextProvider()).toBe(true);

    process.env.AI_ADJUDICATOR_PROVIDER = "text";
    expect(adjudicatorUsesTextProvider()).toBe(true);

    process.env.AI_ADJUDICATOR_PROVIDER = " DeepSeek ";
    expect(adjudicatorUsesTextProvider()).toBe(true);

    process.env.AI_ADJUDICATOR_PROVIDER = "vision";
    expect(adjudicatorUsesTextProvider()).toBe(false);

    process.env.AI_ADJUDICATOR_PROVIDER = "glm";
    expect(adjudicatorUsesTextProvider()).toBe(false);
  });
});

describe("AssistantModule — DI cho ASSISTANT_TEXT_LLM", () => {
  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  async function resolve(): Promise<AssistantLlmClient> {
    const moduleRef = await Test.createTestingModule({
      imports: [HttpModule],
      providers: [
        DeepSeekClient,
        GeminiClient,
        GlmClient,
        assistantTextLlmProvider,
      ],
    }).compile();
    return moduleRef.get<AssistantLlmClient>(ASSISTANT_TEXT_LLM);
  }

  it("có DEEPSEEK_API_KEY ⇒ cắm DeepSeekClient", async () => {
    process.env = { ...ORIGINAL_ENV };
    process.env.DEEPSEEK_API_KEY = "test-key";
    delete process.env.AI_TEXT_PROVIDER;

    const client = await resolve();
    expect(client.provider).toBe("deepseek");
  });

  it("thiếu key ⇒ lùi về đúng client vision đang chọn", async () => {
    process.env = { ...ORIGINAL_ENV };
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.AI_TEXT_PROVIDER;
    delete process.env.AI_PROVIDER;

    expect((await resolve()).provider).toBe("glm");

    process.env.AI_PROVIDER = "gemini";
    expect((await resolve()).provider).toBe("gemini");
  });
});
