# =============================================================================
# MyThFood - Sao luu toan bo du lieu NCKH (14 CSDL mythfood_*) ra file .dump
#
#   .\scripts\db\backup-nckh.ps1
#   .\scripts\db\backup-nckh.ps1 -OutDir D:\MyThFood\backups\truoc-demo
#
# Vi sao phai chay script nay truoc khi lam bat cu thu gi voi database:
#   - Volume `mythfood_postgres_data` la noi DUY NHAT chua du lieu NCKH
#     (51k+ don hang). `docker compose down -v`, `docker volume rm`,
#     `docker system prune --volumes` se xoa sach volume nay.
#   - `pg_dump -Fc` ghi truc tiep BEN TRONG container roi `docker cp` ra
#     ngoai: dump dang binary KHONG duoc redirect qua PowerShell (redirect
#     cua PS 5.1 lam hong byte).
#
# Ket qua: <OutDir>\mythfood_<svc>.dump (14 file) + globals.sql
#          + counts-before.txt + RESTORE.md
# =============================================================================
[CmdletBinding()]
param(
    [string]$OutDir,
    [string]$Container = 'mythfood-postgres',
    [string]$DbUser = 'mythfood'
)

$ErrorActionPreference = 'Continue'

# 14 CSDL nghiep vu cua NCKH (moi service 1 DB)
$nckhDbs = @(
    'identity', 'consumer', 'merchant', 'order', 'inventory', 'payment',
    'driver', 'dispatch', 'wallet', 'review', 'promotion', 'notification',
    'resolution', 'chat'
)

if (-not $OutDir) {
    $OutDir = Join-Path 'D:\MyThFood\backups' ('nckh-' + (Get-Date -Format 'yyyyMMdd-HHmm'))
}

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  SAO LUU DU LIEU NCKH (14 CSDL)' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan
Write-Host ("  Nguon : postgres:5432 (container {0})" -f $Container)
Write-Host ("  Dich  : {0}" -f $OutDir)
Write-Host ''

# ---------------------------------------------------------------------------
# [1] Kiem tra container postgres dang chay
# ---------------------------------------------------------------------------
Write-Host '[1] Kiem tra container postgres...' -ForegroundColor Yellow
$running = (docker inspect -f '{{.State.Running}}' $Container 2>$null | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $running -ne 'true') {
    throw "Container '$Container' khong chay. Bat lai backend truoc khi sao luu (docker compose up -d postgres)."
}
Write-Host '  ok  container dang chay' -ForegroundColor DarkGray

# ---------------------------------------------------------------------------
# [2] Chup so lieu doi chieu (chung minh du lieu NCKH khong bi thay doi)
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[2] Chup so lieu doi chieu truoc khi sao luu...' -ForegroundColor Yellow
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$ordersCount = (docker exec $Container psql -U $DbUser -d mythfood_order -tAc 'select count(*) from orders' | Out-String).Trim()
$itemsCount  = (docker exec $Container psql -U $DbUser -d mythfood_order -tAc 'select count(*) from order_items' | Out-String).Trim()
$usersCount  = (docker exec $Container psql -U $DbUser -d mythfood_identity -tAc 'select count(*) from users' | Out-String).Trim()
$snapshot = @(
    ('# So lieu doi chieu truoc khi sao luu - ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')),
    ('orders      = ' + $ordersCount),
    ('order_items = ' + $itemsCount),
    ('users       = ' + $usersCount)
)
[System.IO.File]::WriteAllLines((Join-Path $OutDir 'counts-before.txt'), $snapshot, (New-Object System.Text.UTF8Encoding($false)))
Write-Host ("  ok  orders={0}  order_items={1}  users={2}" -f $ordersCount, $itemsCount, $usersCount) -ForegroundColor DarkGray

# ---------------------------------------------------------------------------
# [3] pg_dump -Fc tung DB, ghi BEN TRONG container
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[3] Dang dump 14 CSDL (co the mat 1-3 phut)...' -ForegroundColor Yellow
$dbList = ($nckhDbs | ForEach-Object { "mythfood_$_" }) -join ' '
$remoteScript = "set -e; rm -rf /tmp/nckh-backup; mkdir -p /tmp/nckh-backup; " +
    "for db in $dbList; do pg_dump -U $DbUser -Fc -d `$db -f /tmp/nckh-backup/`$db.dump; done; " +
    "pg_dumpall -U $DbUser --globals-only -f /tmp/nckh-backup/globals.sql; " +
    "ls -l /tmp/nckh-backup"

docker exec $Container sh -c $remoteScript
if ($LASTEXITCODE -ne 0) {
    throw "pg_dump that bai (ma thoat $LASTEXITCODE). Khong tiep tuc."
}
Write-Host '  ok  dump xong trong container' -ForegroundColor DarkGray

# ---------------------------------------------------------------------------
# [4] Copy file dump ra ngoai (byte-safe)
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[4] Copy file dump ra ngoai...' -ForegroundColor Yellow
docker cp "${Container}:/tmp/nckh-backup/." $OutDir | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "docker cp that bai (ma thoat $LASTEXITCODE). Kiem tra quyen ghi vao $OutDir."
}

# ---------------------------------------------------------------------------
# [5] Kiem chung: du 14 file .dump, khong file nao 0 byte
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[5] Kiem chung file sao luu...' -ForegroundColor Yellow
$dumps = @(Get-ChildItem -LiteralPath $OutDir -Filter '*.dump' -File)
$empty = @($dumps | Where-Object { $_.Length -le 0 })
if ($dumps.Count -ne $nckhDbs.Count) {
    throw ("Thieu file dump: chi co {0}/{1} file trong {2}" -f $dumps.Count, $nckhDbs.Count, $OutDir)
}
if ($empty.Count -gt 0) {
    throw ("File dump rong: {0}" -f (($empty | ForEach-Object { $_.Name }) -join ', '))
}
$totalMb = [math]::Round((($dumps | Measure-Object -Property Length -Sum).Sum / 1MB), 1)
Write-Host ("  ok  {0}/{1} file .dump, tong {2} MB" -f $dumps.Count, $nckhDbs.Count, $totalMb) -ForegroundColor Green

$dumps | Sort-Object Name |
    Select-Object Name, @{ n = 'SizeMB'; e = { [math]::Round($_.Length / 1MB, 2) } },
        @{ n = 'SHA256'; e = { (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.Substring(0, 16) } } |
    Format-Table -AutoSize | Out-String | Write-Host

# ---------------------------------------------------------------------------
# [6] Ghi huong dan khoi phuc (RESTORE.md)
# ---------------------------------------------------------------------------
$restoreMd = @'
# Khoi phuc du lieu NCKH

Sao luu luc: __TIME__
Nguon: container mythfood-postgres, user mythfood, 14 CSDL mythfood_*.
So lieu doi chieu truoc khi sao luu: orders=__ORDERS__, order_items=__ITEMS__, users=__USERS__

## 1. Copy dump vao lai container

    docker cp "D:\MyThFood\backups\__FOLDER__" mythfood-postgres:/tmp/nckh-restore

## 2. Khoi phuc 1 CSDL (vi du mythfood_order)

    docker exec mythfood-postgres pg_restore -U mythfood -d mythfood_order --clean --if-exists --no-owner /tmp/nckh-restore/mythfood_order.dump

## 3. Khoi phuc toan bo 14 CSDL

    $dbs = 'identity','consumer','merchant','order','inventory','payment','driver','dispatch','wallet','review','promotion','notification','resolution','chat'
    foreach ($d in $dbs) {
        docker exec mythfood-postgres pg_restore -U mythfood -d "mythfood_$d" --clean --if-exists --no-owner "/tmp/nckh-restore/mythfood_$d.dump"
    }

## 4. Kiem chung sau khoi phuc

    docker exec mythfood-postgres psql -U mythfood -d mythfood_order -c "select count(*) from orders"
    # ky vong: __ORDERS__
    docker exec mythfood-postgres psql -U mythfood -d mythfood_identity -c "select count(*) from users"
    # ky vong: __USERS__

## CANH BAO

- KHONG chay `docker compose down -v`, `docker volume rm mythfood_postgres_data`,
  `docker system prune --volumes`: volume `mythfood_postgres_data` chua toan bo du lieu NCKH.
- `globals.sql` chua hash mat khau cua role: khong commit, khong gui qua chat.
'@
$restoreMd = $restoreMd.Replace('__TIME__', (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')).
    Replace('__ORDERS__', $ordersCount).
    Replace('__ITEMS__', $itemsCount).
    Replace('__USERS__', $usersCount).
    Replace('__FOLDER__', (Split-Path -Leaf $OutDir))
[System.IO.File]::WriteAllText((Join-Path $OutDir 'RESTORE.md'), $restoreMd, (New-Object System.Text.UTF8Encoding($false)))
Write-Host ("  ok  huong dan khoi phuc: {0}" -f (Join-Path $OutDir 'RESTORE.md')) -ForegroundColor DarkGray

Write-Host ''
Write-Host '========================================' -ForegroundColor Green
Write-Host '  SAO LUU NCKH THANH CONG' -ForegroundColor Green
Write-Host '========================================' -ForegroundColor Green
Write-Host ("  Thu muc: {0}" -f $OutDir) -ForegroundColor Green
Write-Host '  Buoc tiep theo: .\scripts\db\init-demo-env.ps1' -ForegroundColor Cyan
Write-Host ''

