<#
.SYNOPSIS
    Sinh apps/*/.env.production cho 4 frontend từ bản .env.production.example.

.DESCRIPTION
    NEXT_PUBLIC_* được Next.js NHÚNG vào bundle JS lúc `next build`, nên đổi
    domain (ví dụ mythfood.vn -> mythfood.tech) không thể chỉ sửa .env rồi
    restart: phải ghi lại .env.production rồi build lại 4 app.

    Script thay mọi lần xuất hiện của domain cũ trong bản .example bằng domain
    mới, ghi ra .env.production (UTF-8 không BOM), và (tuỳ chọn -PatchRootEnv)
    sửa luôn CORS_ORIGIN / UPLOAD_BASE_URL / STORAGE_* trong .env gốc của repo
    (có sao lưu .env.bak-<thời điểm>).

    Mặc định KHÔNG ghi đè file đã có (giữ nguyên MapTiler key, Stripe key bạn
    đã điền). Dùng -Force khi thật sự muốn tạo lại từ đầu.

.EXAMPLE
    .\scripts\set-domain.ps1 -Domain mythfood.tech -PatchRootEnv

.EXAMPLE
    # Chỉ in ra nội dung, không ghi file nào
    .\scripts\set-domain.ps1 -Domain mythfood.tech -WhatIfContent

.EXAMPLE
    .\scripts\set-domain.ps1 -Domain demo.example.com -Force

.NOTES
    Sau khi chạy: pnpm build:frontends  ->  pm2 reload ecosystem.config.js
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$')]
    [string]$Domain,

    # Domain đang có trong các bản .example
    [string]$OldDomain = 'mythfood.tech',

    # Ghi đè .env.production đã tồn tại
    [switch]$Force,

    # Sửa thêm .env gốc: CORS_ORIGIN, UPLOAD_BASE_URL, chèn STORAGE_* nếu thiếu
    [switch]$PatchRootEnv,

    # Chỉ in nội dung, không ghi file nào
    [switch]$WhatIfContent
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

$root = Split-Path -Parent $PSScriptRoot
$apps = @('consumer-app', 'merchant-app', 'driver-app', 'admin-portal')
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-TextFile {
    param([string]$Path, [string]$Content)
    if ($WhatIfContent) {
        Write-Host "----- $Path -----" -ForegroundColor DarkGray
        Write-Host $Content
        return
    }
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

Write-Host "Domain mới: $Domain   (domain cũ trong .example: $OldDomain)" -ForegroundColor Cyan

# ---------------------------------------------------------------------------
# 1. apps/<app>/.env.production
# ---------------------------------------------------------------------------
foreach ($app in $apps) {
    $example = Join-Path $root "apps\$app\.env.production.example"
    $target = Join-Path $root "apps\$app\.env.production"

    if (-not (Test-Path -LiteralPath $example)) {
        Write-Warning "[$app] thiếu $example - bỏ qua"
        continue
    }
    if ((Test-Path -LiteralPath $target) -and -not $Force) {
        Write-Host "[$app] đã có .env.production -> giữ nguyên (dùng -Force để tạo lại)" -ForegroundColor Yellow
        continue
    }

    # -Encoding UTF8: PS 5.1 mặc định đọc theo ANSI, sẽ làm hỏng tiếng Việt
    # trong các dòng chú thích của bản .example (UTF-8 không BOM).
    $content = Get-Content -LiteralPath $example -Raw -Encoding UTF8
    $content = $content.Replace($OldDomain, $Domain)
    $content = "## Sinh bởi scripts/set-domain.ps1 -Domain $Domain (nguồn: .env.production.example)`n" + $content
    Write-TextFile -Path $target -Content $content
    Write-Host "[$app] ghi .env.production" -ForegroundColor Green
}

# ---------------------------------------------------------------------------
# 2. .env gốc (backend) — chỉ khi -PatchRootEnv
# ---------------------------------------------------------------------------
if ($PatchRootEnv) {
    $envPath = Join-Path $root '.env'
    if (-not (Test-Path -LiteralPath $envPath)) {
        Write-Warning "Không thấy $envPath - bỏ qua -PatchRootEnv (cp .env.example .env trước)."
    }
    else {
        $raw = Get-Content -LiteralPath $envPath -Raw -Encoding UTF8
        $cors = "CORS_ORIGIN=https://app.$Domain,https://merchant.$Domain,https://driver.$Domain,https://admin.$Domain"
        $upload = "UPLOAD_BASE_URL=https://api.$Domain"

        if ($raw -match '(?m)^CORS_ORIGIN=') {
            $raw = [regex]::Replace($raw, '(?m)^CORS_ORIGIN=.*$', $cors)
        }
        else { $raw = $raw.TrimEnd() + "`n" + $cors + "`n" }

        if ($raw -match '(?m)^UPLOAD_BASE_URL=') {
            $raw = [regex]::Replace($raw, '(?m)^UPLOAD_BASE_URL=.*$', $upload)
        }
        else { $raw = $raw.TrimEnd() + "`n" + $upload + "`n" }

        # docker-compose.prod.yml đọc STORAGE_* / AWS_* từ .env gốc
        $needStorage = @()
        foreach ($k in @('STORAGE_DRIVER', 'STORAGE_LOCAL_PATH', 'STORAGE_MAX_FILE_SIZE', 'STORAGE_ALLOWED_TYPES')) {
            if ($raw -notmatch "(?m)^$k=") { $needStorage += $k }
        }
        if ($needStorage.Count -gt 0) {
            $block = @(
                '',
                '# --- Upload service (docker-compose.prod.yml đọc STORAGE_* từ file này) ---',
                'STORAGE_DRIVER=s3',
                'STORAGE_LOCAL_PATH=./uploads',
                'STORAGE_MAX_FILE_SIZE=5242880',
                'STORAGE_ALLOWED_TYPES=image/jpeg,image/png,image/webp'
            ) -join "`n"
            $raw = $raw.TrimEnd() + "`n" + $block + "`n"
            Write-Host "  .env: thêm $($needStorage -join ', ')" -ForegroundColor Green
        }

        if ($WhatIfContent) {
            Write-Host '----- .env (sau khi vá) -----' -ForegroundColor DarkGray
            Write-Host $raw
        }
        else {
            $bak = "$envPath.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
            Copy-Item -LiteralPath $envPath -Destination $bak
            [System.IO.File]::WriteAllText($envPath, $raw, $utf8NoBom)
            Write-Host ".env đã vá (sao lưu: $bak)" -ForegroundColor Green
        }
    }
}

Write-Host ''
Write-Host 'Bước tiếp theo:' -ForegroundColor Cyan
Write-Host '  pnpm build:frontends                      # BẮT BUỘC: URL nhúng lúc build'
Write-Host '  pm2 reload ecosystem.config.js            # hoặc pm2 startOrReload ...'
Write-Host '  bash deploy/vps/deploy.sh --frontend-only # nếu chạy trên VPS'
