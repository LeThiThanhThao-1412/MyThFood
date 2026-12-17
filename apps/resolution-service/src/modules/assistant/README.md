# Assistant module — Trợ lý AI phân tích khiếu nại / gian lận

Module gọi **LLM** (mặc định: **GLM của Zhipu**; đổi sang Gemini bằng `AI_PROVIDER`)
để phân tích một vụ việc (`Case`) trong `resolution-service`
và trả về **gợi ý có cấu trúc** cho admin. Đây là công cụ hỗ trợ quyết định
(human-in-the-loop): module **không** tự đổi trạng thái vụ việc, không tự ban
hành hình phạt, không tự gọi wallet/driver/merchant.

> 📄 **Báo cáo lý do & luồng vận hành (dành cho thuyết trình/báo cáo đồ án):**
> `docs/AI_ASSISTANT_REPORT.md` — pain point, giải pháp, luồng giữa các bên, kịch bản demo.
> File nằm ở thư mục `docs/` cấp dự án (ngang hàng thư mục `mythfood/`, cùng chỗ với
> `RESOLUTION_SERVICE_DESIGN.md` và `TIEN_DO.md`).

## 1. Kiến trúc

```
modules/assistant/
├── domain/
│   ├── assistant.types.ts     # kiểu dữ liệu + bảng nguồn dữ liệu (D1..D14)
│   └── assistant.prompt.ts    # system instruction, JSON schema, dựng prompt
├── infrastructure/
│   ├── llm.types.ts           # hợp đồng chung: AssistantLlmClient, LlmJsonRequest/Response
│   ├── llm.retry.ts           # thử lại + backoff + `Retry-After` + đọc số từ env (dùng chung)
│   ├── llm.provider.ts        # chọn provider theo AI_PROVIDER (token ASSISTANT_LLM)
│   ├── glm.client.ts          # REST tới GLM (Zhipu) — provider đang dùng
│   └── gemini.client.ts       # REST tới Gemini (Google) — provider thay thế
├── application/
│   ├── case-context.service.ts# thu thập ngữ cảnh từ các service khác
│   ├── assistant.service.ts   # điều phối + chuẩn hoá/kiểm tra output của model
│   └── dtos/assistant.dto.ts
├── presentation/
│   └── assistant.controller.ts
└── assistant.module.ts
```

Luồng xử lý:

```
Tạo khiếu nại (POST /cases)
  → CaseService lưu vụ việc rồi gọi nền AssistantService.triggerAutoAnalysis()
      (không await: response tạo khiếu nại không chậm vì model AI; lỗi chỉ ghi log)
  → AssistantService.analyzeCase(..., source = "AUTO")
      → LlmClient.assertReady()            (tắt / thiếu key ⇒ 503, không gọi mạng)
      → CaseContextService.build()         (D1..D14 + ảnh bằng chứng base64)
      → LlmClient.generateJson()           (GLM: json_object + mô tả field trong prompt)
      → AssistantService.normalize()       (ép enum, clamp, **cắt ngắn theo mẫu**)
      → lưu vào bảng `case_ai_analyses`    (1 bản/vụ việc, ghi đè khi phân tích lại)

Admin mở vụ việc (admin-portal)
  → GET  /cases/:id/analysis          đọc bản đã lưu (chưa có ⇒ panel tự chờ & poll)
  → POST /cases/:id/analysis/review   duyệt = ÁP DỤNG phán quyết + hình phạt + thông báo
  → POST /cases/:id/analyze           chỉ dùng khi muốn chạy lại
```

**Output ngắn theo mẫu** (admin đọc ~30 giây): kết quả + độ tự tin → tóm tắt ≤ 2 câu
→ **📷 phân tích ảnh TÁCH THEO BÊN** — `reporterImages` / `respondentImages`, mỗi bên
`{ support: SUPPORTS/CONTRADICTS/NEUTRAL/NO_IMAGE, analysis ≤ 3 câu, attached, analyzed }`
→ **⚖️ `sideComparison`** ≤ 3 câu so sánh lời khai + ảnh hai bên **rồi mới** chọn verdict
→ tối đa 3 phát hiện chính → tối đa 3 bằng chứng thiếu → tối đa 2 rủi ro → yêu cầu
bổ sung tách riêng **khách hàng** (`followUpQuestions`) và **bên bị khiếu nại**
(`respondentQuestions`) → ghi chú phán quyết ≤ 3 câu. Prompt dặn model giới hạn độ
dài, và `normalize()` **chốt lại lần cuối** (ghi `warnings` khi phải cắt) để UI luôn
nhận được output ngắn bất kể model trả gì.

**Chỉ hỏi khi thật sự cần (2 tầng chặn):**

- **Prompt (luật 18–23):** đã đủ căn cứ kết luận (`VALID`/`INVALID`) ⇒ **cả hai danh sách câu hỏi = `[]`**;
  không hỏi lại thông tin đã có (trạng thái đơn, lý do từ chối…); không hỏi ý muốn/cảm nhận
  (“có muốn đặt lại món không”, “bạn sẽ giải quyết thế nào”); không hỏi bên không liên quan
  (chưa có điều phối D3 ⇒ không hỏi tài xế); tối đa **2 câu/bên**; **không** coi nhà hàng ít đơn
  là rủi ro. Kèm **playbook theo danh mục** (dữ liệu nào đủ thì kết luận luôn), ví dụ
  `UNAUTHORIZED_CANCEL`/`MERCHANT_BEHAVIOR`: nhà hàng từ chối đơn (kể cả “hết hàng”) ⇒
  `VALID` + `MERCHANT`, lý do đã có trong D1/D2 thì không hỏi lại.
- **`normalize()` (guard, vì model hay quên):** verdict khác `INCONCLUSIVE` ⇒ xoá sạch câu hỏi;
  bỏ câu hỏi khớp mẫu “nhiễu” (`có muốn`/`đặt lại món`/`cảm thấy`/`hài lòng`/`sẽ giải quyết`…);
  bỏ `riskFlags` kiểu “ít đơn / chưa có kinh nghiệm / đơn đầu tiên”. Mọi lần bỏ đều ghi `warnings`.

**Trọng số bằng chứng — ảnh & dữ liệu hệ thống quyết định, lời khai chỉ định hướng:**

| Nguồn                                            | Trọng số | Ghi chú                                        |
| ------------------------------------------------ | -------- | ---------------------------------------------- |
| Ảnh giao hàng hệ thống (`deliveryProofPhotoUrl`) | **35%**  | Tài xế chụp ngay trước khi bấm giao thành công |
| Ảnh bên khiếu nại                                | **25%**  | Ảnh do chính khách gửi                         |
| Ảnh bên bị khiếu nại                             | **15%**  | Ảnh tài xế/nhà hàng phản hồi                   |
| Dữ liệu hệ thống (D1–D14)                        | **20%**  | Mỗi nguồn có dữ liệu ≈ 2%, tối đa 20%          |
| Lời khai hai bên                                 | **5%**   | Chỉ để định hướng, không lấn át ảnh            |

- Prompt luật 25–28 dạy model thang này và cấm trả `INCONCLUSIVE` khi đã có ảnh/dữ liệu để đối chiếu.
- **Guard trong code:** nếu **ảnh của chính bên khiếu nại mâu thuẫn với lời khai** (`support = CONTRADICTS`)
  mà bên kia không có ảnh phản bác ngược ⇒ ép `INVALID` + `faultParty = CUSTOMER`,
  `confidence ≥ 0.7`, **bỏ hết hình phạt đề xuất**, thay ghi chú phán quyết bằng câu chuẩn
  (“Khiếu nại không có căn cứ…”) và ghi `warnings` — tránh cảnh AI vừa kết luận INVALID vừa
  đề xuất phạt / vừa đòi hỏi thêm bằng chứng.
- Kết quả trả thêm `evidenceWeight: { images, system, testimony, objective, basis, reporterSelfContradiction }`;
  panel admin vẽ thanh **Độ mạnh bằng chứng** (xanh = ảnh, xanh dương = hệ thống, xám = lời khai)
  và ghi rõ “đủ căn cứ kết luận” khi `objective ≥ 50`.

**Nhà cung cấp model** (`AI_PROVIDER`, mặc định `glm`): cả hai client đều thoả
`AssistantLlmClient`, `AssistantService` không biết đang dùng vendor nào.

| Provider         | Model chữ          | Model ảnh    | Ghi chú                                                                                                                                    |
| ---------------- | ------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `glm` (mặc định) | `glm-4.6v`         | `glm-4.6v`   | Model **trả phí** của GLM (cần gói/quota); `json_object` chỉ bảo đảm JSON hợp lệ nên client **nhét danh sách field của schema vào prompt** |
| `gemini`         | `gemini-3.8-flash` | (dùng chung) | Ép schema ở phía server; đo 10/2026 hay trả **503 `high demand`**                                                                          |

Số đo thật khi chọn model (10/2026): `glm-4v-flash` / nhiều model vision cũ đã bị
**gỡ (1211)**; `glm-4.5`, `4.6`, `4.7`, `5.x` trả **429/1113** (tài khoản chưa có gói);
`glm-4.5-flash` và `glm-4.6v-flash` trả **200**.

**Cập nhật 09/11/2026 — tài khoản đã có gói/quota, chuyển sang bản trả phí:** hai model
free ở trên bắt đầu trả **429/1305** liên tục khi đông người dùng, trong khi toàn bộ
model trả phí trả **200**. Cấu hình chốt: **`glm-4.6v` cho cả chữ và ảnh**. Đo bằng
đúng prompt của module (~4.3k token) + `AI_SUGGESTION_SCHEMA`:

| Model                              | `thinking` | Thời gian | Field JSON       | Ghi chú                                           |
| ---------------------------------- | ---------- | --------- | ---------------- | ------------------------------------------------- |
| `glm-4.6v`                         | `auto`     | ~84s      | **15/15**        | Cấu hình đang dùng (`GLM_THINKING=auto`)          |
| `glm-4.6v`                         | `disabled` | ~40s      | **15/15**        | Nhanh gấp đôi nếu cần phản hồi nhanh              |
| `glm-4.6` / `glm-4.7`              | `disabled` | ~29–33s   | 15/15            | Phương án chữ thuần (không đọc ảnh)               |
| `glm-4.5-air`                      | `disabled` | ~13s      | 15/15            | Nhanh nhất nhưng chất lượng lập luận thấp hơn     |
| `glm-4.5-flash` / `glm-4.6v-flash` | `auto`     | ~43s      | 15/15 / JSON lỗi | Bản **free** — hay 429/1305, chỉ dùng khi hết gói |

Vision: chạy bộ `test-data/ai-eval/images/run-pairs.ts` với `glm-4.6v` — **3/3** cặp ảnh
đọc đúng nhãn vàng của bên khiếu nại. Nếu model vision lỗi, client vẫn **tự lùi về phân
tích chữ, bỏ ảnh và ghi chú vào `warnings`** (đặt `GLM_VISION_MODEL=none` để bỏ hẳn phần ảnh).

**Chống JSON hỏng (3 lớp):** (1) lượt có ảnh mặc định **tắt `thinking`** để model
không "suy nghĩ" hết token rồi trả JSON cụt; (2) JSON vẫn hỏng ⇒ **thử lại 1 lần**
với system nhắc “chỉ JSON” + tắt thinking; (3) vẫn hỏng ⇒ lùi về model chữ (bỏ ảnh)
và ghi chú. Lỗi cuối cùng (nếu có) nêu rõ `finish_reason` + đoạn đầu nội dung để
biết ngay là bị cắt token hay model trả văn bản. Đường chữ: `.env` đặt
`GLM_FALLBACK_MODELS=glm-4.6` (chỉ gọi khi `glm-4.6v` trả 1113/1211/404); code mặc
định `none` để không tự đổi model khi chưa cấu hình.

**Ảnh giao hàng từ hệ thống (bằng chứng khách quan):** `order.deliveryProofPhotoUrl`
— tài xế chụp ngay trước khi bấm **giao hàng thành công** (`DeliveryProofDialog` trong
app tài xế) — được gửi cho model **đầu tiên**, chiếm 1 suất trong
`AI_ASSISTANT_MAX_IMAGES`, nhãn `ẢNH HỆ THỐNG — tài xế chụp món ăn lúc giao hàng`.
Ảnh này **không** tính vào `reporterImages`/`respondentImages` (không thuộc bên nào) mà
dùng để đối chiếu lời khai/ảnh hai bên. Kết quả AI trả thêm
`deliveryProof: { photoUrl, analyzed }` ⇒ panel hiện ảnh thật + nhãn “✅ Đã gửi cho AI”.

**Phản hồi của bên bị khiếu nại:** `CaseContextService` đưa `respondentResponse`,
`respondentEvidence`, `respondentRespondedAt` vào prompt **và gửi cả ảnh của hai bên**
(`caseEvidence + caseRespondentEvidence`) cho model vision. Mỗi ảnh được **gắn nhãn
`BÊN KHIẾU NẠI — ảnh N` / `BÊN BỊ KHIẾU NẠI — ảnh N` ngay trước ảnh** trong request,
prompt cũng liệt kê đúng thứ tự đó ⇒ model phân tích **tách biệt từng bên**, rồi mới
viết `sideComparison` và chọn verdict. Khi bên bị khiếu nại bấm
phản hồi, `CaseService.respond()` **chạy lại AI nền**; `GET .../analysis` trả
`stale=true` nếu bản lưu cũ hơn thời điểm phản hồi ⇒ panel hiện cảnh báo + gợi ý bấm
“Phân tích lại”.

**Duyệt gợi ý (✅) là thực thi thật, không chỉ ghi chú:**

- `VALID` ⇒ vụ việc `RESOLVED`, settle tiền (`settleFailureMoney`) và **ghi đúng hình phạt AI đề xuất** (`FINE`/`COMPENSATION`/`SUSPEND`/`BAN`/… kèm `amount`/`durationDays`). Nếu AI không đề xuất hình phạt hợp lệ nào ⇒ fallback chính sách mặc định. **Mức tiền bị chặn trần ≤ 2× giá trị đơn.**
- `INVALID` ⇒ `REJECTED` + release tiền đang giữ.
- `INCONCLUSIVE` ⇒ `WAITING_EVIDENCE`: gửi thông báo kèm **đúng câu hỏi** cho bên còn thiếu bằng chứng (`respondentQuestions` → bên bị khiếu nại, `followUpQuestions` → khách hàng). Vì `normalize()` xoá câu hỏi khi đã kết luận được, nhánh này chỉ còn câu hỏi **thật sự cần**.
- `VALID`/`INVALID` ⇒ thông báo kết quả cho **cả hai bên** (bên bị phạt thấy hình phạt của mình).
- Endpoint trả `{ analysis, outcome }` (verdict, `caseStatus`, số hình phạt, bên đã thông báo) để UI hiện “đã áp dụng gì”.

**Vòng bổ sung bằng chứng (khi AI trả `INCONCLUSIVE`):**

- Vụ việc → `WAITING_EVIDENCE`; hai bên nhận thông báo kèm **đúng câu hỏi của AI**.
- **Người khiếu nại** bổ sung ảnh trong app khách (_“Bổ sung bằng chứng”_) ⇒ `POST /cases/:id/evidence`.
  **Bên bị khiếu nại** phản hồi trong app tài xế (nút “Phản hồi” nay mở cả khi `WAITING_EVIDENCE`) ⇒ `POST /cases/:id/respond`.
- Cả hai đường đều: đưa vụ việc về `UNDER_REVIEW`, ghi timeline, **tự chạy lại AI**
  (`triggerAutoAnalysis`) để phân tích luôn phần bổ sung, và thông báo cho bên còn lại.
- Panel admin: `GET .../analysis` trả `stale=true` khi vụ việc có cập nhật **sau** bản phân
  tích ⇒ hiện cảnh báo _“có cập nhật mới — bấm Phân tích lại”_.

## 2. API

| Method | Path                                          | Role  | Mô tả                                                                                                       |
| ------ | --------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/assistant/health`                    | ADMIN | Trạng thái cấu hình (enabled, có key, model, API base)                                                      |
| `GET`  | `/api/v1/assistant/cases/:id/context`         | ADMIN | **Không tốn token**: trả đúng ngữ cảnh sẽ gửi cho model                                                     |
| `GET`  | `/api/v1/assistant/cases/:id/analysis`        | ADMIN | Bản phân tích AI đã lưu (AI tự chạy nền khi khiếu nại được tạo); `data: null` nếu chưa có                   |
| `GET`  | `/api/v1/assistant/cases/:id/agent-steps`     | ADMIN | Vết từng bước tác nhân của lượt gần nhất (đã ẩn danh; ưu tiên bảng, lùi về `agentTranscript` trong payload) |
| `POST` | `/api/v1/assistant/cases/:id/analyze`         | ADMIN | Gọi LLM (GLM/Gemini theo `AI_PROVIDER`), trả gợi ý xử lý                                                    |
| `POST` | `/api/v1/assistant/cases/:id/analysis/review` | ADMIN | Admin duyệt / bỏ qua. **Duyệt = áp dụng phán quyết + hình phạt + thông báo cho các bên**                    |

Body của `analyze` (tuỳ chọn): `{ "skipImages": true, "maxImages": 2 }`.

## 3. Biến môi trường

| Biến                          | Mặc định                                    | Ý nghĩa                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AI_ASSISTANT_ENABLED`        | `false`                                     | Công tắc tổng. `false` ⇒ mọi lệnh analyze trả 503                                                                                                                                                                                                                                                                                                                              |
| `AI_AUTO_ANALYZE`             | `true`                                      | AI tự phân tích ngay khi khiếu nại được tạo (admin chỉ đọc & duyệt). `false` ⇒ quay lại luồng bấm tay                                                                                                                                                                                                                                                                          |
| `AI_IMAGE_MATCH_SCORING`      | `on`                                        | Mức dùng bộ **chấm điểm ảnh tất định** (`domain/image-match.ts`): `off` = chỉ nghe model; `on` = code được ghi đè kết luận khi điểm rơi vào vùng tự duyệt/tự bác (`deliveryProof.matchesOrder` từ ảnh giao hàng, `reporterImages.support` từ kiểm kê cặp ảnh); `shadow` = chỉ ghi số vào `warnings`, không đổi kết luận (dùng để đo lại trên dữ liệu mới)                      |
| `AI_IMAGE_PAIRWISE`           | `on`                                        | Bật ghép cặp ảnh [ảnh thực đơn của quán] ↔ [ảnh khách chụp] cho sự cố món ăn (`domain/image-pair.ts` + `application/pair-plan.ts`). `off` = quay lại đúng hành vi một lượt đọc ảnh gộp                                                                                                                                                                                         |
| `AI_PAIRWISE_MAX_PAIRS`       | `4`                                         | Số cặp ảnh tối đa mỗi vụ việc (0 = tắt). Ưu tiên món đắt tiền (`unitPrice × quantity`) trước khi cắt                                                                                                                                                                                                                                                                           |
| `AI_PAIRWISE_CONCURRENCY`     | `2`                                         | Số lượt gọi model vision song song cho các cặp ảnh (1–4)                                                                                                                                                                                                                                                                                                                       |
| `AI_PAIRWISE_BUDGET_MS`       | `25000`                                     | Trần thời gian cho toàn bộ lượt ghép cặp; quá hạn thì bỏ cặp còn lại và không ghi đè kết luận                                                                                                                                                                                                                                                                                  |
| `AI_PAIRWISE_EVIDENCE_IMAGES` | `1`                                         | Số ảnh khách dùng cho một cặp. `1` = cặp 2 ảnh; `>1` = mỗi ảnh một lượt gọi, số phần lấy **MAX** theo món                                                                                                                                                                                                                                                                      |
| `AI_TEXT_PROVIDER`            | `deepseek`                                  | Provider cho các tác nhân **văn bản** (Planner/Adjudicator/Critic): `deepseek` (mặc định), `glm`, `gemini`. Thiếu `DEEPSEEK_API_KEY` ⇒ tự lùi về `AI_PROVIDER`, `/assistant/health` báo `textFallbackReason=MISSING_DEEPSEEK_API_KEY`                                                                                                                                          |
| `DEEPSEEK_API_KEY`            | —                                           | **Bắt buộc để tầng đa tác nhân chạy trên DeepSeek**. Thiếu ⇒ `multiAgent=false`, quay lại luồng một lượt như cũ                                                                                                                                                                                                                                                                |
| `DEEPSEEK_MODEL`              | `deepseek-flash`                            | Model chữ mặc định cho Planner/Adjudicator/Critic                                                                                                                                                                                                                                                                                                                              |
| `DEEPSEEK_FALLBACK_MODELS`    | `deepseek-v4-pro`                           | Model dự phòng khi model chính lỗi/404/429; `none` để tắt                                                                                                                                                                                                                                                                                                                      |
| `DEEPSEEK_API_BASE`           | `https://api.deepseek.com`                  | Endpoint DeepSeek (dùng proxy/nội bộ thì đổi ở đây)                                                                                                                                                                                                                                                                                                                            |
| `DEEPSEEK_TIMEOUT_MS`         | `90000`                                     | Timeout mỗi lượt gọi DeepSeek                                                                                                                                                                                                                                                                                                                                                  |
| `DEEPSEEK_MAX_ATTEMPTS`       | `2` (tối đa 5)                              | Số lần thử mỗi model khi lỗi tạm thời                                                                                                                                                                                                                                                                                                                                          |
| `DEEPSEEK_RETRY_BASE_MS`      | `1200`                                      | Chờ giữa 2 lần thử (backoff mũ + jitter)                                                                                                                                                                                                                                                                                                                                       |
| `DEEPSEEK_THINKING`           | `disabled`                                  | `disabled` = trả JSON ngay (khuyến nghị, khớp mặc định của client); `enabled` = suy luận dài (client nâng sàn `max_tokens` lên 8192 vì `reasoning_content` cũng trừ vào ngân sách đó); `auto` = bỏ hẳn tham số `thinking` (server tự quyết — có thể tự bật suy luận trong khi client **không** nâng sàn ⇒ JSON bị cắt). `reasoning_content` **không bao giờ** được lưu vào vết |
| `AI_ADJUDICATOR_PROVIDER`     | `text`                                      | Lượt suy luận chính (Adjudicator) dùng client văn bản (`text`) hay client vision (`vision` = quay lại GLM/Gemini)                                                                                                                                                                                                                                                              |
| `AI_MULTI_AGENT`              | `true`                                      | Bật tầng đa tác nhân (EvidencePlanner → đọc ảnh → Adjudicator → Critic). `false` = luồng một lượt như trước                                                                                                                                                                                                                                                                    |
| `AI_AGENT_ROUNDS`             | `2` (1..3)                                  | Số vòng Critic tối đa. `1` = chỉ phản biện; `2`+ = mở vòng sửa Adjudicator khi Critic nêu `REVISE`                                                                                                                                                                                                                                                                             |
| `AI_AGENT_TRACE`              | `true`                                      | Lưu vết từng bước tác nhân vào `case_ai_agent_steps` (tắt vẫn còn vết trong payload bản phân tích)                                                                                                                                                                                                                                                                             |
| `AI_PROVIDER`                 | `glm`                                       | Chọn nhà cung cấp: `glm` (Zhipu) hoặc `gemini` (Google)                                                                                                                                                                                                                                                                                                                        |
| `GLM_API_KEY`                 | —                                           | **Bắt buộc khi `AI_PROVIDER=glm`**. Chỉ để trong `.env`, không commit                                                                                                                                                                                                                                                                                                          |
| `GLM_MODEL`                   | `glm-4.6v`                                  | Model cho dữ liệu chữ (bản trả phí, cần gói/quota; hết gói ⇒ `glm-4.5-flash`)                                                                                                                                                                                                                                                                                                  |
| `GLM_VISION_MODEL`            | `glm-4.6v`                                  | Model nhận ảnh bằng chứng; đặt `none` để bỏ hẳn phần ảnh                                                                                                                                                                                                                                                                                                                       |
| `GLM_API_BASE`                | `https://open.bigmodel.cn/api/paas/v4`      | Đổi khi dùng endpoint z.ai/khác                                                                                                                                                                                                                                                                                                                                                |
| `GLM_TIMEOUT_MS`              | `120000`                                    | Timeout mỗi lượt gọi model                                                                                                                                                                                                                                                                                                                                                     |
| `GLM_MAX_ATTEMPTS`            | `3` (tối đa 6)                              | Số lần gọi **mỗi** model khi lỗi tạm thời (429/5xx/mạng)                                                                                                                                                                                                                                                                                                                       |
| `GLM_RETRY_BASE_MS`           | `1500`                                      | Chờ giữa 2 lần thử (backoff mũ + jitter, tôn trọng `Retry-After`)                                                                                                                                                                                                                                                                                                              |
| `GLM_FALLBACK_MODELS`         | `glm-4.6`                                   | Model dự phòng khi model chính 1113/1211/404; `none` để tắt                                                                                                                                                                                                                                                                                                                    |
| `GLM_THINKING`                | `auto`                                      | `auto` = để model tự quyết; `disabled` = trả lời ngay; `enabled` = suy luận dài                                                                                                                                                                                                                                                                                                |
| `GEMINI_API_KEY`              | —                                           | **Bắt buộc khi `AI_PROVIDER=gemini`**                                                                                                                                                                                                                                                                                                                                          |
| `GEMINI_MODEL`                | `gemini-3.8-flash`                          | Model dùng cho cả text và vision                                                                                                                                                                                                                                                                                                                                               |
| `GEMINI_API_BASE`             | `https://generativelanguage.googleapis.com` | Đổi khi Google chuyển API version                                                                                                                                                                                                                                                                                                                                              |
| `GEMINI_TIMEOUT_MS`           | `120000`                                    | Timeout gọi model                                                                                                                                                                                                                                                                                                                                                              |
| `AI_ASSISTANT_MAX_IMAGES`     | `4` (tối đa 8)                              | Số ảnh bằng chứng gửi kèm                                                                                                                                                                                                                                                                                                                                                      |
| `GEMINI_MAX_ATTEMPTS`         | `3` (tối đa 6)                              | Số lần gọi **mỗi** model khi Google quá tải / 5xx                                                                                                                                                                                                                                                                                                                              |
| `GEMINI_RETRY_BASE_MS`        | `1500`                                      | Chờ giữa 2 lần thử (backoff mũ + jitter, tôn trọng `Retry-After`)                                                                                                                                                                                                                                                                                                              |
| `GEMINI_FALLBACK_MODELS`      | `gemini-3.6-flash,gemini-3.5-flash`         | Model dự phòng, tự chuyển khi model chính 503/429/404. Đo thật 10/2026: `2.5-flash`/`2.5-pro` trả **404** (Google khoá với tài khoản mới) nên không dùng                                                                                                                                                                                                                       |
| `UPLOAD_SERVICE_URL`          | —                                           | Để đổi `localhost:3010` → địa chỉ upload-service khi chạy docker                                                                                                                                                                                                                                                                                                               |
| `AI_MAX_IMAGE_BYTES`          | `5242880` (5MB)                             | Ảnh tải về lớn hơn mức này bị bỏ (log warn + ghi vào `imagesSkipped`) thay vì gửi model                                                                                                                                                                                                                                                                                        |
| `CHAT_SERVICE_URL`            | `http://chat-service:3015`                  | Nguồn D11                                                                                                                                                                                                                                                                                                                                                                      |
| `DISPATCH_SERVICE_URL`        | `http://dispatch-service:3008`              | Nguồn D3                                                                                                                                                                                                                                                                                                                                                                       |
| `REVIEW_SERVICE_URL`          | `http://review-service:3011`                | Nguồn D5                                                                                                                                                                                                                                                                                                                                                                       |
| `PAYMENT_SERVICE_URL`         | `http://payment-service:3006`               | Nguồn D6                                                                                                                                                                                                                                                                                                                                                                       |

Các biến `ORDER_/DRIVER_/MERCHANT_/CONSUMER_/WALLET_/NOTIFICATION_SERVICE_URL`
đã có sẵn cho `IntegrationService`.

> **Bảng `case_ai_analyses`:** entity được khai báo trong `config/database.config.ts`
> (`entities: [...]` — thiếu chỗ này sẽ lỗi `No metadata for "CaseAiAnalysisEntity"`).
> Ở `NODE_ENV=development`, TypeORM `synchronize` tự tạo bảng. Nếu chạy production
> (`synchronize=false`), tạo tay:
>
> ```sql
> CREATE TABLE IF NOT EXISTS case_ai_analyses (
>   id uuid PRIMARY KEY,
>   "caseId" uuid NOT NULL,
>   "caseNumber" varchar(40) NOT NULL,
>   source varchar(10) NOT NULL,
>   model varchar(80) NOT NULL,
>   verdict varchar(20) NOT NULL,
>   confidence numeric(4,3) NOT NULL,
>   payload jsonb NOT NULL,
>   "reviewDecision" varchar(10),
>   "reviewedBy" varchar(100),
>   "reviewedAt" timestamptz,
>   "reviewNote" text,
>   "createdAt" timestamptz NOT NULL DEFAULT now(),
>   "updatedAt" timestamptz NOT NULL DEFAULT now()
> );
> CREATE UNIQUE INDEX IF NOT EXISTS idx_case_ai_analyses_case_id
>   ON case_ai_analyses ("caseId");
> ```
>
> **Bảng `case_ai_agent_steps`** (vết từng bước của tầng đa tác nhân):
> entity `CaseAiAgentStepEntity` cũng khai báo trong `config/database.config.ts`.
> Dev (`synchronize=true`) có bảng tự động; production tạo tay:
>
> ```sql
> CREATE TABLE IF NOT EXISTS case_ai_agent_steps (
>   id uuid PRIMARY KEY,
>   "runId" uuid NOT NULL,
>   "caseId" uuid NOT NULL,
>   "caseNumber" varchar(40) NOT NULL,
>   seq int NOT NULL,
>   round int NOT NULL,
>   "agentId" varchar(20) NOT NULL,
>   provider varchar(20) NOT NULL,
>   model varchar(80) NOT NULL,
>   status varchar(10) NOT NULL,
>   "durationMs" int NOT NULL,
>   "promptChars" int NOT NULL,
>   "outputChars" int NOT NULL,
>   "inputDigest" varchar(32) NOT NULL,
>   "outputSummary" text NOT NULL,
>   warnings jsonb NOT NULL DEFAULT '[]',
>   pii jsonb NOT NULL,
>   "promptTokens" int,
>   "completionTokens" int,
>   "totalTokens" int,
>   "runStartedAt" timestamptz,
>   "runFinishedAt" timestamptz,
>   "createdAt" timestamptz NOT NULL DEFAULT now()
> );
> CREATE INDEX IF NOT EXISTS idx_case_ai_agent_steps_case_run
>   ON case_ai_agent_steps ("caseId", "runId");
> ```
>
> Bảng chỉ giữ **lượt chạy gần nhất** của mỗi vụ việc (repository xoá dòng cũ
> trước khi ghi) và **cố ý không có FK** sang `cases` (giống `case_ai_analyses`).
> Không có cột prompt/phản hồi thô hay `reasoning_content`.
>
> Cả hai bảng cũng đã có sẵn trong `docker/init-db/22-case-ai-tables.sql` để
> môi trường docker (`synchronize=false`) chạy được ngay.

> **⚠️ Nơi đặt biến & cách nạp:** file `.env` nằm ở **gốc monorepo** (`mythfood/.env`).
> `ConfigModule` đọc `.env` theo CWD nên `app.module.ts` đã thêm đường dẫn tuyệt đối
> trỏ về file gốc — nhờ vậy chạy `pnpm dev` trong `apps/resolution-service` vẫn thấy
> `AI_PROVIDER`/`GLM_API_KEY`. **Chạy Docker** thì biến phải được truyền qua
> `docker-compose.yml` (`environment:` của `resolution-service` — khối `AI_TEXT_PROVIDER`/
> `DEEPSEEK_*`/`AI_MULTI_AGENT`/`AI_ADJUDICATOR_PROVIDER`/`AI_AGENT_*` **đã được thêm**,
> mặc định `DEEPSEEK_THINKING=disabled`), và sau khi sửa env
> phải **recreate** container: `docker compose up -d --force-recreate resolution-service`
> (chỉ `restart` sẽ dùng lại env cũ). Kiểm tra nhanh bằng `GET /assistant/health`:
> `provider`, `apiKeyEnv`, `hasApiKey`, `model`, `textProvider`, `textFallbackReason`,
> `multiAgent`.

## 4. Nguồn dữ liệu

| ID  | Dữ liệu                      | Service                                                                                       |
| --- | ---------------------------- | --------------------------------------------------------------------------------------------- |
| D1  | Chi tiết đơn hàng            | order                                                                                         |
| D2  | Timeline trạng thái đơn      | order                                                                                         |
| D3  | Chuyến điều phối (dispatch)  | dispatch                                                                                      |
| D4  | Vết GPS tài xế               | driver                                                                                        |
| D5  | Đánh giá của đơn             | review                                                                                        |
| D6  | Thanh toán của đơn           | payment                                                                                       |
| D7  | Chat khách ↔ tài xế          | chat (**endpoint `conversations/order/:orderId/messages` được thêm trong cùng thay đổi này**) |
| D8  | Giao dịch ví                 | wallet                                                                                        |
| D9  | Lịch sử đơn của khách        | order                                                                                         |
| D10 | Lịch sử đơn của tài xế       | order                                                                                         |
| D11 | Hồ sơ công khai tài xế       | driver                                                                                        |
| D12 | Hồ sơ nhà hàng               | merchant                                                                                      |
| D13 | Hồ sơ khách hàng             | consumer                                                                                      |
| D14 | Khiếu nại trước đó của 2 bên | resolution (nội bộ)                                                                           |

Nguồn nào lỗi/không có dữ liệu vẫn được ghi vào prompt dưới nhãn `KHÔNG CÓ`.
Danh mục nào thiếu nguồn _bắt buộc_ (khai báo trong `CASE_CONTEXT_SOURCES[].criticalFor`)
sẽ sinh thêm cảnh báo và được model yêu cầu hạ `confidence`.

## 5. Nguyên tắc an toàn

- Model chỉ được đề xuất; admin bấm nút phán quyết như cũ.
- `suggestedVerdict` / `suggestedFaultParty` / `suggestedSeverity` ngoài enum ⇒
  bị thay bằng giá trị an toàn và ghi vào `warnings`.
- Đề xuất hình phạt nhắm vào bên **không** tham gia vụ việc ⇒ bị loại bỏ.

---

## Cập nhật: ngữ cảnh mở rộng D15–D19 · ẩn danh PII · phân tích sâu

### 1. Nguồn dữ liệu mới (D15–D19)

| ID  | Nguồn                   | Endpoint                                                                                                    | Dùng để kết luận                                                          |
| --- | ----------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| D15 | Thực đơn & món đã đặt   | `GET /merchants/:id/menu?includeUnavailable=true`                                                           | So giá niêm yết ↔ giá trên đơn, món hết hàng lúc đặt, tùy chọn, ảnh chuẩn |
| D16 | Khuyến mãi & flash sale | `GET /promotions/merchant/:id`, `.../flash-sales/merchant/:id`, **`GET /promotions/usages/order/:orderId`** | Mã đã dùng, mức giảm, hạn mức/đã dùng, flash sale tồn suất                |
| D17 | Đánh giá nhà hàng       | `GET /reviews/order/:orderId`, `GET /reviews/merchant/:id?take=5`                                           | Đối chiếu đánh giá với khiếu nại, mẫu đánh giá xấu                        |
| D18 | Đánh giá tài xế         | `GET /reviews/driver/:id?take=5`                                                                            | Hành vi tài xế, mẫu đánh giá                                              |
| D19 | Hồ sơ năng lực tài xế   | **`GET /drivers/:id/analytics-profile`**                                                                    | Uy tín, mức mệt, số đơn đang giữ, thâm niên                               |

Endpoint mới chỉ **SELECT**, guard `ADMIN`/service-key, response whitelist — **không** trả PII.

### 2. Ẩn danh PII (`AI_PII_MODE=enforce` mặc định)

- Key blocklist: tên/SĐT/email/CCCD/địa chỉ/toạ độ/payment/Stripe/token.
- Pseudonym HMAC: `KH-`, `TX-`, `NH-`, `ND-`.
- Text scrub: SĐT VN, email, CCCD 12 số, STK.
- GPS: chỉ tín hiệu dẫn xuất (khoảng cách tới điểm giao, tốc độ, jump, dừng) — **không** toạ độ thô.
- `shadow` để đối chiếu trước khi bật; `off` chỉ dùng khi test.
- Panel admin hiển thị “Đã ẩn N trường PII”.
- **Biên regex SĐT/CCCD + chặn theo token:** mẫu số học có lookaround chữ-số và
  `findPiiHits()` bỏ mọi match nằm trọn trong token kỹ thuật (UUID 8-4-4-4-12 kể
  cả UUID toàn chữ số, chuỗi hex ≥ 12 ký tự có chữ+số) ⇒ `runId`/digest/UUID
  trong **văn bản tự do** không bị cắt nát, không phụ thuộc `NO_TEXT_SCRUB_KEYS`.
- **Chốt PII trước khi gọi Adjudicator:** prompt lượt suy luận chính cũng đi qua
  `assertPromptPiiFree`; còn PII ⇒ **BLOCKED** (không gọi model, ghi bước
  `ADJUDICATOR` trạng thái `BLOCKED`, vòng 1 ném 422, vòng 2 giữ bản nháp cũ).
- **Vết "mù":** nếu `AgentTraceRecorder.record()` lỗi bất ngờ, bước được ghi rỗng
  kèm cảnh báo tĩnh `TRACE_SCRUB_FAILED` (không ném lỗi, không lộ output thô).
- `AI_MULTI_AGENT` tự tắt vì thiếu `DEEPSEEK_API_KEY` ⇒ `Logger.warn` **một lần**
  mỗi tiến trình (không log mỗi vụ việc).

### 3. Sửa lỗi phân tích

- GPS lấy **theo đơn/cửa sổ giao** (trước đây lấy 200 điểm cũ nhất của tài xế rồi prompt cắt 25 điểm đầu).
- Thêm `<DONG_THOI_GIAN>` hợp nhất đơn/điều phối/GPS/chat/đánh giá.
- `<TIN_HIEU_GPS>` thay cho toạ độ thô.
- Nguồn D15–D19 in thẻ riêng, **không dump JSON** trong `<NGUON_DU_LIEU>`.

### 4. Output 2 tầng

- Bản ngắn giữ nguyên (summary ≤2 câu, keyFindings 5, evidenceGaps 5, riskFlags 3).
- Thêm optional: `sourceAssessment`, `detailedFindings`, `contradictions`, `timelineHighlights`, `whatWouldChangeVerdict`.
- `AI_DEEP_OUTPUT=false` để tắt.

### 5. Ảnh

- Loại ảnh: `DELIVERY_PROOF`, `REPORTER`, `RESPONDENT`, `MENU_REFERENCE`, `REVIEW`.
- Ảnh chuẩn món chỉ để đối chiếu hình dạng/bao bì; khác biệt nhỏ không đồng nghĩa sai món.

### 6. Rollout & rollback

`AI_CONTEXT_MENU|PROMO|MERCHANT_REVIEWS|DRIVER_REVIEWS|DRIVER_PROFILE`, `AI_MAX_MENU_IMAGES`, `AI_PROMPT_CHAR_BUDGET`, `AI_DEEP_OUTPUT`.
Tắt cờ ⇒ nguồn đó không gọi/không vào prompt.

### 7. Kiểm chứng

- `pnpm --filter @mythfood/resolution-service test` → **111/111**.
- Test mới: `pii-redactor`, `gps-signals`, `timeline`, `prompt-extended`.
- Tài liệu chi tiết: `docs/AI_DATA_ACCESS_MATRIX.md`.

- `confidence` bị kẹp về `[0, 1]`; `amount` / `durationDays` phải là số dương.
- Mọi câu trả lời kèm `sourcesUsed` / `sourcesMissing` / `warnings` / `usage`
  để admin biết gợi ý dựa trên dữ liệu gì.
- Google trả **503 (model quá tải)** ⇒ client tự thử lại 3 lần (backoff 1.5s → 3s → 6s,
  tôn trọng `Retry-After`) rồi tự chuyển sang model dự phòng; hết cách mới báo lỗi
  kèm gợi ý _"đợi 30–60 giây rồi bấm Phân tích lại"_ — admin không phải tự mò.
- Lỗi cấu hình (thiếu/sai key, assistant bị tắt) thì **không** thử lại: trả 503 ngay
  để biết phải sửa `.env`, không tốn thời gian chờ vô ích.
- Lỗi _nội dung_ (model trả JSON hỏng, bị chặn SAFETY) thì **không** đổi model —
  đổi model không chắc sửa được mà lại tốn thêm token.

## 6. Kiểm thử thủ công

```powershell
# 1. Trạng thái cấu hình
curl.exe -s http://localhost:3014/api/v1/assistant/health `
  -H "Authorization: Bearer $ADMIN_JWT"

# 2. Xem dữ liệu AI sẽ nhận (không tốn token)
curl.exe -s "http://localhost:3014/api/v1/assistant/cases/<CASE_ID>/context" `
  -H "Authorization: Bearer $ADMIN_JWT"

# 3. Gọi phân tích
curl.exe -s -X POST "http://localhost:3014/api/v1/assistant/cases/<CASE_ID>/analyze" `
  -H "Authorization: Bearer $ADMIN_JWT" -H "Content-Type: application/json" `
  -d '{ "skipImages": false }'
```

Unit test (không cần mạng, không cần key):

```powershell
npx jest --config apps/resolution-service/jest.config.js --rootDir apps/resolution-service/src
```

## 7. Hạn chế đã biết

- Kết quả **không được lưu**: mỗi lần gọi là một lần gọi model (tốn token). Nếu
  cần audit trail, thêm bảng `case_ai_suggestions` + ghi vào timeline vụ việc.
- Ảnh bằng chứng phải là URL tải được công khai/pre-signed; ảnh lưu ở chế độ
  local trong docker cần `UPLOAD_SERVICE_URL`.
- Các danh mục gian lận cần thêm dữ liệu promo/chargeback (promotion-service)
  chưa được nối — xem ghi chú "phase 2" trong `docs/RESOLUTION_SERVICE_DESIGN.md`.
- Model + key phải được xác nhận bằng một lệnh gọi thật (`/assistant/health`
  chỉ kiểm tra cấu hình, không gọi model).

---

## Cập nhật: ưu tiên ảnh món theo danh mục

- **Sự cố món ăn** (`ORDER_QUALITY`, `MISSING_ITEM`, `WRONG_ITEM`, `DAMAGED_ITEM`, `FOOD_SAFETY`):
  `DELIVERY_PROOF → MENU_REFERENCE (≤2) → REPORTER (≤2) → RESPONDENT (≤2) → REVIEW (≤1)`.
- **Danh mục khác**: `DELIVERY_PROOF → REPORTER → RESPONDENT → MENU_REFERENCE → REVIEW`.
- `snapshot.imageOrder` lưu thứ tự thật; `imageLabelEntries()` (domain) là nguồn nhãn DUY NHẤT cho cả `buildImagePrompt` và `buildUserPrompt`, nên số thứ tự/nhãn luôn khớp ảnh gửi model (URL nằm trong `imagesSkipped` bị loại khỏi danh sách nhãn); `normalize()` dùng lại `imageOrder` để phân bổ `imagesUsed`.
- Khuyến nghị `AI_ASSISTANT_MAX_IMAGES=6` (tối đa 8), `AI_MAX_MENU_IMAGES=2`. Với `.env` đang 4, ảnh món thường bị 0 suất khi có ảnh bằng chứng.
- Nếu có ảnh món nhưng không đính kèm được: `suggestion.warnings` nêu rõ; UI hiện `Ảnh: món 0` + cảnh báo đỏ.
- Test: `image-plan.spec.ts`, `case-context.spec.ts` (menu-first max=4; default max=6), `prompt-extended.spec.ts`.

---

## Cập nhật: sửa lỗi "nguồn dữ liệu trả 500" & "khách gửi ảnh mà AI bảo không có ảnh"

Hiện tượng gặp trên môi trường chạy thật:

```
KHÔNG D4  · GET /api/v1/drivers/TX-2D8256/location/history … → 500 Internal server error
KHÔNG D10 · GET /api/v1/orders/driver/TX-2D8256            → 500 Internal server error
KHÔNG D12 · GET /api/v1/merchants/NH-805152                → 500 Internal server error
KHÔNG D15 · GET /api/v1/merchants/NH-805152/menu           → 500 Internal server error
```

### Nguyên nhân 1 — gọi service nội bộ bằng **mã ẩn danh**

`collect()` trả payload **đã redact**. Trước đây `driverId`/`merchantId`/`consumerId`
được suy ra từ `order` (payload đã redact) nên mang giá trị `TX-2D8256`,
`NH-805152`, `KH-…`. Các service kia nhận `id` kiểu UUID ⇒ Postgres báo
`invalid input syntax for type uuid` ⇒ trả **500**. Vì vậy mọi nguồn phụ thuộc
ID (D4, D10–D12, D15–D19) đều "KHÔNG CÓ", kéo theo AI kết luận thiếu bằng chứng.

Cách sửa (`case-context.service.ts`):

- ID dùng để gọi service lấy từ **`rawOrder`** (payload gốc, giữ trong `onRaw`),
  không lấy từ `order` đã redact.
- Thêm `resolvableId()`: trả `null` cho mọi giá trị khớp
  `/^(KH|TX|NH|ND)-[0-9A-F]{6}$/` ⇒ pseudonym **không bao giờ** được đưa vào URL.
- Nguồn bị bỏ qua (thiếu tài xế/quán/khách, sai danh mục, tắt bằng cờ rollout)
  vẫn xuất hiện trong `snapshot.sources` kèm lý do, thay vì biến mất khỏi danh
  sách "x/15 khả dụng".

### Nguyên nhân 2 — ảnh không tải được nhưng không nói vì sao

`downloadImage()` cũ chỉ trả `null`, nên panel hiện "0 ảnh gửi AI" mà admin
không biết ảnh 404, quá dung lượng, hay `application/json (không phải ảnh)`.

Cách sửa:

- `IntegrationService.downloadImageDetailed()` trả `{ image, reason }`; thử lần
  lượt `UPLOAD_SERVICE_URL` → `upload-service:3010` → `localhost:3010` → URL gốc
  (ảnh lưu bằng host của client nên rất dễ lệch host khi chạy docker).
- Đoán MIME từ đuôi file khi service trả `application/octet-stream`; loại sớm
  HEIC/HEIF (model vision không đọc được) với lý do rõ ràng.
- `snapshot.imageSkipReasons[]` lưu `{ url, reason }` (song song `imagesSkipped`),
  hiển thị ở khối "Dữ liệu AI nhận" và ghi vào `suggestion.warnings`
  (`Không tải được ảnh của bên khiếu nại: …`).
- UI đổi nhãn `0 ảnh gửi AI (bị bỏ)` → `N ảnh đã gửi nhưng model không đọc` để
  phân biệt "không tải được ảnh" với "model vision không đọc ảnh".

### Nguyên nhân 3 — "Chưa có bản phân tích nào" dù AI đang bật

`GET /assistant/cases/:id/analysis` trả thêm `auto` (chẩn đoán, giữ trong RAM):
`{ status: PENDING | RUNNING | DONE | FAILED | SKIPPED, attemptedAt, detail }`.
Khi tự phân tích lỗi, panel hiện **lỗi + lý do** (model quá tải, thiếu key,
`AI_AUTO_ANALYZE=false`…) và gợi ý bấm "Phân tích lại". Log tự phân tích lỗi
chuyển sang mức `error` để thấy ngay trong `docker logs`.

### Cấu hình cần kiểm tra

- `AI_ASSISTANT_ENABLED=true` + key provider (nếu không, `auto.status=SKIPPED`).
- `UPLOAD_SERVICE_URL` đúng host trong docker (mặc định `http://upload-service:3010`).
- Volume `upload_data` đã được mount vào `/app/uploads` (xem `docker-compose.yml`)
  — nếu chạy `STORAGE_DRIVER=local` mà không mount, ảnh bằng chứng mất khi
  container được tạo lại.
- Ảnh > `AI_MAX_IMAGE_BYTES` (mặc định 5MB) bị bỏ — nguyên nhân hiện trong
  `imageSkipReasons`.
- Test: `case-context.spec.ts` (ID gốc vs pseudonym, skip reasons),
  `integration-image.spec.ts` (đổi host, MIME, HEIC, dung lượng).

---

## Cập nhật: ảnh bằng chứng **không còn bị mất âm thầm**

Hiện tượng: vụ việc **có** ảnh, `imagePlan` vẫn ghi `reporter: 1`, nhưng panel
báo "N ảnh đã gửi nhưng model không đọc" mà không nói vì sao — admin chỉ còn
cách bấm "Phân tích lại" liên tục.

Ba nguyên nhân độc lập, sửa riêng từng cái:

### 1. Model vision quá tải ⇒ trước đây **rơi thẳng xuống model chữ** (mất hết ảnh)

`glm-4.6v-flash` (bản free) nghẽn theo đợt: trả `1305` (quá tải) hoặc `1302`
(tần suất). Code cũ gặp lỗi ⇒ gọi lại model **chữ** (`GLM_MODEL`, không nhận
ảnh) ⇒ `imagesUsed = 0`.

> Từ 09/11/2026 model chính là **`glm-4.6v`** (trả phí, có quota) nên hiện tượng này
> hiếm hơn hẳn; chuỗi dự phòng dưới đây vẫn giữ nguyên cho lúc GLM nghẽn hoặc khi
> deployment cấu hình model free.

Cách sửa (`glm.client.ts`):

- Thêm **chuỗi model vision riêng** cho lượt có ảnh: `GLM_VISION_MODEL` →
  `GLM_VISION_FALLBACK_MODELS` (mặc định `glm-4.6v-flashx,glm-4.5v`; đặt `none`
  để chỉ dùng đúng model chính). Đường chữ vẫn dùng `GLM_FALLBACK_MODELS` —
  hai chuỗi **không** trộn vì model chữ trả `1210` khi nhận ảnh.
- `1305`/`1302` được retry **dài** trước khi đổi model: `GLM_OVERLOAD_RETRY_MS`
  (mặc định 8000ms) × `GLM_OVERLOAD_ATTEMPTS` (mặc định 2) ⇒ ~16s/model thay vì
  1.5s/3s như trước.
- Đọc ảnh thành công bằng model dự phòng ⇒ thêm ghi chú vào `notes` để admin
  biết model chính đang lỗi (nếu không sẽ tưởng là "tự nhiên hết lỗi").
- Chỉ khi **toàn bộ** chuỗi vision thất bại mới lùi về chữ, và lúc đó trả
  `imageFailure = { reason: VISION_OVERLOADED | VISION_ERROR | VISION_DISABLED,
detail, modelsTried, retryable }` thay vì im lặng.

### 2. Lỗi DNS tạm thời khi tải ảnh ⇒ mất ảnh vĩnh viễn

`integration.service.ts` trước đây gọi `axios` **một lần**; `EAI_AGAIN`
(DNS trong docker chưa sẵn sàng) làm ảnh bị bỏ dù URL hoàn toàn đúng.

Cách sửa:

- `fetchImage()` thử lại tối đa `AI_IMAGE_DOWNLOAD_ATTEMPTS` (mặc định 3) với
  backoff, **chỉ** cho lỗi tạm thời: `EAI_AGAIN`/`ENOTFOUND`/`ECONNRESET`/
  `ETIMEDOUT`/timeout/5xx. `404`/`403` **không** retry (link hỏng thật).
- Cache ảnh trong RAM: `AI_IMAGE_CACHE_TTL_MS` (mặc định 10 phút) và
  `AI_IMAGE_CACHE_MAX` (mặc định 12 ảnh) — bấm "Phân tích lại" không tải lại
  từng ảnh, nên lượt phân tích lại nhanh và ít gặp DNS hơn.

### 3. Ảnh "menu tham chiếu" chiếm hết slot ⇒ một bên còn 0 ảnh

`reserveSlots()` chỉ giữ chỗ cho bên **khiếu nại**; nếu ảnh menu đứng trước bên
**bị khiếu nại** thì bên đó không còn slot nào (AI so sánh hai bên mà một bên
trắng ảnh).

Cách sửa (`case-context.service.ts`): giữ 1 slot cho **mỗi bên** khi phía trước
có ảnh tham chiếu (menu/đánh giá), tối thiểu 1 slot cho nhóm ảnh thật.

### 4. Panel nói **rõ vì sao** ảnh không được đọc

`CaseAiSuggestion.imageDiagnostics` (mới, lưu cùng `payload` nên xem lại vẫn còn):

```ts
{
  status: "OK" | "NO_IMAGES" | "DOWNLOAD_FAILED" | "VISION_OVERLOADED"
        | "VISION_DISABLED" | "VISION_ERROR";
  attached: number;   // số ảnh đã gửi lên model
  analyzed: number;   // số ảnh model khai đã đọc
  modelsTried: string[];
  detail: string | null;
  hint: string | null; // việc admin nên làm
}
```

`admin-portal` hiện banner tương ứng ngay dưới ghi chú "độ tự tin thấp":

| `status`            | Lời khuyên trên UI                                            |
| ------------------- | ------------------------------------------------------------- |
| `DOWNLOAD_FAILED`   | xem "Dữ liệu AI nhận" để biết URL lỗi rồi bấm "Phân tích lại" |
| `VISION_OVERLOADED` | đợi 30–60s rồi bấm lại; lặp nhiều ⇒ đổi `GLM_VISION_MODEL`    |
| `VISION_DISABLED`   | đặt `GLM_VISION_MODEL` khác `none` rồi restart service        |
| `VISION_ERROR`      | kiểm tra model vision (có thể bị gỡ) rồi bấm lại              |
| `NO_IMAGES`/`OK`    | không hiện banner                                             |

Log kèm `imageStatus=<status>` trong dòng `analyze` để đối chiếu `docker logs`.

### Cấu hình mới (đều có mặc định, không cần đặt)

| Biến                         | Mặc định                   | Ý nghĩa                                 |
| ---------------------------- | -------------------------- | --------------------------------------- |
| `GLM_VISION_FALLBACK_MODELS` | `glm-4.6v-flashx,glm-4.5v` | model vision dự phòng (`none` = tắt)    |
| `GLM_OVERLOAD_RETRY_MS`      | `8000`                     | chờ giữa 2 lần thử khi 1305/1302        |
| `GLM_OVERLOAD_ATTEMPTS`      | `2`                        | số lần thử thêm khi quá tải (mỗi model) |
| `AI_IMAGE_DOWNLOAD_ATTEMPTS` | `3`                        | số lần tải ảnh khi lỗi tạm thời         |
| `AI_IMAGE_CACHE_TTL_MS`      | `600000`                   | TTL cache ảnh (0 = tắt cache)           |
| `AI_IMAGE_CACHE_MAX`         | `12`                       | số ảnh giữ trong cache                  |

- Test: `glm.client.spec.ts` (fallback vision, overload ⇒ `imageFailure`, `VISION_MODEL=none`),
  `assistant.spec.ts` (chẩn đoán theo từng `status`), `integration-image.spec.ts`
  (retry DNS, không retry 404, cache bật/tắt), `case-context.spec.ts` (giữ slot cả hai bên).

---

## Cập nhật: sửa lỗi "AI báo giờ lệch 7 giờ" so với màn hình admin

Hiện tượng gặp trên môi trường chạy thật (khiếu nại `DELIVERY_LATE`): thẻ đơn trong
`admin-portal` hiện **"Giao lúc 20:57:02 28/11/2026"** nhưng trợ lý AI viết
**"Hệ thống ghi nhận đã giao lúc 13:57:02"** — lệch đúng **7 giờ**, trong khi phần
chênh lệch ("sớm hơn 35 phút") vẫn đúng.

### Nguyên nhân

1. `timeline.ts` dùng `Date#toISOString()` ⇒ **luôn** là UTC (`...Z`), bất kể
   `TZ=Asia/Ho_Chi_Minh` của container (`toISOString()` là UTC theo spec ECMAScript,
   `TZ` không ảnh hưởng).
2. `<DONG_THOI_GIAN>` / `<TIN_HIEU_GPS>` / `<NGUON_DU_LIEU>` in nguyên chuỗi đó cho
   model ⇒ model đọc đúng phần giờ UTC rồi viết lại (13:57:02).
3. `admin-portal` lại format bằng `Asia/Ho_Chi_Minh` (`lib/format.ts`) ⇒ người đọc
   thấy 20:57:02.
4. System instruction **không có luật múi giờ nào** nên model không biết phải +7.

Chênh lệch vẫn đúng vì hai mốc (cam kết giao D1, đã giao D3) cùng bị lệch một hằng số.

### Cách sửa

- **`domain/vn-time.ts` (mới)** — một nguồn duy nhất cho quy ước thời gian:
  `formatVnDateTime` (`28/11/2026 20:57:02`), `formatVnDateTimeWithZone` (kèm `(GMT+7)`),
  `toVnIsoString` (`2026-11-28T20:57:02+07:00` — vẫn ISO 8601 nên `new Date()` parse đúng),
  `toVnIsoIfUtc`, `withVnTimes`, `parseVnDateTime`. Dùng offset cố định +07:00
  (Việt Nam không có DST) để không phụ thuộc tzdata/ICU của container.
- **`assistant.prompt.ts`** — `<DONG_THOI_GIAN>` in `[28/11/2026 20:57:02 (GMT+7) · ISO 2026-11-28T13:57:02.000Z] …`
  (giờ Việt Nam trước, ISO gốc sau để model trả đúng `timelineHighlights.at`);
  GPS + hồ sơ tài xế + `outOfStockUntil` cũng theo giờ Việt Nam; `compactForPrompt()`
  và `<VU_VIEC>` đổi mọi mốc ISO `Z` sang `+07:00` nên D1/D2/D3/D7/D9/D10 không còn mốc UTC.
- **System instruction** — thêm khối `QUY ƯỚC THỜI GIAN` (luật 44–46): dữ liệu là
  giờ Việt Nam, chuỗi `Z` phải +7, chuỗi đã `+07:00`/`(GMT+7)` **không cộng lần hai**
  (nếu không sẽ lệch 14 giờ), mọi mốc nêu trong câu trả lời ghi `HH:mm:ss dd/mm/yyyy (GMT+7)`.
- **`assistant.service.ts`** — `normalize()` đọc được `timelineHighlights.at` cả dạng
  ISO lẫn dạng hiển thị `dd/mm/yyyy HH:mm:ss (GMT+7)` (parse VN trước, không để
  `new Date("dd/mm/yyyy")` tự hiểu theo múi giờ server); vẫn chuẩn hoá về ISO UTC để
  admin-portal format lại.

### Ghi nhớ khi thêm nguồn dữ liệu mới

- Timestamp mới trong prompt: **luôn** đi qua `vn-time.ts` (hoặc để `compactForPrompt`
  xử lý) — đừng dán chuỗi ISO `...Z` thô vào câu chữ cho model.
- `snapshot.timeline[].at` **vẫn là ISO UTC**: dùng để sort/dedupe và cho
  `timelineHighlights`/UI; chỉ phần trình bày cho model mới đổi múi giờ.
- Test: `vn-time.spec.ts` (ca thật 13:57:02Z → 20:57:02, qua nửa đêm, chống cộng giờ
  hai lần), `prompt-extended.spec.ts` (timeline/GPS/payload hiển thị GMT+7, luật múi giờ),
  `assistant.spec.ts` (`timelineHighlights.at` dạng giờ Việt Nam được chuẩn hoá).
  Toàn bộ: `npx jest --config apps/resolution-service/jest.config.js` → **353/353**.
