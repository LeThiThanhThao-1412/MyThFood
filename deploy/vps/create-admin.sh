#!/usr/bin/env bash
# =============================================================================
# MyThFood — tạo / cấp quyền tài khoản ADMIN trên VPS (deploy.sh KHÔNG làm việc này)
#
#   bash deploy/vps/create-admin.sh --phone +84911223344
#   ADMIN_PASSWORD='MatKhauDuManh123' bash deploy/vps/create-admin.sh --phone +84911223344
#   bash deploy/vps/create-admin.sh --phone +84911223344 --promote-only   # tài khoản đã có
#   bash deploy/vps/create-admin.sh --help
#
# Vì sao phải có script riêng:
#   • docker/init-db/*.sql chỉ tạo schema — KHÔNG seed user nào (DB mới = 0 tài khoản).
#   • identity-service lọc bỏ ADMIN khi self-register (ALLOWED_SELF_REGISTER_ROLES
#     trong auth.service.ts) ⇒ không thể tự đăng ký ADMIN qua API.
#   ⇒ (1) đăng ký 1 tài khoản thường qua Kong, (2) UPDATE cột roles trong DB.
#     Idempotent: chạy lại chỉ đảm bảo roles có ADMIN, không tạo trùng.
# =============================================================================
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT" || { echo "Không vào được thư mục repo: ${ROOT}" >&2; exit 1; }

COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)
DOMAIN="${MF_DOMAIN:-mythfood.tech}"
# Kong trên chính VPS (docker-compose.prod.yml: "127.0.0.1:8000:8000" ← Caddy).
# Không cần Internet, không phụ thuộc TLS: gọi thẳng 127.0.0.1:8000.
API="${MF_API:-http://127.0.0.1:8000}"
DB_NAME="${MF_IDENTITY_DB:-mythfood_identity}"

PHONE="${ADMIN_PHONE:-}"
PASSWORD="${ADMIN_PASSWORD:-}"
FULL_NAME="${ADMIN_NAME:-Admin MyThFood}"
EMAIL="${ADMIN_EMAIL:-admin@${DOMAIN}}"
PROMOTE_ONLY=0

usage() { sed -n '2,16p' "$0"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --phone)        PHONE="${2:-}"; shift 2 ;;
    --password)     PASSWORD="${2:-}"; shift 2 ;;
    --name)         FULL_NAME="${2:-}"; shift 2 ;;
    --email)        EMAIL="${2:-}"; shift 2 ;;
    --api)          API="${2:-}"; shift 2 ;;
    --promote-only) PROMOTE_ONLY=1; shift ;;
    -h|--help)      usage; exit 0 ;;
    *) echo "Tham số lạ: $1 (xem --help)" >&2; exit 2 ;;
  esac
done

ok()    { printf '  \033[32m[OK]\033[0m   %s\n' "$*"; }
bad()   { printf '  \033[31m[FAIL]\033[0m %s\n' "$*"; }
warn()  { printf '  \033[33m[WARN]\033[0m %s\n' "$*"; }
title() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }

# Thoát ký tự cho JSON (mật khẩu có thể chứa " hoặc \).
json_esc() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

title "0. Kiểm tra tham số"
if [[ -z "$PHONE" ]]; then
  bad "thiếu số điện thoại — dùng --phone +84911223344 (hoặc ADMIN_PHONE=...)"
  usage
  exit 2
fi
PHONE="$(printf '%s' "$PHONE" | tr -d ' ')"
if [[ ! "$PHONE" =~ ^\+?[0-9]{9,15}$ ]]; then
  bad "số điện thoại không hợp lệ: ${PHONE} (ví dụ +84911223344 hoặc 0911223344)"
  exit 2
fi
if [[ $PROMOTE_ONLY -eq 0 && -z "$PASSWORD" ]]; then
  if [[ -t 0 ]]; then
    read -rsp "  Mật khẩu cho ${PHONE}: " PASSWORD; echo
  else
    bad "thiếu mật khẩu — dùng --password '...' (không hỏi được khi không có TTY, ví dụ qua ssh -c)"
    exit 2
  fi
fi
if [[ -n "$PASSWORD" && ${#PASSWORD} -lt 6 ]]; then
  bad "mật khẩu phải >= 6 ký tự (admin-portal đặt minLength=6)"
  exit 2
fi
if [[ -n "$PASSWORD" && ${#PASSWORD} -lt 12 ]]; then
  warn "mật khẩu chỉ ${#PASSWORD} ký tự — VPS mở Internet, nên dùng >= 12 ký tự"
fi
ok "phone=${PHONE} · name=${FULL_NAME} · email=${EMAIL}"

title "1. Stack phải đang chạy"
# Đừng dùng `... | grep -q .`: grep thoát ngay sau dòng đầu ⇒ docker bị SIGPIPE
# ⇒ với `set -o pipefail` cả pipeline trả 141 và script tưởng "không có container
# nào" dù 20 container vẫn đang chạy (đúng lỗi gặp trên VPS). `wc -l` đọc hết pipe.
running="$("${COMPOSE[@]}" ps --status running --quiet 2>/dev/null | wc -l)"
running="${running//[^0-9]/}"
if [[ "${running:-0}" -gt 0 ]]; then
  ok "docker compose có ${running} container đang chạy"
else
  bad "không thấy container nào — chạy 'bash deploy/vps/deploy.sh' trước"
  exit 1
fi

# Lấy user/password Postgres từ .env (env-to-vps.ps1 đã ghi sẵn).
DB_USER="$(sed -n 's/^DB_USER=//p' .env 2>/dev/null | head -1 | tr -d '\r"'"'")"
DB_PASS="$(sed -n 's/^DB_PASSWORD=//p' .env 2>/dev/null | head -1 | tr -d '\r"'"'")"
DB_USER="${DB_USER:-mythfood}"
if [[ -z "$DB_PASS" ]]; then
  warn "không đọc được DB_PASSWORD từ .env — dựa vào 'trust' của socket nội bộ container"
fi

if [[ $PROMOTE_ONLY -eq 1 ]]; then
  title "2. Bỏ qua đăng ký (--promote-only)"
  warn "chỉ cấp quyền ADMIN cho tài khoản đã tồn tại: ${PHONE}"
else
  title "2. Đăng ký tài khoản qua Kong (${API})"
  body_file="$(mktemp)"
  reg_body="$(printf '{"phoneNumber":"%s","fullName":"%s","password":"%s","email":"%s","roles":["CONSUMER"]}' \
    "$(json_esc "$PHONE")" "$(json_esc "$FULL_NAME")" "$(json_esc "$PASSWORD")" "$(json_esc "$EMAIL")")"
  reg_code="$(curl -s -o "$body_file" -w '%{http_code}' --max-time 20 \
      -X POST "${API}/api/v1/auth/register" \
      -H 'Content-Type: application/json' --data "$reg_body" 2>/dev/null || echo 000)"
  reg_code="${reg_code//[^0-9]/}"
  # identity-service trả 401 (không phải 409) khi SĐT đã tồn tại — nhận diện
  # bằng nội dung body thay vì chỉ mã HTTP.
  if [[ "$reg_code" == "200" || "$reg_code" == "201" ]]; then
    ok "đã tạo tài khoản ${PHONE} (roles gửi CONSUMER — server lọc bỏ ADMIN, phần cấp quyền ở bước 3)"
  elif grep -qi 'already exists' "$body_file" 2>/dev/null || [[ "$reg_code" == "409" ]]; then
    warn "tài khoản đã tồn tại — bỏ qua đăng ký, chỉ cấp quyền ADMIN"
  elif [[ "$reg_code" == "000" ]]; then
    bad "không gọi được ${API}/api/v1/auth/register (Kong chưa chạy? xem: sudo ss -lnt | grep 8000)"
    head -c 300 "$body_file" 2>/dev/null; echo
    rm -f "$body_file"
    exit 1
  else
    bad "đăng ký thất bại (HTTP ${reg_code}): $(head -c 300 "$body_file" 2>/dev/null)"
    rm -f "$body_file"
    exit 1
  fi
  rm -f "$body_file"
fi

title "3. Cấp quyền ADMIN trong DB (${DB_NAME} → bảng users.roles)"
# roles là cột text dạng "CONSUMER,MERCHANT_OWNER": thêm ADMIN vào tập hợp
# (giữ nguyên quyền cũ, không ghi đè như scripts/create-accounts.ps1 bản dev).
SQL="UPDATE users
   SET roles = array_to_string(ARRAY(
         SELECT DISTINCT r
           FROM unnest(string_to_array(coalesce(nullif(btrim(roles), ''), 'CONSUMER'), ',')
                       || ARRAY['ADMIN']) AS r
          WHERE btrim(r) <> ''
       ), ','),
       updated_at = now()
 WHERE phone_number = '${PHONE}'
   AND deleted_at IS NULL
 RETURNING roles;"

psql_args=(-T)
[[ -n "$DB_PASS" ]] && psql_args+=(-e "PGPASSWORD=${DB_PASS}")

roles_out="$("${COMPOSE[@]}" exec "${psql_args[@]}" postgres \
  psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -tAc "$SQL" 2>&1)"
psql_rc=$?

if [[ $psql_rc -ne 0 ]]; then
  bad "psql lỗi (exit ${psql_rc}):"
  printf '%s\n' "$roles_out" | sed -n '1,10p' | sed 's/^/        /'
  echo "  Gợi ý: kiểm tra container/DB — docker compose -f docker-compose.yml -f docker-compose.prod.yml ps"
  exit 1
fi

roles_now="$(printf '%s' "$roles_out" | tr -d '\r' \
  | grep -viE '^(UPDATE|INSERT|DELETE)( [0-9]+)?$' \
  | grep -v '^[[:space:]]*$' | tail -1 | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
if [[ -z "$roles_now" ]]; then
  bad "không UPDATE được dòng nào — tài khoản ${PHONE} chưa có trong DB (hoặc đã bị xoá mềm)"
  echo "        Đăng ký tài khoản đó trước (app consumer/admin) rồi chạy lại với --promote-only"
  exit 1
fi
if [[ "$roles_now" != *ADMIN* ]]; then
  bad "roles sau UPDATE = ${roles_now} (vẫn chưa có ADMIN?)"
  exit 1
fi
ok "roles = ${roles_now}"

title "4. Đăng nhập thử — token phải chứa ADMIN"
if [[ -z "$PASSWORD" ]]; then
  warn "không có mật khẩu (--promote-only) nên bỏ qua: mở https://admin.${DOMAIN} và đăng nhập"
else
  login_body="$(printf '{"phoneNumber":"%s","password":"%s"}' \
    "$(json_esc "$PHONE")" "$(json_esc "$PASSWORD")")"
  login_out="$(curl -s --max-time 20 -X POST "${API}/api/v1/auth/login" \
    -H 'Content-Type: application/json' --data "$login_body" 2>/dev/null || true)"
  if printf '%s' "$login_out" | grep -q '"ADMIN"'; then
    ok "login OK — roles trong token có ADMIN"
  else
    bad "login chưa thấy ADMIN: $(printf '%s' "$login_out" | head -c 300)"
    echo "        Nếu là 403: tài khoản đang bị khoá/chưa ACTIVE — xem cột status trong bảng users"
    exit 1
  fi
fi

printf '\n\033[1m== XONG ==========================================================================\033[0m\n'
echo "  Đăng nhập: https://admin.${DOMAIN}"
echo "    SĐT     : ${PHONE}"
[[ -n "$PASSWORD" ]] && echo "    Mật khẩu: (đúng mật khẩu bạn vừa đặt)"
echo "  Lưu ý:"
echo "    • Token cũ (lấy trước khi cấp quyền) KHÔNG có ADMIN → phải đăng xuất/đăng nhập lại."
echo "    • Đổi mật khẩu: POST ${API}/api/v1/auth/change-password (cần Bearer token)."
echo "    • Xem lại: bash deploy/vps/create-admin.sh --phone ${PHONE} --promote-only"
exit 0

