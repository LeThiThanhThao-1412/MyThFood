#!/usr/bin/env bash
# =============================================================================
# MyThFood — kiểm chứng sau deploy (chạy trên VPS, không cần cài gì thêm)
#
#   bash deploy/vps/verify.sh
#
# Kiểm những thứ người chấm sẽ bấm vào:
#   • TLS hợp lệ cho cả 8 host (curl fail nếu cert sai → đây là test thật)
#   • Kong trả lời qua https://api.<domain>
#   • 4 PWA: manifest.webmanifest + sw.js (điều kiện để "Cài đặt app")
#   • 3 WebSocket: bắt tay engine.io/socket.io qua Caddy
#     ⚠️ Path bắt tay LUÔN là /socket.io/ — namespace (/orders, /chat, /tracking)
#        nằm trong packet `40/orders,` chứ KHÔNG nằm trên URL. Client
#        socket.io-client gọi io("https://ws.<domain>/orders") vẫn request
#        https://ws.<domain>/socket.io/?EIO=4&transport=polling (xem
#        node_modules/socket.io-client/build/cjs/url.js → lookup()). Vì vậy
#        KIỂM TRA BẰNG URL /orders/socket.io/… SẼ LUÔN 404 dù hệ thống chạy đúng.
#   • Không còn port nào của backend lộ ra 0.0.0.0 trên VPS
#
# Exit code 1 = có mục FAIL.
# =============================================================================
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || { echo "Không vào được thư mục repo: ${ROOT}" >&2; exit 1; }

DOMAIN="${MF_DOMAIN:-mythfood.tech}"
FAIL=0
WARN=0

ok()   { printf '  \033[32m[OK]\033[0m   %s\n' "$*"; }
bad()  { printf '  \033[31m[FAIL]\033[0m %s\n' "$*"; FAIL=$((FAIL + 1)); }
warn() { printf '  \033[33m[WARN]\033[0m %s\n' "$*"; WARN=$((WARN + 1)); }
title() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }

# code_of URL -> in ra HTTP code (000 nếu không kết nối được)
code_of() { curl -s -o /dev/null -w '%{http_code}' --max-time 12 "$1" 2>/dev/null || echo 000; }

# muốn 2xx/3xx (trang web bình thường; 401/403 vẫn tính là "sống")
is_web_ok() { [[ "$1" =~ ^(200|204|301|302|303|307|308|401|403)$ ]]; }

title "1. HTTPS + TLS cho 8 host"
# 4 host PWA phải trả trang web thật; api/ws/chat/track chỉ phục vụ API/WS nên
# "/" trả 404 là ĐÚNG thiết kế (Kong/Caddy không có route gốc) — chỉ cần TLS
# bắt tay được và không phải 5xx.
for h in app merchant driver admin; do
  url="https://${h}.${DOMAIN}/"
  code="$(code_of "$url")"
  if [[ "$code" == "000" ]]; then
    bad "${url} không kết nối được (DNS? NSG 443? pm2 chết? xem: pm2 list)"
  elif is_web_ok "$code"; then
    ok "${url} -> ${code}"
  else
    bad "${url} -> ${code}"
  fi
done
for h in api ws chat track; do
  url="https://${h}.${DOMAIN}/"
  code="$(code_of "$url")"
  if [[ "$code" == "000" ]]; then
    bad "${url} không kết nối được (DNS? NSG 443? Caddy chưa chạy? xem: sudo journalctl -u caddy -n 80)"
  elif [[ "$code" -lt 500 ]]; then
    ok "${url} -> ${code} (TLS OK; 404 ở / là bình thường — host chỉ phục vụ API/WS)"
  else
    bad "${url} -> ${code} (backend lỗi 5xx — xem: docker compose ... logs)"
  fi
done
echo "  (nếu lỗi cert: sudo journalctl -u caddy | grep -i 'obtain\\|error')"

title "2. Kong qua HTTPS"
for path in /api/v1/health /api/v1/identity/health /; do
  code="$(code_of "https://api.${DOMAIN}${path}")"
  if [[ "$code" != "000" && "$code" -lt 500 ]]; then
    ok "https://api.${DOMAIN}${path} -> ${code}"
  else
    warn "https://api.${DOMAIN}${path} -> ${code} (route có thể không tồn tại — không chặn)"
  fi
done

title "3. PWA: manifest + service worker"
for app in app merchant driver admin; do
  for f in /manifest.webmanifest /sw.js; do
    code="$(code_of "https://${app}.${DOMAIN}${f}")"
    if [[ "$code" == "200" ]]; then
      ok "${app}.${DOMAIN}${f}"
    else
      bad "${app}.${DOMAIN}${f} -> ${code} (phải build production: pnpm build:frontends)"
    fi
  done
  code="$(code_of "https://${app}.${DOMAIN}/~offline")"
  [[ "$code" == "200" ]] && ok "${app}.${DOMAIN}/~offline" || warn "${app}.${DOMAIN}/~offline -> ${code} (trang offline tuỳ chọn)"
done

title "4. WebSocket (socket.io handshake qua Caddy)"
check_ws() { # $1 = host, $2 = namespace KHÔNG có dấu / đầu (orders | chat | tracking)
  local url="https://$1/socket.io/?EIO=4&transport=polling"
  local nsp="/${2#/}"
  local body code sid
  body="$(curl -s --max-time 12 -w '\n%{http_code}' "$url" 2>/dev/null || true)"
  code="$(printf '%s\n' "$body" | tail -1)"
  if [[ "$code" != "200" ]] || ! printf '%s\n' "$body" | head -1 | grep -q '^0{'; then
    bad "${url} -> ${code} (Caddy phải reverse_proxy tới đúng cổng service và giữ nguyên path /socket.io)"
    return
  fi
  sid="$(printf '%s\n' "$body" | head -1 | sed -n 's/^0{"sid":"\([^"]*\)".*/\1/p')"
  ok "${url} -> handshake OK (sid ${sid:-?})"
  # Namespace KHÔNG nằm trên URL: gửi packet CONNECT "40<namespace>," rồi đọc ack.
  # Chỉ là kiểm tra MỀM (sai tên namespace → WARN, không chặn deploy).
  if [[ -n "$sid" ]]; then
    local poll="https://$1/socket.io/?EIO=4&transport=polling&sid=${sid}" ack
    curl -s -o /dev/null --max-time 12 -X POST \
      -H 'Content-Type: text/plain;charset=UTF-8' --data "40${nsp}," "$poll" 2>/dev/null || true
    ack="$(curl -s --max-time 12 "$poll" 2>/dev/null | head -c 120 || true)"
    if printf '%s' "$ack" | grep -q "^40${nsp},"; then
      ok "namespace ${nsp} -> ${ack}"
    else
      warn "namespace ${nsp} chưa xác nhận (nhận: ${ack:-rỗng}) — xem lại tên namespace trong gateway"
    fi
  fi
}
check_ws "ws.${DOMAIN}" "orders"
check_ws "chat.${DOMAIN}" "chat"
check_ws "track.${DOMAIN}" "tracking"

title "5. Backend không lộ port ra ngoài"
exposed="$(ss -lnt 2>/dev/null | awk '{print $4}' | grep -E '^(0\.0\.0\.0|\*|\[::\]):(5432|6379|8000|8001|2181|9092|29092|300[0-9]|301[0-5])$' || true)"
if [[ -z "$exposed" ]]; then
  ok "chỉ Caddy (80/443) nghe trên mọi interface"
else
  bad "còn port nghe trên 0.0.0.0:"$'\n'"${exposed}"
fi
ss -lnt 2>/dev/null | awk 'NR == 1 || /:(80|443|8000|3004|3007|3015)$/' | sed 's/^/  /'

title "6. Container"
if docker compose -f docker-compose.yml -f docker-compose.prod.yml ps --status running >/dev/null 2>&1; then
  running="$(docker compose -f docker-compose.yml -f docker-compose.prod.yml ps --status running --quiet | wc -l)"
  echo "  container đang chạy: ${running}/20"
  [[ "${running}" -ge 20 ]] && ok "đủ 20 container" || bad "thiếu container (xem: docker compose ps)"
fi
echo "  RAM/swap:"; free -h | sed 's/^/    /'

printf '\n\033[1m== TỔNG KẾT: %d lỗi, %d cảnh báo\033[0m\n' "${FAIL}" "${WARN}"
[[ ${FAIL} -eq 0 ]] && echo "Hệ thống đã sẵn sàng demo." || echo "Sửa các mục [FAIL] ở trên."
if [[ ${FAIL} -eq 0 ]]; then
  exit 0
fi
exit 1
