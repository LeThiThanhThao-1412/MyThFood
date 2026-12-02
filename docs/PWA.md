# MyThFood — PWA (Progressive Web App)

> **Phạm vi:** cả 4 app Next.js — `consumer-app`, `driver-app`, `merchant-app`, `admin-portal`
> **Công nghệ:** Next.js 14 App Router + `@ducanh2912/next-pwa` (Workbox)
> **Đưa lên host (HTTPS) xem:** [`docs/DEPLOY.md`](./DEPLOY.md)

---

## 0. Tổng hợp 4 app

| App                       | Port | `start_url`  | `theme_color`          | Icon chữ | Bố cục     | Banner cài app              |
| ------------------------- | ---- | ------------ | ---------------------- | -------- | ---------- | --------------------------- |
| `consumer-app` (khách)    | 4001 | `/dashboard` | `#ff6b35` (cam)        | M        | `portrait` | ✅ trang chủ                |
| `driver-app` (tài xế)     | 4003 | `/dashboard` | `#1b62d6` (xanh dương) | D        | `portrait` | ✅ dashboard                |
| `merchant-app` (quán)     | 4002 | `/dashboard` | `#1e9e5c` (xanh lá)    | S        | `any`      | ✅ dashboard                |
| `admin-portal` (quản trị) | 4004 | `/`          | `#1a1a2e` (navy)       | A        | `any`      | ❌ (desktop, không mời cài) |

Service worker **chỉ sinh khi build production** (`disable: isDev`), mỗi app có
cache name riêng (`mythfood-consumer-*`, `mythfood-driver-*`…) nên không đụng nhau.

## 1. Đã thêm gì?

| File / khu vực                                                   | Vai trò                                                                                            |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `apps/<app>/next.config.js` (×4)                                 | Bọc `withPWA`, runtime caching bảo thủ + offline fallback                                          |
| `apps/<app>/src/app/manifest.ts` (×4)                            | Web App Manifest → `/manifest.webmanifest`                                                         |
| `apps/<app>/src/app/~offline/page.tsx` (×4)                      | Trang fallback khi mất mạng hoàn toàn                                                              |
| `apps/<app>/src/app/layout.tsx` (×4)                             | `metadata.manifest`, `appleWebApp`, icons, `viewport.themeColor`                                   |
| `packages/frontend-shared/src/components/InstallPrompt.tsx`      | Banner "Cài app" dùng chung — props `appName`, `accent` (orange/blue/green), `icon`, `description` |
| `packages/frontend-shared/src/hooks/use-wake-lock.ts`            | Hook Screen Wake Lock (giữ màn hình sáng)                                                          |
| `apps/consumer-app/src/app/dashboard/page.tsx`                   | `<InstallPrompt />` (mặc định cam)                                                                 |
| `apps/driver-app/src/app/dashboard/page.tsx`                     | `<InstallPrompt accent="blue" … />`                                                                |
| `apps/merchant-app/src/app/dashboard/page.tsx`                   | `<InstallPrompt accent="green" … />`                                                               |
| `apps/driver-app/src/components/DriverLocationTracker.tsx`       | Bật Wake Lock khi đang giao + banner nhắc giữ app mở                                               |
| `apps/<app>/public/icons/*` + `public/apple-touch-icon.png` (×4) | Icon 192/512/maskable + icon iOS                                                                   |
| `scripts/generate-pwa-icons.ps1`                                 | Sinh lại icon cho 1 app hoặc tất cả (`-App driver-app`)                                            |
| `.gitignore`                                                     | Bỏ qua `sw.js`, `workbox-*.js`, `swe-worker-*.js`, `fallback-*.js`                                 |
| `turbo.json`                                                     | Thêm output PWA vào cache của task `build`                                                         |

## 2. Chiến lược cache (quan trọng)

Nguyên tắc: **app shell được cache, dữ liệu nghiệp vụ thì không.**

| Request                                  | Handler                       | Lý do                                                       |
| ---------------------------------------- | ----------------------------- | ----------------------------------------------------------- |
| `/api/v1/*` (Kong Gateway)               | **NetworkOnly**               | Giá, đơn hàng, tồn kho phải luôn tươi — không bao giờ stale |
| `/socket.io/*`, `/tracking/*`, `/chat/*` | **NetworkOnly**               | Realtime: WS/polling không có ý nghĩa khi offline           |
| `/_next/static/*`                        | CacheFirst (30 ngày)          | Asset đã fingerprinted, an toàn                             |
| Ảnh (png/jpg/webp/svg…)                  | StaleWhileRevalidate (7 ngày) | Ảnh món ăn/nhà hàng ít đổi                                  |
| Điều hướng trang (HTML + RSC)            | NetworkFirst (timeout 4s)     | Ưu tiên mạng; mất mạng → cache hoặc `/~offline`             |

Lưu ý: mọi page trong app đều là client component và dữ liệu lấy từ API
(NetworkOnly) → HTML cache chỉ là "khung UI", **không gây hiển thị dữ liệu cũ**.

## 3. Chạy & kiểm thử

```powershell
cd mythfood
# SW chỉ sinh ở production build (dev sẽ tắt để dễ debug)
pnpm --filter @mythfood/consumer-app build
pnpm --filter @mythfood/driver-app build
pnpm --filter @mythfood/merchant-app build
pnpm --filter @mythfood/admin-portal build

pnpm --filter @mythfood/consumer-app start   # 4001
pnpm --filter @mythfood/driver-app start     # 4003
pnpm --filter @mythfood/merchant-app start   # 4002
pnpm --filter @mythfood/admin-portal start   # 4004
```

Kiểm tra nhanh bằng curl (mỗi app, đổi port tương ứng):

```powershell
curl.exe -s -o NUL -w "%{http_code} " http://localhost:4001/manifest.webmanifest
curl.exe -s -o NUL -w "%{http_code} " http://localhost:4001/sw.js
curl.exe -s -o NUL -w "%{http_code}`n" http://localhost:4001/~offline
```

Kiểm tra trên Chrome DevTools → **Application**:

1. **Manifest**: đọc được `/manifest.webmanifest`, có icon 192 + 512 (+ maskable).
2. **Service Workers**: `sw.js` ở trạng thái `activated and is running`.
3. **Installability**: hiện nút "Install" (hoặc icon cài trên thanh địa chỉ).
4. Test offline: Network → Offline → F5 → trang đã visit mở từ cache, trang lạ hiện `/~offline`.
5. Lighthouse → mục PWA (nếu môi trường cho phép chạy Chrome headless).

## 4. Dùng trên điện thoại thật (bắt buộc HTTPS)

PWA **chỉ cài được trên HTTPS** (trừ `localhost`). Ngoài ra app gọi API ở
`NEXT_PUBLIC_API_GATEWAY` (mặc định `http://localhost:8000`) nên khi mở PWA bằng
HTTPS sẽ bị chặn **mixed content** nếu API vẫn là HTTP.

**Cách nhanh để demo bằng tunnel:**

```powershell
# Terminal 1: tunnel frontend
npx cloudflared tunnel --url http://localhost:4001

# Terminal 2: tunnel Kong Gateway
npx cloudflared tunnel --url http://localhost:8000
```

Sau đó cập nhật `apps/consumer-app/.env.local`:

```
NEXT_PUBLIC_API_GATEWAY=https://<kong-tunnel-domain>
NEXT_PUBLIC_WS_URL=https://<order-service-tunnel>
NEXT_PUBLIC_CHAT_WS_URL=https://<chat-service-tunnel>/chat
NEXT_PUBLIC_DRIVER_WS_URL=https://<driver-service-tunnel>/tracking
```

> ⚠️ `NEXT_PUBLIC_*` được nhúng **lúc build** → phải `build` lại rồi mới `start`.
> Mở domain frontend trên điện thoại → Chrome/Android: "Cài đặt app";
> iOS Safari: Chia sẻ → "Thêm vào MH chính".

**Cách chuẩn hơn (khuyến nghị khi bảo vệ đồ án):** thêm 1 reverse proxy TLS
(Caddy/Traefik) làm **một origin duy nhất**: `/` → consumer-app, `/api/v1/*` →
Kong, `/socket.io/*` → order-service, `/tracking/*` → driver-service, `/chat/*` →
chat-service. Khi đó frontend dùng env relative, không còn mixed content và
service worker cache cùng-origin sạch hơn.

👉 Hướng dẫn triển khai thật (VPS + Docker Compose + PM2 + Caddy + tên miền):
[`docs/DEPLOY.md`](./DEPLOY.md).

## 4.1. Trên domain thật `mythfood.tech` (production)

Khi đã deploy lên VPS, **không còn `localhost:400x`** trong trình duyệt: cả 4 app
được Caddy phục vụ qua HTTPS ở 443, còn Next.js chỉ lắng nghe trên loopback
(`next start -p 400x -H 127.0.0.1`, xem `ecosystem.config.js`).

| App      | URL                              | Port nội bộ (chỉ 127.0.0.1) |
| -------- | -------------------------------- | --------------------------- |
| Consumer | `https://app.mythfood.tech`      | 4001                        |
| Merchant | `https://merchant.mythfood.tech` | 4002                        |
| Driver   | `https://driver.mythfood.tech`   | 4003                        |
| Admin    | `https://admin.mythfood.tech`    | 4004                        |

Vì vậy lệnh `curl` ở mục 3 **chỉ chạy được trên chính VPS** (qua SSH); từ máy
của bạn hãy kiểm tra qua domain:

```powershell
curl.exe -s -o NUL -w "%{http_code} " https://app.mythfood.tech/manifest.webmanifest
curl.exe -s -o NUL -w "%{http_code} " https://app.mythfood.tech/sw.js
curl.exe -s -o NUL -w "%{http_code}`n" https://app.mythfood.tech/~offline
# => 200 200 200   (bash deploy/vps/verify.sh tự kiểm tra cả 4 app)
```

Tạo file env production (1 lệnh, sinh cả 4 app):

```powershell
pwsh scripts/set-domain.ps1 -Domain mythfood.tech        # -> apps/*/.env.production
pnpm build:frontends                                      # BẮT BUỘC: URL nhúng lúc build
pm2 reload ecosystem.config.js
```

- `apps/*/.env.production` bị gitignore → phải tự sinh trên mỗi máy/VPS
  (khuôn mẫu: `apps/*/.env.production.example`).
- ⚠️ Nếu còn `apps/<app>/.env.local` (file dev), Next **ưu tiên nó hơn**
  `.env.production` → phải xoá trước khi build production, không thì bundle vẫn
  gọi `http://localhost:8000`. `deploy.sh` tự đổi tên hộ, `preflight.sh` báo lỗi.
- Đổi domain ⇒ **build lại**, nếu không `sw.js` và bundle vẫn trỏ URL cũ.
- `sw.js` / `workbox-*.js` / `manifest.webmanifest` đã được Caddyfile gắn
  `Cache-Control: no-cache` để bản PWA mới không bị kẹt ở proxy.
- Cài trên điện thoại: mở `https://app.mythfood.tech` → Chrome/Android
  "Cài đặt app"; iOS Safari → Chia sẻ → "Thêm vào MH chính".

## 5. Giới hạn cần ghi chú trong báo cáo

| Giới hạn                                                                  | Ảnh hưởng                                                                                                      |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| iOS: PWA bị treo khi tắt màn hình                                         | Đã dùng Screen Wake Lock khi đang giao đơn + banner nhắc giữ app mở (iOS < 16.4 không hỗ trợ)                  |
| Bộ nhớ có thể bị trình duyệt thu hồi (iOS ~7 ngày không dùng)             | Token auth (localStorage) có thể mất → user đăng nhập lại; đã gọi `navigator.storage.persist()` để giảm rủi ro |
| Web Push cần backend VAPID (`notification-service` chưa hỗ trợ)           | Chưa có push notification — để Phase 4                                                                         |
| Không hỗ trợ Bluetooth/NFC/background fetch như native                    | Không ảnh hưởng phạm vi đồ án                                                                                  |
| iOS lấy tên app/icon từ `apple-mobile-web-app-title` + `apple-touch-icon` | Đã cấu hình trong `layout.tsx`                                                                                 |

## 6. Driver app: Wake Lock giữ GPS chạy (đã làm)

Vấn đề: trên iOS/Android, khi màn hình tắt hoặc app bị đẩy xuống nền,
`watchPosition` bị tạm dừng → khách mất dấu tài xế giữa đường.

Đã xử lý bằng `useWakeLock` (`@mythfood/frontend-shared`):

| Thành phần              | Hành vi                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| `useWakeLock(enabled)`  | Gọi `navigator.wakeLock.request("screen")`, tự xin lại khi tab hiện lại, nhả khoá khi unmount/`enabled=false` |
| `DriverLocationTracker` | `useWakeLock(isDelivering)` — chỉ bật khi tài xế **đang có đơn** (tiết kiệm pin khi rảnh)                     |
| Banner nhắc             | Nếu trình duyệt không cấp được khoá (iOS < 16.4, pin yếu) → hiện dải "Đang giao đơn: giữ app mở…"             |

Watch position + buffer offline (`useDriverLocationStream`) vẫn là nguồn GPS
chính; Wake Lock chỉ đảm bảo tab không bị treo vì màn hình tắt.

## 7. Thay icon chính thức

Khi có logo thật, thay 4 file trong `apps/<app>/public/`:
`icons/icon-192.png`, `icons/icon-512.png`, `icons/icon-maskable-512.png`,
`apple-touch-icon.png`.

Muốn sinh lại bộ icon tạm (nền gradient + chữ cái app):

```powershell
# tất cả app
powershell -ExecutionPolicy Bypass -File scripts/generate-pwa-icons.ps1
# chỉ 1 app
powershell -ExecutionPolicy Bypass -File scripts/generate-pwa-icons.ps1 -App driver-app
```

Màu/chữ cái khai báo trong bảng `$appConfigs` ở đầu script.
