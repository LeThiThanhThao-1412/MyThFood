# deploy/vps — bộ script triển khai MyThFood lên 1 VPS

> 📋 Cần danh sách việc phải làm từ Azure Portal → DNS → nghiệm thu?
> Xem [`docs/DEPLOY-CHECKLIST.md`](../../docs/DEPLOY-CHECKLIST.md).

Bốn script, chạy **đúng thứ tự**. Mỗi script đều idempotent (chạy lại an toàn)
và in `[OK]/[FAIL]/[WARN]` để biết phải sửa gì. Thêm 1 script **tuỳ chọn**
(`create-admin.sh`) cho việc mà `deploy.sh` **không** làm: tạo tài khoản ADMIN
đầu tiên trong DB.

| #   | Script                                 | Việc nó làm                                                                                                                                                                                                                                | Chạy bằng                                        |
| --- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| 1   | [`setup.sh`](./setup.sh)               | Docker CE + compose v2, Node 20, pnpm 9, pm2, **Caddy 2**, **swap 4 GB**, `vm.swappiness=10`, TZ `Asia/Ho_Chi_Minh`                                                                                                                        | `sudo bash deploy/vps/setup.sh`                  |
| 2   | [`preflight.sh`](./preflight.sh)       | **Chặn trước khi deploy**: 8 host DNS có trỏ đúng IP này? `.env` đủ biến? `apps/*/.env.production` có domain HTTPS và **không còn `apps/*/.env.local`** (file này đè `.env.production`)? compose merge hợp lệ và không còn port `0.0.0.0`? | `bash deploy/vps/preflight.sh`                   |
| 3   | [`deploy.sh`](./deploy.sh)             | `docker compose pull` → `up -d --no-build` → (tự đổi tên `apps/*/.env.local` nếu còn) → `pnpm install` → `pnpm build:frontends` → `pm2 startOrReload` → cài `deploy/Caddyfile` + reload                                                    | `bash deploy/vps/deploy.sh`                      |
| 4   | [`verify.sh`](./verify.sh)             | Kiểm chứng: TLS 8 host, Kong, `manifest.webmanifest` + `sw.js` của 4 PWA, bắt tay socket.io của 3 WS, không còn port lộ, đếm container                                                                                                     | `bash deploy/vps/verify.sh`                      |
| 5   | [`create-admin.sh`](./create-admin.sh) | **Tuỳ chọn, chỉ khi DB mới**: đăng ký 1 tài khoản qua Kong rồi `UPDATE users.roles` thêm `ADMIN` (self-register bị identity-service lọc bỏ ADMIN). Idempotent                                                                              | `bash deploy/vps/create-admin.sh --phone +84...` |

## Quy trình lần đầu (đầy đủ)

```bash
# 0) Trên máy bạn: DNS đã trỏ 8 host về IP VPS, NSG đã mở 22/80/443

ssh azureuser@<ip-vps>
git clone <repo-url> ~/mythfood && cd ~/mythfood

sudo bash deploy/vps/setup.sh        # ~5-8 phút
exit                                  # đăng nhập lại để group docker có hiệu lực
ssh azureuser@<ip-vps> && cd ~/mythfood

cp .env.example .env && nano .env     # mật khẩu/secret + STORAGE_DRIVER=s3 + AWS_*
cp apps/consumer-app/.env.production.example apps/consumer-app/.env.production
cp apps/merchant-app/.env.production.example apps/merchant-app/.env.production
cp apps/driver-app/.env.production.example   apps/driver-app/.env.production
cp apps/admin-portal/.env.production.example apps/admin-portal/.env.production
#   -> điền NEXT_PUBLIC_MAPTILER_KEY (và Stripe key nếu demo thanh toán)

docker login ghcr.io -u <github-user>   # nếu package GHCR là private
bash deploy/vps/preflight.sh            # PHẢI xanh hết mới đi tiếp
bash deploy/vps/deploy.sh
bash deploy/vps/verify.sh
pm2 startup && pm2 save                # tự chạy lại sau reboot
```

## Tài khoản ADMIN: `deploy.sh` **không** tạo — phải chạy 1 lần

`docker/init-db/*.sql` chỉ tạo schema (không seed user) và `identity-service`
**lọc bỏ** `ADMIN` khi self-register (`ALLOWED_SELF_REGISTER_ROLES` trong
`auth.service.ts`: chỉ `CONSUMER` / `DRIVER` / `MERCHANT_OWNER`). Nghĩa là DB
mới tinh sẽ **không có ai đăng nhập được** `https://admin.<domain>` dù mọi
container xanh. `scripts/create-accounts.ps1` là script **dev** (hard-code
`localhost:3001`, `docker exec mythfood-postgres` trên máy bạn) nên không dùng
cho VPS được.

```bash
# trên VPS, sau khi deploy.sh + verify.sh đã xanh
bash deploy/vps/create-admin.sh --phone +84911223344
#   → hỏi mật khẩu (không truyền qua shell history), hoặc:
ADMIN_PASSWORD='MatKhauDuManh123' bash deploy/vps/create-admin.sh --phone +84911223344

# tài khoản đã tồn tại (ví dụ bạn đã tự đăng ký trên app) → chỉ cấp quyền
bash deploy/vps/create-admin.sh --phone +84911223344 --promote-only
```

Script làm 3 việc, chạy lại nhiều lần vẫn an toàn:

1. `POST http://127.0.0.1:8000/api/v1/auth/register` (Kong nội bộ, không cần
   Internet/TLS) với `roles: ["CONSUMER"]`; `409` = đã có → bỏ qua.
2. `UPDATE users SET roles = ... || 'ADMIN'` trong `mythfood_identity`
   (`docker compose exec postgres psql`) — **cộng thêm** ADMIN, giữ quyền cũ.
3. Đăng nhập lại qua API, xác nhận token có `ADMIN` (bước này mới là bằng
   chứng: role chỉ vào JWT ở lần login).

| Cờ               | Ý nghĩa                                                |
| ---------------- | ------------------------------------------------------ |
| `--phone`        | SĐT admin (bắt buộc; `+84911223344` hoặc `0911223344`) |
| `--password`     | Mật khẩu (≥ 6 ký tự; bỏ trống thì script hỏi, cần TTY) |
| `--name`         | `full_name` khi tạo mới (mặc định `Admin MyThFood`)    |
| `--email`        | `email` khi tạo mới (mặc định `admin@<domain>`)        |
| `--promote-only` | Không đăng ký, chỉ cấp quyền cho tài khoản đã có       |
| `--api`          | Mặc định `http://127.0.0.1:8000` (Kong trên chính VPS) |

> ⚠ Sau khi cấp quyền, **token cũ không có ADMIN** — phải đăng xuất rồi đăng
> nhập lại. Mật khẩu `Admin123` in trên trang login admin-portal chỉ là tài
> khoản seed của máy dev; **đừng** dùng mật khẩu đó cho VPS mở Internet.

## Ví nền tảng (ví "admin") hiện `0₫` sau deploy — **không phải lỗi**

Dashboard admin hiển thị khối **Ví nền tảng** bằng cách gọi
`GET /api/v1/wallets?ownerId=PLATFORM_DEFAULT&ownerType=PLATFORM`, và endpoint
này **tự tạo ví nếu chưa có** (`getOrCreateWallet`, số dư `0`). DB mới tinh
chưa có đơn nào được quyết toán ⇒ ví nền tảng **luôn `0₫`** cho tới khi phí
chiết khấu sinh bút toán `CREDIT`.

Muốn có tiền ngay để demo (idempotent, an toàn chạy lại):

```bash
# trên VPS, sau khi verify.sh xanh
docker cp scripts/seed-admin-wallet.sql mythfood-postgres:/tmp/seed-admin-wallet.sql
docker exec -i mythfood-postgres psql -U mythfood -d mythfood_wallet \
  -v ON_ERROR_STOP=1 -f /tmp/seed-admin-wallet.sql
#   NOTICE: Nạp bù ví PLATFORM/PLATFORM_DEFAULT: 0.00 → 100000000.00
```

`scripts/seed-admin-wallet.sql` luôn đưa ví nền tảng về đúng **100.000.000 VND**
(mỗi lần chạy chỉ cấp bù phần còn thiếu, không cộng dồn) và ghi kèm 1 bút toán
`CREDIT` (`referenceType=ADMIN_WALLET_SEED`) để bất biến *số dư = tổng sổ cái*
vẫn đúng. Đổi số tiền: sửa `v_target` trong file. Kiểm chứng:

```bash
docker cp scripts/verify_money_invariants.sql mythfood-postgres:/tmp/v.sql
docker exec -i mythfood-postgres psql -U mythfood -d mythfood_wallet -f /tmp/v.sql
#   7 truy vấn, tất cả phải trả 0 dòng
```

Trên UI: bấm **🔄 Làm mới** ở khối *Ví nền tảng* (dashboard cũng tự refresh mỗi
30 giây).

> Đừng nhầm **ví nền tảng** (`ownerType=PLATFORM`, `ownerId=PLATFORM_DEFAULT`)
> với **ví cá nhân** của tài khoản admin (`ownerType=CONSUMER`,
> `ownerId=<user id>` — ví dùng khi admin đặt đơn trên app consumer). Hai ví độc
> lập: nạp ví nền tảng không làm thay đổi ví cá nhân và ngược lại.

## Cập nhật phiên bản mới

```bash
cd ~/mythfood && git pull
bash deploy/vps/deploy.sh               # đủ cả backend + frontend
# hoặc tối giản:
bash deploy/vps/deploy.sh --backend-only     # chỉ pull/up container
bash deploy/vps/deploy.sh --frontend-only    # chỉ build lại 4 PWA
```

> Frontend **bắt buộc** build lại khi đổi domain/API: `NEXT_PUBLIC_*` được nhúng
> vào bundle lúc `next build`, restart `pm2` không có tác dụng.

## Sinh `.env` + 4 `.env.production` từ máy dev (không gõ lại key nào)

`.env` đang chạy được ở máy dev đã có đủ secret thật (DB, Redis, 15 biến JWT
dùng chung 1 khoá, `SERVICE_API_KEY`, Stripe, GLM/Gemini). Bê nguyên lên VPS thì
chỉ sai ở 3 chỗ:
`docker-compose.prod.yml` mặc định `STORAGE_DRIVER=s3` (upload ảnh 500),
`CORS_ORIGIN`/`UPLOAD_BASE_URL` còn thiếu hoặc trỏ `localhost`, và
`apps/*/.env.local` (localhost) **đè** `.env.production` khi `next build`.

[`scripts/env-to-vps.ps1`](../../scripts/env-to-vps.ps1) vá đúng 3 chỗ đó rồi
`scp` cả 5 file lên VPS:

```powershell
# 1) xem trước — sinh file ở .deploy-env/, KHÔNG kết nối SSH
.\scripts\env-to-vps.ps1 -Target azureuser@<ip-vps> -DryRun

# 2) đẩy .env + 4 .env.production lên, tự chạy preflight.sh
.\scripts\env-to-vps.ps1 -Target azureuser@<ip-vps>

# 3) bộ secret mới tinh (không dùng chung với máy dev) + deploy luôn
.\scripts\env-to-vps.ps1 -Target azureuser@<ip-vps> -RotateSecrets -Deploy
```

| Cờ               | Việc                                                                                                                                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-DryRun`        | chỉ sinh file trong `.deploy-env/` (đã gitignore) để xem/sửa tay                                                                                                                                         |
| `-RotateSecrets` | sinh mới `DB_PASSWORD`, `REDIS_PASSWORD`, `SERVICE_API_KEY`, `AI_PII_HMAC_SECRET` (mỗi biến một giá trị) và **một khoá JWT dùng chung cho cả 15 `JWT_SECRET_*`** (+ `JWT_REFRESH_SECRET_IDENTITY` riêng) |
| `-Tag latest`    | ghi đè `TAG` trong `.env` (mặc định giữ nguyên — tag phải có trên GHCR)                                                                                                                                  |
| `-Storage local` | `local` (volume `upload_data`) hoặc `s3` — thiếu `AWS_*` trong `.env` thì **tự copy** từ `apps/upload-service/.env` (file dev, không nằm trong git)                                                      |
| `-Domain`        | mặc định `mythfood.tech`, thay vào `NEXT_PUBLIC_*` + `CORS_ORIGIN`                                                                                                                                       |
| `-Deploy`        | chạy luôn `deploy/vps/deploy.sh` sau khi preflight xanh                                                                                                                                                  |

Trước khi ghi đè, `.env` cũ trên VPS được sao lưu thành `.env.bak-<thời điểm>`.
Script in **độ dài** của secret chứ không in giá trị, và tự xoá
`apps/*/.env.local` còn sót trên VPS.

> ⚠ `-RotateSecrets` đổi luôn `DB_PASSWORD`. Đúng cho **VPS mới** (volume
> postgres còn rỗng). Nếu Postgres đã có dữ liệu thì mật khẩu thật vẫn là cái
> trong volume (image `postgres` chỉ đọc `POSTGRES_PASSWORD` lần `initdb` đầu)
> → mọi service sẽ `password authentication failed`. VPS đang chạy dữ liệu thì
> **bỏ** cờ này, hoặc `ALTER USER ... PASSWORD` trước.

> ⚠ 15 biến `JWT_SECRET_*` **phải cùng một giá trị**: `identity-service` KÝ access
> token bằng `JWT_SECRET_IDENTITY`, 14 service còn lại VERIFY bằng
> `JWT_SECRET_<SERVICE>` của mình (`docker-compose.yml` map vào `JWT_SECRET`).
> Lệch khoá ⇒ đăng nhập vẫn 200 nhưng **mọi API trả 401** (đúng lỗi đã xảy ra
> với bản cũ của `-RotateSecrets`). Bản hiện tại sinh 1 khoá chung;
> `preflight.sh` FAIL nếu phát hiện chúng khác nhau, và sửa tay thì chỉ cần gán
> tất cả bằng giá trị `JWT_SECRET_IDENTITY` rồi `docker compose ... up -d`.

## Test bộ script mà **không cần** VPS

`deploy/vps/*.sh` chỉ chạy được trên Linux + Docker thật, nên lỗi runtime
(biến chưa đặt, `set -u`, quoting, `--help` in sai dòng…) rất dễ chỉ lộ ra khi
đã đứng trước hội đồng. [`scripts/tests/deploy-dryrun.sh`](../../scripts/tests/deploy-dryrun.sh)
chạy **chính 4 script đó** trên Ubuntu thật, với `docker`/`curl`/`getent`/`ss`/
`pm2`/`caddy` được thay bằng stub — kiểm tra exit code + thông điệp, không cần
hạ tầng, không cần mạng:

```bash
docker run --rm \
  -v "$PWD:/repo:ro" -v "$PWD/scripts/tests:/t" \
  ubuntu:24.04 bash /t/deploy-dryrun.sh
# ==> KẾT QUẢ: 30 PASS, 0 FAIL   (exit 0)

# kiểm luôn bộ .env + 4 .env.production vừa sinh từ máy dev (thêm 1 ca -> 31 PASS)
docker run --rm \
  -v "$PWD:/repo:ro" -v "$PWD/scripts/tests:/t" -v "$PWD/.deploy-env:/deployenv:ro" \
  ubuntu:24.04 bash /t/deploy-dryrun.sh
```

30 ca gồm: preflight xanh khi clone sạch · bắt được `.env` thiếu /
`DB_PASSWORD` để trống / `STORAGE_DRIVER=s3` mà thiếu `AWS_*` / 15 biến
`JWT_SECRET_*` lệch khoá (đăng nhập OK nhưng mọi API 401) / thiếu 1 biến
`JWT_SECRET_*` / cổng 80-443 bị tiến trình lạ chiếm / thiếu quyền đọc tên tiến
trình nhưng Caddy vẫn active (không FAIL oan) / `.env.local` đè `.env.production`
/ `.env.production` trỏ `localhost` / DNS sai / DNS trả 2
IP · `verify.sh` exit 0 và exit 1 · `create-admin.sh`: `--help`, thiếu `--phone`,
SĐT sai, thiếu mật khẩu khi không có TTY, tạo mới → `roles` có `ADMIN`, `409` →
vẫn cấp quyền, tài khoản không có trong DB → fail, login không thấy `ADMIN` →
fail, `--promote-only` · `deploy.sh --help`, tham số lạ, chạy đầy đủ,
`--backend-only`, `--frontend-only`, tự đổi tên `.env.local` còn sót.
Chạy lại mỗi khi sửa `deploy/vps/*.sh` hoặc `deploy/Caddyfile`.

## Biến môi trường điều khiển script

| Biến           | Mặc định                   | Ý nghĩa                                                                   |
| -------------- | -------------------------- | ------------------------------------------------------------------------- |
| `MF_DOMAIN`    | `mythfood.tech`            | Dùng cho `preflight.sh` / `verify.sh` / `deploy.sh` và `deploy/Caddyfile` |
| `ACME_EMAIL`   | `admin@mythfood.tech`      | Email Let's Encrypt trong `deploy/Caddyfile`                              |
| `SWAP_SIZE_GB` | `4`                        | Kích thước swapfile ở `setup.sh`                                          |
| `TARGET_USER`  | `$SUDO_USER` / `azureuser` | User được thêm vào group `docker`                                         |

## Sự cố nhanh

| Hiện tượng                     | Xem lệnh                                                                                            |
| ------------------------------ | --------------------------------------------------------------------------------------------------- |
| Caddy không xin được cert      | `sudo journalctl -u caddy -n 80 --no-pager` — thường do DNS chưa trỏ đúng hoặc NSG chưa mở 80       |
| 502/503 trên `app.<domain>`    | `pm2 status` + `pm2 logs mythfood-consumer --err` (Next có chạy ở 4001?)                            |
| WS không kết nối               | `bash deploy/vps/verify.sh` mục 4 — Caddy **không được** strip path `/orders`, `/chat`, `/tracking` |
| `env file ... not found`       | Đang chạy `docker compose` **thiếu** `-f docker-compose.prod.yml`                                   |
| `!override` báo lỗi YAML       | Docker Compose < 2.24 → cập nhật compose plugin                                                     |
| Ảnh upload trả URL `localhost` | `UPLOAD_BASE_URL` trong `.env` phải là `https://api.<domain>` rồi `up -d` lại upload-service        |

Xem thêm: [`../../docs/DEPLOY-AZURE.md`](../../docs/DEPLOY-AZURE.md) ·
[`../../docs/DEPLOY.md`](../../docs/DEPLOY.md)
