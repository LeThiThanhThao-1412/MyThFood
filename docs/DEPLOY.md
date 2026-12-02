# MyThFood — Triển khai lên host (production, HTTPS)

> Đi kèm: [`PWA.md`](./PWA.md) · [`../ecosystem.config.js`](../ecosystem.config.js) · [`../deploy/Caddyfile`](../deploy/Caddyfile)
>
> 👉 Checklist từng bước (kèm kiểm chứng): [`DEPLOY-CHECKLIST.md`](./DEPLOY-CHECKLIST.md)
>
> **Triển khai thật trên Azure (mythfood.tech):** [`DEPLOY-AZURE.md`](./DEPLOY-AZURE.md) +
> bộ script `deploy/vps/` (`setup.sh` → `preflight.sh` → `deploy.sh` → `verify.sh`).
> Tài liệu dưới đây là bản giải thích chi tiết từng bước của chính quy trình đó.
>
> Mục tiêu: 4 app PWA chạy trên tên miền **HTTPS** (điều kiện bắt buộc để cài được app),
> backend + Kong chạy bằng Docker Compose trên cùng VPS.

---

## 0. TL;DR (6 bước)

1. Thuê VPS Ubuntu 24.04 (2 vCPU / 8 GB), mở port 22, 80, 443 ở **NSG**; trỏ 8 bản ghi A về IP.
2. Clone repo, `bash deploy/vps/setup.sh` (Docker + Node 20 + pnpm + pm2 + Caddy + **swap 4 GB**).
3. `cp .env.example .env` rồi sửa mật khẩu/secret (+ `STORAGE_DRIVER=s3` nếu dùng S3).
4. `bash deploy/vps/preflight.sh` → phải xanh hết mới đi tiếp (kiểm tra DNS 8 host, `.env`, compose).
5. `bash deploy/vps/deploy.sh` → pull image → `up -d --no-build` → build 4 PWA → `pm2` → Caddy.
6. `bash deploy/vps/verify.sh` → 8 host HTTPS + manifest/sw + 3 WebSocket; mở `https://app.<domain>` trên điện thoại → "Cài đặt app".

> ⚠️ Backend **luôn** chạy bằng 2 file compose:
> `docker compose -f docker-compose.yml -f docker-compose.prod.yml ...`
> File overlay khoá mọi port về `127.0.0.1` và hạ heap Kafka. Chạy thiếu overlay
> = publish Postgres/Redis/Kafka ra Internet (xem mục 3).

---

## 1. Kiến trúc & tên miền

```
                             ┌─────────────────────────────────┐
        Điện thoại / PC ───► │ Caddy 2 (443, TLS Let's Encrypt)│
                             └───────────────┬─────────────────┘
app.<domain>      → 127.0.0.1:4001   consumer-app   (Next.js + Service Worker)
merchant.<domain> → 127.0.0.1:4002   merchant-app
driver.<domain>   → 127.0.0.1:4003   driver-app
admin.<domain>    → 127.0.0.1:4004   admin-portal
api.<domain>      → 127.0.0.1:8000   Kong Gateway   (REST `/api/v1/...`)
ws.<domain>       → 127.0.0.1:3004   order-service  (socket.io)
chat.<domain>     → 127.0.0.1:3015   chat-service   (namespace `/chat`)
track.<domain>    → 127.0.0.1:3007   driver-service (namespace `/tracking`)
```

**DNS** — tạo 8 bản ghi `A` cùng trỏ về IP VPS:

```
app  merchant  driver  admin  api  ws  chat  track   →  <IP_VPS>
```

**Vì sao tách subdomain?** Service worker chỉ kiểm soát được origin của nó, và
`NEXT_PUBLIC_*` được nhúng **lúc build**. Tách subdomain giúp HTTPS "sạch":
frontend `https://` gọi API `https://` → không còn mixed content, cài app được.

> Muốn 1 domain duy nhất (`/api`, `/ws`…) thì Caddy cần route path và service
> phải đổi `path` socket (`/socket.io` đang dùng chung cho 3 server) — phức tạp
> hơn, không cần cho đồ án. Cứ dùng subdomain.

---

## 2. Chuẩn bị VPS

```bash
# Node 20 + pnpm 9 + pm2
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs git
sudo npm i -g pnpm@9 pm2

# Docker + compose plugin
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker

# Caddy (TLS tự động)
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy

# 4 GB RAM build 4 app Next → thêm swap cho an toàn
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

> ✅ Toàn bộ mục 2 (kể cả **swap 4 GB** + `vm.swappiness=10`) được tự động hoá,
> idempotent, trong [`../deploy/vps/setup.sh`](../deploy/vps/setup.sh) — chạy
> `sudo bash deploy/vps/setup.sh` thay vì gõ tay từng lệnh. Khối lệnh trên chỉ
> để tham chiếu khi cần làm trên distro khác.

Kiểm tra: `node -v` (≥20), `pnpm -v` (≥9), `docker compose version`, `caddy version`.

---

## 3. Backend (Docker Compose + Kong)

```bash
git clone <repo-url> mythfood && cd mythfood
cp .env.example .env
nano .env
```

Trong `.env` **bắt buộc** sửa:

| Biến                                        | Ghi chú                                                                                         |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `DB_PASSWORD`, `REDIS_PASSWORD`             | mật khẩu mạnh                                                                                   |
| `JWT_*`, `SERVICE_API_KEY`                  | `openssl rand -hex 32` cho từng biến                                                            |
| `CORS_ORIGIN`                               | `https://app.<domain>,https://merchant.<domain>,https://driver.<domain>,https://admin.<domain>` |
| `UPLOAD_BASE_URL`                           | `https://api.<domain>` (ảnh phải qua HTTPS)                                                     |
| `STRIPE_*`, `GEMINI_API_KEY`, `GLM_API_KEY` | key thật nếu demo thanh toán/AI                                                                 |

```bash
# LUÔN dùng 2 file: file gốc (nghiệp vụ) + overlay production (bảo mật/tài nguyên)
docker compose -f docker-compose.yml -f docker-compose.prod.yml pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --no-build
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
curl -i http://localhost:8000/api/v1/health   # Kong trả về 200/401 là sống
```

`docker-compose.prod.yml` làm 4 việc (xem comment đầu file):

1. **Khoá port**: chỉ còn 8000/8001 (Kong), 3004/3007/3015 (3 WebSocket), 3010
   (upload, debug), 5432 (pg_dump) — **tất cả gắn `127.0.0.1`**. Postgres/Redis/
   Kafka/Zookeeper và 11 service nội bộ không publish port nào.
   Lý do: port do Docker publish đi thẳng qua iptables, **bỏ qua ufw** — publish
   `5432:5432` là cả Internet thử được mật khẩu Postgres.
2. **Heap Kafka/Zookeeper** 1 GB → 512 MB / 256 MB.
3. **Log rotation** 10 MB × 3 file (TypeORM log mọi câu SQL ở chế độ development).
4. **upload-service** bỏ `env_file: apps/upload-service/.env` (file không có
   trong git) và đọc `STORAGE_*` / `AWS_*` từ `.env` gốc ⇒ chỉ cần 1 file `.env`.

> ⚠️ **KHÔNG đặt `NODE_ENV=production` cho backend.** 12 service tạo bảng bằng
> TypeORM với `synchronize: NODE_ENV === 'development'` và không có migration
> (trừ identity-service). Đổi sang production ⇒ DB trắng, service crash hàng loạt.
>
> ⚠️ `ports` của 2 file compose **cộng dồn** chứ không thay thế; overlay dùng tag
> `!override` / `!reset` nên cần **Docker Compose ≥ 2.24**.

> Nếu GHCR private hoặc chưa có image: `docker compose up -d --build`
> (lần đầu ~25–40 phút; nên chạy trong `tmux`).

---

## 4. Frontend: build với URL HTTPS (baked lúc build)

Tạo `.env.production` cho **cả 4 app** (nội dung giống nhau, chỉ khác Stripe key nếu cần):

```dotenv
# apps/consumer-app/.env.production  (và merchant-app, driver-app, admin-portal)
NEXT_PUBLIC_API_GATEWAY=https://api.mythfood.tech
NEXT_PUBLIC_WS_URL=https://ws.mythfood.tech
NEXT_PUBLIC_CHAT_WS_URL=https://chat.mythfood.tech/chat
NEXT_PUBLIC_DRIVER_WS_URL=https://track.mythfood.tech/tracking
NEXT_PUBLIC_MAPTILER_KEY=<key-thật>
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_xxx
NEXT_PUBLIC_GPS_SIMULATOR=0
```

```bash
pnpm install --frozen-lockfile
pnpm build:frontends        # build tuần tự 4 app, SW sinh vào apps/<app>/public/sw.js
```

Kết quả mỗi app phải có:

```bash
ls apps/consumer-app/public/sw.js apps/consumer-app/public/workbox-*.js
```

> ⚠️ `NEXT_PUBLIC_*` nhúng vào bundle lúc **build** → đổi domain/API phải build lại.
> Không cần `NEXT_PUBLIC_*` của backend (server đọc `.env` lúc runtime).
>
> ⚠️ **Xoá `apps/*/.env.local` trước khi build production.** Next.js ưu tiên
> `.env.local` **hơn** `.env.production`; file dev còn sót sẽ khiến bundle gọi
> `http://localhost:8000` (trắng trang, _Mixed Content_). `deploy.sh` tự đổi tên
> file này, `preflight.sh` báo lỗi nếu còn. Kiểm chứng sau khi build:
>
> ```bash
> grep -rl "api.mythfood.tech" apps/consumer-app/.next/static | head   # phải có
> grep -rl "localhost:8000"    apps/*/.next/static | head              # phải rỗng
> ```

---

## 5. Chạy 4 app Next.js bằng PM2

`ecosystem.config.js` ở gốc repo đã khai báo sẵn 4 app (cổng 4001–4004, log ở `logs/`).

```bash
pm2 start ecosystem.config.js
pm2 save                     # nhớ danh sách process
pm2 startup                  # in ra 1 lệnh sudo -> chạy để tự bật sau reboot

pm2 status
pm2 logs mythfood-consumer --lines 50
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:4001/login
```

Nếu 1 app chết ngay: `pm2 logs <name> --err` — thường do thiếu `.env.production`
lúc build hoặc cổng bị chiếm (`ss -lntp | grep 4001`).

---

## 6. HTTPS + reverse proxy (Caddy)

```bash
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile          # đổi mythfood.tech -> domain thật + email
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo journalctl -u caddy -f            # xem Caddy xin chứng chỉ (10–30 giây/domain)
```

Caddy tự xin Let's Encrypt cho 8 subdomain. Trong file đã có sẵn:

- `reverse_proxy` tới 127.0.0.1:<port> cho 4 app + Kong + 3 WS server;
- header `Cache-Control: no-cache` cho `/sw.js`, `/workbox-*.js`,
  `/manifest.webmanifest` → **quan trọng**: PWA không bị kẹt bản cũ.

---

## 7. Kiểm tra sau khi deploy

```bash
# TLS + app sống
curl -I https://app.mythfood.tech
curl -I https://driver.mythfood.tech

# PWA bắt buộc có 3 file này (200)
curl -s -o /dev/null -w "manifest %{http_code}\n" https://app.mythfood.tech/manifest.webmanifest
curl -s -o /dev/null -w "sw       %{http_code}\n" https://app.mythfood.tech/sw.js
curl -s -o /dev/null -w "offline  %{http_code}\n" https://app.mythfood.tech/~offline

# Manifest đúng domain + icon
curl -s https://app.mythfood.tech/manifest.webmanifest | head -c 400

# API qua HTTPS (Kong)
curl -i https://api.mythfood.tech/api/v1/health
```

Trên Chrome desktop: **DevTools → Application** → Manifest (không lỗi icon),
Service Workers (`activated and is running`), nút **Install** trên thanh địa chỉ.
Lighthouse → chạy chế độ Mobile + PWA/Installability.

Trên điện thoại:

| Nền tảng           | Cách cài                                                               |
| ------------------ | ---------------------------------------------------------------------- |
| Android Chrome     | Banner "Cài đặt app" (InstallPrompt) hoặc menu ⋮ → _Thêm vào MH chính_ |
| iOS Safari (16.4+) | Nút Chia sẻ → _Thêm vào MH chính_ (InstallPrompt hiện hướng dẫn)       |
| iOS Chrome/Firefox | Không cài được — phải mở bằng Safari (đã ghi trong báo cáo)            |

---

## 8. Cập nhật phiên bản mới (deploy lại)

```bash
cd ~/mythfood
git pull
bash deploy/vps/deploy.sh                # pull + up + build 4 PWA + pm2 + Caddy
bash deploy/vps/verify.sh                # kiểm chứng 8 host + WS + PWA
```

Hoặc làm từng phần (đỡ phải build lại frontend khi chỉ backend đổi):

```bash
bash deploy/vps/deploy.sh --backend-only    # docker compose pull + up -d --no-build
bash deploy/vps/deploy.sh --frontend-only   # pnpm build:frontends + pm2 startOrReload
```

Tương đương thủ công:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --no-build
pnpm install --frozen-lockfile
pnpm build:frontends
pm2 startOrReload ecosystem.config.js --update-env && pm2 save
```

Service worker mới (`skipWaiting` + `clientsClaim`) sẽ tự kích hoạt; người dùng
đang mở app sẽ được `next-pwa` reload khi online trở lại (`reloadOnOnline`).
Nếu vẫn thấy bản cũ: đóng hết tab → mở lại, hoặc DevTools → Application →
Service Workers → _Update_.

---

## 9. Lỗi thường gặp

| Hiện tượng                               | Nguyên nhân                                                               | Cách xử lý                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Không có nút "Cài đặt app"               | Không phải HTTPS / manifest lỗi / thiếu icon 192+512                      | `curl` 3 file ở mục 7; xem DevTools → Application → Manifest                      |
| Trang trắng, console báo _Mixed Content_ | Frontend HTTPS gọi API HTTP                                               | Build lại với `NEXT_PUBLIC_API_GATEWAY=https://api...`                            |
| API trả lỗi CORS                         | `CORS_ORIGIN` chưa có domain HTTPS                                        | Sửa `.env` → `docker compose up -d` (service đọc lại env)                         |
| `/sw.js` trả 404                         | Chưa build production (SW chỉ sinh khi build) hoặc bị xoá bởi `git clean` | `pnpm build:frontends`; `sw.js` nằm trong `.gitignore` nên phải build trên server |
| Socket không kết nối                     | `NEXT_PUBLIC_WS_URL` sai hoặc Caddy chặn Upgrade                          | Dùng `wss://ws.<domain>`; Caddy tự xử lý `Upgrade`                                |
| PWA vẫn là bản cũ sau deploy             | Proxy cache `sw.js`                                                       | Kiểm tra header `Cache-Control: no-cache` trong Caddyfile                         |
| `pm2` báo `EADDRINUSE`                   | Cổng đã dùng bởi process khác (app chạy bằng `pnpm start` thủ công)       | `pm2 delete all` rồi start lại, hoặc kill process giữ cổng                        |
| Build OOM trên VPS 4 GB                  | Thiếu swap                                                                | Bật swap ở mục 2, hoặc build lần lượt từng app                                    |

---

## 10. Phương án thay thế (nếu không có VPS)

| Phương án                               | Ưu                                          | Nhược                                                                                                                                        |
| --------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Vercel** (4 frontend) + VPS (backend) | CDN, HTTPS miễn phí, deploy bằng `git push` | Cần trỏ `NEXT_PUBLIC_API_GATEWAY` sang HTTPS của VPS; monorepo phải khai báo Root Directory = `apps/<app>`, Install Command = `pnpm install` |
| **Cloudflare Tunnel** (demo nhanh)      | Không cần VPS, HTTPS sẵn, 5 phút            | Domain tạm `*.trycloudflare.com`; vẫn phải build lại với URL tunnel (mục 4 trong `PWA.md`)                                                   |
| **Render/Railway**                      | Dễ, có HTTPS                                | 15 service backend + Kafka vượt gói free, không phù hợp đồ án                                                                                |

---

## 11. Checklist trước khi bảo vệ / nộp

- [ ] 4 app mở được bằng HTTPS, không lỗi console (đặc biệt mixed content).
- [ ] Mỗi app: `/manifest.webmanifest`, `/sw.js`, `/~offline` trả 200.
- [ ] Icon 192/512 hiển thị đúng trong DevTools → Manifest.
- [ ] Cài được trên Android Chrome + iOS Safari; mở từ MH chính không có thanh địa chỉ.
- [ ] Tắt mạng → mở lại app: hiện trang `/~offline`, không trắng trang.
- [ ] Driver: đang giao đơn → màn hình không tắt (Wake Lock) hoặc hiện banner nhắc.
- [ ] `pm2 save` + `pm2 startup` xong → reboot VPS thử lại (tuỳ chọn).
- [ ] `.env`, `apps/*/.env.production` **không** commit (đã nằm trong `.gitignore`).
