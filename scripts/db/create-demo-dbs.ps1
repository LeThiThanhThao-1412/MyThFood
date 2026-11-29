# =============================================================================
# MyThFood - Tao 14 CSDL DEMO RONG tren cung Postgres (buoc 3/4)
#
#   .\scripts\db\create-demo-dbs.ps1              # tao (idempotent)
#   .\scripts\db\create-demo-dbs.ps1 -SkipSchema  # chi tao DB trong, khong clone schema
#   .\scripts\db\create-demo-dbs.ps1 -Reset       # XOA va tao lai 14 DB DEMO
#   .\scripts\db\create-demo-dbs.ps1 -RequireEmpty # bat buoc CA 14 DB rong (ke ca DB da seed)
#
# DB demo  : mythfood_demo_<service>   (RONG, chi co schema + du lieu tham chieu)
# DB NCKH  : mythfood_<service>        (KHONG bi ghi/xoa boi script nay)
#
# An toan:
#   - Moi cau lenh DDL/CREATE/DROP deu phai qua kiem tra whitelist
#     ^mythfood_demo_[a-z]+$ -> khong the cham vao mythfood_* cua NCKH.
#   - -Reset chi xoa dung 14 ten demo trong danh sach.
#   - Script KHONG dung docker volume, KHONG dung `compose down -v`.
# =============================================================================
[CmdletBinding()]
param(
    [switch]$Reset,
    [switch]$SkipSchema,
    # Chi bat buoc rong voi DB vua tao/clone trong lan chay nay (mac dinh).
    # Them -RequireEmpty de bat buoc ca 14 DB rong (dung khi kiem tra ban giao).
    [switch]$RequireEmpty,
    [string]$SourcePrefix = 'mythfood_',
    [string]$DemoPrefix = 'mythfood_demo_',
    [string]$Container = 'mythfood-postgres',
    [string]$DbUser = 'mythfood'
)

$ErrorActionPreference = 'Continue'

# upload-service khong dung database
$services = @(
    'identity', 'consumer', 'merchant', 'order', 'inventory', 'payment',
    'driver', 'dispatch', 'wallet', 'review', 'promotion', 'notification',
    'resolution', 'chat'
)

$demoDbPattern = '^mythfood_demo_[a-z]+$'

function Invoke-Psql {
    param(
        [string]$Database,
        [string]$Sql,
        [switch]$AllowEmpty
    )
    $out = docker exec $Container psql -U $DbUser -d $Database -tAc $Sql 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw ("psql loi tren '{0}': {1}" -f $Database, (($out | Out-String).Trim()))
    }
    return (($out | Out-String).Trim())
}

function Assert-DemoDb {
    param([string]$Name)
    if ($Name -notmatch $demoDbPattern) {
        throw ("Chan DDL: '{0}' khong khop whitelist {1}" -f $Name, $demoDbPattern)
    }
}

function Invoke-Shell {
    param([string]$Command)
    docker exec $Container sh -c $Command
    if ($LASTEXITCODE -ne 0) {
        throw ("lenh trong container that bai (ma {0}): {1}" -f $LASTEXITCODE, $Command)
    }
}

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  TAO 14 CSDL DEMO (RONG)' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan
Write-Host ("  Nguon schema : {0}<service>  (chi doc)" -f $SourcePrefix)
Write-Host ("  Dich         : {0}<service>  (rong)" -f $DemoPrefix)
Write-Host ''

# ---------------------------------------------------------------------------
# [1] Kiem tra container + du 14 CSDL nguon
# ---------------------------------------------------------------------------
Write-Host '[1] Kiem tra container va CSDL nguon...' -ForegroundColor Yellow
$running = (docker inspect -f '{{.State.Running}}' $Container 2>$null | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $running -ne 'true') {
    throw "Container '$Container' khong chay."
}
$sourceDbList = (Invoke-Psql -Database 'postgres' -Sql 'select datname from pg_database') -split "`n" | ForEach-Object { $_.Trim() }
foreach ($svc in $services) {
    $src = "$SourcePrefix$svc"
    if ($sourceDbList -notcontains $src) {
        throw "Khong tim thay CSDL nguon '$src'. Kiem tra lai backend truoc khi tao demo."
    }
}
Write-Host ("  ok  {0}/{1} CSDL nguon ton tai" -f $services.Count, $services.Count) -ForegroundColor DarkGray

# ---------------------------------------------------------------------------
# [2] -Reset: xoa 14 CSDL demo (co whitelist)
# ---------------------------------------------------------------------------
$existing = (Invoke-Psql -Database 'postgres' -Sql 'select datname from pg_database') -split "`n" | ForEach-Object { $_.Trim() }

if ($Reset) {
    Write-Host ''
    Write-Host '[2] -Reset: xoa 14 CSDL demo cu...' -ForegroundColor Yellow
    foreach ($svc in $services) {
        $db = "$DemoPrefix$svc"
        Assert-DemoDb -Name $db
        if ($existing -notcontains $db) {
            Write-Host ("  --  {0} khong ton tai" -f $db) -ForegroundColor DarkGray
            continue
        }
        $kill = "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$db' and pid <> pg_backend_pid()"
        Invoke-Psql -Database 'postgres' -Sql $kill | Out-Null
        Invoke-Psql -Database 'postgres' -Sql "drop database if exists $db" | Out-Null
        Write-Host ("  ok  da xoa {0}" -f $db) -ForegroundColor DarkGray
    }
    $existing = (Invoke-Psql -Database 'postgres' -Sql 'select datname from pg_database') -split "`n" | ForEach-Object { $_.Trim() }
} else {
    Write-Host ''
    Write-Host '[2] Khong dung -Reset: giu nguyen CSDL demo dang co' -ForegroundColor DarkGray
}

# ---------------------------------------------------------------------------
# [3] Tao CSDL demo (idempotent)
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[3] Tao CSDL demo...' -ForegroundColor Yellow
$created = @()
foreach ($svc in $services) {
    $db = "$DemoPrefix$svc"
    Assert-DemoDb -Name $db
    if ($existing -contains $db) {
        Write-Host ("  --  {0} da ton tai, bo qua" -f $db) -ForegroundColor DarkGray
        continue
    }
    Invoke-Psql -Database 'postgres' -Sql "create database $db owner $DbUser" | Out-Null
    Write-Host ("  ok  tao {0}" -f $db) -ForegroundColor Green
    $created += $db
}
Write-Host ("  ok  tao moi {0} CSDL" -f $created.Count) -ForegroundColor DarkGray

# ---------------------------------------------------------------------------
# [4] Clone schema (chi cau truc, khong du lieu) tu CSDL NCKH
# ---------------------------------------------------------------------------
if ($SkipSchema) {
    Write-Host ''
    Write-Host '[4] -SkipSchema: khong clone schema (service se tu tao khi khoi dong)' -ForegroundColor DarkGray
    $cloned = @()
} else {
    Write-Host ''
    Write-Host '[4] Clone schema tu CSDL NCKH (chi doc)...' -ForegroundColor Yellow
    $cloned = @()
    foreach ($svc in $services) {
        $src = "$SourcePrefix$svc"
        $dst = "$DemoPrefix$svc"
        Assert-DemoDb -Name $dst

        # Dem so bang cua dich: da co bang -> da clone truoc do, bo qua
        $dstTables = [int](Invoke-Psql -Database $dst -Sql "select count(*) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
        if ($dstTables -gt 0) {
            Write-Host ("  --  {0} da co {1} bang, bo qua clone" -f $dst, $dstTables) -ForegroundColor DarkGray
            continue
        }

        # -s : schema only | -O : bo OWNER | -x : bo GRANT/ACL
        Invoke-Shell -Command "pg_dump -U $DbUser -s -O -x -d $src | psql -q -U $DbUser -v ON_ERROR_STOP=1 -d $dst > /dev/null"
        $dstTables = [int](Invoke-Psql -Database $dst -Sql "select count(*) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
        $cloned += $dst
        Write-Host ("  ok  {0}: {1} bang" -f $dst, $dstTables) -ForegroundColor DarkGray
    }
}

# ---------------------------------------------------------------------------
# [5] Seed du lieu THAM CHIEU (khong phai du lieu nghiep vu)
#     delivery_option_configs (SAVER/FAST/PRIORITY) la cau hinh bat buoc
#     cua order-service; copy tu NCKH de demo co cung hanh vi tinh phi.
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[5] Seed du lieu tham chieu...' -ForegroundColor Yellow
$seedTable = 'delivery_option_configs'
$seedDb = "${DemoPrefix}order"
$rows = 0
$hasSeedTable = [int](Invoke-Psql -Database $seedDb -Sql "select count(*) from information_schema.tables where table_schema = 'public' and table_name = '$seedTable'")
if ($hasSeedTable -eq 0) {
    Write-Host ("  --  {0} khong co bang {1} -> bo qua" -f $seedDb, $seedTable) -ForegroundColor DarkGray
} else {
    $rows = [int](Invoke-Psql -Database $seedDb -Sql "select count(*) from $seedTable")
    if ($rows -gt 0) {
        Write-Host ("  --  {0}: da co {1} dong, bo qua" -f $seedTable, $rows) -ForegroundColor DarkGray
    } else {
        $srcOrder = "${SourcePrefix}order"
        Invoke-Shell -Command "pg_dump -U $DbUser -a --table=$seedTable -d $srcOrder | psql -q -U $DbUser -v ON_ERROR_STOP=1 -d $seedDb"
        $rows = [int](Invoke-Psql -Database $seedDb -Sql "select count(*) from $seedTable")
        Write-Host ("  ok  {0}: {1} dong (SAVER/FAST/PRIORITY)" -f $seedTable, $rows) -ForegroundColor Green
    }
}

# ---------------------------------------------------------------------------
# [6] Kiem chung: so bang khop NCKH, du lieu nghiep vu = 0
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '[6] Kiem chung...' -ForegroundColor Yellow
$tableCountSql = "select count(*) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'"
$report = foreach ($svc in $services) {
    $src = "$SourcePrefix$svc"
    $dst = "$DemoPrefix$svc"
    $srcTables = [int](Invoke-Psql -Database $src -Sql $tableCountSql)
    $dstTables = [int](Invoke-Psql -Database $dst -Sql $tableCountSql)
    [pscustomobject]@{
        Service  = $svc
        DemoTables = $dstTables
        NckhTables = $srcTables
        Match    = ($srcTables -eq $dstTables)
    }
}
$report | Format-Table -AutoSize | Out-String | Write-Host

$mismatch = @($report | Where-Object { -not $_.Match })
if ($mismatch.Count -gt 0) {
    throw ("So bang khong khop o: {0}. Chay lai voi -Reset de tao lai." -f (($mismatch | ForEach-Object { $_.Service }) -join ', '))
}

# Lop bao hiem: dem du lieu tung bang cua DB demo.
# CHI doc stdout (-tAc) — khong parse stderr/NOTICE: PowerShell 5.1 in stderr cua
# lenh native thanh 2 ban (ban tho + ban CategoryInfo) nen regex se bi trung/sai so.
$freshSet = @($created) + @($cloned)
$leftover = @()
foreach ($svc in $services) {
    $db = "$DemoPrefix$svc"
    $tableList = (Invoke-Psql -Database $db -Sql "select tablename from pg_tables where schemaname = 'public' order by tablename") -split "`n" |
        ForEach-Object { $_.Trim() } | Where-Object { $_ }
    foreach ($tbl in $tableList) {
        if ($tbl -eq $seedTable) { continue }
        $cnt = [int](Invoke-Psql -Database $db -Sql ("select count(*) from `"{0}`"" -f $tbl))
        if ($cnt -gt 0) {
            $leftover += [pscustomobject]@{
                Db     = $db
                Bang   = $tbl
                SoDong = $cnt
                MoiTao = ($freshSet -contains $db)
            }
        }
    }
}

$freshViolations = @($leftover | Where-Object { $_.MoiTao })
$keptData = @($leftover | Where-Object { -not $_.MoiTao })

if ($RequireEmpty) {
    $freshViolations = $leftover
    $keptData = @()
}

if ($freshViolations.Count -gt 0) {
    $detail = ($freshViolations | ForEach-Object { "$($_.Db).$($_.Bang)=$($_.SoDong)" }) -join ', '
    throw ("CSDL demo vua tao/clone nhung con du lieu nghiep vu: {0}. Chay lai voi -Reset." -f $detail)
}

if ($keptData.Count -gt 0) {
    Write-Host '  --  CSDL demo co san tu lan truoc (giu nguyen, KHONG bi xoa):' -ForegroundColor DarkGray
    foreach ($row in $keptData) {
        Write-Host ("      {0}.{1} = {2} dong" -f $row.Db, $row.Bang, $row.SoDong) -ForegroundColor DarkGray
    }
    Write-Host '  --  Muon lam sach: create-demo-dbs.ps1 -Reset  (hoac use-db.ps1 -Mode demo + seed-demo.ps1)' -ForegroundColor DarkGray
    Write-Host '  ok  DB vua tao trong lan nay deu rong' -ForegroundColor Green
} else {
    Write-Host '  ok  ca 14 CSDL demo rong (chi con du lieu tham chieu)' -ForegroundColor Green
}

$demoOrders = [int](Invoke-Psql -Database "${DemoPrefix}order" -Sql 'select count(*) from orders')
$demoUsers = [int](Invoke-Psql -Database "${DemoPrefix}identity" -Sql 'select count(*) from users')
$nckhOrders = [int](Invoke-Psql -Database "${SourcePrefix}order" -Sql 'select count(*) from orders')
$nckhUsers = [int](Invoke-Psql -Database "${SourcePrefix}identity" -Sql 'select count(*) from users')
Write-Host ("  ok  demo: orders={0}, users={1}, tham chieu {2}={3}" -f $demoOrders, $demoUsers, $seedTable, $rows) -ForegroundColor Green
Write-Host ("  ok  NCKH (chi doc): orders={0}, users={1}" -f $nckhOrders, $nckhUsers) -ForegroundColor Green

# Doi chieu voi so lieu da chup luc backup (neu co) -> chung minh NCKH khong doi
$lastBackup = Get-ChildItem -Path 'D:\MyThFood\backups' -Directory -Filter 'nckh-*' -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Select-Object -First 1
if ($lastBackup) {
    $countsFile = Join-Path $lastBackup.FullName 'counts-before.txt'
    if (Test-Path -LiteralPath $countsFile) {
        $expected = @{}
        foreach ($line in [System.IO.File]::ReadAllLines($countsFile)) {
            if ($line -match '^(\w+)\s*=\s*(\d+)') { $expected[$Matches[1]] = [int]$Matches[2] }
        }
        if ($expected['orders'] -and $expected['orders'] -ne $nckhOrders) {
            throw ("CANH BAO: so don NCKH doi tu {0} -> {1}" -f $expected['orders'], $nckhOrders)
        }
        if ($expected['users'] -and $expected['users'] -ne $nckhUsers) {
            throw ("CANH BAO: so user NCKH doi tu {0} -> {1}" -f $expected['users'], $nckhUsers)
        }
        Write-Host ("  ok  NCKH khop ban sao luu {0} (orders={1})" -f $lastBackup.Name, $nckhOrders) -ForegroundColor Green
    }
}

Write-Host ''
Write-Host '========================================' -ForegroundColor Green
if ($keptData.Count -gt 0) {
    Write-Host '  14 CSDL DEMO DA SAN SANG (dang co du lieu seed)' -ForegroundColor Green
} else {
    Write-Host '  14 CSDL DEMO DA SAN SANG (RONG)' -ForegroundColor Green
}
Write-Host '========================================' -ForegroundColor Green
Write-Host ("  demo: orders={0}, users={1}, {2}={3}" -f $demoOrders, $demoUsers, $seedTable, $rows) -ForegroundColor Green
Write-Host '  Buoc tiep theo: .\scripts\db\use-db.ps1 -Mode demo' -ForegroundColor Cyan
Write-Host ''


