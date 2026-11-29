# =============================================================================
# MyThFood - Chuan bi moi truong DEMO (buoc 2/4)
#
#   .\scripts\db\init-demo-env.ps1
#
# Script lam 3 viec, KHONG dong toi du lieu:
#   1. Pin image dang chay cua 15 service thanh tag rieng (vi 12/15 container
#      hien tai chay image khong co tag ghcr -> neu recreate bang :latest se
#      bi tut ve code cu ~7 ngay).
#   2. Ghi TAG=<pin> vao .env de lan `docker compose up -d` sau van dung dung
#      image nay.
#   3. Sinh .env.demo = ban sao cua .env nhung DB_NAME* tro sang mythfood_demo_*.
#
# File .env.demo chua secret nen da nam trong .gitignore (*.env / .env.*).
# =============================================================================
[CmdletBinding()]
param(
    [string]$EnvFile = '.env',
    [string]$DemoEnvFile = '.env.demo',
    [string]$PinTag,
    [switch]$SkipPin
)

$ErrorActionPreference = 'Continue'
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $repoRoot

$services = @(
    'identity', 'consumer', 'merchant', 'order', 'inventory', 'payment',
    'driver', 'dispatch', 'wallet', 'upload', 'review', 'promotion',
    'notification', 'resolution', 'chat'
)
$imagePrefix = 'ghcr.io/lethithanhthao-1412/mythfood'

if (-not (Test-Path -LiteralPath $EnvFile)) {
    throw "Khong tim thay $EnvFile trong $repoRoot"
}

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  CHUAN BI MOI TRUONG DEMO' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan

# ---------------------------------------------------------------------------
# [1] Pin image dang chay
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[1] Pin image dang chay...' -ForegroundColor Yellow
if (-not $PinTag) { $PinTag = 'nckh-pin-' + (Get-Date -Format 'yyyyMMdd-HHmm') }

if ($SkipPin) {
    Write-Host '  bo qua (-SkipPin)' -ForegroundColor DarkGray
    $pinApplied = $false
} else {
    $pinned = 0
    foreach ($svc in $services) {
        $container = "mythfood-$svc-service"
        $target = "${imagePrefix}/${svc}-service:${PinTag}"
        $imageId = (docker inspect -f '{{.Image}}' $container 2>$null | Out-String).Trim()
        if ($LASTEXITCODE -ne 0 -or -not $imageId) {
            Write-Host ("  [WARN] khong thay container {0} -> se dung image :latest" -f $container) -ForegroundColor Yellow
            continue
        }

        # Duong 1: image goc con trong store -> chi can gan them tag
        docker image inspect $imageId 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
            docker tag $imageId $target | Out-Null
        } else {
            # Duong 2: image goc da bi xoa khoi store (container van dang chay)
            # -> commit chinh filesystem cua container thanh image moi, giu
            #    nguyen code dang chay (khong tut ve :latest cu ~7 ngay).
            docker commit $container $target | Out-Null
        }
        if ($LASTEXITCODE -ne 0) {
            throw "khong pin duoc image cho $container ($imageId)"
        }
        docker image inspect $target 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "image pin khong ton tai sau khi tao: $target"
        }
        Write-Host ("  ok  {0}" -f $target) -ForegroundColor DarkGray
        $pinned++
    }
    Write-Host ("  ok  da pin {0}/{1} image thanh tag '{2}'" -f $pinned, $services.Count, $PinTag) -ForegroundColor DarkGray
    $pinApplied = $pinned -eq $services.Count
}

# ---------------------------------------------------------------------------
# [2] Ghi TAG vao .env va [3] sinh .env.demo
# ---------------------------------------------------------------------------
function Set-EnvKey {
    param([string[]]$Lines, [string]$Key, [string]$Value)
    $pattern = '^\s*' + [regex]::Escape($Key) + '='
    $found = $false
    $out = foreach ($line in $Lines) {
        if ($line -match $pattern) {
            $found = $true
            "$Key=$Value"
        } else {
            $line
        }
    }
    if (-not $found) { $out = @($out) + "$Key=$Value" }
    return , @($out)
}

$utf8 = New-Object System.Text.UTF8Encoding($false)
$envLines = [System.IO.File]::ReadAllLines((Resolve-Path $EnvFile).Path)

if ($pinApplied) {
    $envLines = Set-EnvKey -Lines $envLines -Key 'TAG' -Value $PinTag
    [System.IO.File]::WriteAllLines((Resolve-Path $EnvFile).Path, $envLines, $utf8)
    Write-Host ("  ok  .env: TAG={0}" -f $PinTag) -ForegroundColor DarkGray
}

$demoLines = $envLines
$demoLines = Set-EnvKey -Lines $demoLines -Key 'DB_NAME' -Value 'mythfood_demo_identity'
foreach ($svc in $services) {
    if ($svc -eq 'upload') { continue }   # upload-service khong dung DB
    $key = 'DB_NAME_' + $svc.ToUpper()
    $demoLines = Set-EnvKey -Lines $demoLines -Key $key -Value "mythfood_demo_$svc"
}
[System.IO.File]::WriteAllLines((Join-Path $repoRoot $DemoEnvFile), $demoLines, $utf8)
Write-Host ("  ok  {0}: DB_NAME* -> mythfood_demo_*" -f $DemoEnvFile) -ForegroundColor DarkGray

# ---------------------------------------------------------------------------
# [4] Kiem chung
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[4] Kiem chung 2 file env...' -ForegroundColor Yellow
foreach ($file in @($EnvFile, $DemoEnvFile)) {
    $lines = [System.IO.File]::ReadAllLines((Join-Path $repoRoot $file))
    $dbLines = @($lines | Where-Object { $_ -match '^DB_NAME(_[A-Z]+)?=' })
    $tagLine = @($lines | Where-Object { $_ -match '^TAG=' })
    Write-Host ("  {0}: {1} bien DB_NAME, {2}" -f $file, $dbLines.Count, ($tagLine -join '')) -ForegroundColor DarkGray
}
Write-Host ''
Write-Host 'Buoc tiep theo: .\scripts\db\create-demo-dbs.ps1' -ForegroundColor Cyan
Write-Host ''
