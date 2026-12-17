<#
.SYNOPSIS
    Bê nguyên .env đang chạy được ở máy dev lên VPS, vá đúng vài biến bắt buộc,
    sinh 4 apps/<app>/.env.production rồi đẩy qua scp/ssh.

.DESCRIPTION
    Vì sao cần script này: .env ở máy dev (85 dòng) đã có ĐỦ secret thật
    (DB_PASSWORD, REDIS_PASSWORD, 15 JWT dùng chung 1 khoá, SERVICE_API_KEY,
    Stripe, GLM/Gemini) nên không phải gõ lại key nào. Nhưng bê nguyên lên VPS
    sẽ sai ở 3 chỗ:

      * docker-compose.prod.yml mặc định STORAGE_DRIVER=s3  -> upload ảnh 500
        (vì .env dev không khai báo STORAGE_DRIVER, chỉ apps/upload-service/.env có)
      * CORS_ORIGIN / UPLOAD_BASE_URL thiếu hoặc trỏ localhost -> preflight FAIL
      * apps/*/.env.local trỏ localhost và ĐÈ .env.production khi `next build`

    Script làm (không in giá trị secret ra màn hình, chỉ in độ dài):
      1. đọc .env, chuẩn hoá CRLF -> LF
      2. vá STORAGE_*, UPLOAD_BASE_URL, CORS_ORIGIN, AI_PII_HMAC_SECRET,
         tự tắt AI_ASSISTANT_ENABLED nếu không có key LLM
      3. -RotateSecrets: sinh mới DB_PASSWORD / REDIS_PASSWORD / SERVICE_API_KEY /
         AI_PII_HMAC_SECRET (mỗi biến một giá trị) và MỘT khoá JWT dùng chung cho
         cả 15 biến JWT_SECRET_* (+ JWT_REFRESH_SECRET_IDENTITY riêng). Sinh
         riêng lẻ từng JWT_SECRET_<SERVICE> = mọi API trả 401 sau khi đăng nhập.
      4. sinh 4 apps/<app>/.env.production từ bản .example (giữ comment), mượn
         NEXT_PUBLIC_MAPTILER_KEY + NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY từ
         apps/<app>/.env.local đang chạy được
      5. scp .env + 4 file lên VPS (sao lưu .env cũ thành .env.bak-<thời điểm>),
         chmod 600, xoá apps/*/.env.local còn sót, chạy preflight.sh

.EXAMPLE
    .\scripts\env-to-vps.ps1 -Target azureuser@20.2.88.231 -DryRun

    Xem trước: sinh file ở .deploy-env\ (đã gitignore), KHÔNG kết nối SSH.

.EXAMPLE
    .\scripts\env-to-vps.ps1 -Target azureuser@20.2.88.231

    Đẩy .env (dùng lại secret của máy dev) + 4 .env.production lên, chạy preflight.

.EXAMPLE
    .\scripts\env-to-vps.ps1 -Target azureuser@20.2.88.231 -RotateSecrets -Deploy

    Sinh bộ secret mới tinh rồi deploy luôn (khuyến nghị cho bản nộp/demo).

.NOTES
    Cần OpenSSH client trên Windows: `ssh -V` phải chạy được.
    Đổi domain khác: -Domain demo.example.com (preflight.sh đọc qua MF_DOMAIN).
    Đổi image tag: -Tag latest (mặc định giữ TAG trong .env — phải có trên GHCR).
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidatePattern('^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$')]
    [string]$Target,

    # Đường dẫn repo trên VPS (đã `git clone` bằng deploy/vps/setup.sh)
    [string]$RemotePath = '~/mythfood',

    [string]$Domain = 'mythfood.tech',

    # Ghi đè TAG trong .env (mặc định giữ nguyên — phải tồn tại trên GHCR)
    [string]$Tag,

    # local = ảnh nằm trong volume upload_data; s3 = cần AWS_* trong .env
    [ValidateSet('local', 's3')]
    [string]$Storage = 'local',

    [switch]$RotateSecrets,
    [switch]$Deploy,
    [switch]$DryRun,

    # Nơi ghi file chờ đẩy (mặc định: <repo>\.deploy-env, đã gitignore)
    [string]$OutDir
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

$RepoRoot = Split-Path -Parent $PSScriptRoot
$Apps = @('consumer-app', 'merchant-app', 'driver-app', 'admin-portal')

# 15 biến JWT_SECRET_* mà docker-compose.yml map vào JWT_SECRET của từng service.
# identity-service KÝ access token bằng JWT_SECRET_IDENTITY, 14 service còn lại
# VERIFY bằng biến của riêng mình ⇒ TẤT CẢ phải cùng một giá trị. Sinh mỗi biến
# một khoá khác nhau (bản cũ của -RotateSecrets) ⇒ đăng nhập OK nhưng mọi API
# 401. deploy/vps/preflight.sh cũng chặn nếu chúng lệch nhau.
$JwtKeys = @(
    'JWT_SECRET_IDENTITY', 'JWT_SECRET_CONSUMER', 'JWT_SECRET_MERCHANT',
    'JWT_SECRET_ORDER', 'JWT_SECRET_INVENTORY', 'JWT_SECRET_PAYMENT',
    'JWT_SECRET_DRIVER', 'JWT_SECRET_DISPATCH', 'JWT_SECRET_WALLET',
    'JWT_SECRET_UPLOAD', 'JWT_SECRET_REVIEW', 'JWT_SECRET_PROMOTION',
    'JWT_SECRET_NOTIFICATION', 'JWT_SECRET_RESOLUTION', 'JWT_SECRET_CHAT'
)
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
if (-not $OutDir) { $OutDir = Join-Path $RepoRoot '.deploy-env' }

function Say { param([string]$Text, [string]$Color = 'Gray') Write-Host $Text -ForegroundColor $Color }
function Step { param([string]$Text) Write-Host "`n== $Text" -ForegroundColor Cyan }

# 32 byte -> 64 ký tự hex, cùng định dạng với `openssl rand -hex 32`
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
function New-Secret {
    $buf = New-Object byte[] 32
    $rng.GetBytes($buf)
    -join ($buf | ForEach-Object { $_.ToString('x2') })
}

function Get-EnvValue {
    param([string]$Text, [string]$Key)
    $m = [regex]::Match($Text, "(?m)^$([regex]::Escape($Key))=(.*)$")
    if ($m.Success) { return $m.Groups[1].Value.Trim() }
    return ''
}

function Set-EnvValue {
    param(
        [string]$Text,
        [string]$Key,
        [string]$Value,
        [System.Collections.Generic.List[string]]$Changed
    )
    $rx = New-Object System.Text.RegularExpressions.Regex("(?m)^$([regex]::Escape($Key))=.*$")
    if ($rx.IsMatch($Text)) {
        # '\$' trong replacement string của .NET là backreference -> phải escape
        $repl = "$Key=$Value".Replace('$', '$$')
        $new = $rx.Replace($Text, $repl, 1)
        # Chú ý: List rỗng tự chuyển thành $false, nên phải so với $null chứ đừng `if ($Changed)`
        if ($new -ne $Text -and $null -ne $Changed) { $Changed.Add($Key) }
        return $new
    }
    if ($null -ne $Changed) { $Changed.Add("$Key (thêm mới)") }
    return ($Text.TrimEnd("`n") + "`n$Key=$Value`n")
}
# ---------------------------------------------------------------------------
# 1. Đọc .env đang chạy được ở máy dev
# ---------------------------------------------------------------------------
$envSource = Join-Path $RepoRoot '.env'
if (-not (Test-Path -LiteralPath $envSource)) {
    throw "Không thấy $envSource — copy .env.example .env rồi điền secret trước đã."
}

Say ''
Say "Nguồn .env : $envSource" White
Say "Đích       : ${Target}:$RemotePath" White
Say "Domain     : $Domain        Storage: $Storage" White

$raw = Get-Content -LiteralPath $envSource -Raw -Encoding UTF8
$raw = $raw -replace "`r`n", "`n"
if ($raw -match "`r") { throw '.env còn ký tự CR lẻ — lưu lại bằng editor UTF-8/LF rồi chạy lại.' }

$changed = New-Object System.Collections.Generic.List[string]

# --- 1a. Sinh secret mới (tuỳ chọn) ----------------------------------------
if ($RotateSecrets) {
    Step '1/6  Sinh secret mới (không dùng chung với máy dev)'
    # DB / Redis / service key / HMAC: mỗi biến một giá trị riêng là ĐÚNG
    # (không có chỗ nào verify chéo các giá trị này).
    $plainPattern = '(?m)^((?:DB_PASSWORD|REDIS_PASSWORD|SERVICE_API_KEY|AI_PII_HMAC_SECRET))=.*$'
    $plainKeys = [regex]::Matches($raw, $plainPattern) | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique
    foreach ($k in $plainKeys) {
        $raw = Set-EnvValue -Text $raw -Key $k -Value (New-Secret) -Changed $changed
    }
    Say "  sinh mới $($plainKeys.Count) biến: $($plainKeys -join ', ')" Green

    # JWT: MỘT khoá chung cho cả 15 biến (identity ký = service verify).
    # Biến nào thiếu trong .env thì Set-EnvValue tự thêm — thiếu biến thì service
    # rơi về secret mặc định trong code -> cũng 401.
    $jwtShared = New-Secret
    foreach ($k in $JwtKeys) {
        $raw = Set-EnvValue -Text $raw -Key $k -Value $jwtShared -Changed $changed
    }
    $raw = Set-EnvValue -Text $raw -Key 'JWT_REFRESH_SECRET_IDENTITY' -Value (New-Secret) -Changed $changed
    Say "  JWT: 1 khoá chung cho $($JwtKeys.Count) biến JWT_SECRET_* + JWT_REFRESH_SECRET_IDENTITY riêng" Green
}

# --- 1b. Biến docker-compose.prod.yml bắt buộc -----------------------------
Step '2/6  Vá biến bắt buộc của docker-compose.prod.yml'
$raw = Set-EnvValue -Text $raw -Key 'STORAGE_DRIVER' -Value $Storage -Changed $changed
$raw = Set-EnvValue -Text $raw -Key 'UPLOAD_BASE_URL' -Value "https://api.$Domain" -Changed $changed
$raw = Set-EnvValue -Text $raw -Key 'CORS_ORIGIN' -Value "https://app.$Domain,https://merchant.$Domain,https://driver.$Domain,https://admin.$Domain" -Changed $changed

if ($Storage -eq 'local') {
    $storageDefaults = [ordered]@{
        STORAGE_LOCAL_PATH    = './uploads'
        STORAGE_MAX_FILE_SIZE = '5242880'
        STORAGE_ALLOWED_TYPES = 'image/jpeg,image/png,image/webp'
    }
    foreach ($k in $storageDefaults.Keys) {
        if (-not (Get-EnvValue -Text $raw -Key $k)) {
            $raw = Set-EnvValue -Text $raw -Key $k -Value $storageDefaults[$k] -Changed $changed
        }
    }
}
else {
    # -Storage s3: bản dev chạy được nhờ apps/upload-service/.env (file này KHÔNG
    # có trong git nên VPS không thể có) -> lấy AWS_* từ đó thay vì bắt gõ lại.
    $uploadEnv = Join-Path $RepoRoot 'apps\upload-service\.env'
    if (Test-Path -LiteralPath $uploadEnv) {
        $uploadRaw = Get-Content -LiteralPath $uploadEnv -Raw -Encoding UTF8
        foreach ($k in @('AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_BUCKET_NAME')) {
            if (Get-EnvValue -Text $raw -Key $k) { continue }
            $v = Get-EnvValue -Text $uploadRaw -Key $k
            # file dev bản cũ đặt tên AWS_S3_BUCKET
            if (-not $v -and $k -eq 'AWS_BUCKET_NAME') { $v = Get-EnvValue -Text $uploadRaw -Key 'AWS_S3_BUCKET' }
            if ($v) {
                $raw = Set-EnvValue -Text $raw -Key $k -Value $v -Changed $changed
                Say "  lấy $k từ apps/upload-service/.env" Cyan
            }
        }
    }
    foreach ($k in @('AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_BUCKET_NAME')) {
        if (-not (Get-EnvValue -Text $raw -Key $k)) {
            throw "Storage=s3 nhưng thiếu $k — điền vào .env (hoặc apps/upload-service/.env) rồi chạy lại, hoặc dùng -Storage local."
        }
    }
}

# --- 1c. AI: không có key LLM thì tắt hẳn ----------------------------------
$llmKey = (Get-EnvValue -Text $raw -Key 'GLM_API_KEY') + (Get-EnvValue -Text $raw -Key 'GEMINI_API_KEY') + (Get-EnvValue -Text $raw -Key 'DEEPSEEK_API_KEY')
if ((Get-EnvValue -Text $raw -Key 'AI_ASSISTANT_ENABLED') -eq 'true' -and -not $llmKey) {
    $raw = Set-EnvValue -Text $raw -Key 'AI_ASSISTANT_ENABLED' -Value 'false' -Changed $changed
    Say '  không có GLM_API_KEY/GEMINI_API_KEY -> AI_ASSISTANT_ENABLED=false' Yellow
}

# AI_PII_HMAC_SECRET: compose không có default, code fallback về SERVICE_API_KEY.
# Ghi tường minh = giữ nguyên cách hash PII đang chạy ở máy dev.
if (-not (Get-EnvValue -Text $raw -Key 'AI_PII_HMAC_SECRET')) {
    $svcKey = Get-EnvValue -Text $raw -Key 'SERVICE_API_KEY'
    if (-not $svcKey) { $svcKey = New-Secret }
    $raw = Set-EnvValue -Text $raw -Key 'AI_PII_HMAC_SECRET' -Value $svcKey -Changed $changed
}

# --- 1d. TAG (phải trùng image trên GHCR) + REDIS_URL ----------------------
$tagNow = Get-EnvValue -Text $raw -Key 'TAG'
if ($Tag) {
    $raw = Set-EnvValue -Text $raw -Key 'TAG' -Value $Tag -Changed $changed
    $tagNow = $Tag
}
if (-not $tagNow) { throw '.env thiếu TAG — thêm TAG=latest (hoặc -Tag <tag> đã có trên GHCR).' }

$redisPw = Get-EnvValue -Text $raw -Key 'REDIS_PASSWORD'
if (Get-EnvValue -Text $raw -Key 'REDIS_URL') {
    # compose tự dựng redis://default:<REDIS_PASSWORD>@redis:6379, dòng này chỉ để
    # .env không còn "localhost" khi ai đó đọc bằng mắt hoặc chạy ngoài compose.
    $raw = Set-EnvValue -Text $raw -Key 'REDIS_URL' -Value "redis://default:$redisPw@redis:6379" -Changed $changed
}

$placeholders = [regex]::Matches($raw, '(?m)^([A-Z][A-Z0-9_]*)=(?:change_me.*|generate_a_random.*)$') |
    ForEach-Object { $_.Groups[1].Value }
if ($placeholders) {
    throw "Còn giá trị mẫu trong .env: $($placeholders -join ', ') — điền hoặc dùng -RotateSecrets."
}
# ---------------------------------------------------------------------------
# 2. 4 × apps/<app>/.env.production
# ---------------------------------------------------------------------------
Step '3/6  Sinh 4 apps/<app>/.env.production'
$frontend = New-Object System.Collections.Generic.List[object]

# admin-portal không có .env.local riêng -> mượn key của app khác (cùng MapTiler/Stripe)
$fallback = @{}
foreach ($app in $Apps) {
    $p = Join-Path $RepoRoot "apps\$app\.env.local"
    if (-not (Test-Path -LiteralPath $p)) { continue }
    $src = Get-Content -LiteralPath $p -Raw -Encoding UTF8
    foreach ($key in @('NEXT_PUBLIC_MAPTILER_KEY', 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY')) {
        if (-not $fallback[$key]) {
            $v = Get-EnvValue -Text $src -Key $key
            if ($v -and $v -notmatch '^(thay_bang_key_that|pk_test_x)') { $fallback[$key] = $v }
        }
    }
}

foreach ($app in $Apps) {
    $example = Join-Path $RepoRoot "apps\$app\.env.production.example"
    if (-not (Test-Path -LiteralPath $example)) {
        Say "  [$app] thiếu .env.production.example -> bỏ qua" Yellow
        continue
    }
    $txt = (Get-Content -LiteralPath $example -Raw -Encoding UTF8) -replace "`r`n", "`n"
    $txt = $txt.Replace('mythfood.tech', $Domain)

    # Key thật: ưu tiên .env.local (bản PWA đang chạy được ở máy dev) rồi .env.production
    $sources = @()
    foreach ($f in @('.env.local', '.env.production')) {
        $p = Join-Path $RepoRoot "apps\$app\$f"
        if (Test-Path -LiteralPath $p) { $sources += (Get-Content -LiteralPath $p -Raw -Encoding UTF8) }
    }
    foreach ($key in @('NEXT_PUBLIC_MAPTILER_KEY', 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY')) {
        $val = ''
        foreach ($s in $sources) {
            # .env.production cũ (nếu có) thường vẫn là 'thay_bang_key_that' -> đừng coi là key thật
            $v = Get-EnvValue -Text $s -Key $key
            if ($v -and $v -notmatch '^(thay_bang_key_that|pk_test_x)') { $val = $v; break }
        }
        if (-not $val) { $val = $fallback[$key] }
        if ($val) {
            $txt = Set-EnvValue -Text $txt -Key $key -Value $val -Changed $null
        }
    }

    $missing = [regex]::Matches($txt, '(?m)^(NEXT_PUBLIC_[A-Z0-9_]*)=(?:thay_bang_key_that|pk_test_x\S*)$') |
        ForEach-Object { $_.Groups[1].Value }
    foreach ($mk in $missing) {
        Say "  [$app] $mk chưa có key thật (bản đồ / thanh toán thẻ sẽ không chạy)" Yellow
    }

    $frontend.Add([pscustomobject]@{ App = $app; Text = $txt })
    Say "  [$app] .env.production" Green
}

# ---------------------------------------------------------------------------
# 3. Ghi ra thư mục chờ đẩy (repo/.deploy-env — đã gitignore)
# ---------------------------------------------------------------------------
Step '4/6  Ghi file'
if (Test-Path -LiteralPath $OutDir) { Remove-Item -LiteralPath $OutDir -Recurse -Force }
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$envOut = Join-Path $OutDir '.env'
[System.IO.File]::WriteAllText($envOut, $raw, $utf8NoBom)
Say "  .env ($((($raw -split "`n") | Where-Object { $_ -match '=' }).Count) biến, LF)" Green
foreach ($f in $frontend) {
    $dir = Join-Path $OutDir "apps\$($f.App)"
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    [System.IO.File]::WriteAllText((Join-Path $dir '.env.production'), $f.Text, $utf8NoBom)
    Say "  apps\$($f.App)\.env.production" Green
}
Say "  -> $OutDir" DarkGray

# Script sẽ chạy trên VPS ngay sau khi scp (để dành, xem được bằng mắt trước khi deploy)
$remoteSh = @'
#!/usr/bin/env bash
# Sinh boi scripts/env-to-vps.ps1 — chay tren VPS sau khi scp .env
set -uo pipefail
cd __REMOTE__ || exit 1
chmod 600 .env
sed -i 's/\r$//' .env
rm -f apps/*/.env.local
printf '  .env: %s bien | con gia tri mau: %s\n' \
  "$(grep -c '=' .env)" "$(grep -cE '=(change_me|generate_a_random)' .env || true)"
MF_DOMAIN=__DOMAIN__ bash deploy/vps/preflight.sh
'@
$remoteSh = $remoteSh.Replace('__REMOTE__', $RemotePath).Replace('__DOMAIN__', $Domain)
$remoteSh = $remoteSh -replace "`r`n", "`n"
$postPath = Join-Path $OutDir 'remote-post.sh'
[System.IO.File]::WriteAllText($postPath, $remoteSh, $utf8NoBom)
# ---------------------------------------------------------------------------
# 4. Báo cáo (không in giá trị secret)
# ---------------------------------------------------------------------------
Step '5/6  Kiểm tra'
foreach ($k in @('DB_PASSWORD', 'REDIS_PASSWORD', 'SERVICE_API_KEY', 'JWT_SECRET_IDENTITY',
        'AI_PII_HMAC_SECRET', 'GLM_API_KEY', 'GEMINI_API_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET')) {
    $v = Get-EnvValue -Text $raw -Key $k
    $shown = if ($v) { "[$($v.Length) ký tự]" } else { '(TRỐNG)' }
    $color = if ($v) { 'Gray' } else { 'Yellow' }
    Say ("    {0,-22} {1}" -f $k, $shown) $color
}
foreach ($k in @('STORAGE_DRIVER', 'UPLOAD_BASE_URL', 'CORS_ORIGIN', 'TAG', 'AI_ASSISTANT_ENABLED')) {
    Say ("    {0,-22} {1}" -f $k, (Get-EnvValue -Text $raw -Key $k))
}
Say ''
Say ("  Đã vá: {0}" -f (($changed | Select-Object -Unique) -join ', ')) Cyan
Say ("  Image tag: {0}  (phải tồn tại: ghcr.io/<repo>/identity-service:{0})" -f $tagNow) Cyan

# ---------------------------------------------------------------------------
# 5. Đẩy lên VPS
# ---------------------------------------------------------------------------
if ($DryRun) {
    Say ''
    Say '  -DryRun: KHÔNG kết nối SSH. File đã sinh xong ở trên, sửa tay được nếu cần.' Yellow
    Say "  Đẩy lên:  .\scripts\env-to-vps.ps1 -Target $Target" Cyan
    return
}

Step '6/6  scp lên VPS + chạy preflight.sh'
foreach ($c in @('scp', 'ssh')) {
    if (-not (Get-Command $c -ErrorAction SilentlyContinue)) {
        throw "Không có $c trong PATH — bật OpenSSH Client (Settings > Optional features > OpenSSH Client)."
    }
}

# sao lưu .env cũ trên VPS trước khi ghi đè
& ssh $Target "cd $RemotePath && cp -a .env .env.bak-`$(date +%Y%m%d-%H%M%S) 2>/dev/null; mkdir -p apps && true"
if ($LASTEXITCODE -ne 0) {
    throw "ssh $Target thất bại (exit $LASTEXITCODE) — kiểm tra 'ssh $Target' bằng tay trước (khoá SSH/NSG)."
}

$uploads = New-Object System.Collections.Generic.List[object]
$uploads.Add([pscustomobject]@{ Local = $envOut; Remote = "$RemotePath/.env" })
foreach ($f in $frontend) {
    $uploads.Add([pscustomobject]@{
            Local  = Join-Path $OutDir "apps\$($f.App)\.env.production"
            Remote = "$RemotePath/apps/$($f.App)/.env.production"
        })
}
foreach ($u in $uploads) {
    & scp -q $u.Local "${Target}:$($u.Remote)"
    if ($LASTEXITCODE -ne 0) { throw "scp thất bại: $($u.Local) -> ${Target}:$($u.Remote)" }
    Say "  -> $($u.Remote)" Green
}

$remoteSh = @'
#!/usr/bin/env bash
# Sinh boi scripts/env-to-vps.ps1 — chay tren VPS sau khi scp .env
set -uo pipefail
cd __REMOTE__ || exit 1
chmod 600 .env
sed -i 's/\r$//' .env
rm -f apps/*/.env.local
printf '  .env: %s bien | con gia tri mau: %s\n' \
  "$(grep -c '=' .env)" "$(grep -cE '=(change_me|generate_a_random)' .env || true)"
MF_DOMAIN=__DOMAIN__ bash deploy/vps/preflight.sh
'@
$remoteSh = $remoteSh.Replace('__REMOTE__', $RemotePath).Replace('__DOMAIN__', $Domain)
$remoteSh = $remoteSh -replace "`r`n", "`n"
$postPath = Join-Path $OutDir 'remote-post.sh'
[System.IO.File]::WriteAllText($postPath, $remoteSh, $utf8NoBom)

& scp -q $postPath "${Target}:/tmp/mythfood-post.sh"
if ($LASTEXITCODE -ne 0) { throw 'scp remote-post.sh thất bại' }
& ssh $Target 'bash /tmp/mythfood-post.sh'
$preflightExit = $LASTEXITCODE
& ssh -q $Target 'rm -f /tmp/mythfood-post.sh'

Say ''
if ($preflightExit -ne 0) {
    Say "preflight exit $preflightExit — sửa các mục [FAIL] phía trên rồi chạy lại (script idempotent)." Red
    exit 1
}
Say 'preflight xanh — cấu hình đã sẵn sàng.' Green

if ($Deploy) {
    Say ''
    & ssh $Target "cd $RemotePath && bash deploy/vps/deploy.sh"
    if ($LASTEXITCODE -ne 0) { Say 'deploy.sh lỗi — xem log phía trên.' Red; exit 1 }
    Say ''
    Say "Xong. Kiểm chứng: ssh $Target 'cd $RemotePath && bash deploy/vps/verify.sh'" Cyan
}
else {
    Say "Bước tiếp: ssh $Target 'cd $RemotePath && bash deploy/vps/deploy.sh'   (hoặc chạy lại với -Deploy)" Cyan
}
