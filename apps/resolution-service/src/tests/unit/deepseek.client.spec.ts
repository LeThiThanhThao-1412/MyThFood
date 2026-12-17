import { of, throwError } from "rxjs";
import { DeepSeekClient } from "../../modules/assistant/infrastructure/deepseek.client";

const ORIGINAL_ENV = { ...process.env };

function makeClient(
  postImpl: (url: string, body: any, config: any) => unknown,
) {
  const httpService = { post: jest.fn(postImpl) } as any;
  return { client: new DeepSeekClient(httpService), httpService };
}

/** Phản hồi OpenAI-compatible thành công. */
function dsOk(content: string, finishReason = "stop") {
  return of({
    data: {
      choices: [
        { finish_reason: finishReason, index: 0, message: { content } },
      ],
      usage: { prompt_tokens: 21, completion_tokens: 9, total_tokens: 30 },
    },
  });
}

function dsFail(
  status: number,
  message: string,
  headers: Record<string, string> = {},
) {
  return throwError(() => ({
    response: { status, headers, data: { error: { message } } },
  }));
}

const REQUEST = {
  systemInstruction: "sys",
  prompt: "prompt",
  schema: {
    type: "object",
    properties: {
      agreement: { type: "string", enum: ["AGREE", "REVISE"] },
      issues: {
        type: "array",
        items: {
          type: "object",
          properties: { type: { type: "string" }, detail: { type: "string" } },
        },
      },
    },
    required: ["agreement"],
  },
};

describe("DeepSeekClient", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.AI_ASSISTANT_ENABLED = "true";
    process.env.DEEPSEEK_API_KEY = "test-key";
    delete process.env.DEEPSEEK_MODEL;
    delete process.env.DEEPSEEK_API_BASE;
    delete process.env.DEEPSEEK_FALLBACK_MODELS;
    delete process.env.DEEPSEEK_MAX_ATTEMPTS;
    delete process.env.DEEPSEEK_RETRY_BASE_MS;
    delete process.env.DEEPSEEK_THINKING;
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  describe("cấu hình", () => {
    it("mặc định: chỉ đọc chữ, model deepseek-flash, tắt thinking, có 1 model dự phòng", () => {
      const { client } = makeClient(() => dsOk("{}"));

      expect(client.provider).toBe("deepseek");
      expect(client.model).toBe("deepseek-flash");
      expect(client.visionModel).toBeUndefined();
      expect(client.apiBase).toBe("https://api.deepseek.com");
      expect(client.thinking).toBe("disabled");
      expect(client.fallbackModels).toEqual(["deepseek-v4-pro"]);
      expect(client.enabled).toBe(true);
      expect(client.hasApiKey).toBe(true);
    });

    it("DEEPSEEK_FALLBACK_MODELS=none tắt chuỗi dự phòng", () => {
      process.env.DEEPSEEK_FALLBACK_MODELS = "none";
      const { client } = makeClient(() => dsOk("{}"));
      expect(client.fallbackModels).toEqual([]);
    });

    it("assertReady ném lỗi khi assistant bị tắt hoặc thiếu key", () => {
      process.env.AI_ASSISTANT_ENABLED = "false";
      const { client } = makeClient(() => dsOk("{}"));
      expect(() => client.assertReady()).toThrow(/AI_ASSISTANT_ENABLED/);

      process.env.AI_ASSISTANT_ENABLED = "true";
      process.env.DEEPSEEK_API_KEY = "";
      expect(() => client.assertReady()).toThrow(/DEEPSEEK_API_KEY/);
    });
  });

  describe("generateJson", () => {
    it("gọi /chat/completions với Bearer, json_object, thinking=disabled và parse JSON", async () => {
      const { client, httpService } = makeClient(() =>
        dsOk('{"agreement":"AGREE","issues":[]}'),
      );

      const result = await client.generateJson<{ agreement: string }>(REQUEST);

      const [url, body, config] = httpService.post.mock.calls[0];
      expect(url).toBe("https://api.deepseek.com/chat/completions");
      expect(config.headers.Authorization).toBe("Bearer test-key");
      expect(body.model).toBe("deepseek-flash");
      expect(body.response_format).toEqual({ type: "json_object" });
      expect(body.thinking).toEqual({ type: "disabled" });
      expect(body.temperature).toBe(0.2);
      expect(body.max_tokens).toBe(4096);
      // System instruction phải kèm danh sách field của schema (enum hiện rõ).
      expect(body.messages[0].role).toBe("system");
      expect(body.messages[0].content).toContain("enum(AGREE|REVISE)");
      expect(body.messages[0].content).toContain("Field bắt buộc: agreement");
      expect(body.messages[1]).toEqual({ role: "user", content: "prompt" });

      expect(result.data).toEqual({ agreement: "AGREE", issues: [] });
      expect(result.model).toBe("deepseek-flash");
      expect(result.rawText).toBe('{"agreement":"AGREE","issues":[]}');
      expect(result.usage).toEqual({
        promptTokens: 21,
        outputTokens: 9,
        totalTokens: 30,
      });
    });

    it("chèn câu nhắc JSON khi cả system lẫn prompt đều không có chữ 'json'", async () => {
      const { client, httpService } = makeClient(() => dsOk("{}"));

      await client.generateJson({
        systemInstruction: "Bạn là trợ lý",
        prompt: "Đọc dữ liệu và trả lời",
        schema: {},
      });

      const body = httpService.post.mock.calls[0][1];
      expect(body.messages[0].content).toMatch(/JSON/);
    });

    it("lấy JSON trong khối markdown có văn bản thừa", async () => {
      const { client } = makeClient(() =>
        dsOk('Đây là kết quả:\n```json\n{"agreement":"REVISE"}\n```'),
      );

      const result = await client.generateJson<{ agreement: string }>(REQUEST);
      expect(result.data).toEqual({ agreement: "REVISE" });
    });
  });

  describe("chế độ thinking", () => {
    it("auto ⇒ không gửi tham số thinking, vẫn gửi temperature", async () => {
      process.env.DEEPSEEK_THINKING = "auto";
      const { client, httpService } = makeClient(() => dsOk("{}"));

      await client.generateJson(REQUEST);

      const body = httpService.post.mock.calls[0][1];
      expect(body.thinking).toBeUndefined();
      expect(body.temperature).toBe(0.2);
      expect(body.max_tokens).toBe(4096);
    });

    it("enabled ⇒ gửi thinking=type enabled, bỏ temperature và nâng sàn token", async () => {
      process.env.DEEPSEEK_THINKING = "enabled";
      const { client, httpService } = makeClient(() => dsOk("{}"));

      await client.generateJson({ ...REQUEST, maxOutputTokens: 1024 });

      const body = httpService.post.mock.calls[0][1];
      expect(body.thinking).toEqual({ type: "enabled" });
      expect(body.temperature).toBeUndefined();
      expect(body.max_tokens).toBe(8192);
    });

    it("model/endpoint từ chối tham số thinking (400) ⇒ gọi lại 1 lần không kèm tham số", async () => {
      let call = 0;
      const { client, httpService } = makeClient(() => {
        call += 1;
        return call === 1
          ? dsFail(400, "Invalid parameter: thinking is not supported")
          : dsOk('{"agreement":"AGREE"}');
      });

      const result = await client.generateJson<{ agreement: string }>(REQUEST);

      expect(httpService.post).toHaveBeenCalledTimes(2);
      expect(httpService.post.mock.calls[0][1].thinking).toEqual({
        type: "disabled",
      });
      expect(httpService.post.mock.calls[1][1].thinking).toBeUndefined();
      expect(httpService.post.mock.calls[1][1].temperature).toBe(0.2);
      expect(result.data).toEqual({ agreement: "AGREE" });
      expect((result.notes ?? []).join(" ")).toMatch(
        /không nhận tham số thinking/,
      );
    });
  });

  describe("retry JSON & fallback model", () => {
    it("JSON hỏng lần đầu ⇒ thử lại 1 lần với 'chỉ JSON' + tắt thinking", async () => {
      let call = 0;
      const { client, httpService } = makeClient(() => {
        call += 1;
        return call === 1
          ? dsOk("Xin lỗi, tôi không thể trả lời.")
          : dsOk('{"agreement":"AGREE"}');
      });

      const result = await client.generateJson<{ agreement: string }>(REQUEST);

      expect(httpService.post).toHaveBeenCalledTimes(2);
      const retryBody = httpService.post.mock.calls[1][1];
      expect(retryBody.thinking).toEqual({ type: "disabled" });
      expect(retryBody.messages[0].content).toMatch(
        /LẦN TRƯỚC BẠN ĐÃ TRẢ JSON KHÔNG HỢP LỆ/,
      );
      expect(result.data).toEqual({ agreement: "AGREE" });
    });

    it("model chính không tồn tại (404) ⇒ tự chuyển model dự phòng", async () => {
      const { client, httpService } = makeClient((_url, body) =>
        body.model === "deepseek-flash"
          ? dsFail(404, "Model Not Exist")
          : dsOk('{"agreement":"AGREE"}'),
      );

      const result = await client.generateJson<{ agreement: string }>(REQUEST);

      expect(httpService.post).toHaveBeenCalledTimes(2);
      expect(httpService.post.mock.calls[1][1].model).toBe("deepseek-v4-pro");
      expect(result.model).toBe("deepseek-v4-pro");
    });

    it("key sai (401) ⇒ báo lỗi cấu hình, KHÔNG thử model dự phòng", async () => {
      const { client, httpService } = makeClient(() =>
        dsFail(401, "Authentication Fails"),
      );

      await expect(client.generateJson(REQUEST)).rejects.toThrow(
        /DEEPSEEK_API_KEY không hợp lệ/,
      );
      expect(httpService.post).toHaveBeenCalledTimes(1);
    });

    it("hết số dư (402) ⇒ gợi ý nạp thêm hoặc quay lại GLM", async () => {
      process.env.DEEPSEEK_FALLBACK_MODELS = "none";
      const { client } = makeClient(() => dsFail(402, "Insufficient Balance"));

      await expect(client.generateJson(REQUEST)).rejects.toThrow(
        /hết số dư \(402\).*AI_TEXT_PROVIDER=glm/,
      );
    });
  });

  describe("giới hạn đọc chữ", () => {
    it("có ảnh ⇒ bỏ ảnh, báo imagesUsed=0 + VISION_DISABLED và ghi chú rõ", async () => {
      const { client, httpService } = makeClient(() =>
        dsOk('{"agreement":"AGREE"}'),
      );

      const result = await client.generateJson<{ agreement: string }>({
        ...REQUEST,
        images: [{ mimeType: "image/jpeg", base64: "AAAA" }],
      });

      expect(result.imagesUsed).toBe(0);
      expect(result.imageFailure).toMatchObject({
        reason: "VISION_DISABLED",
        retryable: false,
      });
      expect((result.notes ?? []).join(" ")).toMatch(
        /Không phân tích 1 ảnh bằng chứng/,
      );
      // Body gửi DeepSeek không mang theo ảnh.
      expect(httpService.post.mock.calls[0][1].messages).toHaveLength(2);
    });

    it("model chỉ trả reasoning_content (không có content) ⇒ lỗi JSON rõ ràng", async () => {
      process.env.DEEPSEEK_FALLBACK_MODELS = "none";
      const { client } = makeClient(() =>
        of({
          data: {
            choices: [
              {
                finish_reason: "length",
                index: 0,
                message: { content: "", reasoning_content: "suy nghĩ..." },
              },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          },
        }),
      );

      await expect(client.generateJson(REQUEST)).rejects.toThrow(
        /không trả về nội dung \(finish_reason=length\)/,
      );
    });
  });
});
