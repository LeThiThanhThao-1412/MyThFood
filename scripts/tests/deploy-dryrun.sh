#!/usr/bin/env bash
# =============================================================================
# MyThFood — test "khô" cho bộ script deploy/vps (không cần VPS, không cần mạng)
#
#   docker run --rm \
#     -v "$PWD:/repo:ro" -v "$PWD/scripts/tests:/t" \
#     ubuntu:24.04 bash /t/deploy-dryrun.sh
#
# Vì sao có file này: preflight.sh / deploy.sh / verify.sh chỉ chạy được trên
# Linux + Docker thật, nên lỗi runtime (biến chưa đặt, `set -u`, quoting, cờ
# `--help` in sai dòng...) rất dễ lọt cho tới lúc đứng trước hội đồng. Ở đây ta
# chạy CHÍNH 3 script đó trên Ubuntu thật với các lệnh ngoài (docker, curl,
# getent, ss, pm2, caddy...) được thay bằng stub → kiểm tra logic + thông điệp
# mà không cần hạ tầng.
#
# Mỗi ca kiểm tra: exit code mong đợi (+ chuỗi phải có / phải KHÔNG có).
# Exit 1 = có ca sai.
# =============================================================================
set -uo pipefail

REPO_DIR="${REPO_DIR:-/repo}"
WORK=/tmp/w
STUB=/tmp/stub
PASS=0
FAILED=0

rm -rf "$STUB"; mkdir -p "$STUB"

cat > "$STUB/docker" <<'EOF'
#!/bin/bash
case "$*" in
  *"compose version --short"*) echo 2.29.7 ;;
  *"compose version"*) echo "Docker Compose version v2.29.7" ;;
  *"config --format json"*) echo '{"services":{"redis":{"ports":[{"host_ip":"127.0.0.1","published":"6379"}]}}}' ;;
  *"config --quiet"*) exit 0 ;;
  *"ps --status running --quiet"*) for i in $(seq 1 "${DRY_N:-20}"); do echo "cid$i"; done ;;
  *" exec "*"psql"*) printf '%s\n' "${DRY_ROLES-CONSUMER,ADMIN}" ;;
  *) exit 0 ;;
esac
EOF

cat > "$STUB/getent" <<'EOF'
#!/bin/bash
t="${@: -1}"
case "${DRY_DNS:-good}" in
  good)  echo "${DRY_IP:-20.2.88.231} STREAM $t" ;;
  extra) printf '%s STREAM %s\n76.76.21.21 STREAM %s\n' "${DRY_IP:-20.2.88.231}" "$t" "$t" ;;
  bad)   echo "76.76.21.21 STREAM $t" ;;
  *)     exit 2 ;;
esac
EOF

cat > "$STUB/curl" <<'EOF'
#!/bin/bash
# Stub curl: hiểu -o FILE và -w '%{http_code}' để chạy được cả code_of() (chỉ
# cần mã HTTP, có -o /dev/null) lẫn các script đọc body (create-admin.sh).
args=("$@")
out=/dev/stdout
fmt=""
url=""
for ((i = 0; i < ${#args[@]}; i++)); do
  case "${args[i]}" in
    -o) out="${args[i+1]}" ;;
    -w) fmt="${args[i+1]}" ;;
    http*) [[ -z "$url" ]] && url="${args[i]}" ;;
  esac
done
[[ -n "$url" ]] || url="${args[-1]}"
case "$url" in
  *ipify*|*ifconfig.me*|*icanhazip*) echo "20.2.88.231"; exit 0 ;;
esac
code="${DRY_CODE:-200}"
body=""
case "$url" in
  *socket.io*) body='0{"sid":"x","upgrades":[],"pingInterval":25000,"pingTimeout":20000}' ;;
  *auth/register*) code="${DRY_REG_CODE:-$code}"; body="${DRY_REG_BODY:-${DRY_BODY:-}}" ;;
  *auth/login*) code="${DRY_LOGIN_CODE:-$code}"; body="${DRY_BODY:-}" ;;
esac
[[ "$out" == /dev/stdout ]] || printf '%s' "$body" > "$out"
if [[ "$fmt" == *http_code* ]]; then
  if [[ "$out" == /dev/stdout ]]; then printf '%s\n%s' "$body" "$code"; else printf '%s' "$code"; fi
elif [[ "$out" == /dev/stdout ]]; then
  printf '%s' "$body"
fi
EOF

cat > "$STUB/ss" <<'EOF'
#!/bin/bash
# DRY_SS = một dòng giả lập `ss -lntp` (dùng cho ca kiểm tra cổng 80/443)
[[ -n "${DRY_SS:-}" ]] && printf '%s\n' "$DRY_SS"
exit 0
EOF
printf '#!/bin/bash\nprintf "               total        used        free\\nMem:           3.8Gi       1.0Gi       2.8Gi\\n"\n' > "$STUB/free"
printf '#!/bin/bash\n[[ "${DRY_SWAP:-1}" == "1" ]] && echo "/swapfile file 4G 0B -2"\nexit 0\n' > "$STUB/swapon"
for c in pnpm pm2 caddy node git npm npx systemctl install; do
  printf '#!/bin/bash\nexit 0\n' > "$STUB/$c"
done
chmod +x "$STUB"/*
export PATH="$STUB:$PATH"

# --- khung test -------------------------------------------------------------
chk() { # chk "<mo ta>" <exit mong doi> "<chuoi phai co>" "<chuoi KHONG duoc co>" -- <lenh...>
  local desc="$1" want="$2" has="${3:-}" absent="${4:-}"
  shift 4
  [[ "${1:-}" == "--" ]] && shift
  "$@" > /tmp/case.out 2>&1
  local got=$? ok=1
  [[ "$got" == "$want" ]] && ok=0
  if [[ -n "$has" ]] && ! grep -qF -- "$has" /tmp/case.out; then ok=1; fi
  if [[ -n "$absent" ]] && grep -qF -- "$absent" /tmp/case.out; then ok=1; fi
  if [[ $ok -eq 0 ]]; then
    printf '  \033[32m[PASS]\033[0m %s\n' "$desc"
    PASS=$((PASS + 1))
  else
    printf '  \033[31m[FAIL]\033[0m %s (exit=%s, mong doi exit=%s%s%s)\n' \
      "$desc" "$got" "$want" "${has:+, phai co: $has}" "${absent:+, khong duoc co: $absent}"
    sed -n '1,15p' /tmp/case.out | sed 's/^/        /'
    FAILED=$((FAILED + 1))
  fi
}

mk_env() {
  cat > .env <<'ENVF'
DB_USER=mythfood
DB_PASSWORD=Str0ngPassw0rd
REDIS_PASSWORD=Str0ngPassw0rd
SERVICE_API_KEY=svc123key
CORS_ORIGIN=https://app.mythfood.tech,https://merchant.mythfood.tech,https://driver.mythfood.tech,https://admin.mythfood.tech
UPLOAD_BASE_URL=https://api.mythfood.tech
STORAGE_DRIVER=s3
AWS_ACCESS_KEY_ID=AKIAFAKE
AWS_SECRET_ACCESS_KEY=fakesecret
AWS_BUCKET_NAME=mythfood-uploads
ENVF
  # 15 biến JWT_SECRET_* dùng CÙNG một khoá (identity KÝ = 14 service VERIFY).
  # Không có khối này thì preflight báo "chỉ có 0/15 biến JWT_SECRET_*".
  local s
  for s in IDENTITY CONSUMER MERCHANT ORDER INVENTORY PAYMENT DRIVER DISPATCH \
    WALLET UPLOAD REVIEW PROMOTION NOTIFICATION RESOLUTION CHAT; do
    echo "JWT_SECRET_$s=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" >> .env
  done
  echo "JWT_REFRESH_SECRET_IDENTITY=fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210" >> .env
}

# --- copy repo (bo node_modules/.git/.next cho nhanh) -----------------------
rm -rf "$WORK"; mkdir -p "$WORK"
tar -C "$REPO_DIR" --exclude=./node_modules --exclude=*/node_modules --exclude=./.git \
    --exclude=./.next --exclude=*/.next --exclude=*/dist --exclude=*/coverage \
    --exclude=./.deploy-env \
    -cf - . 2>/dev/null | tar -C "$WORK" -xf - || { echo "Khong copy duoc repo"; exit 1; }
cd "$WORK" || exit 1
# Mô phỏng clone sạch từ GitHub: git không còn .env.local nên bỏ bản sao trên đĩa
rm -f apps/*/.env.local
for app in consumer-app merchant-app driver-app admin-portal; do
  [[ -f "apps/${app}/.env.production" ]] || \
    printf 'NEXT_PUBLIC_API_URL=https://api.mythfood.tech\n' > "apps/${app}/.env.production"
done
mkdir -p /etc/caddy

echo "== preflight.sh =="
mk_env
chk "clone sach + .env du -> 0 loi" 0 "Sẵn sàng: bash deploy/vps/deploy.sh" "" -- \
    bash deploy/vps/preflight.sh

# Ca nay sinh ra tu scripts/env-to-vps.ps1: bê .env dev len VPS thi neu bien
# bat buoc bi trong, preflight PHAI chan lai (neu khong, container chet luc up).
mk_env
sed -i 's/^DB_PASSWORD=.*/DB_PASSWORD=/' .env
chk ".env: DB_PASSWORD trong -> FAIL" 1 ".env: DB_PASSWORD chưa được đặt" "" -- \
    bash deploy/vps/preflight.sh

mk_env
sed -i '/^AWS_ACCESS_KEY_ID=/d' .env
chk "s3 thieu AWS_ACCESS_KEY_ID -> FAIL" 1 "thiếu AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_BUCKET_NAME" "" -- \
    bash deploy/vps/preflight.sh

mk_env
sed -i 's/^JWT_SECRET_ORDER=.*/JWT_SECRET_ORDER=deadbeefcafe/' .env
chk "JWT_SECRET_* lech khoa -> FAIL (dang nhap OK nhung moi API 401)" 1 "giá trị KHÁC NHAU" "" -- \
    bash deploy/vps/preflight.sh

mk_env
sed -i '/^JWT_SECRET_CHAT=/d' .env
chk "thieu 1 bien JWT_SECRET_* -> FAIL" 1 "/15 biến JWT_SECRET_*" "" -- \
    bash deploy/vps/preflight.sh

mk_env
chk "port 443 bi nginx chiem -> FAIL" 1 "bị tiến trình KHÁC chiếm" "" -- \
    env DRY_SS='LISTEN 0 1024 *:443 *:* users:(("nginx",pid=1,fd=8))' bash deploy/vps/preflight.sh

# User thường (azureuser) không đọc được tên tiến trình trong `ss -lntp` -> trước
# đây script FAIL oan dù Caddy đang giữ 80/443 (đúng lỗi gặp trên VPS thật).
mk_env
chk "thieu quyen doc ten tien trinh + caddy active -> khong FAIL oan" 0 "nhưng caddy đang active" "" -- \
    env DRY_SS='LISTEN 0 1024 *:443 *:*' bash deploy/vps/preflight.sh

mk_env
chk "stack chua chay (0 container) -> FAIL" 1 "không thấy container nào" "" -- \
    env DRY_N=0 ADMIN_PASSWORD=MatKhauDuManh123 bash deploy/vps/create-admin.sh --phone +84911223344 --promote-only

mk_env
rm -f .env
printf 'NEXT_PUBLIC_API_URL=http://localhost:8000\n' > apps/consumer-app/.env.local
printf 'NEXT_PUBLIC_API_URL=http://localhost:8000\n' > apps/driver-app/.env.production
chk ".env thieu + .env.local + DNS sai -> FAIL" 1 "GỢI Ý SỬA DNS" "" -- \
    env DRY_DNS=bad DRY_SWAP=0 bash deploy/vps/preflight.sh
chk "bat duoc .env.local de .env.production" 1 "apps/consumer-app/.env.local tồn tại" "" -- \
    env DRY_DNS=bad DRY_SWAP=0 bash deploy/vps/preflight.sh
chk "bat duoc .env.production tro localhost" 1 "apps/driver-app/.env.production không trỏ tới" "" -- \
    env DRY_DNS=bad DRY_SWAP=0 bash deploy/vps/preflight.sh

rm -f apps/consumer-app/.env.local
mk_env
chk "DNS tra 2 IP -> canh bao" 1 "có IP lạ lẫn vào" "" -- \
    env DRY_DNS=extra bash deploy/vps/preflight.sh

# Ca tuy chon: neu mount san bo file do scripts/env-to-vps.ps1 sinh ra
#   -v "$PWD/.deploy-env:/deployenv:ro"
# thi kiem luon bo cau hinh do co qua duoc preflight khong (bo qua khi khong mount).
if [[ -f "${DRY_ENV_DIR:-/deployenv}/.env" ]]; then
  echo "== .env sinh boi scripts/env-to-vps.ps1 =="
  cp "${DRY_ENV_DIR:-/deployenv}/.env" .env
  for app in consumer-app merchant-app driver-app admin-portal; do
    src="${DRY_ENV_DIR:-/deployenv}/apps/${app}/.env.production"
    [[ -f "$src" ]] && cp "$src" "apps/${app}/.env.production"
  done
  chk "bo .env sinh tu may dev -> preflight xanh" 0 "Sẵn sàng: bash deploy/vps/deploy.sh" "" -- \
      bash deploy/vps/preflight.sh
  mk_env
fi

echo "== verify.sh =="
chk "he thong OK -> exit 0" 0 "Hệ thống đã sẵn sàng demo." "" -- \
    env DRY_CODE=200 DRY_N=20 bash deploy/vps/verify.sh
chk "he thong chet -> exit 1" 1 "Sửa các mục [FAIL] ở trên." "" -- \
    env DRY_CODE=000 DRY_N=3 bash deploy/vps/verify.sh

echo "== create-admin.sh =="
chk "--help chi in khoi chu thich" 0 "create-admin.sh --phone" "set -uo pipefail" -- \
    bash deploy/vps/create-admin.sh --help
chk "thieu --phone -> exit 2" 2 "thiếu số điện thoại" "" -- \
    bash deploy/vps/create-admin.sh
chk "so dien thoai sai -> exit 2" 2 "không hợp lệ" "" -- \
    bash deploy/vps/create-admin.sh --phone 12ab
chk "khong TTY + thieu mat khau -> exit 2" 2 "thiếu mật khẩu" "" -- \
    bash deploy/vps/create-admin.sh --phone +84911223344
chk "tao admin moi -> exit 0, roles co ADMIN" 0 "roles = CONSUMER,ADMIN" "" -- \
    env DRY_REG_CODE=201 DRY_ROLES=CONSUMER,ADMIN \
    DRY_BODY='{"data":{"accessToken":"t","user":{"roles":["CONSUMER","ADMIN"]}}}' \
    bash deploy/vps/create-admin.sh --phone +84911223344 --password S3cretPassw0rd
chk "da ton tai (409) -> van cap quyen" 0 "đã tồn tại" "" -- \
    env DRY_REG_CODE=409 DRY_ROLES=CONSUMER,ADMIN \
    DRY_BODY='{"data":{"user":{"roles":["CONSUMER","ADMIN"]}}}' \
    bash deploy/vps/create-admin.sh --phone +84911223344 --password S3cretPassw0rd
chk "da ton tai (401 + already exists) -> van cap quyen" 0 "đã tồn tại" "" -- \
    env DRY_REG_CODE=401 DRY_REG_BODY='{"message":"Phone number 84911223344 already exists","statusCode":401}' \
    DRY_ROLES=ADMIN,CONSUMER DRY_BODY='{"data":{"user":{"roles":["ADMIN","CONSUMER"]}}}' \
    bash deploy/vps/create-admin.sh --phone +84911223344 --password S3cretPassw0rd
    env DRY_REG_CODE=201 DRY_ROLES= \
    DRY_BODY='{"data":{"user":{"roles":["ADMIN"]}}}' \
    bash deploy/vps/create-admin.sh --phone +84911223344 --password S3cretPassw0rd
chk "login tra ve khong co ADMIN -> exit 1" 1 "chưa thấy ADMIN" "" -- \
    env DRY_REG_CODE=201 DRY_ROLES=CONSUMER,ADMIN \
    DRY_BODY='{"data":{"user":{"roles":["CONSUMER"]}}}' \
    bash deploy/vps/create-admin.sh --phone +84911223344 --password S3cretPassw0rd
chk "--promote-only bo qua dang ky" 0 "Bỏ qua đăng ký" "" -- \
    env DRY_ROLES=CONSUMER,ADMIN bash deploy/vps/create-admin.sh --phone +84911223344 --promote-only
chk "tham so la -> exit 2" 2 "Tham số lạ: --bogus" "" -- \
    bash deploy/vps/create-admin.sh --phone +84911223344 --bogus

echo "== deploy.sh =="
chk "--help chi in khoi chu thich" 0 "# MyThFood" "set -euo pipefail" -- \
    bash deploy/vps/deploy.sh --help
chk "tham so la -> exit 2" 2 "Tham số lạ: --bogus" "" -- \
    bash deploy/vps/deploy.sh --bogus
chk "deploy day du -> exit 0" 0 "caddy: active" "" -- \
    bash deploy/vps/deploy.sh
chk "--backend-only bo qua frontend" 0 "Bỏ qua frontend" "" -- \
    bash deploy/vps/deploy.sh --backend-only
printf 'OLD=1\n' > apps/merchant-app/.env.local
chk "--frontend-only bo qua backend" 0 "Bỏ qua backend" "" -- \
    bash deploy/vps/deploy.sh --frontend-only
# ca tren vua doi ten file, tao lai de kiem rieng buoc "doi ten .env.local con sot"
printf 'OLD=1\n' > apps/merchant-app/.env.local
chk "deploy tu doi ten .env.local con sot" 0 ".env.local.bak-" "" -- \
    bash deploy/vps/deploy.sh --frontend-only

printf '\n== KẾT QUẢ: %d PASS, %d FAIL ==\n' "$PASS" "$FAILED"
[[ $FAILED -eq 0 ]] || exit 1
