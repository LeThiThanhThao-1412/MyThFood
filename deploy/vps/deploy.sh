#!/usr/bin/env bash
# =============================================================================
# MyThFood — deploy / cập nhật trên VPS (chạy SAU khi preflight.sh đã xanh)
#
#   bash deploy/vps/deploy.sh                 # backend + 4 PWA + Caddy + verify
#   bash deploy/vps/deploy.sh --backend-only  # chỉ pull/up lại container
#   bash deploy/vps/deploy.sh --frontend-only # chỉ build lại 4 PWA + pm2 reload
#   bash deploy/vps/deploy.sh --no-caddy      # không đụng tới Caddy
#
# Nguyên tắc:
#   • `pull` rồi `up -d --no-build`: image do GitHub Actions build sẵn (amd64).
#     Không bao giờ build 15 image trên VPS 2 vCPU.
#   • `--remove-orphans`: dọn container của service đã xoá/đổi tên.
#   • Luôn `mkdir -p logs` trước khi pm2 start: ecosystem.config.js ghi log ra
#     ../../logs/ nhưng thư mục này gitignore (chỉ còn .gitkeep).
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || { echo "Không vào được thư mục repo: ${ROOT}" >&2; exit 1; }

COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)
DOMAIN="${MF_DOMAIN:-mythfood.tech}"

SKIP_BACKEND=0
SKIP_FRONTEND=0
SKIP_CADDY=0

for arg in "$@"; do
  case "$arg" in
    --backend-only)  SKIP_FRONTEND=1; SKIP_CADDY=1 ;;
    --frontend-only) SKIP_BACKEND=1 ;;
    --no-caddy)      SKIP_CADDY=1 ;;
    -h|--help)       sed -n '2,18p' "$0"; exit 0 ;;
    *) echo "Tham số lạ: $arg (xem --help)" >&2; exit 2 ;;
  esac
done

log()  { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m!! %s\033[0m\n' "$*"; }

# ---------------------------------------------------------------------------
if [[ ${SKIP_BACKEND} -eq 0 ]]; then
  log "1/4 Backend — pull image GHCR (amd64)"
  "${COMPOSE[@]}" pull

  log "2/4 Backend — up -d --no-build"
  "${COMPOSE[@]}" up -d --no-build --remove-orphans

  log "    chờ Kong nhận kết nối trên 127.0.0.1:8000 ..."
  ready=0
  for _ in $(seq 1 60); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:8000/ || true)"
    if [[ -n "$code" && "$code" != "000" ]]; then ready=1; break; fi
    sleep 3
  done
  if [[ $ready -eq 1 ]]; then
    echo "    Kong trả HTTP ${code} (bất kỳ mã < 500 là gateway đã sống)"
  else
    warn "Kong chưa trả lời sau 180 s — xem: ${COMPOSE[*]} logs gateway --tail 100"
  fi
  "${COMPOSE[@]}" ps
else
  log "1-2/4 Bỏ qua backend (--frontend-only)"
fi

# ---------------------------------------------------------------------------
mkdir -p logs

if [[ ${SKIP_FRONTEND} -eq 0 ]]; then
  log "3/4 Frontend — cài dependency + build 4 PWA (URL nhúng lúc build)"

  # Next.js ưu tiên .env.local HƠN .env.production → rác dev còn sót sẽ làm
  # bundle trỏ về http://localhost:8000. Đổi tên (không xoá) để khôi phục được.
  for app in consumer-app merchant-app driver-app admin-portal; do
    if [[ -f "apps/${app}/.env.local" ]]; then
      bak="apps/${app}/.env.local.bak-$(date +%Y%m%d-%H%M%S)"
      mv "apps/${app}/.env.local" "$bak"
      warn "apps/${app}/.env.local đè .env.production → đã đổi tên: ${bak}"
    fi
  done

  pnpm install --frozen-lockfile
  pnpm build:frontends

  for app in consumer-app merchant-app driver-app admin-portal; do
    if [[ -f "apps/${app}/public/sw.js" ]]; then
      echo "    ${app}: sw.js OK"
    else
      warn "${app}: KHÔNG thấy public/sw.js — PWA sẽ không cài được"
    fi
  done

  log "    pm2 startOrReload"
  pm2 startOrReload ecosystem.config.js --update-env
  pm2 save
  pm2 status
else
  log "3/4 Bỏ qua frontend (--backend-only)"
fi

# ---------------------------------------------------------------------------
if [[ ${SKIP_CADDY} -eq 0 ]]; then
  log "4/4 Caddy — cài Caddyfile + reload (TLS tự động)"
  if ! command -v caddy >/dev/null 2>&1; then
    warn "Chưa có caddy — chạy: sudo bash deploy/vps/setup.sh"
  else
    SUDO=""
    [[ ${EUID} -ne 0 ]] && SUDO="sudo"
    ${SUDO} install -m 0644 deploy/Caddyfile /etc/caddy/Caddyfile
    ${SUDO} caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
    ${SUDO} systemctl enable caddy >/dev/null 2>&1 || true
    ${SUDO} systemctl reload caddy || ${SUDO} systemctl restart caddy
    sleep 3
    if ${SUDO} systemctl is-active --quiet caddy; then
      echo "    caddy: active"
    else
      warn "caddy không chạy — xem: sudo journalctl -u caddy -n 80 --no-pager"
    fi
  fi
else
  log "4/4 Bỏ qua Caddy (--no-caddy)"
fi

log "Xong — chạy kiểm chứng: bash deploy/vps/verify.sh"
echo "Nhớ một lần duy nhất:  pm2 startup   (rồi chạy đúng lệnh sudo nó in ra)"
echo "Domain đang cấu hình: ${DOMAIN}"
