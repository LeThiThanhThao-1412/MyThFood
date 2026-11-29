# =============================================================================
# MyThFood - Chuyen backend giua 2 bo CSDL chi bang 1 lenh (buoc 4/4)
#
#   .\scripts\db\use-db.ps1 -Mode status   # xem dang chay bo CSDL nao (MAC DINH, khong doi gi)
#   .\scripts\db\use-db.ps1 -Mode demo     # chay tren 14 CSDL mythfood_demo_* (RONG)
#   .\scripts\db\use-db.ps1 -Mode nckh     # chay tren 14 CSDL mythfood_* (du lieu NCKH)
#
# Co che (Plan A - tuan tu):
#   - 1 container postgres duy nhat, 2 BO CSDL nam canh nhau trong cung volume.
#     `docker compose --env-file .env.demo up -d --no-deps <14 service>` chi tao lai
#     14 container nghiep vu voi bien DATABASE_NAME tro sang mythfood_demo_*.
#   - Postgres / Redis / Kafka / Zookeeper / Kong KHONG bi tao lai (giu nguyen,
#     khong downtime, khong mat du lieu).
#   - Image duoc pin qua TAG trong env file -> khong build lai, khong doi version.
#
# CANH BAO: khong bao gio chay `docker compose down -v` hay
#           `docker volume rm mythfood_postgres_data`.
# =============================================================================
[CmdletBinding()]
param(
    [ValidateSet('demo', 'nckh', 'status')]
    [string]$Mode = 'status',
    [switch]$NoWait,
    [int]$WaitSeconds = 300,
    [string]$Container = 'mythfood-postgres',
    [string]$DbUser = 'mythfood'
)

$ErrorActionPreference = 'Continue'
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $repoRoot

# 14 service co CSDL (upload-service khong co DB -> khong tao lai)
$dbServices = @(
    'identity', 'consumer', 'merchant', 'order', 'inventory', 'payment',
    'driver', 'dispatch', 'wallet', 'review', 'promotion', 'notification',
    'resolution', 'chat'
)
$portOf = @{
    'identity' = 3001; 'consumer' = 3002; 'merchant' = 3003; 'order' = 3004
    'inventory' = 3005; 'payment' = 3006; 'driver' = 3007; 'dispatch' = 3008
    'wallet' = 3009; 'upload' = 3010; 'review' = 3011; 'promotion' = 3012
    'notification' = 3013; 'resolution' = 3014; 'chat' = 3015
}
$envFileOf = @{ 'demo' = '.env.demo'; 'nckh' = '.env' }

function Invoke-Psql {
    param([string]$Database, [string]$Sql)
    # Khong dung 2>&1: PowerShell 5.1 in stderr cua lenh native thanh 2 ban
    # (ban tho + ban CategoryInfo) -> so lieu bi nhan doi / sai. Ghi stderr ra file.
    $errFile = [System.IO.Path]::GetTempFileName()
    try {
        $out = docker exec $Container psql -U $DbUser -d $Database -tAc $Sql 2>$errFile
        $code = $LASTEXITCODE
        $err = ''
        if (Test-Path -LiteralPath $errFile) { $err = (Get-Content -LiteralPath $errFile -Raw) }
        if ($code -ne 0) {
            $msg = (($err + [Environment]::NewLine + ($out | Out-String))).Trim()
            throw ("psql loi tren '{0}': {1}" -f $Database, $msg)
        }
        return (($out | Out-String).Trim())
    } finally {
        Remove-Item -LiteralPath $errFile -ErrorAction SilentlyContinue
    }
}

function Get-ServiceDb {
    param([string]$Service)
    $name = "mythfood-$Service-service"
    $out = docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' $name 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    $line = @($out | Where-Object { $_ -match '^DATABASE_NAME=' }) | Select-Object -First 1
    if (-not $line) { return $null }
    return (($line -replace '^DATABASE_NAME=', '').Trim())
}

function Test-PortOpen {
    param([string]$TargetPort, [int]$TimeoutMs = 1500)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect('127.0.0.1', $TargetPort, $null, $null)
        if (-not $iar.AsyncWaitHandle.WaitOne($TimeoutMs)) { return $false }
        $client.EndConnect($iar)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Show-State {
    $rows = foreach ($svc in $dbServices) {
        $db = Get-ServiceDb -Service $svc
        $mode = 'NCKH'
        if ($db -match '^mythfood_demo_') { $mode = 'DEMO' }
        elseif ($db -notmatch '^mythfood_') { $mode = '???' }
        [pscustomobject]@{ Service = $svc; Database = $db; BoDuLieu = $mode }
    }

    $demoNames = @($rows | Where-Object { $_.BoDuLieu -eq 'DEMO' }).Count
    $nckhNames = @($rows | Where-Object { $_.BoDuLieu -eq 'NCKH' }).Count
    $current = if ($demoNames -eq $rows.Count) { 'DEMO' }
               elseif ($nckhNames -eq $rows.Count) { 'NCKH' }
               elseif ($demoNames -eq 0 -and $nckhNames -eq 0) { 'KHONG XAC DINH' }
               else { 'TRON LAN (can chay lai use-db.ps1)' }

    Write-Host ''
    Write-Host '========================================' -ForegroundColor Cyan
    Write-Host '  TRANG THAI BO DU LIEU DANG CHAY' -ForegroundColor Cyan
    Write-Host '========================================' -ForegroundColor Cyan
    $color = if ($current -eq 'DEMO') { 'Magenta' } elseif ($current -eq 'NCKH') { 'Green' } else { 'Red' }
    Write-Host ("  Che do: {0}" -f $current) -ForegroundColor $color
    Write-Host ''
    $rows | Format-Table -AutoSize | Out-String | Write-Host

    $orderDb = ($rows | Where-Object { $_.Service -eq 'order' }).Database
    $identityDb = ($rows | Where-Object { $_.Service -eq 'identity' }).Database
    if ($orderDb) {
        $orders = Invoke-Psql -Database $orderDb -Sql 'select count(*) from orders'
        Write-Host ("  {0}.orders = {1}" -f $orderDb, $orders) -ForegroundColor $color
    }
    if ($identityDb) {
        $users = Invoke-Psql -Database $identityDb -Sql 'select count(*) from users'
        Write-Host ("  {0}.users  = {1}" -f $identityDb, $users) -ForegroundColor $color
    }
    Write-Host ''
    return $current
}

# ===========================================================================
# status: chi doc, khong thay doi gi  (day la che do MAC DINH khi goi khong tham so)
# ===========================================================================
if ($Mode -eq 'status') {
    Show-State | Out-Null
    Write-Host '  (che do status: chi XEM, khong thay doi gi)' -ForegroundColor DarkGray
    Write-Host '  Chuyen bo du lieu:' -ForegroundColor DarkGray
    Write-Host '    .\scripts\db\use-db.ps1 -Mode demo    # chay tren 14 CSDL mythfood_demo_*' -ForegroundColor Cyan
    Write-Host '    .\scripts\db\use-db.ps1 -Mode nckh    # chay tren 14 CSDL mythfood_* (NCKH)' -ForegroundColor Cyan
    Write-Host ''
    return
}

# ===========================================================================
# demo / nckh: tao lai 14 container nghiep vu voi bo CSDL tuong ung
# ===========================================================================
$envFile = $envFileOf[$Mode]
$targetPrefix = if ($Mode -eq 'demo') { 'mythfood_demo_' } else { 'mythfood_' }

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host ("  CHUYEN SANG BO DU LIEU: {0}" -f $Mode.ToUpper()) -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan
Write-Host ("  - env file  : {0}" -f $envFile)
Write-Host ("  - CSDL dich : {0}<service>" -f $targetPrefix)
Write-Host ''

# [1] Kiem tra tien dieu kien
Write-Host '[1] Kiem tra tien dieu kien...' -ForegroundColor Yellow
if (-not (Test-Path -LiteralPath $envFile)) {
    throw ("Khong tim thay {0}. Voi che do demo, chay truoc: .\scripts\db\init-demo-env.ps1" -f $envFile)
}
$running = (docker inspect -f '{{.State.Running}}' $Container 2>$null | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $running -ne 'true') {
    throw "Container '$Container' khong chay. Chay: docker compose up -d postgres redis kafka zookeeper gateway"
}
$dbList = (Invoke-Psql -Database 'postgres' -Sql 'select datname from pg_database') -split "`n" | ForEach-Object { $_.Trim() }
$missing = @()
foreach ($svc in $dbServices) {
    $db = "$targetPrefix$svc"
    if ($dbList -notcontains $db) { $missing += $db }
}
if ($missing.Count -gt 0) {
    if ($Mode -eq 'demo') {
        throw ("Thieu CSDL demo: {0}. Chay: .\scripts\db\create-demo-dbs.ps1" -f ($missing -join ', '))
    }
    throw ("Thieu CSDL NCKH: {0}. Kiem tra lai backend/volume truoc khi tiep tuc." -f ($missing -join ', '))
}
$tagLine = @([System.IO.File]::ReadAllLines((Join-Path $repoRoot $envFile)) | Where-Object { $_ -match '^TAG=' }) | Select-Object -First 1
Write-Host ("  ok  14 CSDL dich ton tai; {0}" -f ($(if ($tagLine) { $tagLine } else { 'TAG=latest' }))) -ForegroundColor DarkGray

# [2] Tao lai 14 container nghiep vu (khong build, khong dung toi ha tang)
Write-Host ''
Write-Host '[2] Tao lai 14 container nghiep vu (postgres/redis/kafka/kong giu nguyen)...' -ForegroundColor Yellow
$svcArgs = $dbServices | ForEach-Object { "$_-service" }
docker compose --env-file $envFile up -d --no-deps --no-build @svcArgs
if ($LASTEXITCODE -ne 0) {
    throw ("docker compose up that bai (ma {0}). Xem log phia tren." -f $LASTEXITCODE)
}

# [3] Cho service san sang
if (-not $NoWait) {
    Write-Host ''
    Write-Host ("[3] Cho 14 service san sang (toi da {0}s)..." -f $WaitSeconds) -ForegroundColor Yellow
    $deadline = (Get-Date).AddSeconds($WaitSeconds)
    $allUp = $false
    while ((Get-Date) -lt $deadline) {
        $upCount = 0
        foreach ($svc in $dbServices) {
            $status = (docker inspect -f '{{.State.Status}}' "mythfood-$svc-service" 2>$null | Out-String).Trim()
            if ($status -eq 'running') { $upCount++ }
        }
        $openPorts = 0
        foreach ($svc in $dbServices) {
            if (Test-PortOpen -TargetPort $portOf[$svc]) { $openPorts++ }
        }
        if ($upCount -eq $dbServices.Count -and $openPorts -eq $dbServices.Count) {
            $allUp = $true
            break
        }
        Write-Host ("  ... running {0}/14, port {1}/14" -f $upCount, $openPorts) -ForegroundColor DarkGray
        Start-Sleep -Seconds 5
    }
    if (-not $allUp) {
        Write-Host '  [WARN] Chua du 14 service/port trong thoi gian cho. Xem: docker compose --env-file '"$envFile"' ps' -ForegroundColor Yellow
    } else {
        # Kiem tra o muc ung dung: GET /api/v1/orders phai tra 401 (guard da nap)
        $code = 0
        for ($i = 0; $i -lt 12; $i++) {
            try {
                $resp = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 'http://localhost:3004/api/v1/orders'
                $code = [int]$resp.StatusCode
            } catch {
                if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
            }
            if ($code -eq 401) { break }
            Start-Sleep -Seconds 5
        }
        if ($code -eq 401) {
            Write-Host '  ok  14/14 service running, GET /api/v1/orders = 401' -ForegroundColor Green
        } else {
            Write-Host ("  [WARN] GET /api/v1/orders tra {0} (ky vong 401)" -f $code) -ForegroundColor Yellow
        }
    }
}

# [4] Bao cao trang thai sau khi chuyen
$current = Show-State
Write-Host '========================================' -ForegroundColor Green
Write-Host ("  DANG CHAY BO DU LIEU: {0}" -f $current) -ForegroundColor Green
Write-Host '========================================' -ForegroundColor Green
if ($current -eq 'DEMO') {
    Write-Host '  Goi y tiep theo: .\scripts\db\seed-demo.ps1  (tao admin + tai khoan test)' -ForegroundColor Cyan
} elseif ($current -eq 'NCKH') {
    Write-Host '  Du lieu NCKH da tro lai (14 CSDL mythfood_*).' -ForegroundColor Cyan
}
Write-Host ''

