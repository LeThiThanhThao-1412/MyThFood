# BIÊN BẢN KIỂM TOÁN MÃ NGUỒN — MyThFood

**Phạm vi:** `apps/` (15 service NestJS + 4 app Next.js), `packages/`, `docker/`, `deploy/`, `.github/workflows/`, `docker-compose*.yml`, `test/`, `k6/`, `scripts/`.
**Phương pháp:** đếm tĩnh bằng PowerShell trên tệp nguồn (loại trừ `node_modules`, `dist`, `.next`, `coverage`), sau đó đọc thân hàm tại `tệp:dòng`. README/`docs/` chỉ dùng để **đối chiếu** ở mục (4), không dùng làm căn cứ kết luận.
**Quy ước:** `[P0]` chí tử; `[P1]` nặng (sửa phải đổi thiết kế); `[P2]` đáng kể.
**Ngày lập:** 16/12/2026. **Không sửa bất kỳ tệp mã nào** trong quá trình kiểm toán.

---

## (0) PHỤ LỤC — TẬP LỆNH ĐẾM VÀ KẾT QUẢ

Chạy tại `d:\MyThFood\mythfood`:

```powershell
$root='d:\MyThFood\mythfood'
$src  = Get-ChildItem "$root\apps","$root\packages" -Recurse -Filter *.ts |
        ? { $_.FullName -notmatch 'node_modules|\\dist\\|\\coverage\\' }
$app  = $src | ? { $_.Name -notlike '*.spec.ts' }
```

| #   | Chỉ số                                                | Lệnh đếm (rút gọn)                                                        | Kết quả                                                                                                                                                                              |
| --- | ----------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Controller                                            | đếm `*.controller.ts` (trừ node_modules)                                  | **25**                                                                                                                                                                               |
| 2   | Tuyến (GET/POST/PATCH/PUT/DELETE)                     | `Select-String -Pattern '@(Get\|Post\|Patch\|Put\|Delete)\('`             | **350 tuyến**                                                                                                                                                                        |
| 3   | Tuyến **ghi**                                         | `Select-String -Pattern '@(Post\|Patch\|Put\|Delete)\('`                  | **206**                                                                                                                                                                              |
| 4   | Phân bổ tuyến theo service                            | gom theo `apps/<svc>`                                                     | merchant 46, order 45, wallet 42, driver 37, promotion 34, resolution 33, dispatch 31, payment 24, consumer 20, identity 12, inventory 9, chat 6, review 5, notification 4, upload 2 |
| 5   | `@Idempotency`                                        | `Select-String -Pattern '@Idempotency'`                                   | **3 dòng / 3 tệp** (1 khai báo decorator, 1 đọc metadata, **1 tuyến dùng**)                                                                                                          |
| 6   | `@Cron(`                                              | `Select-String -Pattern '@Cron\('`                                        | **15 dòng / 8 tệp**                                                                                                                                                                  |
| 7   | `setInterval(`                                        | `Select-String -Pattern 'setInterval\('`                                  | **10 dòng / 7 tệp**                                                                                                                                                                  |
| 8   | `.catch(() =>`                                        | `Select-String -Pattern '\.catch\(\(\) =>'`                               | **17 dòng / 10 tệp**                                                                                                                                                                 |
| 9   | `enableCors(`                                         | `Select-String -Pattern 'enableCors\('`                                   | **15 dòng / 15 tệp** (mỗi service 1)                                                                                                                                                 |
| 10  | `helmet`                                              | `Select-String -Pattern 'helmet'`                                         | **0**                                                                                                                                                                                |
| 11  | `CircuitBreaker\|opossum\|cockatiel`                  | `Select-String`                                                           | **0**                                                                                                                                                                                |
| 12  | `prom-client\|opentelemetry\|traceparent`             | `Select-String`                                                           | **0**                                                                                                                                                                                |
| 13  | `ClientKafka\|@MessagePattern\|EventPattern\|kafkajs` | `Select-String`                                                           | **0** (chỉ còn `KAFKA_BROKERS`/`KAFKA_CLIENT_ID` ở `env-loader.ts:16-17,42-43`)                                                                                                      |
| 14  | `setNX\|SETNX\|redlock`                               | `Select-String`                                                           | **5 dòng / 3 tệp** (redis-cache, idempotency; redlock 0)                                                                                                                             |
| 15  | `FOR UPDATE\|pessimistic`                             | `Select-String`                                                           | **6 dòng / 6 tệp** — **toàn bộ ở `promotion.repository.ts`**                                                                                                                         |
| 16  | `@VersionColumn`                                      | in từng dòng                                                              | **3 dòng**: 1 khai báo thật (`wallet.entity.ts:34`), 2 dòng **chú thích** (`wallet.module.ts:19`, `wallet.service.ts:80`)                                                            |
| 17  | `FOREIGN KEY\|@ManyToOne`                             | `Select-String` trên `.ts` + `REFERENCES` trên `docker\init-db\*.sql`     | **4 dòng / 4 tệp** (chỉ merchant-service) ; SQL: **3 dòng**                                                                                                                          |
| 18  | Unique                                                | `unique: true` trong entity / `CREATE UNIQUE INDEX\|UNIQUE` trong `*.sql` | **15 dòng / 12 tệp** ; SQL **15**                                                                                                                                                    |
| 19  | Migration                                             | đếm thư mục `migrations`, tệp `*migration*` trong `apps`                  | **0 thư mục, 0 tệp**                                                                                                                                                                 |

| 20 | `.spec.ts` | đếm `*.spec.ts` | **71** (61 apps + 10 packages) |
| 21 | spec dùng `DataSource`/`supertest`/`testcontainers`/`getRepositoryToken` | `Select-String` trên 71 spec | **0 / 0 / 0 / 0** |
| 22 | spec dùng `Test.createTestingModule` | như trên | **1 dòng / 1 tệp** |
| 23 | spec dùng `jest.fn()` / `new XService(` | như trên | **70 dòng / 9 tệp** ; **39 dòng / 22 tệp** |
| 24 | spec theo service | gom theo `apps/<svc>` | resolution 24, dispatch 9, order 8, driver 5, wallet 5, identity 3, payment 3, merchant 2, consumer 1, inventory 1; **chat, notification, promotion, review, upload = 0** |
| 25 | `scripts.lint` | đọc mọi `package.json` | **15/15 service = `echo 'ESLint not configured yet. Skipping.'`**; `api-client`, `frontend-shared` = `echo 'lint ok'`; 4 app = `next lint` |
| 26 | `coverageThreshold` | đọc mọi `package.json` | **không tệp nào có** |
| 27 | Swagger | `SwaggerModule\|@ApiProperty\|@nestjs/swagger` | **0** |
| 28 | `healthcheck:` trong compose | `Select-String` | `docker-compose.yml` **3** (pg, redis, kong) — `docker-compose.prod.yml` **0** — `docker-compose.research.yml` **15** |
| 29 | `logout\|revoke\|blacklist` | `Select-String` | **4 dòng / 3 tệp** — không có tuyến nào ở identity |
| 30 | `otp\|verifyPhone\|phoneVerified` | `Select-String` + in từng dòng | **10 dòng / 2 tệp — toàn false positive** (`hotpot` ở `food-categories.ts:125-136`, từ khoá PII ở `pii-policy.ts:73`) |
| 31 | `branch\|Branch` | `Select-String` | **0** |
| 32 | `picked_up\|PICKED_UP\|in_transit` | `Select-String` | **19 dòng / 5 tệp** (dispatch.aggregate.ts, route-planner.ts, driver-app/delivery-flow.ts, api-client) — **không có trong order-service** |
| 33 | runbook / INCIDENT / ONCALL / blue-green / canary | `Select-String` trên mã + docker + scripts + .github + docs | runbook **1** (`docs/DEPLOY-AZURE.md:1`); INCIDENT **0**; ONCALL **13 dòng/4 tệp** (false positive: `gps-simulator.ts`, `stripe.exe`, …); blue-green **1** (props màu UI `docs/PWA.md:29`); canary **9 dòng/6 tệp** (văn bản, không có chiến lược deploy); rolling **0** |
| 34 | `outbox` | `Select-String` | **0** |
| 35 | `@nestjs/event-emitter` / `EventEmitter2` | `Select-String` | **0** |
| 36 | CQRS | `@nestjs/cqrs` / `CommandBus` / `QueryBus` / `CommandHandler` | 17 tệp import; `CommandBus` 3 dòng (`auth.service.ts:3,47,88`); `QueryBus` **0**; `CommandHandler` **1 lớp duy nhất** (`register-user.handler.ts:16-17`) |
| 37 | Playwright | `Select-String '\btest\('` trên `test\playwright\specs\**\*.spec.ts` | **11 tệp, 71 `test()`**; 4 `auth.spec.ts` = **18 test** |
| 38 | k6 | đếm tệp trong `k6/`; grep `k6` trong workflow | **10 tệp** (6 kịch bản + 3 data + 1 lib); trong `.github/workflows`: **0** |
| 39 | `penetration\|pentest` | `Select-String` | **0** |

---

## (1) KIẾN TRÚC & THIẾT KẾ HỆ THỐNG (trên mã)

### [P0] 1.1 Ba tuyến "đẻ tiền" của wallet-service không có bất kỳ lớp xác thực nào

- **Dẫn chứng:**
  - `apps/wallet-service/src/modules/wallet/presentation/wallet.controller.ts:472-508` — `@Post("settle/cod")`, phía trên **không có `@UseGuards`**. Thân hàm tự đọc `req.headers["x-service-key"]` (488-490), gán `isServiceCall`, rồi `if (!isServiceCall) { }` (492-495) — một khối **rỗng**, tin vào "global guard" không tồn tại.
  - `wallet.controller.ts:534-559` — `@Post("settle/online")` **không có cả service-key lẫn `@UseGuards`**; thân hàm gọi `walletService.settleOnline(body.merchantId, body.driverId, body.orderId, body.foodTotal, body.shippingFee, …)` — **toàn bộ số tiền đến từ body**.
  - `wallet.service.ts:2329-2389` — `settleOnline` cộng tiền vào 3 ví: driver (2354-2361), merchant (2364-2371), `PLATFORM_DEFAULT` (2377-2384).
  - `APP_GUARD|useGlobalGuards` toàn repo: **duy nhất** `apps/identity-service/src/app.module.ts:6,62` (và đó là `ThrottlerGuard`). wallet-service **không có global guard**.
  - `apps/wallet-service/src/main.ts:12` — `app.enableCors();` (mọi origin). Kong: `docker/kong/kong.yml:28-34` chỉ có plugin toàn cục `correlation-id`; `rate-limiting` chỉ áp cho `/api/v1/auth/login|register` (`kong.yml:63-77`).
- **Vì sao nghiêm trọng:** tuyến ghi tiền không cần token, không cần chữ ký, không cần đơn tồn tại, đi qua đường công khai `https://api.<domain>/api/v1/wallets/settle/online`.
- **Hậu quả nếu triển khai thật:** một `POST` JSON `{"merchantId":"<id>","driverId":"<id>","orderId":"<uuid mới>","foodTotal":999999999}` là ba ví được cộng tiền — **mã chứng minh được**. `Unique index IDX_settlement_entries_order_kind` (`docker/init-db/10-settlement-tables.sql:37`) chỉ chặn trùng `(order_id, kind)`, nên mỗi request một `orderId` mới là đi qua.

### [P0] 1.2 Khoá dịch vụ `x-service-key` là hằng chuỗi hardcode, Kong không xoá header nội bộ, không ai ép biến môi trường tồn tại

- **Dẫn chứng:**
  - `apps/wallet-service/src/modules/auth/service-key-or-jwt.guard.ts:11-19`: `const expectedKey = process.env.SERVICE_API_KEY || "mythfood-service-key";` → khớp: `req.user = { …, roles: ["ADMIN"] }; return true;` — so sánh `===` thường, tặng luôn quyền ADMIN.
  - Chuỗi đó nằm trong **cả 15 guard** (`apps/*/src/modules/auth/service-key-or-jwt.guard.ts:12|15|16|17`) và **cả phía client** (`order.service.ts:912`, `order.service.ts:695`, `wallet.controller.ts:489`).
  - Kong `kong.yml:28-34`: không `request-transformer`, không `remove.headers`; header của client đi thẳng vào upstream.
  - Boot không kiểm env: `loadEnv()` (`packages/common/src/config/env-loader.ts:20-53`) chỉ được gọi ở **1 tệp**: `apps/resolution-service/src/tests/ai-eval/images/run-pairs.ts`; không `validationSchema`/`Joi`/`process.exit` nào ở 15 `main.ts`.
- **Vì sao nghiêm trọng:** cơ chế phòng thủ duy nhất (biến môi trường) **không được cưỡng chế**; thiếu biến thì hệ thống vẫn boot và chấp nhận khoá mặc định.
- **Hậu quả:** chỉ mở khi thiếu biến — nhưng thiếu biến thì **mở im lặng**. Khi mở: `x-service-key: mythfood-service-key` là được đóng dấu `roles: ["ADMIN"]` ở mọi service → vượt cả tuyến có `@Roles("ADMIN")`.

### [P0] 1.3 Không có `iss`/`aud`, không thu hồi được token, secret JWT có fallback hardcode

- **Dẫn chứng:**
  - `apps/identity-service/src/modules/auth/auth.service.ts:152-157` — payload access token chỉ `{ sub, phone, roles }`: **không `iss`, không `aud`, không `jti`**.
  - `auth.service.ts:163-170` — refresh token JWT stateless 7 ngày ký bằng `process.env.JWT_REFRESH_SECRET ?? process.env.JWT_SECRET`, **không lưu DB**; `refreshToken()` (212-225) chỉ verify rồi ký mới, không vô hiệu hoá cái cũ.
  - Tuyến identity: `register`, `login`, `me`, `change-password`, `refresh` — **không có logout/revoke/blacklist** (mục 0 #29).
  - `apps/order-service/src/modules/auth/jwt.strategy.ts:18-20` — `secretOrKey: configService.get("JWT_SECRET") ?? "mythfood_jwt_super_secret_key_dev_only"`.
  - Chính `docs/API_GATEWAY.md:87-89` viết: _"access token không có `iss`/`aud` … nên không map được với consumer + jwt_secret của Kong OSS"_.
- **Vì sao nghiêm trọng:** không thu hồi được phiên khi tài khoản bị chiếm; không đặt được chính sách ở gateway vì token không có định danh nhà phát hành; nếu `JWT_SECRET` thiếu (xem 1.2) thì token tự ký bằng chuỗi nhúng trong mã được mọi service chấp nhận.
- **Hậu quả:** "đăng xuất" chỉ là xoá chuỗi ở `localStorage`; kẻ có refresh token vẫn xin được access token mới trong 7 ngày, kể cả sau khi đổi mật khẩu (`changePassword` không chạm danh sách token nào).

### [P1] 1.4 Phân quyền "mặc định mở" và hai bản `RolesGuard` mâu thuẫn nhau

- **Dẫn chứng:** `packages/common/src/guards/roles.guard.ts` — không có `@Roles` ⇒ **cho qua**, không phân cấp vai trò; `apps/identity-service/src/modules/auth/guards/roles.guard.ts` — bản riêng **có** phân cấp; `wallet.controller.ts:15` import bản `@mythfood/common`. Wallet: **42 tuyến**, **9** `@Roles(`, **17** tuyến chỉ có `ServiceKeyOrJwtGuard`; `@Post("refund")` (246-247), `@Post("order-adjustment")` (272-273), `@Post("compensate-driver")` (300-301), `@Post("case-compensation")` (412-413), `@Post("penalty/credit")` (376-377), `@Post("withdraw")` (456-457) — **không tuyến nào có `@Roles`**. `wallet.controller.ts:456-466` — `withdraw` lấy `body.ownerId`, `body.ownerType` rồi `walletService.debit(...)`, **không so với `req.user.userId`**.
- **Vì sao nghiêm trọng:** phân quyền là trang trí; mọi tài khoản CONSUMER gọi được tuyến di chuyển tiền và chỉ định chủ ví bằng chuỗi trong body.
- **Hậu quả:** `POST /api/v1/wallets/withdraw {"ownerId":"<merchantId>","ownerType":"MERCHANT","amount":…}` trừ tiền ví merchant; `refund` cộng tiền ví mình với `amount` bất kỳ (xem 1.5).

### [P0] 1.5 `/wallets/refund` tin tuyệt đối `amount` và `ownerId` từ body; idempotency là đọc-trước-ghi-sau

- **Dẫn chứng:** `wallet.controller.ts:246-267` (chỉ `ServiceKeyOrJwtGuard`, body gồm `ownerId`, `amount`, `orderId`); `wallet.service.ts:1935-1989` — `refundCredit` **không** tra order-service, chỉ `findTransactionByOwnerReference` (1951-1968) rồi `credit(amountNum)`; CSDL `docker/init-db/02-create-tables.sql:22-46` — **không có unique index cho `REFUND`**, chỉ `UQ_tx_order_adjustment` cho `ORDER_ADJUSTMENT_CHARGE|REFUND` (41-46).
- **Vì sao nghiêm trọng:** (a) số tiền do người gọi quyết định; (b) idempotency dựa trên `find` rồi `insert`, không transaction, không ràng buộc DB.
- **Hậu quả:** một JWT hợp lệ bất kỳ tự cộng tiền vào ví mình (chỉ cần `orderId` chưa dùng); hai request đồng thời **cùng qua** cửa `if (existing)` → nhân đôi tiền ở mức logic, không cần Redis.

### [P1] 1.6 Giao tiếp liên dịch vụ là HTTP cứng, không hợp đồng, không timeout/retry/breaker, lỗi bị nuốt

- **Dẫn chứng:** `CircuitBreaker|opossum|cockatiel` = **0**; `.catch(() =>` = 17 dòng; URL dựng bằng chuỗi: `order.service.ts:693-694`, `909-910`; `httpService.post` không `timeout`; lỗi chỉ `logger.warn` rồi đi tiếp: `order.service.ts:930-934` (refund), `736-738` (accrue doanh thu), `2167` (flash-sale refund), `split-payment.service.ts:87-89,109-111,124-126,138-140`; `order.service.ts:765` `catch {}` trống không làm gì.
- **Hợp đồng đã mục:** `split-payment.service.ts:212` gọi `${walletServiceUrl}/api/v1/wallets/debit` — tuyến này **không tồn tại** trong `wallet.controller.ts` (tuyến rút tiền là `@Post("withdraw")` ở 456).
- **Vì sao nghiêm trọng:** phụ thuộc đồng bộ trong đường găng, không ngắt mạch, không hợp đồng kiểm được.
- **Hậu quả:** một service chậm làm cả chuỗi treo; lỗi thì **trạng thái đã commit nhưng tiền chưa chuyển**, không retry.

### [P1] 1.7 "Giao tiếp bất đồng bộ" không tồn tại trong mã; Kafka là đồ trang trí

- **Dẫn chứng:** `ClientKafka|@MessagePattern|EventPattern|kafkajs` = **0 dòng** trên toàn bộ `.ts` (kể cả spec); `KAFKA_BROKERS` chỉ có ở `packages/common/src/config/env-loader.ts:16-17,42-43`; `outbox` = **0**; `EventEmitter2` = **0**; "publish" ở `inventory.service.ts:76-79` là `this.eventBus.publish(event)` **in-process**, gọi **trước** cam kết giao dịch; không consumer nào của `packages/event-contracts`.
- **Vì sao nghiêm trọng:** luận điểm "microservices giao tiếp sự kiện, chịu lỗi" không có trong mã.
- **Hậu quả:** mất sự kiện = mất việc (không dead-letter, không phát lại); phát sự kiện trước khi ghi DB ⇒ ghi lỗi thì nơi nghe đã hành động sai.

### [P1] 1.8 Không quan sát, không healthcheck ở production, không ràng buộc xuyên CSDL, không migration

- **Dẫn chứng:** `prom-client|opentelemetry|traceparent` = **0** (chỉ `x-trace-id` + middleware tự chế trong `packages/instrumentation`); `docker-compose.prod.yml` `healthcheck:` = **0** (`docker-compose.yml` = 3: postgres/redis/kong); **0 migration** (mục 0 #19); `docker-compose.prod.yml:41-48` viết rõ _"TUYỆT ĐỐI KHÔNG đặt NODE_ENV=production … 12 service tạo bảng bằng TypeORM … `synchronize: NODE_ENV === 'development'` … và KHÔNG có migration"_ rồi kết luận _"Hệ quả duy nhất là TypeORM log câu SQL"_; `FOREIGN KEY` trong `docker/init-db/*.sql` = **3 dòng**, `@ManyToOne` = 4 (chỉ merchant-service); 15 unique SQL / 15 `unique: true`.
- **Vì sao nghiêm trọng:** production chạy `synchronize` trên dữ liệu thật, schema do ORM tự sửa lúc boot, không kiểm soát phiên bản, không lùi được. Câu "hệ quả duy nhất" trong chính tệp cấu hình là **sai**: hệ quả là mọi thay đổi entity áp vào DB production không qua review migration.
- **Hậu quả:** một lần đổi entity là DB tự `ALTER`; không có metrics để biết hệ thống đang tệ; 15 container không healthcheck ⇒ `docker compose ps` "Up" dù service chết trap port.

### [P2] 1.9 Triển khai: tạo lại container, không rollback, không chiến lược nâng cấp

- **Dẫn chứng:** `deploy/vps/deploy.sh:45-48` — `"${COMPOSE[@]}" pull` rồi `up -d --no-build --remove-orphans`; grep `rollback` trong `deploy.sh` = **0**; `INCIDENT` = **0**; `.github/workflows/deploy-vps.yml:90-98` — `git fetch/checkout` rồi `deploy.sh` + `verify.sh`.
- **Vì sao nghiêm trọng:** `--remove-orphans` + recreate toàn stack là "dừng-rồi-chạy", không rolling, không giữ 2 phiên bản, không script lùi về tag trước.
- **Hậu quả:** mỗi release là một cửa sổ downtime; phiên bản mới hỏng thì "rollback" = thao tác tay trên VPS. _(Ghi nhận công bằng: `deploy/vps/verify.sh` là script kiểm chứng **thật** — TLS 8 host, Kong, PWA, 3 WebSocket, port lộ; phần vận hành này làm được.)_

### [P2] 1.10 "Tách tầng" chỉ là thư mục: nghiệp vụ nằm trong controller

- **Dẫn chứng:** `wallet.controller.ts:472-508` tự ghép tham số, tự quyết idempotency, tự gọi `settleCOD`; `upload.controller.ts:45-75` tự `res.setHeader`, tự redirect S3; `wallet.controller.ts:456-466` chuyển nguyên `body.ownerId` xuống service; `split-payment.service.ts:212-221` gọi HTTP bằng `fetch` thô không header xác thực.
- **Vì sao nghiêm trọng:** quyết định an toàn rải ở controller (không rà được một chỗ) — đúng vì thế mà 2 tuyến `settle/*` trong **cùng một tệp** bị quên guard.
- **Hậu quả:** mỗi tuyến mới là một cơ hội quên guard; bằng chứng là đã quên.

---

## (2) NGHIỆP VỤ (trên mã)

### [P0] 2.1 Chia tiền: một khoản tiền được "trả" qua **hai kênh** trong cùng một hàm

- **Dẫn chứng:** `apps/payment-service/src/modules/payment/application/split-payment.service.ts`
  - Kênh 1 — Stripe: transfer tới merchant (71-90), transfer tới driver (93-112).
  - Kênh 2 — ví nội bộ: `creditWallet(merchantId, "MERCHANT", merchantAmount, …)` (116-126), `creditWallet(driverId, "DRIVER", driverAmount, …)` (129-141).
  - Hai kênh chạy tuần tự **không loại trừ nhau**; lỗi từng kênh chỉ ghi log (87-89, 109-111, 124-126, 138-140); `payment.splitAndComplete(...)` (144) luôn được gọi; aggregate chỉ kiểm `status !== HELD` (`payment.aggregate.ts:192-198`) — **không kiểm transfer id rỗng**; phí Stripe hardcode `Math.round(totalAmount * 0.035)` (51).
- **Vì sao nghiêm trọng:** mã **không phân biệt** "payout ra ngân hàng" với "ghi có ví nội bộ" — nó làm **cả hai**.
- **Hậu quả:** có Stripe account thì cùng phần doanh thu vừa rời Stripe về ngân hàng merchant vừa vào ví merchant trong hệ thống; transfer lỗi thì tiền đi một kênh hoặc không đi kênh nào nhưng payment vẫn `COMPLETED`, không cờ lỗi, không đối soát.

### [P0] 2.2 Rút tiền: tạo payout Stripe trước, gọi một tuyến **không tồn tại**, rồi bỏ qua lỗi

- **Dẫn chứng:** `split-payment.service.ts:196-238` — `executeWalletWithdrawal`: `this.stripeService.createPayout(...)` (203-207) → `fetch(`${this.walletServiceUrl}/api/v1/wallets/debit`)` (212) với header **chỉ có** `Content-Type` (214) → `if (res.ok) { … }` (222-225) **không có nhánh else**, không kiểm `res.status` → `catch (err) { this.logger.error(...) }` (226-228) → trả `{ payoutId, newBalance: 0 }` (234-237).
- **Đối chứng:** `wallet.controller.ts` không có tuyến `debit`; tuyến rút tiền là `@Post("withdraw")` (456).
- **Vì sao nghiêm trọng:** tiền thật ra khỏi Stripe **trước** khi kiểm tra có trừ được ví hay không; bước trừ ví gọi sai URL nên luôn 404 và bị nuốt.
- **Hậu quả:** mỗi lần rút: payout tạo thật, ví không bị trừ, người dùng còn số dư rút tiếp — **nếu** Stripe được cấu hình. Đây là lỗi nghiệp vụ-tiền, không phải chuyện chất lượng.

### [P0] 2.3 Hoàn tiền: trạng thái đơn commit trước, tiền hoàn sau bằng HTTP "best effort", không retry, không cờ "chờ hoàn"

- **Dẫn chứng:** `apps/order-service/src/modules/order/application/order.service.ts`
  - Quán từ chối: `reject()` — `save(order)` (889-891) rồi mới gọi ví (907-934), lỗi chỉ `logger.warn` (930-934).
  - Khách huỷ: `cancel()` — auto-refund sau khi đã lưu trạng thái (810-849), lỗi chỉ log (849).
  - Không tài xế: `cancelNoDriver()` (1003-1034), lỗi chỉ log (1034).
  - Không có trạng thái `REFUND_PENDING`, không outbox (`outbox` = 0), không job quét lại khoản hoàn thất bại.
- **Vì sao nghiêm trọng:** đơn đã `REJECTED`/`CANCELLED` là trạng thái cuối (`order.aggregate.ts:122-124`); lời gọi ví thất bại (mạng, 500, timeout) thì **không còn cơ chế nào hoàn lại** và không ai biết khoản này còn nợ khách.
- **Hậu quả:** khách bị trừ tiền, đơn bị huỷ, hệ thống im lặng. "Ai hoàn tiền khi quán từ chối?" — trả lời trên mã: quán không hoàn, hệ thống cố gắng hoàn một lần, thất bại thì thôi.

### [P0] 2.4 Idempotency phủ 1/206 tuyến ghi, tuỳ chọn của client, **fail-open** khi cache lỗi

- **Dẫn chứng:** `@Idempotency` = 3 dòng/3 tệp trên **206 tuyến ghi**; `apps/order-service/src/modules/cache/idempotency.interceptor.ts`: không metadata → `return next.handle()` (62-64); không khoá → `return next.handle()` (68-71); có khoá → `setNX` (77); `catch (err) { … logger.warn("Idempotency check skipped (cache unavailable)"); return next.handle(); }` (117-125) — **fail-open** khi Redis chết.
- **Vì sao nghiêm trọng:** tuyến tiền (`/payments`, `/refund`, `/withdraw`, `/settle/*`, tạo đơn) **không** có `@Idempotency`; tuyến duy nhất có thì Redis sập là bỏ bảo vệ.
- **Hậu quả:** retry của client / timeout mạng sinh giao dịch thứ hai — với tiền là cộng/trừ hai lần. Không cần tấn công, chỉ cần mạng chập chờn lúc Redis nghẽn.

### [P0] 2.5 Ví: có `@VersionColumn` (ghi nhận đúng) nhưng **không thử lại** ⇒ khoá lạc quan biến tranh chấp thành 500

- **Dẫn chứng:** có thật `apps/wallet-service/src/modules/wallet/infrastructure/wallet.entity.ts:34` `@VersionColumn()`; `wallet.repository.ts:12-14` tự viết _"Concurrent updates to the same wallet will throw OptimisticLockVersionMismatchError, preventing race conditions on balance operations"_ — vòng retry nào trong `wallet.service.ts`/`wallet.repository.ts`: **0**; hai chú thích tuyên truyền `wallet.module.ts:19`, `wallet.service.ts:80`. Trong khi chỗ **duy nhất** có khoá bi quan (`FOR UPDATE`, 6 dòng) là `promotion.repository.ts:96,106,357` cho voucher/giảm giá — hệ thống biết `pessimistic_write`, nhưng **không dùng cho ví, không dùng cho tồn kho**.
- **Vì sao nghiêm trọng:** chọn "lạc quan" nhưng bỏ nửa còn lại của mẫu (retry); dưới tải, giao dịch sau **nổ** thay vì đợi.
- **Hậu quả:** lỗi 500 khi thanh toán về đồng thời; người dùng thấy "lỗi" trong khi tiền đã/đang di chuyển ở nơi khác. _(Ghi nhận: `docker/init-db/10-settlement-tables.sql:13-20` có CHECK `balance >= 0` — bất biến "ví không âm" giữ ở DB.)_

### [P1] 2.6 Tồn kho: đọc-sửa-ghi không khoá, không transaction, phát sự kiện trước khi ghi

- **Dẫn chứng:** `apps/inventory-service/src/modules/inventory/application/inventory.service.ts:69-109` — `findByIdOrFail` → `inv.reserve(...)` → `save(inv)` → `pullDomainEvents()` → `eventBus.publish` (76-79); không `manager.transaction`, không `pessimistic`, không `@VersionColumn` trên `inventory.entity.ts`.
- **Vì sao nghiêm trọng:** lost update kinh điển: hai đơn cùng đọc `reserved = n-1` rồi cùng ghi.
- **Hậu quả:** bán vượt tồn kho; hết món vẫn xác nhận đơn; sự kiện phát dù `save` lỗi.

### [P1] 2.7 Không có OTP / xác thực số điện thoại

- **Dẫn chứng:** mục 0 #30 — 10 dòng `otp|verifyPhone|phoneVerified` **đều** là false positive (`food-categories.ts:125-136` "hotpot"; `pii-policy.ts:73` từ khoá che PII); identity chỉ có `register`, `login`, `me`, `change-password`, `refresh`.
- **Vì sao nghiêm trọng:** định danh bằng số điện thoại mà không có bước xác thực; đăng ký chỉ cần `phoneNumber` + `password`.
- **Hậu quả:** chiếm số điện thoại người khác bằng cách đăng ký trước; OTP cho giao hàng/quên mật khẩu không tồn tại.

### [P1] 2.8 Không có "đơn thành công" định nghĩa thống nhất; không đối soát PSP ↔ sổ cái

- **Dẫn chứng:** trạng thái đơn `order.aggregate.ts:22-31` (10 giá trị), `DELIVERED: []` (122) là cuối; `successRate|successfulOrder|completedOrders` = 4 dòng/4 tệp, không nơi nào định nghĩa "đơn thành công". Webhook Stripe của payment: `payment.controller.ts:42-50` — `processWebhook(req)` rồi `if (event) { // Handle webhook events asynchronously }` — **khối rỗng**, không đổi trạng thái, không ghi sổ. Webhook Stripe của wallet: `wallet.controller.ts:36-63` — truyền `req.body` (đã parse) vào `constructEvent` (41-44) trong khi `wallet-service/src/main.ts:7` bật `rawBody: true`; `stripe.service.ts:47`: `const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || ""` ⇒ chữ ký không thể hợp lệ; lỗi bị `throw new Error("Webhook Error: …")` (60) → 500 cho Stripe. `reconcil` = 20 dòng/8 tệp (đều là clawback/settlement nội bộ, **không** đối soát Stripe).
- **Vì sao nghiêm trọng:** không có nguồn sự thật thứ hai để phát hiện lệch tiền; webhook — cơ chế chuẩn để chốt thanh toán — bị vô hiệu bằng một khối rỗng và một chỗ truyền sai body.
- **Hậu quả:** nạp tiền qua thẻ không vào ví (signature fail) và không job nào phát hiện; giao dịch Stripe thành công nhưng hệ thống không biết; không thể đối soát cuối ngày.

### [P1] 2.9 Không có chi nhánh, không tồn kho theo chi nhánh

- **Dẫn chứng:** `branch|Branch` = **0** dòng (mục 0 #31); tồn kho chỉ theo `menuItemId` (`inventory.service.ts:43`, `findByMenuItemId`). Có tính khoảng cách đường bộ (`dispatch-service/road-distance.service.ts`, 5 test) và `route-planner.ts`, nhưng không có thực thể chi nhánh/điểm lấy hàng.
- **Vì sao nghiêm trọng:** mô hình dữ liệu không biểu diễn được "quán nhiều chi nhánh, tồn kho riêng, tài xế theo vùng".
- **Hậu quả:** mọi phát biểu "bán kính giao theo chi nhánh" không có nơi hiện thực; quán 2 điểm bán thì tồn kho trộn chung.

### [P1] 2.10 Hành động tiền của admin: một chữ ký, không kiểm soát kép, không audit trail

- **Dẫn chứng:** `wallet.controller.ts:684-686` (`settlement/manual-run`), `694-696` (`settlement/batches/run`), `711-713` (`retry`), `662-664`/`674-676`/`721-723` — mỗi tuyến chỉ `@UseGuards(AuthGuard("jwt"), RolesGuard)` + `@Roles("ADMIN")`; **không** bước phê duyệt thứ hai, không lưu người thao tác. `audit` = 14 dòng/11 tệp, toàn chú thích/nhãn giá (`price-history.entity.ts:13`, `merchant.service.ts:1060`, comment `wallet.service.ts:68`, …) — **không có bảng `audit_log`** trong `docker/init-db/*.sql`.
- **Vì sao nghiêm trọng:** một token admin bị lộ là chạy được quyết toán/chế tài/hoàn tiền toàn hệ thống, không vết ai làm gì lúc nào.
- **Hậu quả:** không truy vết được khi tiền lệch; không có "bốn mắt" cho bút toán hàng loạt.

### [P2] 2.11 Không có trạng thái "đã lấy hàng" trong hợp đồng đơn; huỷ được cả khi đang giao

- **Dẫn chứng:** `order.aggregate.ts:22-31` không có PICKED_UP; bảng chuyển `READY_FOR_PICKUP: ["OUT_FOR_DELIVERY", …]` (120), `OUT_FOR_DELIVERY: ["DELIVERED", "CANCELLED", "DELIVERY_FAILED"]` (121) ⇒ **huỷ được khi tài xế đang giao**; `picked_up|PICKED_UP|in_transit` chỉ ở dispatch/driver-app (mục 0 #32).
- **Vì sao nghiêm trọng:** mốc "tài xế đã nhận hàng tại quán" — mốc quyết định trách nhiệm khi món hỏng/mất — không tồn tại ở miền đơn hàng (nơi giải quyết khiếu nại và hoàn tiền).
- **Hậu quả:** khiếu nại "hàng hỏng giữa đường" không có mốc thời gian để quy trách nhiệm; khách huỷ được sau khi tài xế đã lấy đồ.

### [P2] 2.12 Có timeout đúng chỗ (ghi nhận), nhưng bộ hẹn giờ chạy trong tiến trình, không khoá phân tán, lỗi chỉ log

- **Ghi nhận (làm được):** quán không phản hồi → tự từ chối `order.scheduler.ts:54-77` (`@Cron(EVERY_30_SECONDS)`, cắt `merchantResponseTimeoutMinutes`, gọi `orderService.reject(..., { noResponse: true })`); không có tài xế → tự huỷ `order.scheduler.ts:83-100`; tài xế không phản hồi → re-match theo timeout từng phương thức (PRIORITY 30s / FAST 60s / SAVER 90s) `dispatch.service.ts:75-79,118-150`; dispatch hết hạn `dispatch.service.ts:1501-1526`.
- **Chê:** tất cả là `setInterval`/`@Cron` **trong tiến trình** (10 `setInterval`, 15 `@Cron`); **0 redlock**, `setNX` chỉ dùng cho cache/idempotency; `handleDriverNoResponse` bắt lỗi chỉ `logger.warn` (`dispatch.service.ts:144-148`) ⇒ re-match thất bại **không ai biết**.
- **Vì sao nghiêm trọng:** `@Cron`/`setInterval` không loại trừ nhau giữa các replica; các sweep nhạy tiền (tự từ chối → hoàn tiền) chạy song song.
- **Hậu quả:** scale ngang thì cùng đơn bị hai replica xử lý; hiện không có lock nên không gì bảo đảm chỉ một lần.

### 2.13 Những điểm **không kiểm được từ mã** (nói rõ, không suy diễn)

- COD: tuyến `GET /wallets/check-cod-eligibility/:driverId` tồn tại (`wallet.controller.ts:140-141`) nhưng thân hàm (tính công nợ hiện tại hay lịch sử) **chưa đọc lại** ⇒ không kết luận.
- `stripe.service.createPaymentIntent` dùng `capture_method` gì ⇒ chưa đọc ⇒ không kết luận.
- 25 controller: đã đọc kỹ wallet/upload/payment (một phần); 22 controller còn lại chỉ đếm tuyến.

---

## (3) ĐỘ HOÀN CHỈNH (trên mã)

### [P1] 3.1 `lint` là lời nói dối in trong `package.json`; CI vẫn báo xanh

- **Dẫn chứng:** `scripts.lint` của **15/15** service = `echo 'ESLint not configured yet. Skipping.'`; `packages/api-client` và `frontend-shared` = `echo 'lint ok'`; `.github/workflows/ci.yml:50-93` chạy 15 bước "Lint <service>" ⇒ luôn exit 0; `ci.yml:95-99` tự thừa nhận _"4 app chưa cấu hình ESLint (`next lint` sẽ prompt)"_.
- **Vì sao nghiêm trọng:** cổng chất lượng tĩnh không tồn tại.
- **Hậu quả:** "CI xanh" không nói gì về chất lượng mã.

### [P1] 3.2 Job "Tests + Coverage (15 backend services)" không có ngưỡng coverage; 5 service không có một tệp test

- **Dẫn chứng:** `coverageThreshold` — **không có ở package.json nào** (mục 0 #26); `scripts.test` = `jest --passWithNoTests` ⇒ service không test vẫn xanh; spec theo service: `chat`, `notification`, `promotion`, `review`, `upload` = **0 tệp** (mục 0 #24); `ci.yml:146-147` đặt tên job "Tests + Coverage (15 backend services)".
- **Vì sao nghiêm trọng:** không cổng nào chặn hồi quy; coverage upload nhưng không ngưỡng nên vô nghĩa.
- **Hậu quả:** `promotion-service` (34 tuyến, 0 test) là hộp đen.

### [P1] 3.3 Không một test nào chạm CSDL/HTTP thật; PostgreSQL trong CI là trang trí

- **Dẫn chứng:** trên **71** `.spec.ts`: `DataSource` = 0, `supertest` = 0, `testcontainers` = 0, `getRepositoryToken` = 0, `Test.createTestingModule` = **1**, `new XService(` = 39 dòng/22 tệp, `jest.fn()` = 70 dòng/9 tệp (mục 0 #21-23); `ci.yml:150-163` dựng `postgres:16-alpine` + `DATABASE_*` (188-196) nhưng không spec nào kết nối.
- **Vì sao nghiêm trọng:** toàn bộ test là logic thuần trong bộ nhớ; không gì chứng minh TypeORM mapping, query, `@VersionColumn`, unique index, `FOR UPDATE`, transaction… chạy đúng trên PostgreSQL thật.
- **Hậu quả:** lỗi như 1.5 và 2.6 **không thể phát hiện** bằng bộ test hiện có. _(Ghi nhận: 71 spec có nội dung thật — `order.aggregate.spec.ts` 36 test, `payment.aggregate.spec.ts` 42 test, `dispatch.aggregate.spec.ts` 18 test, `split-payment.spec.ts` 9 test; vấn đề là tầng.)_

### [P1] 3.4 Không có migration; production chạy `synchronize`; không đường nâng cấp/lùi schema

- **Dẫn chứng:** 0 tệp migration (mục 0 #19); `docker-compose.prod.yml:41-48` (xem 1.8) tự khẳng định 12 service `synchronize` và **cố ý** không đặt `NODE_ENV=production`.
- **Vì sao nghiêm trọng:** schema là hệ quả phụ của entity; không review được diff schema; không rollback.
- **Hậu quả:** một lần đổi entity là DB production tự `ALTER TABLE` giữa lúc 15 container khởi động song song.

### [P2] 3.5 Không có OpenAPI sinh từ mã; "hợp đồng" duy nhất là Postman viết tay 110 request cho 350 tuyến

- **Dẫn chứng:** `SwaggerModule|@ApiProperty|@nestjs/swagger` = **0** (mục 0 #27); `test/4-api-testing-postman/MyThFood.postman_collection.json` tồn tại trong khi mã có **350 tuyến**.
- **Vì sao nghiêm trọng:** không có đặc tả sinh từ mã; test API viết tay trôi khỏi mã.
- **Hậu quả:** ~240 tuyến không có trong bộ kiểm thử API — đúng loại "hợp đồng mục" ở 1.6.

### [P2] 3.6 Có E2E thật (ghi nhận), nhưng không chạy trên PR và mọi nhánh tiền qua Stripe bị tắt bằng biến rỗng

- **Dẫn chứng:** `test/playwright/specs` — **11 tệp, 71 `test()`**, 4 `auth.spec.ts` = **18 test** (khớp `e2e.yml:12-13`); `e2e.yml:15-21` — chỉ `push: [main]`, `schedule: cron "0 18 * * *"`, `workflow_dispatch` ⇒ **không chạy trên pull_request**; `e2e.yml:75-80` — `STRIPE_SECRET_KEY: ""`, `STRIPE_WEBHOOK_SECRET: ""`, `AI_ASSISTANT_ENABLED: "false"`, `GLM_API_KEY: ""`, `GEMINI_API_KEY: ""`.
- **Vì sao nghiêm trọng:** bộ E2E chỉ chạm auth/PWA/đơn không qua Stripe; chia tiền/hoàn tiền/rút tiền không chạy được trong CI.
- **Hậu quả:** lỗi 2.1, 2.2, 2.8 nằm ngoài vùng E2E phủ — đúng những chỗ mất tiền.

### [P2] 3.7 k6 có kịch bản nhưng không có kết quả tái lập; không có kiểm thử xâm nhập

- **Dẫn chứng:** `k6/` 10 tệp (`w0-smoke`, `w1-read`, `w2-place-order`, `w3-lifecycle`, `w4-spike`, `e5-fault` + data + lib); grep `k6` trong `.github/workflows/*.yml` = **0**; `k6` chỉ được nhắc 2 lần ở `docs/DB_DEMO.md`; `penetration|pentest` = **0** (mục 0 #38-39).
- **Vì sao nghiêm trọng:** "đã kiểm thử tải" không có hiện vật trong CI; "đã kiểm thử bảo mật" không tồn tại.
- **Hậu quả:** các lỗi mục (1) chưa từng chạm một lần quét bảo mật nào.

### [P2] 3.8 Vận hành: có runbook deploy + script kiểm chứng thật; thiếu quy trình sự cố/rollback/audit

- **Dẫn chứng:** `runbook` = 1 (`docs/DEPLOY-AZURE.md:1`); `deploy/vps/{deploy,preflight,setup,verify}.sh` tồn tại; `verify.sh:42-…` thật sự kiểm TLS, Kong, PWA, WS, port lộ (exit 1 nếu FAIL); `INCIDENT` = 0; `deploy.sh` không rollback/backup; không `audit_log`; ONCALL 13 dòng vô nghĩa.
- **Vì sao nghiêm trọng:** người khác tác giả không có quy trình khi hệ thống hỏng giữa đêm, không lùi phiên bản, không tra cứu ai làm gì.
- **Hậu quả:** vận hành phụ thuộc cá nhân. _(Ghi nhận: `verify.sh` là điểm sáng, kiểm được bằng một lệnh.)_

### [P2] 3.9 Upload: mọi JWT được phép, không giới hạn loại/kích thước

- **Dẫn chứng:** `apps/upload-service/src/modules/upload/presentation/upload.controller.ts:22-43` — chỉ `@UseGuards(AuthGuard("jwt"))` + `FileInterceptor("file")` (không `limits`, không `fileFilter`); `upload.service.ts:95-108,156-169` có allowlist **thư mục** nhưng không kiểm `mimetype`/`size`; `upload.controller.ts:66` phát lại nguyên `file.mimetype`.
- **Vì sao nghiêm trọng:** người dùng đăng nhập bất kỳ đăng được tệp tuỳ ý, tuỳ kích thước lên hạ tầng của hệ thống.
- **Hậu quả:** bơm tệp lớn làm đầy đĩa/S3; phục vụ nội dung kiểu HTML/SVG từ cùng origin API.

### [P2] 3.10 Tổng hợp: bộ máy kỹ thuật dày ở tài liệu, mỏng ở thực thi

- 15/15 `lint` là `echo`; 0 `coverageThreshold`; 0 test DB; 0 migration; 0 Swagger; 0 Kafka; 0 breaker; 0 metrics; 5 service 0 test — và CI viết ra để **xác nhận** con số tài liệu.

---

## (4) BẢNG ĐỐI CHIẾU TUYÊN BỐ ↔ MÃ ↔ KẾT LUẬN

| #   | Tuyên bố (nguồn)                                                                                                           | Điều mã thực sự làm (dẫn chứng)                                                                                                                                                            | Kết luận                                                                |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| 1   | "10 dịch vụ backend (NestJS)" — `README.md:10`                                                                             | 15 service có `main.ts`, 25 controller, 350 tuyến; chính `README.md:168-184` liệt kê 15                                                                                                    | **Sai** (tự mâu thuẫn)                                                  |
| 2   | "110 API endpoints đã được xác minh từ source code" — `README.md:54`                                                       | 350 tuyến trong 25 controller (mục 0 #1-2)                                                                                                                                                 | **Sai**                                                                 |
| 3   | "Message Queue: Apache Kafka + Zookeeper" — `README.md:132`; sơ đồ `README.md:49`                                          | 0 dòng `ClientKafka\|@MessagePattern\|EventPattern\|kafkajs`; Kafka chỉ còn `env-loader.ts:16-17`                                                                                          | **Sai**                                                                 |
| 4   | "Backend: NestJS, DDD, CQRS" — `README.md:128`                                                                             | DDD có dấu vết (aggregate/policy, 71 spec logic thuần); CQRS: `QueryBus` 0, `CommandHandler` **1 lớp** (`register-user.handler.ts:16-17`), `CommandBus` 3 dòng (`auth.service.ts:3,47,88`) | **Sai** ở vế CQRS                                                       |
| 5   | "Chia doanh thu 70/20/10" — `README.md:57`                                                                                 | `split-payment.service.ts:282-307` mặc định 70/20/10 từ env; nhưng `wallet.service.ts:2343-2350` dùng `getCommissionRates()` khác ⇒ **hai công thức chia cùng tồn tại**                    | **Đúng** cho payment; **mã có thêm công thức khác** (mâu thuẫn nội tại) |
| 6   | "PaymentIntent → Capture → Transfer → Payout" — `README.md:56`                                                             | Transfer `split-payment.service.ts:73,95`; Payout `203-207`; Capture: `40-44` nói "đã capture lúc thanh toán (automatic)", không có lệnh capture thủ công                                  | **Không kiểm được** (chưa đọc `createPaymentIntent`)                    |
| 7   | "SQL `03-data-integrity.sql` — Kiểm tra constraints, FK, indexes" — `README.md:119`                                        | `FOREIGN KEY\|REFERENCES` trong `docker/init-db/*.sql` = 3 dòng; `@ManyToOne` = 4 (chỉ merchant)                                                                                           | **Sai** phần FK (không có FK để kiểm)                                   |
| 8   | "ci.yml … lint 15 backend" — `README.md:198`                                                                               | 15/15 `scripts.lint = echo 'ESLint not configured yet. Skipping.'`; `ci.yml:50-93` chạy 15 bước vô nghĩa                                                                                   | **Sai**                                                                 |
| 9   | "test + coverage 15 service" — `README.md:198`                                                                             | 0 `coverageThreshold`; `jest --passWithNoTests`; 5 service 0 spec; `ci.yml:150-163` dựng Postgres không ai dùng                                                                            | **Sai**                                                                 |
| 10  | "e2e.yml … mặc định smoke 4 spec auth (18 test) … full suite 71 test" — `README.md:200`, `e2e.yml:12-13`                   | 11 tệp / **71** `test()`; 4 `auth.spec.ts` / **18** `test()`                                                                                                                               | **Đúng** (nhưng không chạy trên PR: `e2e.yml:15-21`)                    |
| 11  | "Secrets cho deploy thật … hiện bước deploy chạy dry-run vì chưa cấu hình" — `README.md:214`                               | `deploy-vps.yml:58-67`: thiếu secret ⇒ `::error::` + `exit 1`; không có nhánh dry-run nào trong 98 dòng                                                                                    | **Sai** (workflow fail, không dry-run)                                  |
| 12  | "15 service đều đã `enableCors()` trong `main.ts`" — `docs/API_GATEWAY.md:90-91`                                           | 15/15 `enableCors(`; 5 service gọi **không tham số** (`inventory:19`, `order:19`, `payment:13`, `upload:7`, `wallet:12`), resolution `{ origin: "*" }` (19)                                | **Đúng** (nhưng 6 service mở mọi origin)                                |
| 13  | "Bất kỳ plugin đọc/ghi body (`request-transformer`…) [không dùng] làm hỏng raw body webhook" — `docs/API_GATEWAY.md:92-93` | `kong.yml:28-34` chỉ `correlation-id`; **không lớp nào strip `x-service-key` ở biên**                                                                                                      | **Sai** ở hệ quả bảo mật (xem 1.2)                                      |
| 14  | `docker-compose.prod.yml:41-48`: "hệ quả duy nhất [của NODE_ENV=development] là TypeORM log câu SQL"                       | Câu 42-44 của chính nó: 12 service `synchronize`; 0 migration                                                                                                                              | **Sai** (hệ quả chính là `synchronize` trên DB production)              |

| 15 | `wallet.repository.ts:12-14` / `wallet.module.ts:19` / `wallet.service.ts:80`: "@VersionColumn … preventing race conditions" | Không có retry nào; repo tự ném lỗi khi version mismatch | **Sai** (chỉ đổi race thành 500) |
| 16 | `env-loader.ts:1-3` "Environment variable loader with validation … required checks" | `loadEnv` chỉ được gọi ở `resolution-service/src/tests/ai-eval/images/run-pairs.ts` ⇒ **không service nào kiểm tra env khi boot** | **Sai** |
| 17 | `e2e.yml:51-55`: "thiếu 1 biến ⇒ container crash-loop vì env-loader ném Missing required environment variables" | Như #16: không service nào gọi `loadEnv` ⇒ thiếu biến thì service **không** crash; `jwt.strategy.ts:18-20` rơi về secret hardcode | **Sai** |
| 18 | `docs/API_GATEWAY.md:81`: "Nếu client đã gửi header, Kong giữ nguyên" | `kong.yml:30-34` cấu hình `correlation-id` + `echo_downstream: false` | **Không kiểm được** (phải chạy Kong; chưa dựng) |
| 19 | `README.md:222`: "238 test cases (236 PASS, 2 FAIL)" | Không có log kết quả trong repo | **Không kiểm được** |
| 20 | `README.md:23`: "Postman 110 requests cho toàn bộ endpoints" | 350 tuyến | **Sai** phần "toàn bộ endpoints" |

**Tổng:** 7 Đúng (có điều kiện), 10 Sai (2 mâu thuẫn nội tại), 3 Không kiểm được.

---

## (5) KẾT LUẬN: CÓ ĐỦ ĐIỀU KIỆN BẢO VỆ HAY KHÔNG

**Không đủ điều kiện để bảo vệ với tư cách "hệ thống đặt và giao đồ ăn trực tuyến theo kiến trúc microservices có thể triển khai được".**

Lý do theo mã, không theo cảm nhận:

1. **Ba lỗ hổng chí tử cho phép mất tiền bằng một lệnh `curl`, không cần đăng nhập hoặc chỉ cần tài khoản khách hàng:** `settle/online` không guard (`wallet.controller.ts:534-559`), `settle/cod` guard rỗng (`472-495`), `x-service-key` mặc định + không ai ép env (1.2); cộng thêm `withdraw`/`refund` tin `body.ownerId|amount` (1.4/1.5).
2. **Bỏ qua toàn bộ phần xác thực, nghiệp vụ tiền trong mã tự mâu thuẫn:** chi trả hai kênh trong cùng hàm (`split-payment.service.ts:71-141`), rút tiền gọi tuyến không tồn tại (`212`), hoàn tiền best-effort không retry (`order.service.ts:930-934`), idempotency phủ 1/206 tuyến và fail-open (`idempotency.interceptor.ts:68-71,117-125`).
3. **Các "cổng chất lượng" đều rỗng:** lint = `echo`, coverageThreshold = 0, 0 test DB thật, 0 migration, 0 Swagger, E2E tắt Stripe, k6 không chạy. Không cơ chế tự động nào chứng minh được các đường tiền chạy đúng.
4. **Vận hành production là rủi ro chủ động:** `synchronize` trên DB production, 0 healthcheck, không rollback, không audit trail.

**Những phần ghi nhận đúng (không bỏ qua giả tạo):** `@VersionColumn` thật ở `wallet.entity.ts:34`; `FOR UPDATE` thật ở `promotion.repository.ts:96,106,357`; CHECK `balance >= 0` ở `docker/init-db/10-settlement-tables.sql:13-20`; unique `(order_id, kind)` cho settlement ở `10-settlement-tables.sql:37`; timeout nhận đơn của quán (`order.scheduler.ts:54-77`); timeout tài xế + re-match (`dispatch.service.ts:75-79,118-150`); timeout không tài xế (`dispatch.service.ts:1501-1526`); idempotency `SET NX` đúng kỹ thuật (`idempotency.interceptor.ts:77`); 71 spec logic thuần (`payment.aggregate.spec.ts` 42 test, `order.aggregate.spec.ts` 36 test); E2E Playwright 71 test; `verify.sh` kiểm TLS/port thật; `docker-compose.prod.yml` đóng port nội bộ bằng `!reset []`.

→ Trình bày được như **đồ án QA bề mặt (black-box, Postman/Playwright/SQL verification)**: bảo vệ được. Trình bày như **hệ thống có thể triển khai, có xử lý tiền**: **không**.

---

## (6) DANH SÁCH VIỆC BẮT BUỘC (thứ tự ưu tiên, tiêu chí nghiệm thu kiểm được)

1. **Đóng 3 tuyến tiền hở của wallet-service.** Gắn `@UseGuards(ServiceKeyOrJwtGuard)` + `@Roles("ADMIN")` (hoặc chỉ service-key) cho `settle/cod`, `settle/online`, `settle/regular`, `withdraw`, `refund`, `order-adjustment`, `penalty/credit`, `compensate-driver`, `case-compensation`, `reserve/disburse`, `settlement/clawback`; xoá khối rỗng `if (!isServiceCall) {}` (`wallet.controller.ts:492-495`); so `body.ownerId === req.user.userId` ở `withdraw`.
   _Nghiệm thu:_ `Select-String -Path apps\wallet-service\src\modules\wallet\presentation\wallet.controller.ts -Pattern '@Post\("settle/(cod|online)"\)' -Context 0,2` phải thấy `@UseGuards`; `curl -s -o NUL -w "%{http_code}" -X POST http://localhost:8000/api/v1/wallets/settle/online -H "content-type: application/json" -d '{}'` trả **401/403**.
2. **Xoá mọi fallback secret; cưỡng chế env khi boot.** Xoá `mythfood-service-key` và `mythfood_jwt_super_secret_key_dev_only`; gọi `loadEnv()` trong `main.ts` của 15 service.
   _Nghiệm thu:_ `Get-ChildItem apps,packages -Recurse -Filter *.ts | Select-String 'mythfood-service-key|mythfood_jwt_super_secret_key_dev_only'` = **0 dòng**; spec khởi động `AppModule` với `SERVICE_API_KEY` rỗng phải **ném lỗi**.
3. **Kong phải strip header nội bộ.** Thêm `request-transformer` (hoặc `pre-function`) xoá `x-service-key`, `x-internal-*` ở biên.
   _Nghiệm thu:_ `Select-String -Path docker\kong\kong.yml -Pattern 'remove:|request-transformer'` ≥ 1; ca gửi `x-service-key: mythfood-service-key` qua gateway nhận **401**.
4. **Một kênh chi trả duy nhất.** Chọn **hoặc** Stripe transfer **hoặc** ví nội bộ trong `splitAndComplete`; bỏ `try/catch` nuốt lỗi; transfer lỗi ⇒ payment **không** `COMPLETED`.
   _Nghiệm thu:_ `Select-String -Path apps\payment-service\src\modules\payment\application\split-payment.service.ts -Pattern 'creditWallet\(|createTransfer\('` chỉ còn một nhóm; test `split-payment` có ca "transfer fail ⇒ status != COMPLETED".
5. **Sửa `executeWalletWithdrawal`:** trừ ví **trước** (gọi đúng tuyến, có `x-service-key`, kiểm `res.ok`), payout sau; payout lỗi thì hoàn lại ví (bút toán đảo).
   _Nghiệm thu:_ `Select-String -Path apps\payment-service\src -Pattern '/wallets/debit'` = **0**; test khẳng định thứ tự "debit → payout" và nhánh bù.
6. **Hoàn tiền bền vững:** thêm `refundStatus` (`REFUND_PENDING`/`REFUNDED`) + job quét lại hoặc outbox; unique `(ownerType, ownerId, referenceType, referenceId)` cho `REFUND`; bọc `refundCredit` trong transaction.
   _Nghiệm thu:_ `Select-String -Path docker\init-db\02-create-tables.sql -Pattern 'UQ_tx_owner_ref'` ≥ 1; `Select-String -Path apps\order-service\src -Pattern 'REFUND_PENDING'` ≥ 1; test tích hợp bắn 2 request song song ⇒ **1** dòng `wallet_transactions`.

7. **Retry khoá lạc quan cho ví** (hoặc `pessimistic_write` cho lệnh tiền).
   _Nghiệm thu:_ `Select-String -Path apps\wallet-service\src -Pattern 'OptimisticLockVersionMismatch|pessimistic_write'` ≥ 1; test tích hợp 2 lệnh credit song song ⇒ cả hai thành công, số dư = tổng.
8. **Tồn kho có transaction + khoá:** bọc `reserve/release/consume` trong `manager.transaction` + `pessimistic_write`, phát sự kiện **sau** commit.
   _Nghiệm thu:_ `Select-String -Path apps\inventory-service\src -Pattern 'transaction\(|pessimistic_write'` ≥ 2; test song song không bán vượt tồn.
9. **Idempotency bắt buộc + fail-closed trên tuyến tiền:** `@Idempotency` cho mọi POST của payment/wallet/order; thiếu khoá ⇒ 400; cache lỗi ⇒ 503 (không `next.handle()`).
   _Nghiệm thu:_ `Select-String -Path apps\order-service\src\modules\cache\idempotency.interceptor.ts -Pattern 'return next\.handle\(\)'` = **0** trong nhánh catch; test Redis tắt ⇒ tuyến tiền trả 503.
10. **Webhook thật:** dùng raw body đúng chỗ (`wallet.controller.ts:41-44`), bỏ `|| ""` cho `STRIPE_WEBHOOK_SECRET` (`stripe.service.ts:47`); thay khối rỗng `payment.controller.ts:46-48` bằng chuyển trạng thái + ghi sổ; thêm job đối soát Stripe ↔ sổ cái.
    _Nghiệm thu:_ `Select-String -Path apps\payment-service\src -Pattern 'Handle webhook events asynchronously'` = **0**; test chữ ký sai ⇒ 400, đúng ⇒ cập nhật trạng thái.
11. **Cổng chất lượng thật:** `scripts.lint` = `eslint .` cho 15 service + `eslint.config.*`; đặt `coverageThreshold`; bỏ `--passWithNoTests`; thêm ≥ 1 test tích hợp (testcontainers) cho wallet/order/payment; migration cho 15 service, tắt `synchronize` ở production; `healthcheck` cho 15 service trong `docker-compose.prod.yml`.
    _Nghiệm thu:_ `Select-String -Path apps\*\package.json -Pattern "echo 'ESLint"` = **0**; `Get-ChildItem apps -Recurse -Filter '*migration*'` ≥ 15; `Select-String -Path docker\docker-compose.prod.yml -Pattern 'healthcheck:'` ≥ 15; `synchronize: true` trên prod = **0**.
12. **Thu hồi token + OTP:** thêm `jti` vào access token, bảng `refresh_tokens` (`revoked_at`), tuyến `POST /auth/logout`, `iss`/`aud`; OTP cho đăng ký/quên mật khẩu.
    _Nghiệm thu:_ `Select-String -Path apps\identity-service\src -Pattern 'jti|revoke|logout'` ≥ 3; test refresh sau logout ⇒ 401.

---

## (7) CÂU HỎI PHẢN BIỆN (chuẩn bị trả lời)

1. `POST /api/v1/wallets/settle/online` không có guard nào — ai gọi được, và vì sao số tiền trong body đáng tin?
2. `x-service-key` mặc định là `mythfood-service-key` (`service-key-or-jwt.guard.ts:12`) và không service nào gọi `loadEnv()` khi boot. Thiếu `SERVICE_API_KEY` thì hệ thống làm gì?
3. `splitAndComplete` đồng thời `createTransfer` và `creditWallet` cho cùng một phần tiền — đây là mô hình nào? Transfer lỗi thì payment có `COMPLETED` không?
4. `executeWalletWithdrawal` gọi `/api/v1/wallets/debit` — tuyến này ở đâu trong `wallet.controller.ts`? Khi 404 thì ví có bị trừ không?
5. Quán từ chối đơn mà lời gọi hoàn tiền thất bại, trạng thái nào ghi khoản nợ khách? Ai phát hiện?
6. `@VersionColumn` trên ví: version mismatch thì xử lý thế nào? (`wallet.repository.ts:12-14` — không có retry.)
7. Vì sao chỉ 1/206 tuyến ghi có `@Idempotency`, và Redis chết vì sao `return next.handle()`?
8. 5 service không có tệp test nào — cổng CI nào ngăn hồi quy cho `promotion-service` (34 tuyến, chỉ có `FOR UPDATE` cho mã giảm giá)?
9. `scripts.lint` in `ESLint not configured yet. Skipping.` — "CI lint 15 service" xanh có nghĩa gì?
10. CI dựng PostgreSQL (`ci.yml:150-163`) nhưng 0 spec kết nối — bằng chứng nào cho thấy query/transaction chạy đúng trên PostgreSQL thật?
11. `deploy-vps.yml:58-67` `exit 1` khi thiếu secret, README viết "dry-run" — giải thích khác biệt?
12. `README.md:54` nói 110 endpoint nhưng mã có 350 tuyến — số nào đúng, phần nào chưa được kiểm thử?
13. `docker-compose.prod.yml:41-48` nói "hệ quả duy nhất là TypeORM log SQL" — hệ quả của `synchronize` trên DB production là gì? Rollback bằng gì?
14. Hai replica cùng chạy `@Cron` tự từ chối đơn (→ hoàn tiền), điều gì ngăn khoản hoàn làm hai lần? (`redlock` = 0.)
15. `order.aggregate.ts:121` cho phép `OUT_FOR_DELIVERY → CANCELLED` và không có `PICKED_UP` — khớp `BUSINESS_RULES.md` không?
16. `branch` = 0 dòng trong mã — hệ quả khi một quán có 2 điểm bán?
17. `payment.controller.ts:42-50` webhook rơi vào khối rỗng — khoản nạp thẻ được cộng ví ở đâu, đối soát cuối ngày bằng gì?
18. `wallet.controller.ts:41-44` truyền `req.body` đã parse vào `constructEvent` dù `main.ts:7` bật `rawBody: true`, kèm `|| ""` ở `stripe.service.ts:47` — chữ ký Stripe có bao giờ hợp lệ?
19. "Message Queue: Kafka" (`README.md:132`) nằm ở tệp nào? (Không có: 0 dòng `ClientKafka|kafkajs`.)
20. `e2e.yml:75-80` để `STRIPE_SECRET_KEY: ""` — kịch bản nào trong 71 test chạm đường tiền thật? Nêu tệp + dòng.
21. `verify.sh` kiểm TLS/Kong/port thật — có kiểm tuyến `settle/online` trả 401 không? Vì sao script kiểm chứng production bỏ qua bề mặt rủi ro nhất?
22. `auth.service.ts:163-170` refresh token 7 ngày không lưu DB — sau khi đổi mật khẩu, refresh token cũ còn dùng được không?
23. Không có OTP (`otp|verifyPhone` = 0 kết quả thật) — người A đăng ký số của người B thì phân biệt bằng gì?
24. `docker-compose.prod.yml` 0 healthcheck — `docker compose ps` "Up" khi service chết trap port; phát hiện bằng gì?
25. Với bộ test hiện tại (0 test DB, 0 migration, lint rỗng), sửa sai một dòng tiền trong `split-payment.service.ts` thì CI nào đỏ?

---

## (8) NHỮNG ĐIỀU KHÔNG KIỂM CHỨNG ĐƯỢC TRONG PHIÊN NÀY (nói rõ, không suy diễn)

- **Hành vi lúc chạy:** chưa dựng `docker compose up`, nên mọi kết luận về Kong (VD `docs/API_GATEWAY.md:81` "giữ nguyên header"), Stripe test-mode, transaction Postgres đều là suy luận từ cấu hình/mã, không phải quan sát.
- `stripe.service.createPaymentIntent` (`capture_method`, đơn vị tiền) — chưa đọc lại thân hàm.
- `wallet.controller.ts:140-141` `check-cod-eligibility` — thân hàm (công nợ hiện tại hay lịch sử) chưa đọc lại.
- 22/25 controller còn lại (merchant 46 tuyến, driver 37 tuyến, promotion, resolution, chat, review, notification, consumer, identity phần lớn) — chỉ đếm tuyến, chưa kiểm chứng từng tuyến.
- `resolution-service` (AI) — chỉ đọc tên/grep, chưa đánh giá chất lượng.
- 4 ứng dụng Next.js — chỉ tin số liệu README; chưa kiểm chứng `next lint` thực chạy.
- Nội dung 110 request Postman, 238 test case, kết quả k6, biên bản pentest — không có hiện vật trong repo để kiểm; **không kết luận** ngoài việc "không tìm thấy bằng chứng".
- Phiên bản dependency thực tế (lockfile) chưa rà lỗ hổng CVE.
- Guard riêng của chat/AI (nếu có) — chưa đọc từng tệp nên không tính là kết luận.

---

## (9) BẢNG TÓM TẮT BIÊN BẢN

| Mục                         | Số phát hiện                                                                    |
| --------------------------- | ------------------------------------------------------------------------------- |
| (1) Kiến trúc               | 10 (3 P0, 5 P1, 2 P2)                                                           |
| (2) Nghiệp vụ               | 13 (4 P0, 6 P1, 2 P2 + 1 ghi chú không kiểm được)                               |
| (3) Độ hoàn chỉnh           | 10 (4 P1, 6 P2)                                                                 |
| (4) Đối chiếu tài liệu ↔ mã | 20 dòng: 7 Đúng (có điều kiện), 10 Sai (2 mâu thuẫn nội tại), 3 Không kiểm được |
| (5) Verdict                 | Không đủ điều kiện bảo vệ với tư cách hệ thống triển khai được                  |
| (6) Việc bắt buộc           | 12 việc, mỗi việc có tiêu chí nghiệm thu bằng lệnh/tệp                          |
| (7) Câu hỏi phản biện       | 25                                                                              |
| (8) Không kiểm được         | 9 nhóm                                                                          |

Toàn bộ số liệu đếm lại được từ Phần (0); mọi lời chê đều có `tệp:dòng`. Báo cáo giữ nguyên quan điểm phản biện nhưng đã tách bạch **mã chứng minh được** / **suy luận từ cấu hình** / **chưa kiểm**.

_Hết biên bản._
