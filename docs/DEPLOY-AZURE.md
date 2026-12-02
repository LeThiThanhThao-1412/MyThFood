# MyThFood — Runbook triển khai trên Azure (`mythfood.tech`)

> Đi kèm: [`DEPLOY.md`](./DEPLOY.md) (giải thích từng bước) · [`../deploy/vps/`](../deploy/vps/) (script) ·
> [`../deploy/Caddyfile`](../deploy/Caddyfile) · [`../docker-compose.prod.yml`](../docker-compose.prod.yml)
>
> 👉 Muốn **danh sách việc cần làm** (tích ✓ từ Azure Portal → DNS → nghiệm thu)?
> Xem [`DEPLOY-CHECKLIST.md`](./DEPLOY-CHECKLIST.md).
>
> Tài liệu này ghi lại **đúng cấu hình đang dùng**, kèm các bẫy đã thực sự gặp
> khi triển khai (DNS trỏ IP cũ, port 80/443 đóng, `env_file` không có trong git,
> Kafka ăn 1 GB heap, `NODE_ENV=production` làm mất toàn bộ bảng).

---

## 1. Hiện trạng hạ tầng

| Thành phần | Giá trị                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- |
| VM         | Azure `Standard_B2as_v2` — 2 vCPU, **8 GB RAM**, **x86_64/amd64**                                                       |
| Public IP  | `20.2.88.231`                                                                                                           |
| Domain     | `mythfood.tech`                                                                                                         |
| 8 host     | `app` · `merchant` · `driver` · `admin` · `api` · `ws` · `chat` · `track`                                               |
| DNS        | zone **delegated về ClouDNS** (`ns1–ns4.dns.host`, SOA `support.cloudns.net`) — **không phải** Namecheap "Advanced DNS" |
| Bản ghi    | 8 × `A` → `20.2.88.231`, TTL 60, **không có wildcard** `*`                                                              |
| Backend    | 15 service NestJS + Kong + Postgres 16 + Redis 7 + Kafka/Zookeeper, Docker Compose                                      |
| Frontend   | 4 app Next.js (PWA) chạy bằng **pm2** ở 4001–4004, sau Caddy                                                            |
| Upload     | `STORAGE_DRIVER=s3`, bucket `mythfood-s3-bucket`, region `ap-southeast-2`                                               |

Sơ đồ luồng:

```
Internet ──► Azure NSG (22/80/443) ──► Caddy :443 (TLS Let's Encrypt)
                                        ├─ app./merchant./driver./admin. ─► 127.0.0.1:4001-4004 (pm2/Next)
                                        ├─ api.  ────────────────────────► 127.0.0.1:8000  (Kong)
                                        ├─ ws.   ────────────────────────► 127.0.0.1:3004  (order WS /orders)
                                        ├─ chat. ────────────────────────► 127.0.0.1:3015  (chat WS /chat)
                                        └─ track.────────────────────────► 127.0.0.1:3007  (tracking WS /tracking)
```

**Vì sao 8 subdomain chứ không phải 1 domain + path?** Service worker chỉ kiểm
soát origin của nó, và cả 3 socket server dùng chung path mặc định `/socket.io/`
nên không thể tách theo path ở gateway. Tách subdomain cho HTTPS "sạch" (không
mixed content) và WS không phải đổi `path`.

---

## 2. Azure NSG — mở 22 / 80 / 443

Đây là **tường lửa thật**. `ufw` trên máy không thay thế được: port do Docker
publish đi qua iptables và **bỏ qua ufw**, còn NSG thì chặn ở tầng Azure.

Portal: **VM → Networking → Add inbound port rule** → `22`, `80`, `443` (TCP, Allow, Any source).

Hoặc `az` CLI:

```bash
RG=<resource-group>      # ví dụ: mythfood-rg
VM=mythfood-vm
NSG=$(az vm show -g $RG -n $VM --query 'networkProfile.networkInterfaces[0].id' -o tsv \
      | xargs -I{} az network nic show --ids {} --query 'networkSecurityGroup.id' -o tsv)

for p in 22 80 443; do
  az network nsg rule create -g $RG --nsg-name "${NSG##*/}" -n "Allow-$p" \
    --priority $((1000 + p)) --direction Inbound --access Allow --protocol Tcp \
    --destination-port-ranges $p --source-address-prefixes '*' --source-port-ranges '*'
done
```

Kiểm tra **từ máy của bạn** (không phải trên VPS):

```powershell
Test-NetConnection 20.2.88.231 -Port 22
Test-NetConnection 20.2.88.231 -Port 80
Test-NetConnection 20.2.88.231 -Port 443
```

> Thứ tự đúng là: **mở NSG trước → cài Caddy → Caddy xin cert**. Nếu Caddy được
> bật khi 80 còn đóng, Let's Encrypt HTTP-01 thất bại; quá 5 lần/giờ/tên miền là
> bị rate-limit (xem §6).

---

## 3. `.env` production (file duy nhất)

Trên VPS chỉ cần **một** file `.env` ở gốc repo: `docker-compose.prod.yml` đã bỏ
`env_file: apps/upload-service/.env` (file đó không có trong git) và đọc
`STORAGE_*` / `AWS_*` từ `.env` gốc.

```bash
cp .env.example .env
```

Sinh secret (chạy 10 lần, mỗi biến một giá trị):

```bash
for i in $(seq 1 10); do openssl rand -hex 32; done
```

| Biến                                                             | Giá trị production                                                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                       | `development` — **để nguyên**, xem cảnh báo bên dưới                                                                |
| `DB_PASSWORD`, `REDIS_PASSWORD`                                  | mật khẩu mạnh, không dấu                                                                                            |
| `JWT_SECRET_*`, `JWT_REFRESH_SECRET_IDENTITY`, `SERVICE_API_KEY` | mỗi biến một `openssl rand -hex 32`                                                                                 |
| `CORS_ORIGIN`                                                    | `https://app.mythfood.tech,https://merchant.mythfood.tech,https://driver.mythfood.tech,https://admin.mythfood.tech` |
| `UPLOAD_BASE_URL`                                                | `https://api.mythfood.tech`                                                                                         |
| `STORAGE_DRIVER`                                                 | `s3`                                                                                                                |
| `AWS_REGION`                                                     | `ap-southeast-2`                                                                                                    |
| `AWS_BUCKET_NAME`                                                | `mythfood-s3-bucket` (code đọc biến này trước `AWS_S3_BUCKET`)                                                      |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`                    | key IAM **chỉ có quyền trên bucket này**                                                                            |
| `STRIPE_*`, `GLM_API_KEY` / `GEMINI_API_KEY`                     | key thật nếu demo thanh toán / trợ lý AI                                                                            |
| `TAG`                                                            | `latest` hoặc tag release (`v1.0.0`) do `cd.yml` push                                                               |

> 🔐 **Siết khoá AWS trước khi public IP.** Khoá từng nằm trong
> `apps/upload-service/.env` (đã gitignore nhưng vẫn nên coi là đã lộ). Tạo IAM
> user mới với policy tối thiểu rồi **vô hiệu hoá khoá cũ**:
>
> ```json
> {
>   "Version": "2012-10-17",
>   "Statement": [
>     {
>       "Effect": "Allow",
>       "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
>       "Resource": "arn:aws:s3:::mythfood-s3-bucket/mythfood/*"
>     },
>     {
>       "Effect": "Allow",
>       "Action": ["s3:ListBucket"],
>       "Resource": "arn:aws:s3:::mythfood-s3-bucket"
>     }
>   ]
> }
> ```
>
> Bucket để **private** — upload-service trả URL rồi 302 sang pre-signed URL,
> không cần public-read/CORS trên bucket.

> ⛔ **KHÔNG đặt `NODE_ENV=production` cho backend.**
> 12 service tạo bảng bằng TypeORM với `synchronize: NODE_ENV === 'development'`
> (`driver-service`, `payment-service`: `NODE_ENV !== 'production'`) và **không có
> migration** (chỉ `identity-service` có `migrationsRun`). Đổi sang production ⇒
> Postgres trắng, service chết hàng loạt, Kong trả 502. Cái giá phải trả khi giữ
> `development` chỉ là TypeORM log mọi câu SQL — đã chặn bằng log rotation
> (`max-size: 10m`, `max-file: 3`) trong overlay.

---

## 4. `apps/*/.env.production` — URL nhúng lúc build

`NEXT_PUBLIC_*` được Next.js **nhúng vào bundle JS lúc `next build`**. Vì vậy
domain không nằm trong `.env` runtime của frontend mà nằm trong `.env.production`
của từng app, và đổi domain = **build lại cả 4 app**.

```bash
cp apps/consumer-app/.env.production.example apps/consumer-app/.env.production
cp apps/merchant-app/.env.production.example apps/merchant-app/.env.production
cp apps/driver-app/.env.production.example   apps/driver-app/.env.production
cp apps/admin-portal/.env.production.example apps/admin-portal/.env.production
```

Nội dung chuẩn (bản `.example` đã đúng domain):

```dotenv
NEXT_PUBLIC_API_GATEWAY=https://api.mythfood.tech
NEXT_PUBLIC_WS_URL=https://ws.mythfood.tech
NEXT_PUBLIC_CHAT_WS_URL=https://chat.mythfood.tech/chat
NEXT_PUBLIC_DRIVER_WS_URL=https://track.mythfood.tech/tracking
```

Sinh lại toàn bộ bằng script (máy dev Windows):

```powershell
.\scripts\set-domain.ps1 -Domain mythfood.tech -PatchRootEnv
```

Rồi build lại trên VPS:

```bash
bash deploy/vps/deploy.sh --frontend-only
```

Kiểm tra bundle đã nhúng đúng domain:

```bash
grep -rl "api.mythfood.tech" apps/consumer-app/.next/static | head
# KHÔNG được còn URL dev trong bundle:
grep -rl "localhost:8000" apps/*/.next/static | head      # phải rỗng
```

> ⚠️ **Bẫy `.env.local`**: Next.js nạp `.env.local` với độ ưu tiên **cao hơn**
> `.env.production`. File `.env.local` là rác dev (`NEXT_PUBLIC_API_GATEWAY=http://localhost:8000`);
> nếu nó theo thư mục lên VPS (copy/rsync tay, hoặc ai đó chạy `pnpm dev` trên
> server) thì bundle production vẫn gọi `localhost` dù `.env.production` đúng →
> frontend trắng trang, console báo _Mixed Content_ / `ERR_CONNECTION_REFUSED`.
> `preflight.sh` báo lỗi và `deploy.sh` tự đổi tên file này thành
> `.env.local.bak-<timestamp>` trước khi build. Kiểm tra tay: `ls apps/*/.env.local`.

> `NEXT_PUBLIC_GPS_SIMULATOR=1` trong `driver-app` bật bảng "Giả lập GPS" trên
> bản production (rất tiện khi bảo vệ: không cần chạy vòng quanh thành phố).

---

## 5. Chạy 4 script (thứ tự bắt buộc)

```bash
# 1) Docker, Node 20, pnpm 9, pm2, Caddy, swap 4 GB, timezone
sudo bash deploy/vps/setup.sh

# 2) chặn lỗi trước khi deploy (DNS 8 host, .env, compose merge, port 0.0.0.0)
bash deploy/vps/preflight.sh

# 3) pull image -> up -d --no-build -> build 4 PWA -> pm2 -> Caddy
docker login ghcr.io -u <github-user>     # chỉ khi package GHCR private
bash deploy/vps/deploy.sh

# 4) kiểm chứng
bash deploy/vps/verify.sh
```

`setup.sh` tạo **swap 4 GB** (`/swapfile`, `vm.swappiness=10`, có trong
`/etc/fstab`) vì: 20 container ≈ 5,5 GB + 4 app Next ≈ 0,9 GB + OS ≈ 0,5 GB, và
`next build` cần thêm 1–2 GB mỗi instance. Kernel chỉ OOM-kill khi **cả** RAM và
swap cạn, nên swap giữ Postgres/Kafka không bị giết giữa lúc build.

Sau lần deploy đầu, chạy một lần để tự bật lại sau reboot:

```bash
pm2 startup          # in ra 1 lệnh sudo -> chạy đúng lệnh đó
pm2 save
```

### 5.1 Deploy lại từ GitHub Actions (tuỳ chọn)

[`.github/workflows/deploy-vps.yml`](../.github/workflows/deploy-vps.yml) chạy
**thủ công** (Actions → _Deploy VPS_ → _Run workflow_): SSH vào VPS, `git checkout`
ref đã chọn (bỏ trống = `git pull --ff-only`), rồi chạy `deploy.sh` + `verify.sh`.

- Dùng **chung** 3 secrets với `cd.yml`: `DEPLOY_HOST`, `DEPLOY_USER`, `SSH_DEPLOY_KEY`.
- Chọn `mode` = `all` / `backend-only` / `frontend-only`, `tag` = tag image trên GHCR.
- Mặc định repo trên VPS ở `/opt/mythfood` (sửa `APP_DIR` trong workflow nếu khác).
- Không tự chạy khi push → không ảnh hưởng pipeline `ci.yml`/`cd.yml` hiện có.

---

## 6. Caddy / Let's Encrypt

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl status caddy
sudo journalctl -u caddy -n 80 --no-pager
```

- Caddy xin cert cho 8 host, mỗi host 10–30 giây; cert lưu ở
  `/var/lib/caddy/.local/share/caddy/certificates/`.
- `deploy/Caddyfile` có sẵn mặc định `mythfood.tech` + `admin@mythfood.tech`;
  đổi bằng biến môi trường (xem [`deploy/caddy.env.example`](../deploy/caddy.env.example)):
  `sudo systemctl edit caddy` → `Environment="MF_DOMAIN=..."` → `restart caddy`.
- **Không có wildcard DNS** ⇒ người lạ không thể khiến Caddy xin cert cho
  subdomain ngẫu nhiên (bảo vệ quota 50 cert/tuần của Let's Encrypt).
- Caddy **không** được strip path: `/orders`, `/chat`, `/tracking` là namespace
  của NestJS gateway, client gửi nguyên trong URL socket.io.
- `/sw.js`, `/workbox-*.js`, `/manifest.webmanifest` được gắn
  `Cache-Control: no-cache` để PWA không kẹt bản cũ sau deploy.

**Rate-limit (5 lần thất bại/giờ/tên miền)** — nếu đang thử DNS/NSG mà lỡ fail
nhiều lần, chuyển tạm sang staging:

```caddyfile
{
    acme_ca https://acme-staging-v02.api.letsencrypt.org/directory
}
```

Trình duyệt sẽ báo cert "không tin cậy" — đó là đúng với staging. Xong thì bỏ
dòng đó rồi `sudo systemctl restart caddy` để lấy cert thật.

---

## 7. Vận hành & chi phí

### Tắt máy khi không demo (giảm phần lớn hoá đơn)

```bash
az vm deallocate -g <rg> -n <vm>          # dừng tính tiền compute (đĩa vẫn tính)
az vm start -g <rg> -n <vm>               # bật lại; IP tĩnh nên DNS không đổi
az vm auto-shutdown -g <rg> -n <vm> --time 2300 --timezone "SE Asia Standard Time"
```

> `az vm stop` **vẫn tính tiền** (Stopped nhưng chưa deallocate). Luôn dùng
> `deallocate`. Public IP phải là **Static** thì DNS mới không phải sửa lại.

### Cảnh báo ngân sách

```bash
az consumption budget create --budget-name mythfood-monthly --amount 100 \
  --category Cost --time-grain Monthly \
  --start-date 2026-12-01 --end-date 2027-12-01 \
  --resource-group <rg>
```

### Sao lưu Postgres (overlay mở `127.0.0.1:5432` chính là để làm việc này)

```bash
docker exec mythfood-postgres pg_dumpall -U mythfood | gzip > ~/backup-$(date +%F).sql.gz
```

### Log

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f --tail 100 gateway
pm2 logs mythfood-consumer --lines 50
sudo journalctl -u caddy -f
```

---

## 8. Bảng sự cố

| Hiện tượng                                                | Nguyên nhân                                                                   | Xử lý                                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `preflight.sh` báo DNS sai IP                             | bản ghi A cũ (parking) hoặc cache                                             | sửa ở **ClouDNS**, xoá record cũ, TTL 60, đợi 1–2 phút                           |
| Caddy không xin được cert                                 | NSG chưa mở 80 hoặc DNS chưa trỏ                                              | mở NSG → `journalctl -u caddy` → thử lại (coi chừng rate-limit)                  |
| `app.<domain>` trả 502                                    | Next chưa chạy / sai cổng                                                     | `pm2 status`, `ss -lnt \| grep 4001`, `pm2 logs mythfood-consumer --err`         |
| Trang trắng, console _Mixed Content_                      | bundle build bằng `http://`                                                   | sửa `.env.production` → `deploy.sh --frontend-only`                              |
| Bundle vẫn gọi `localhost:8000` dù `.env.production` đúng | còn `apps/*/.env.local` (Next ưu tiên `.env.local` **hơn** `.env.production`) | `rm apps/*/.env.local` → `deploy.sh --frontend-only` (`deploy.sh` tự đổi tên hộ) |
| API trả lỗi CORS                                          | `CORS_ORIGIN` chưa có domain HTTPS                                            | sửa `.env` → `up -d` lại các service                                             |
| WS không kết nối                                          | Caddy strip path / sai URL                                                    | `verify.sh` mục 4; URL phải có `/chat`, `/tracking`                              |
| `env file ... not found`                                  | thiếu `-f docker-compose.prod.yml`                                            | luôn dùng 2 file (hoặc `deploy.sh`)                                              |
| YAML lỗi `!override`                                      | Compose < 2.24                                                                | cập nhật compose plugin (`setup.sh` có kiểm tra)                                 |
| Ảnh trả URL `localhost:8000`                              | `UPLOAD_BASE_URL` chưa đổi                                                    | đặt `https://api.<domain>` trong `.env` → `up -d` upload-service                 |
| Upload 500 `S3 bucket is not configured`                  | thiếu `AWS_BUCKET_NAME`                                                       | điền trong `.env` → `up -d` upload-service                                       |
| `pm2` báo `EADDRINUSE`                                    | app đang chạy tay trước đó                                                    | `pm2 delete all` rồi `pm2 start ecosystem.config.js`                             |
| Treo/OOM khi `next build`                                 | thiếu swap                                                                    | `setup.sh` (4 GB) hoặc build lần lượt từng app                                   |
| Đĩa đầy                                                   | json-file không giới hạn                                                      | overlay đã đặt `max-size: 10m`; `docker system prune -af`                        |
| Cert hết hạn không tự gia hạn                             | Caddy bị stop                                                                 | `systemctl enable --now caddy`                                                   |

---

## 9. Checklist trước khi bảo vệ

- [ ] `bash deploy/vps/preflight.sh` → 0 lỗi.
- [ ] `bash deploy/vps/verify.sh` → 0 lỗi (8 host + 3 WS + 8 file PWA).
- [ ] `https://app.mythfood.tech` cài được trên **Android Chrome** và **iOS Safari** (16.4+).
- [ ] Tắt mạng → mở lại app: hiện trang offline, không trắng trang.
- [ ] Upload ảnh khiếu nại → URL trả về là `https://api.mythfood.tech/...` và mở được trên điện thoại.
- [ ] Chat realtime + GPS tài xế chạy qua `chat.` / `track.`.
- [ ] `pm2 save` + `pm2 startup` → reboot thử, hệ thống tự lên.
- [ ] `ss -lnt` chỉ thấy 80/443 (không còn port backend lộ ra `0.0.0.0`).
- [ ] `.env`, `apps/*/.env.production` **không** commit; khoá AWS cũ đã vô hiệu hoá.
- [ ] `az vm auto-shutdown` đã đặt nếu không demo 24/7.
