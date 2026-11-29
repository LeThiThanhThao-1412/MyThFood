# Cho phep chay tren bo CSDL khac (vd demo: -IdentityDb mythfood_demo_identity -WalletDb mythfood_demo_wallet)
[CmdletBinding()]
param(
    [string]$IdentityDb = "mythfood_identity",
    [string]$WalletDb = "mythfood_wallet"
)

$ErrorActionPreference = "Continue"
$identityUrl = "http://localhost:3001/api/v1"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  Creating Admin Account" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

$adminPhone = "+84901112233"
$adminPass = "Admin@123"

# Register Admin
Write-Host "`n[1] Registering admin account..." -ForegroundColor Yellow

$adminRegisterBody = @{
    phoneNumber = $adminPhone
    fullName = "Admin Master"
    password = $adminPass
    email = "admin@mythfood.com"
    roles = @("ADMIN")
} | ConvertTo-Json

try {
    $ar = Invoke-RestMethod -Uri "$identityUrl/auth/register" -Method Post -Body $adminRegisterBody -ContentType "application/json"
    Write-Host "  Admin registered: $($ar.data.user.fullName) (ID: $($ar.data.user.id))" -ForegroundColor Green
} catch {
    if ($_.Exception.Response.StatusCode -eq 409) {
        Write-Host "  Admin already exists" -ForegroundColor Yellow
    } else {
        Write-Host "  Register error: $($_.Exception.Message)" -ForegroundColor Red
    }
}

# Login Admin
Write-Host "`n[2] Logging in as admin..." -ForegroundColor Yellow

$adminLoginBody = @{ 
    phoneNumber = $adminPhone
    password = $adminPass 
} | ConvertTo-Json

try {
    $adminLoginResp = Invoke-RestMethod -Uri "$identityUrl/auth/login" -Method Post -Body $adminLoginBody -ContentType "application/json"
    $adminToken = $adminLoginResp.data.accessToken
    $adminUserId = $adminLoginResp.data.user.id
    
    Write-Host "  Admin logged in successfully!" -ForegroundColor Green
    Write-Host "  User ID: $adminUserId" -ForegroundColor Gray
    Write-Host "  Token: $($adminToken.Substring(0, 30))..." -ForegroundColor Gray
} catch {
    Write-Host "  Login error: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

# FIX: self-registration sanitizes ADMIN -> CONSUMER (ADMIN cannot self-register).
# There is no admin role-assignment API yet, so force-set the role directly in DB.
Write-Host "`n[3] Setting ADMIN role in database..." -ForegroundColor Yellow
$setRoleSql = "UPDATE users SET roles = 'CONSUMER,ADMIN' WHERE phone_number = '$adminPhone';"
try {
    $setRoleSql | docker exec -i mythfood-postgres psql -U mythfood -d $IdentityDb | Out-Null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "  Role set to ADMIN" -ForegroundColor Green
    } else {
        throw "docker exec psql exited with code $LASTEXITCODE"
    }
} catch {
    Write-Host "  [WARN] Could not set role: $($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host "  Manual fix (copy-paste into PowerShell):" -ForegroundColor Yellow
    Write-Host ('    "UPDATE users SET roles = ''CONSUMER,ADMIN'' WHERE phone_number = ''+84901112233'';" | docker exec -i mythfood-postgres psql -U mythfood -d ' + $IdentityDb)
}

# Seed the admin (platform) wallet with 100,000,000 VND so the admin portal
# dashboard has money to work with (settlement / compensation flows).
# Idempotent: running this twice keeps the balance at exactly 100,000,000.
Write-Host "`n[4] Seeding admin wallet balance (100,000,000 VND)..." -ForegroundColor Yellow
$seedWalletSql = Join-Path $PSScriptRoot "seed-admin-wallet.sql"
$seedWalletRemote = "/tmp/seed-admin-wallet.sql"
try {
    if (-not (Test-Path $seedWalletSql)) {
        throw "SQL file not found: $seedWalletSql"
    }
    # Byte-safe loading (see scripts/README.md): copy into container, then psql -f
    docker cp $seedWalletSql "mythfood-postgres:$seedWalletRemote" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "docker cp exited with code $LASTEXITCODE"
    }
    docker exec -i mythfood-postgres psql -U mythfood -d $WalletDb -v ON_ERROR_STOP=1 -f $seedWalletRemote
    if ($LASTEXITCODE -ne 0) {
        throw "docker exec psql exited with code $LASTEXITCODE"
    }
    Write-Host "  Admin wallet balance = 100,000,000 VND" -ForegroundColor Green
} catch {
    Write-Host "  [WARN] Could not seed admin wallet: $($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host "  Manual fix (copy-paste into PowerShell):" -ForegroundColor Yellow
    Write-Host ('    docker cp scripts\seed-admin-wallet.sql mythfood-postgres:/tmp/seed-admin-wallet.sql; docker exec -i mythfood-postgres psql -U mythfood -d ' + $WalletDb + ' -v ON_ERROR_STOP=1 -f /tmp/seed-admin-wallet.sql')
}

# Summary
Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "  ADMIN ACCOUNT READY" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "  Phone: $adminPhone" -ForegroundColor Green
Write-Host "  Pass:  $adminPass" -ForegroundColor Green
Write-Host "  Role:  ADMIN" -ForegroundColor Gray
Write-Host "  Wallet: PLATFORM_DEFAULT (PLATFORM) = 100,000,000 VND" -ForegroundColor Gray
Write-Host "  App:   http://localhost:4004" -ForegroundColor Gray
Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan