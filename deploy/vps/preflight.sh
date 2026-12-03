#!/usr/bin/env bash
# =============================================================================
# MyThFood — kiểm tra "sẵn sàng" TRƯỚC khi deploy / trước khi Caddy xin cert.
#
#   bash deploy/vps/preflight.sh
#
# Script sinh ra vì một lỗi thật đã xảy ra: 8 bản ghi A vẫn trỏ về IP cũ (trang
# parking) nên Caddy xin chứng chỉ thất bại và mất 1 vòng rate-limit. Nguyên
# tắc: kiểm tra DNS TRƯỚC, đừng đoán.
#
# Không dùng `set -e`: chạy hết mọi kiểm tra rồi mới in tổng kết.
# Exit code 1 = còn lỗi chặn (đừng deploy).
# =============================================================================
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || { echo "Không vào được thư mục repo: ${ROOT}" >&2; exit 1; }

DOMAIN="${MF_DOMAIN:-mythfood.tech}"
HOSTS=(app merchant driver admin api ws chat track)
FAIL=0
WARN=0

ok()    { printf '  \033[32m[OK]\033[0m   %s\n' "$*"; }
bad()   { printf '  \033[31m[FAIL]\033[0m %s\n' "$*"; FAIL=$((FAIL + 1)); }
warn()  { printf '  \033[33m[WARN]\033[0m %s\n' "$*"; WARN=$((WARN + 1)); }
title() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }

title "1. Công cụ"
for c in docker git curl caddy node pnpm pm2; do
  if command -v "$c" >/dev/null 2>&1; then ok "$c"; else bad "thiếu $c — chạy deploy/vps/setup.sh"; fi
done
if docker compose version >/dev/null 2>&1; then
  # `--short` có bản in kèm tiền tố "v" (v2.29.7) nên phải cắt trước khi so sánh
  ver="$(docker compose version --short 2>/dev/null | sed 's/^v//')"
  if awk -v v="$ver" 'BEGIN { if (split(v, a, ".") < 2) exit 1; exit !(a[1] > 2 || (a[1] == 2 && a[2] >= 24)) }'; then
    ok "compose ${ver} (>= 2.24 cho !override / !reset)"
  else
    bad "compose ${ver:-?} < 2.24 — docker-compose.prod.yml cần >= 2.24"
  fi
else
  bad "không có plugin 'docker compose'"
fi
if docker info >/dev/null 2>&1; then
  ok "docker daemon chạy"
else
  bad "docker daemon không chạy (hoặc chưa logout/login sau khi thêm group docker)"
fi

title "2. File cấu hình"
if [[ -f .env ]]; then ok ".env tồn tại"; else bad "thiếu .env — cp .env.example .env rồi điền"; fi
if [[ -f .env ]]; then
  for k in DB_PASSWORD REDIS_PASSWORD JWT_SECRET_IDENTITY SERVICE_API_KEY CORS_ORIGIN UPLOAD_BASE_URL; do
    v="$(grep -E "^${k}=" .env | head -1 | cut -d= -f2- || true)"
    if [[ -z "${v}" || "${v}" == *change_me* || "${v}" == *generate_a_random* ]]; then
      bad ".env: ${k} chưa được đặt (còn trống hoặc vẫn là giá trị mẫu)"
    else
      ok ".env: ${k}"
    fi
  done

  cors="$(grep -E '^CORS_ORIGIN=' .env | head -1 | cut -d= -f2- || true)"
  if [[ "$cors" == *"${DOMAIN}"* ]]; then
    ok "CORS_ORIGIN có ${DOMAIN}"
  else
    bad "CORS_ORIGIN chưa có domain ${DOMAIN} (frontend sẽ dính lỗi CORS)"
  fi

  ub="$(grep -E '^UPLOAD_BASE_URL=' .env | head -1 | cut -d= -f2- || true)"
  if [[ "$ub" == "https://api.${DOMAIN}" ]]; then
    ok "UPLOAD_BASE_URL=${ub}"
  else
    bad "UPLOAD_BASE_URL='${ub}' — phải là https://api.${DOMAIN} (URL ảnh trả về sẽ hỏng)"
  fi

  # JWT: 15 biến JWT_SECRET_* PHẢI cùng một giá trị — identity-service KÝ access
  # token bằng JWT_SECRET_IDENTITY, 14 service còn lại VERIFY bằng
  # JWT_SECRET_<SERVICE> của mình (docker-compose.yml map vào JWT_SECRET). Lệch
  # khoá ⇒ đăng nhập vẫn OK nhưng MỌI API trả 401. Đây là lỗi thật đã xảy ra khi
  # -RotateSecrets (bản cũ) sinh mỗi biến một khoá khác nhau.
  jwt_n="$(grep -cE '^JWT_SECRET_[A-Z0-9_]+=' .env 2>/dev/null || true)"
  jwt_uniq="$(grep -E '^JWT_SECRET_[A-Z0-9_]+=' .env 2>/dev/null | cut -d= -f2- \
    | sed 's/[[:space:]]*$//' | sort -u | grep -c . || true)"
  if ! grep -qE '^JWT_SECRET_IDENTITY=.' .env 2>/dev/null; then
    bad "JWT_SECRET_IDENTITY trống — identity-service không ký được access token"
  elif [[ "${jwt_n:-0}" -lt 15 ]]; then
    bad "chỉ có ${jwt_n:-0}/15 biến JWT_SECRET_* trong .env — service thiếu biến sẽ rơi về secret mặc định trong code ⇒ 401"
  elif [[ "${jwt_uniq:-0}" -ne 1 ]]; then
    bad "JWT_SECRET_* có ${jwt_uniq} giá trị KHÁC NHAU — identity ký bằng JWT_SECRET_IDENTITY nhưng service verify bằng khoá riêng ⇒ đăng nhập OK mà mọi API 401. Sửa: gán tất cả JWT_SECRET_* = JWT_SECRET_IDENTITY rồi \`docker compose ... up -d\`"
  else
    ok "15 biến JWT_SECRET_* dùng CÙNG một khoá (identity ký = service verify)"
  fi

  sd="$(grep -E '^STORAGE_DRIVER=' .env | head -1 | cut -d= -f2- || true)"
  case "$sd" in
    s3)
      if grep -qE '^AWS_ACCESS_KEY_ID=.+' .env \
        && grep -qE '^AWS_SECRET_ACCESS_KEY=.+' .env \
        && grep -qE '^AWS_BUCKET_NAME=.+' .env; then
        ok "STORAGE_DRIVER=s3 + đủ ACCESS_KEY_ID / SECRET / BUCKET_NAME"
      else
        bad "STORAGE_DRIVER=s3 nhưng thiếu AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_BUCKET_NAME"
      fi
      ;;
    local) warn "STORAGE_DRIVER=local — ảnh nằm trong volume upload_data" ;;
    *)     bad "STORAGE_DRIVER='${sd}' không hợp lệ (s3 | local)" ;;
  esac
fi

for app in consumer-app merchant-app driver-app admin-portal; do
  f="apps/${app}/.env.production"
  if [[ ! -f "$f" ]]; then
    bad "thiếu ${f} — build frontend sẽ nhúng URL localhost"
  elif ! grep -q "https://api.${DOMAIN}" "$f"; then
    bad "${f} không trỏ tới https://api.${DOMAIN}"
  else
    ok "${f}"
  fi
done

# Next.js nạp .env.local với độ ưu tiên CAO HƠN .env.production. File .env.local
# là rác dev; nếu nó theo thư mục lên VPS thì bundle production sẽ gọi
# http://localhost:8000 và toàn bộ frontend chết im lặng (lỗi mixed content /
# ERR_CONNECTION_REFUSED) dù .env.production đúng.
for app in consumer-app merchant-app driver-app admin-portal; do
  if [[ -f "apps/${app}/.env.local" ]]; then
    bad "apps/${app}/.env.local tồn tại — nó ĐÈ .env.production (Next ưu tiên .env.local)"
  fi
done

title "3. DNS — 8 host phải trỏ về chính máy này"
# Mốc để biết lỗi phát sinh TRONG mục này (để in đúng gợi ý sửa DNS)
FAIL_BEFORE_DNS=${FAIL}
PUBLIC_IP="$(curl -fsS --max-time 8 https://api.ipify.org 2>/dev/null \
  || curl -fsS --max-time 8 https://ifconfig.me/ip 2>/dev/null \
  || curl -fsS --max-time 8 https://icanhazip.com 2>/dev/null || true)"
PUBLIC_IP="$(echo "${PUBLIC_IP}" | tr -d '\r\n[:space:]')"
if [[ -z "${PUBLIC_IP}" ]]; then
  warn "Không lấy được public IP của VPS — bỏ qua kiểm tra DNS"
else
  echo "  public IP của VPS: ${PUBLIC_IP}"
  for h in "${HOSTS[@]}"; do
    fqdn="${h}.${DOMAIN}"
    ips="$(getent ahosts "$fqdn" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ' | sed 's/[[:space:]]*$//')"
    if [[ -z "${ips// /}" ]]; then
      bad "${fqdn} không phân giải được (chưa có bản ghi A?)"
    elif [[ " ${ips} " == *" ${PUBLIC_IP} "* ]]; then
      if [[ "$(echo "${ips}" | wc -w)" -gt 1 ]]; then
        warn "${fqdn} -> ${ips} (có IP lạ lẫn vào — kiểm tra cache/parking)"
      else
        ok "${fqdn} -> ${ips}"
      fi
    else
      bad "${fqdn} -> ${ips} NHƯNG VPS là ${PUBLIC_IP}"
    fi
  done
fi

title "4. Cổng 80/443 trên chính VPS"
# `ss -lntp` chỉ in tên tiến trình khi chạy bằng root. User thường (azureuser) sẽ
# thấy cột process TRỐNG ⇒ script tưởng "tiến trình khác" chiếm 80/443 dù Caddy
# đang giữ. Vì vậy: dùng `sudo -n` nếu có, và nếu vẫn không đọc được tên tiến
# trình thì hỏi systemd thay vì báo FAIL oan.
ss_bin=(ss -lntp)
if [[ "$(id -u)" -ne 0 ]] && sudo -n true 2>/dev/null; then
  ss_bin=(sudo -n ss -lntp)
fi
for p in 80 443; do
  line="$("${ss_bin[@]}" 2>/dev/null | grep -E "[:.]${p}[[:space:]]" | head -1 || true)"
  if [[ -z "$line" ]]; then
    ok "port ${p} trống (Caddy sẽ nhận)"
  elif echo "$line" | grep -q 'caddy'; then
    ok "port ${p} do Caddy giữ (đúng)"
  elif ! echo "$line" | grep -q 'users:'; then
    # Không đọc được tên tiến trình (thiếu quyền) — kiểm tra bằng systemd.
    if systemctl is-active --quiet caddy 2>/dev/null; then
      ok "port ${p} đang bận, không đọc được tên tiến trình (thiếu quyền) nhưng caddy đang active"
    else
      bad "port ${p} bị tiến trình KHÁC chiếm: ${line} (không xem được tên — chạy lại bằng sudo để rõ)"
    fi
  else
    bad "port ${p} bị tiến trình KHÁC chiếm: ${line}"
  fi
done
echo "  Nhắc: Azure NSG phải mở inbound 22 / 80 / 443 (Portal → VM → Networking)."
echo "  Kiểm tra từ MÁY CỦA BẠN (không phải trên VPS):"
echo "    Test-NetConnection ${PUBLIC_IP:-<ip-vps>} -Port 80"

title "5. Tài nguyên"
avail_gb="$(df --output=avail -BG / | tail -1 | tr -dc '0-9')"
if [[ "${avail_gb:-0}" -ge 10 ]]; then
  ok "đĩa trống ${avail_gb} GB"
else
  warn "đĩa trống ${avail_gb} GB (< 10 GB)"
fi
if swapon --show 2>/dev/null | grep -q '/swapfile'; then
  ok "swap đã bật"
else
  warn "chưa có swap — nên chạy deploy/vps/setup.sh"
fi
free -h | sed 's/^/  /'

title "6. Compose merge (không khởi động gì)"
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)
if "${COMPOSE[@]}" config --quiet 2>/dev/null; then
  ok "docker-compose.yml + docker-compose.prod.yml merge hợp lệ"
  if "${COMPOSE[@]}" config --format json 2>/dev/null | grep -q '"host_ip": "0\.0\.0\.0"'; then
    bad "vẫn còn port publish ra 0.0.0.0 — kiểm tra !override / !reset trong overlay"
  else
    ok "không còn port nào publish ra 0.0.0.0"
  fi
else
  bad "compose config lỗi — chạy tay: docker compose -f docker-compose.yml -f docker-compose.prod.yml config"
fi

printf '\n\033[1m== TỔNG KẾT: %d lỗi, %d cảnh báo\033[0m\n' "${FAIL}" "${WARN}"
if [[ ${FAIL} -gt 0 ]]; then
  # Chỉ in gợi ý DNS khi có lỗi phát sinh trong mục 3 (tránh gợi ý sai hướng
  # khi lỗi thật ra là .env / thiếu tool).
  if [[ ${FAIL} -gt ${FAIL_BEFORE_DNS:-0} ]]; then
    cat <<EOF

GỢI Ý SỬA DNS (lỗi hay gặp nhất)
  • Zone ${DOMAIN} đang chạy trên ClouDNS (ns1–ns4.dns.host) — sửa bản ghi
    ở ĐÚNG panel đó, không phải "Advanced DNS" của một registrar khác.
  • Xoá mọi bản ghi A / wildcard cũ (parking) đang trỏ IP khác.
  • Để TTL 60 cho đổi nhanh; đợi 1–2 phút rồi chạy lại script.
  • Kiểm tra từ máy khác:  Resolve-DnsName app.${DOMAIN} -Server 8.8.8.8
EOF
  fi
  echo ""
  echo "=> Sửa hết [FAIL] rồi chạy lại. KHÔNG chạy deploy.sh khi còn lỗi."
  exit 1
fi
echo "Sẵn sàng: bash deploy/vps/deploy.sh"
