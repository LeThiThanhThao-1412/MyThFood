# ✅ Checklist deploy MyThFood → `mythfood.tech` (VPS Azure)

> Một trang duy nhất, tích từ trên xuống. Chi tiết từng bước:
> [`DEPLOY-AZURE.md`](./DEPLOY-AZURE.md) · [`DEPLOY.md`](./DEPLOY.md) · [`../deploy/vps/README.md`](../deploy/vps/README.md)
>
> **Quy ước:** mỗi mục ghi rõ _làm ở đâu_ (Portal / SSH / máy dev) và _kết quả đúng_ để biết mình đã xong.

---

## Pha 0 — Azure Portal (≈10 phút, làm 1 lần)

- [ ] **NSG → Inbound rules** mở đúng 3 cổng, không mở gì thêm:
      `22` (SSH, giới hạn IP nhà trường nếu được) · `80` (Let's Encrypt HTTP-01 + redirect) · `443` (HTTPS)
- [ ] Đã **xoá rule** mở 8000/3004/3007/3015/5432 (nếu có) — sau này backend chỉ nghe `127.0.0.1`
- [ ] **IP tĩnh (Static)** cho VM (đổi IP là mất domain + mất cert)
- [ ] **Auto-shutdown** (ví dụ 23:00 giờ VN) + **Budget alert** (50% và 90%)
- [ ] Kiểm tra từ **máy dev** (kết quả phải là `True` cả 3):

```powershell
Test-NetConnection 20.2.88.231 -Port 22
Test-NetConnection 20.2.88.231 -Port 80
Test-NetConnection 20.2.88.231 -Port 443
```

> ⏱️ Hiện tại đo được: `22=True`, **`80=False`, `443=False`** → đây là việc **duy nhất** đang chặn Let's Encrypt.

## Pha 1 — DNS (ClouDNS: `ns1–ns4.dns.host`)

8 bản ghi A → `20.2.88.231`, TTL 60, xoá mọi record parking/wildcard cũ:

- [ ] `app` · `merchant` · `driver` · `admin` · `api` · `ws` · `chat` · `track`
- [ ] Kiểm tra (máy dev) — cả 8 dòng phải ra `20.2.88.231`:

```powershell
'app','merchant','driver','admin','api','ws','chat','track' | ForEach-Object {
  "$_ -> " + (Resolve-DnsName "$_.mythfood.tech" -Type A -Server 8.8.8.8).IPAddress
}
```

## Pha 2 — Cài máy (SSH, 1 lần)

- [ ] `ssh azureuser@20.2.88.231`
- [ ] `sudo apt update && sudo apt install -y git && git clone <repo> ~/mythfood && cd ~/mythfood`
- [ ] `sudo bash deploy/vps/setup.sh` → Docker CE, compose v2 (≥2.24), Node 20, pnpm 9, pm2, **Caddy 2**, swap 4 GB, TZ `Asia/Ho_Chi_Minh`
- [ ] **Logout rồi login lại** (để có quyền `docker` không cần sudo) → `docker ps` chạy được
- [ ] `docker login ghcr.io -u <github-user>` (PAT có `read:packages`)

## Pha 3 — Cấu hình bí mật

- [ ] Trên **máy dev**: `pwsh scripts/set-domain.ps1 -Domain mythfood.tech -PatchRootEnv`
      (sinh `.env` + 4 `apps/*/.env.production`, backup `.env.bak-<ts>`)
- [ ] Copy lên VPS (không commit): `.env` và `apps/{consumer-app,merchant-app,driver-app,admin-portal}/.env.production`
- [ ] Trong `.env` đã đúng:
  - `CORS_ORIGIN` chứa **cả 4** `https://app|merchant|driver|admin.mythfood.tech`
  - `UPLOAD_BASE_URL=https://api.mythfood.tech`
  - `STORAGE_DRIVER=s3` + `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_BUCKET_NAME` / `AWS_REGION`
  - 15 biến `JWT_SECRET_*` (**cùng một giá trị** — identity ký, 14 service verify;
    lệch khoá ⇒ đăng nhập OK nhưng mọi API 401), `AI_PII_HMAC_SECRET` (đừng để
    trống), mật khẩu Postgres
- [ ] **KHÔNG** đặt `NODE_ENV=production` (12 service dùng `synchronize: NODE_ENV==='development'` và không có migration → bảng sẽ không được tạo)
- [ ] Trong 4 `.env.production`: đã thay `NEXT_PUBLIC_MAPTILER_KEY=thay_bang_key_that` bằng key thật
- [ ] `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`: dán key test thật, hoặc xoá trắng để ẩn thanh toán thẻ
- [ ] `apps/*/.env.local` **không tồn tại** trên VPS (file này đè `.env.production`);
      repo đã bỏ 3 file này khỏi git nên `git clone` sạch, nhưng nếu **copy cả thư mục** từ máy dev thì vẫn lọt
- [ ] (cách nhanh nhất, thay được 4 mục trên) chạy ở máy dev:
      `.\scripts\env-to-vps.ps1 -Target azureuser@<ip> -DryRun` → ưng thì bỏ `-DryRun`
      — script tự vá `STORAGE_DRIVER`, `CORS_ORIGIN`, `UPLOAD_BASE_URL`, điền
      MapTiler/Stripe key từ `apps/*/.env.local`, `scp` 5 file, rồi chạy `preflight.sh`

## Pha 4 — Chạy 4 script (đúng thứ tự, trên VPS)

- [ ] (máy dev, trước khi SSH) test khô bộ script → phải `30 PASS, 0 FAIL`:
      `docker run --rm -v "$PWD:/repo:ro" -v "$PWD/scripts/tests:/t" ubuntu:24.04 bash /t/deploy-dryrun.sh`

- [ ] `bash deploy/vps/preflight.sh` → **0 lỗi** (DNS sai thì sửa DNS, đừng bỏ qua)
- [ ] `bash deploy/vps/deploy.sh` → pull image GHCR → `up -d` → build 4 PWA → `pm2 startOrReload` → cài Caddyfile
- [ ] `bash deploy/vps/verify.sh` → **0 lỗi**: TLS 8 host, Kong, `manifest.webmanifest`+`sw.js` của 4 app, bắt tay socket.io của 3 WS host (path luôn `/socket.io/`, namespace `/orders` `/chat` `/tracking` đi trong packet), 20 container
- [ ] `pm2 startup && pm2 save` (tự chạy lại sau reboot)
- [ ] `systemctl enable --now caddy` (cert tự gia hạn)

## Pha 5 — Nghiệm thu từ máy dev (giống người chấm)

- [ ] Mở `https://app.mythfood.tech` → **ổ bi khoá xanh**, không cảnh báo
- [ ] DevTools → Application → **Manifest OK**, **Service Worker activated**, có nút **Install**
- [ ] 3 app còn lại: `merchant` / `driver` / `admin` mở được, đăng nhập được
- [ ] Dashboard admin: khối **Ví nền tảng** gọi `GET /api/v1/wallets?ownerId=PLATFORM_DEFAULT&ownerType=PLATFORM`
      → **200**; số dư `0₫` trên DB mới là **bình thường** (endpoint tự tạo ví rỗng
      khi chưa có đơn nào quyết toán) — nạp tiền theo Pha 6
- [ ] `https://api.mythfood.tech/api/v1/health` (hoặc endpoint Kong có) trả JSON, không lỗi CORS
- [ ] Đăng nhập xong gọi thử API thật (vd `GET /api/v1/merchants?take=5`, `GET /api/v1/promotions/flash-sales/active`) → **200, không 401**; 401 hàng loạt = 15 biến `JWT_SECRET_*` đang lệch khoá (`preflight.sh` sẽ FAIL, xem `deploy/vps/README.md`)
- [ ] Đặt 1 đơn thật: consumer → merchant nhận (thông báo realtime) → driver nhận → giao xong
- [ ] `https://app.mythfood.tech/sw.js` trả header `Cache-Control: no-cache`
- [ ] Kiểm tra **không lộ cổng**: `Test-NetConnection 20.2.88.231 -Port 8000` → **False**

## Pha 6 — Trước khi bảo vệ

- [ ] `bash deploy/vps/preflight.sh && bash deploy/vps/verify.sh` → xanh cả hai
- [ ] Seed dữ liệu demo: `bash deploy/vps/create-admin.sh --phone <sđt> --promote-only` cho tài khoản admin (script **chỉ** cấp quyền ADMIN, DB mới không có sẵn tài khoản nào; `scripts/create-accounts.ps1` chỉ dùng cho máy dev)
- [ ] Nạp tiền cho **ví nền tảng** (khối *Ví nền tảng* ở dashboard admin hiện `0₫` trên DB mới — xem `deploy/vps/README.md`):
      `docker cp scripts/seed-admin-wallet.sql mythfood-postgres:/tmp/s.sql && docker exec -i mythfood-postgres psql -U mythfood -d mythfood_wallet -v ON_ERROR_STOP=1 -f /tmp/s.sql`
      → `NOTICE: Nạp bù ví PLATFORM/PLATFORM_DEFAULT: 0.00 → 100000000.00` (idempotent, mặc định 100 triệu; đổi `v_target` trong file);
      sau đó `scripts/verify_money_invariants.sql` phải trả **0 dòng** cho cả 7 truy vấn
- [ ] Bật lại `NEXT_PUBLIC_GPS_SIMULATOR=1` ở `driver-app` **nếu** muốn demo GPS không cần di chuyển → `deploy.sh --frontend-only`
- [ ] Screenshot/ghi hình 1 lượt đặt đơn thành công (dự phòng mạng hội trường)
- [ ] Biết đường lùi: `docker compose -f docker-compose.yml -f docker-compose.prod.yml logs --tail 200 <service>` và bảng sự cố ở `DEPLOY-AZURE.md` §8
