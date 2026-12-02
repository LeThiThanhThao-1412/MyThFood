#!/usr/bin/env bash
# =============================================================================
# MyThFood — chuẩn bị VPS (Ubuntu 24.04 LTS, Azure Standard_B2as_v2, 8 GB RAM)
#
#   sudo bash deploy/vps/setup.sh
#
# Cài: Docker CE + compose plugin, Node 20, pnpm 9, pm2, Caddy 2, swap 4 GB.
# Idempotent: chạy lại nhiều lần không tạo swap trùng, không cài trùng gói.
#
# Vì sao 4 GB swap khi RAM đã 8 GB: 20 container ≈ 5,5 GB + 4 app Next ≈ 0,9 GB
# + OS ≈ 0,5 GB ⇒ lúc `next build` (thêm 1–2 GB cho mỗi instance) rất dễ chạm
# trần. Kernel chỉ OOM-kill khi cả RAM và swap đều cạn, nên swap là "van an
# toàn" giữ Postgres/Kafka không bị giết giữa lúc build.
#
# GHI CHÚ VỀ ufw: script cài ufw nhưng KHÔNG bật. Tường lửa thật của Azure là
# Network Security Group (NSG) — mở 22/80/443 ở đó. Ngoài ra Docker publish
# port đi thẳng qua iptables, BỎ QUA ufw, nên bật ufw tạo cảm giác an toàn giả
# và có nguy cơ tự khoá SSH. Lớp bảo vệ thật là docker-compose.prod.yml (mọi
# port gắn 127.0.0.1).
# =============================================================================
set -euo pipefail

log()  { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m!! %s\033[0m\n' "$*"; }

if [[ ${EUID} -ne 0 ]]; then
  echo "Phải chạy bằng root:  sudo bash deploy/vps/setup.sh" >&2
  exit 1
fi

TARGET_USER="${SUDO_USER:-${TARGET_USER:-azureuser}}"
SWAP_SIZE_GB="${SWAP_SIZE_GB:-4}"
export DEBIAN_FRONTEND=noninteractive

log "0/8 Thông tin máy"
echo "  user=${TARGET_USER}  swap=${SWAP_SIZE_GB}G  $(. /etc/os-release && echo "${PRETTY_NAME}")"
echo "  kernel=$(uname -r)  arch=$(uname -m)"
if [[ "$(uname -m)" != "x86_64" ]]; then
  warn "Image backend build cho linux/amd64 — máy này là $(uname -m). Sẽ KHÔNG pull được image."
fi

log "1/8 Cập nhật apt + gói cơ bản"
apt-get update -y
apt-get install -y --no-install-recommends \
  ca-certificates curl gnupg git rsync unzip jq htop tmux ufw \
  apt-transport-https debian-keyring debian-archive-keyring

log "2/8 Timezone Asia/Ho_Chi_Minh"
timedatectl set-timezone Asia/Ho_Chi_Minh || warn "Không đổi được timezone (bỏ qua)"

log "3/8 Swap ${SWAP_SIZE_GB} GB"
if swapon --show | grep -q '/swapfile'; then
  warn "Đã có /swapfile đang bật -> bỏ qua bước tạo"
else
  if ! fallocate -l "${SWAP_SIZE_GB}G" /swapfile 2>/dev/null; then
    warn "fallocate không dùng được (filesystem không hỗ trợ) -> dùng dd"
    dd if=/dev/zero of=/swapfile bs=1M count=$((SWAP_SIZE_GB * 1024)) status=progress
  fi
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# swappiness thấp: ưu tiên RAM, chỉ swap khi build/thắt lưng.
# overcommit_memory=1: Redis fork/COW cần, tránh cảnh báo "overcommit_memory is 0".
cat > /etc/sysctl.d/99-mythfood.conf <<'EOF'
vm.swappiness=10
vm.vfs_cache_pressure=50
vm.overcommit_memory=1
net.core.somaxconn=1024
EOF
sysctl --system >/dev/null
free -h
swapon --show

log "4/8 Docker CE + compose plugin"
if command -v docker >/dev/null 2>&1; then
  warn "Docker đã có ($(docker --version)) -> bỏ qua"
else
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker
usermod -aG docker "${TARGET_USER}" || warn "Không thêm được ${TARGET_USER} vào group docker"
docker --version
docker compose version
# Cần >= 2.24 cho tag `!override` / `!reset` của docker-compose.prod.yml
# (`--short` có bản in kèm tiền tố "v" nên phải cắt trước khi so sánh)
ver="$(docker compose version --short 2>/dev/null | sed 's/^v//')"
if ! awk -v v="$ver" 'BEGIN { if (split(v, a, ".") < 2) exit 1; exit !(a[1] > 2 || (a[1] == 2 && a[2] >= 24)) }'; then
  warn "Compose ${ver:-?} < 2.24: overlay production sẽ lỗi tag !override. Cập nhật compose plugin."
fi

log "5/8 Node.js 20 + pnpm 9 + pm2"
if command -v node >/dev/null 2>&1 && [[ "$(node -v | cut -c2- | cut -d. -f1)" -ge 20 ]]; then
  warn "Node $(node -v) đã có -> bỏ qua"
else
  curl -fsSL https://deb.nodesource.com/setup_20.x -o /tmp/nodesource_setup.sh
  bash /tmp/nodesource_setup.sh
  apt-get install -y nodejs
fi
npm install -g pnpm@9 pm2
node -v; pnpm -v; pm2 -v

log "6/8 Caddy 2 (TLS tự động)"
if command -v caddy >/dev/null 2>&1; then
  warn "Caddy đã có ($(caddy version)) -> bỏ qua"
else
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi
caddy version

log "7/8 Kiểm tra tài nguyên"
df -h / | tail -1
if [[ "$(df --output=avail -BG / | tail -1 | tr -dc '0-9')" -lt 10 ]]; then
  warn "Còn < 10 GB đĩa — 20 image + node_modules có thể không đủ."
fi

log "8/8 Xong"
cat <<EOF
Bước tiếp theo (đăng nhập lại để group docker có hiệu lực):
  exit && ssh ${TARGET_USER}@<ip>

  cd ~/mythfood
  cp .env.example .env && nano .env        # xem docs/DEPLOY-AZURE.md mục 3
  bash deploy/vps/preflight.sh             # DNS 8 host + .env + compose
  bash deploy/vps/deploy.sh                # pull image, up, build 4 PWA, pm2, Caddy
  bash deploy/vps/verify.sh                # 8 host HTTPS + health + PWA file
EOF
