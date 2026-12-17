# =============================================================================
# DÙNG CHUNG CHO F1–F4: dừng / khởi động lại MỘT dịch vụ (§8.2 bước 2 và 4)
#
# Luôn chờ dịch vụ healthy trở lại sau khi start (tối đa 90 s) để run kế tiếp
# không bị ảnh hưởng — cổng 1 của §2.2 sẽ chặn nếu còn thiếu dịch vụ healthy.
#
# Harness gọi:  & stop-service.ps1 -RunDir <logs\<RunId>> -Phase apply|revert
#               (qua các tệp F1.ps1 … F4.ps1, mỗi tệp ghim một dịch vụ)
# =============================================================================
param(
    [Parameter(Mandatory = $true)][string]$RunDir,
    [ValidateSet('apply', 'revert')][string]$Phase = 'apply',
    [Parameter(Mandatory = $true)][string]$Service,
    [string]$Label = 'F?'
)

$ErrorActionPreference = 'Continue'
$log = Join-Path $RunDir 'fault-log.txt'
# Bản ghi máy đọc được (bổ sung 02/12/2026, §14.7): mốc yêu cầu/hoàn tất của
# TỪNG pha, để fault-window.js biết chính xác dịch vụ chết từ lúc nào — kể cả
# khi bước chờ healthy kéo dài 90 s làm lệch mốc so với fault.json.
$recordPath = Join-Path $RunDir 'stop-service.json'
$record = [ordered]@{ service = $Service; label = $Label; phases = @() }
if (Test-Path -LiteralPath $recordPath) {
    try {
        $existing = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
        if ($existing.phases) { $record.phases = @($existing.phases) }
    } catch { }
}
function Write-Record {
    [System.IO.File]::WriteAllText($recordPath, (($record | ConvertTo-Json -Depth 5) + "`n"),
        (New-Object System.Text.UTF8Encoding($false)))
}
$timestamp = (Get-Date).ToUniversalTime().ToString('o')

if ($Phase -eq 'apply') {
    docker stop $Service 2>&1 | Out-Null
    $exit = $LASTEXITCODE
    $stoppedAt = (Get-Date).ToUniversalTime().ToString('o')
    "{0} {1} apply  docker stop {2} -> exit {3} (xong lúc {4})" -f $timestamp, $Label, $Service, $exit, $stoppedAt |
        Add-Content -LiteralPath $log -Encoding UTF8
    $record.phases = @($record.phases) + [ordered]@{
        phase       = 'apply'
        requestedAt = $timestamp
        doneAt      = $stoppedAt
        exitCode    = $exit
        healthy     = $null
    }
    Write-Record
}
else {
    docker start $Service 2>&1 | Out-Null
    $exit = $LASTEXITCODE
    $startedAt = (Get-Date).ToUniversalTime().ToString('o')
    $healthy = $false
    $healthyAt = $null
    for ($i = 0; $i -lt 45; $i++) {
        Start-Sleep -Seconds 2
        $state = (docker inspect --format '{{.State.Health.Status}}' $Service 2>$null | Out-String).Trim()
        if ($state -eq 'healthy') { $healthy = $true; $healthyAt = (Get-Date).ToUniversalTime().ToString('o'); break }
    }
    "{0} {1} revert docker start {2} -> exit {3}, healthy={4} (xong lúc {5})" -f $timestamp, $Label, $Service, $exit, $healthy, $startedAt |
        Add-Content -LiteralPath $log -Encoding UTF8
    $record.phases = @($record.phases) + [ordered]@{
        phase       = 'revert'
        requestedAt = $timestamp
        doneAt      = $startedAt
        exitCode    = $exit
        healthy     = $healthy
        healthyAt   = $healthyAt
    }
    Write-Record
}
