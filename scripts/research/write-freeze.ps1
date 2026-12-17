# =============================================================================
# GHI LẠI ẢNH CHỤP MÃ + IMAGE + DỮ LIỆU SEED TRƯỚC KHI ĐO (bổ sung 02/12/2026)
#
# Vì sao cần (§14.7 khuyết tật #3): meta.json của các run tháng 11 ghi
# `gitCommit = ede06b7`, nhưng ở commit đó `packages/instrumentation/`, `k6/*.js`
# và `scripts/research/*` còn CHƯA được commit — chúng xuất hiện dưới dạng "added"
# trong `git diff ede06b7..HEAD`. Nghĩa là mã thực sự chạy lúc đo không xác định
# được từ kho. Ngoài ra image order-service đang chạy có tag `nckh-pin-20261129-1508`
# (build 29/11) trong khi log đo ngày 10–11/11, và `order.service.ts` đã tăng
# 73 dòng từ đó. Không có ảnh chụp này thì mọi con số đều không tái lập được.
#
# Tệp này ghi: commit + danh sách tệp bẩn, tag/ID image của từng container đang
# chạy, SHA-256 của toàn bộ k6/*.js + scripts/research/**, cỡ CSDL, số tài khoản
# trong k6/data/users.json → logs/FREEZE-<Label>.json
#
# Dùng:
#   .\scripts\research\write-freeze.ps1 -Label r2-campaign
# =============================================================================
[CmdletBinding()]
param([string]$Label = '')

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$logsRoot = Join-Path $repoRoot 'logs'
New-Item -ItemType Directory -Path $logsRoot -Force | Out-Null
if ([string]::IsNullOrWhiteSpace($Label)) { $Label = Get-Date -Format 'yyyyMMdd-HHmmss' }

function Invoke-Text([scriptblock]$Action, [string]$Fallback = '') {
    try { return (& $Action | Out-String).Trim() } catch { return $Fallback }
}

$freeze = [ordered]@{
    label     = $Label
    createdAt = (Get-Date).ToUniversalTime().ToString('o')
    host      = $env:COMPUTERNAME
}

# --- 1. Mã nguồn -------------------------------------------------------------
$freeze.gitCommit = Invoke-Text { git -C $repoRoot rev-parse HEAD } 'unknown'
$freeze.gitBranch = Invoke-Text { git -C $repoRoot rev-parse --abbrev-ref HEAD } 'unknown'
$freeze.gitDirtyFiles = @(
    (Invoke-Text { git -C $repoRoot status --porcelain } '') -split "`r?`n" |
        Where-Object { $_ -and $_.Trim() }
)
$freeze.gitDirtyCount = $freeze.gitDirtyFiles.Count

# --- 2. Image của từng container đang chạy -----------------------------------
$containers = @()
$names = @(docker ps --format '{{.Names}}' | Where-Object { $_ -like 'mythfood*' })
foreach ($name in $names) {
    $info = Invoke-Text { docker inspect --format '{{.Config.Image}}|{{.Image}}|{{.State.StartedAt}}' $name }
    $parts = $info -split '\|'
    $containers += [ordered]@{
        name      = $name
        imageTag  = $parts[0]
        imageId   = $parts[1]
        startedAt = $parts[2]
    }
}
$freeze.containers = $containers
$freeze.containerCount = $containers.Count

# --- 3. Băm toàn bộ mã đo (k6 + công cụ nghiên cứu) --------------------------
$hashTargets = @()
$hashTargets += Get-ChildItem -LiteralPath (Join-Path $repoRoot 'k6') -Filter '*.js' -File -ErrorAction SilentlyContinue
$hashTargets += Get-ChildItem -LiteralPath (Join-Path $repoRoot 'k6\lib') -Filter '*.js' -File -ErrorAction SilentlyContinue
$hashTargets += Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.js' -File -ErrorAction SilentlyContinue
$hashTargets += Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.ps1' -File -ErrorAction SilentlyContinue
$hashTargets += Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'faults') -Filter '*.ps1' -File -ErrorAction SilentlyContinue
$freeze.fileHashes = @(
    $hashTargets |
        Sort-Object FullName |
        ForEach-Object {
            [ordered]@{
                path   = $_.FullName.Substring($repoRoot.Length + 1)
                sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
                bytes  = $_.Length
            }
        }
)
$freeze.fileHashCount = $freeze.fileHashes.Count

# --- 4. Dữ liệu seed ---------------------------------------------------------
$freeze.k6UserCount = Invoke-Text {
    $raw = Get-Content -LiteralPath (Join-Path $repoRoot 'k6\data\users.json') -Raw
    ($raw | ConvertFrom-Json).Count
} 'unknown'
$freeze.dbRowCounts = [ordered]@{
    orders    = Invoke-Text { docker exec mythfood-postgres psql -U mythfood -d mythfood_order -tAc 'SELECT count(*) FROM orders' } 'n/a'
    consumers = Invoke-Text { docker exec mythfood-postgres psql -U mythfood -d mythfood_consumer -tAc 'SELECT count(*) FROM consumers' } 'n/a'
    merchants = Invoke-Text { docker exec mythfood-postgres psql -U mythfood -d mythfood_merchant -tAc 'SELECT count(*) FROM merchants' } 'n/a'
    drivers   = Invoke-Text { docker exec mythfood-postgres psql -U mythfood -d mythfood_driver -tAc 'SELECT count(*) FROM drivers' } 'n/a'
}
$freeze.diskFreeGb = Invoke-Text {
    [math]::Round((Get-PSDrive -Name D -ErrorAction SilentlyContinue).Free / 1GB, 1)
} 'n/a'

# UTF-8 KHÔNG BOM (cùng lý do với meta.json: JSON.parse sẽ chết vì BOM).
$outPath = Join-Path $logsRoot ("FREEZE-{0}.json" -f $Label)
[System.IO.File]::WriteAllText($outPath, (($freeze | ConvertTo-Json -Depth 6) + "`n"),
    (New-Object System.Text.UTF8Encoding($false)))

Write-Host ("== FREEZE {0} ==" -f $Label) -ForegroundColor Cyan
Write-Host ("   commit {0} (bẩn {1} tệp) | {2} container | {3} tệp được băm | users {4}" -f
    $freeze.gitCommit, $freeze.gitDirtyCount, $freeze.containerCount, $freeze.fileHashCount, $freeze.k6UserCount) -ForegroundColor DarkGray
Write-Host ("   CSDL: đơn {0} | khách {1} | quán {2} | tài xế {3} | trống {4} GB" -f
    $freeze.dbRowCounts.orders, $freeze.dbRowCounts.consumers, $freeze.dbRowCounts.merchants,
    $freeze.dbRowCounts.drivers, $freeze.diskFreeGb) -ForegroundColor DarkGray
Write-Host ("   đã ghi {0}" -f $outPath) -ForegroundColor Green
