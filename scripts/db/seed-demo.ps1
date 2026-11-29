# =============================================================================
# MyThFood - Tao du lieu DEMO toi thieu (buoc tuy chon, chi chay khi dang o DEMO)
#
#   .\scripts\db\seed-demo.ps1
#   .\scripts\db\seed-demo.ps1 -SkipAccounts   # chi tao admin + vi admin
#
# Tat ca lenh deu di qua API cua service dang chay -> tu dong ghi vao bo CSDL
# dang duoc chon (mythfood_demo_*). Script TU CHOI chay neu phat hien dang o NCKH.
# =============================================================================
[CmdletBinding()]
param(
    [switch]$SkipAccounts,
    [string]$Container = 'mythfood-postgres',
    [string]$DemoPrefix = 'mythfood_demo_'
)

$ErrorActionPreference = 'Continue'
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$scriptsDir = Join-Path $repoRoot 'scripts'

# ---------------------------------------------------------------------------
# [1] Chan an toan: chi cho seed khi 14 service dang tro vao CSDL demo
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  SEED DU LIEU DEMO' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan
Write-Host ''
Write-Host '[1] Kiem tra dang o che do DEMO...' -ForegroundColor Yellow

$services = @('identity', 'consumer', 'merchant', 'order', 'inventory', 'payment',
    'driver', 'dispatch', 'wallet', 'review', 'promotion', 'notification', 'resolution', 'chat')
$nckhCount = 0
foreach ($svc in $services) {
    $envOut = docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "mythfood-$svc-service" 2>$null
    $db = @($envOut | Where-Object { $_ -match '^DATABASE_NAME=' }) | Select-Object -First 1
    if (-not $db) {
        throw "Khong doc duoc DATABASE_NAME cua mythfood-$svc-service."
    }
    if ($db -notmatch "^DATABASE_NAME=$DemoPrefix") { $nckhCount++ }
}
if ($nckhCount -gt 0) {
    throw ("Dang co {0}/14 service dung CSDL NCKH. Chay truoc: .\scripts\db\use-db.ps1 -Mode demo" -f $nckhCount)
}
Write-Host '  ok  ca 14 service dang tro vao mythfood_demo_*' -ForegroundColor Green

# ---------------------------------------------------------------------------
# [2] Tai khoan test (consumer / merchant / driver) + profile - goi qua API
#     Chay truoc create-admin de tranh trung so dien thoai admin.
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[2] Tao tai khoan test + profile...' -ForegroundColor Yellow
& (Join-Path $scriptsDir 'setup-test-env.ps1') -IdentityDb "${DemoPrefix}identity"
if ($LASTEXITCODE -ne 0) {
    Write-Host '  [WARN] setup-test-env.ps1 tra ma loi khac 0 (co the do rate-limit dang ky).' -ForegroundColor Yellow
}

# ---------------------------------------------------------------------------
# [3] Admin + vi admin (100 trieu VND) trong CSDL demo
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[3] Tao admin + vi admin trong CSDL demo...' -ForegroundColor Yellow
& (Join-Path $scriptsDir 'create-admin.ps1') -IdentityDb "${DemoPrefix}identity" -WalletDb "${DemoPrefix}wallet"
if ($LASTEXITCODE -ne 0) {
    Write-Host '  [WARN] create-admin.ps1 tra ma loi khac 0, kiem tra log phia tren.' -ForegroundColor Yellow
}

if (-not $SkipAccounts) {
    # -----------------------------------------------------------------------
    # [4] Nha hang / tai xe mau
    # -----------------------------------------------------------------------
    Write-Host ''
    Write-Host '[4] Seed nha hang + tai xe mau...' -ForegroundColor Yellow
    & (Join-Path $scriptsDir 'seed-merchants-drivers.ps1')
    if ($LASTEXITCODE -ne 0) {
        Write-Host '  [WARN] seed-merchants-drivers.ps1 tra ma loi khac 0.' -ForegroundColor Yellow
    }
}

# ---------------------------------------------------------------------------
# [5] Bao cao so lieu trong CSDL demo
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[5] So lieu trong CSDL demo...' -ForegroundColor Yellow
$report = @(
    @{ Db = "${DemoPrefix}identity"; Sql = 'select count(*) from users' }
    @{ Db = "${DemoPrefix}order"; Sql = 'select count(*) from orders' }
    @{ Db = "${DemoPrefix}wallet"; Sql = 'select count(*) from wallets' }
    @{ Db = "${DemoPrefix}merchant"; Sql = 'select count(*) from merchants' }
)
foreach ($row in $report) {
    $value = (docker exec $Container psql -U mythfood -d $row.Db -tAc $row.Sql 2>&1 | Out-String).Trim()
    Write-Host ("  {0,-32} {1} -> {2}" -f $row.Db, $row.Sql, $value) -ForegroundColor DarkGray
}

Write-Host ''
Write-Host '  Demo san sang. Quay ve du lieu NCKH: .\scripts\db\use-db.ps1 -Mode nckh' -ForegroundColor Cyan
Write-Host ''
