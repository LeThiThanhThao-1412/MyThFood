# ============================================================================
# Sinh bo icon PWA cho 4 app MyThFood (nen brand + dia trang + chu cai app).
# Bo icon chinh thuc co the thay the sau khi co logo that.
#
# Dung:
#   powershell -ExecutionPolicy Bypass -File scripts/generate-pwa-icons.ps1
#   powershell -ExecutionPolicy Bypass -File scripts/generate-pwa-icons.ps1 -App driver-app
#
# Ket qua cho moi app:
#   apps/<app>/public/icons/icon-192.png
#   apps/<app>/public/icons/icon-512.png
#   apps/<app>/public/icons/icon-maskable-512.png
#   apps/<app>/public/apple-touch-icon.png   (180x180, cho iOS)
# ============================================================================
param(
  [ValidateSet("all", "consumer-app", "driver-app", "merchant-app", "admin-portal")]
  [string]$App = "all"
)

Add-Type -AssemblyName System.Drawing

$appsRoot = Join-Path $PSScriptRoot "..\apps"

# Moi app: chu cai tren icon + mau nen gradient + mau chu (trung voi theme_color)
$appConfigs = @(
  @{ Name = "consumer-app"; Letter = "M"; Base1 = "#FF8F65"; Base2 = "#E55A2B"; Glyph = "#E55A2B" },
  @{ Name = "driver-app";   Letter = "D"; Base1 = "#4A9BFF"; Base2 = "#1B62D6"; Glyph = "#1B62D6" },
  @{ Name = "merchant-app"; Letter = "S"; Base1 = "#4ED08A"; Base2 = "#1E9E5C"; Glyph = "#1E9E5C" },
  @{ Name = "admin-portal"; Letter = "A"; Base1 = "#3B3F63"; Base2 = "#1A1A2E"; Glyph = "#1A1A2E" }
)

function ConvertTo-Color {
  param([string]$Hex)
  $h = $Hex.TrimStart("#")
  return [System.Drawing.Color]::FromArgb(
    255,
    [Convert]::ToInt32($h.Substring(0, 2), 16),
    [Convert]::ToInt32($h.Substring(2, 2), 16),
    [Convert]::ToInt32($h.Substring(4, 2), 16)
  )
}

function New-AppIcon {
  param(
    [int]$Size,
    [string]$Path,
    [string]$Letter,
    [System.Drawing.Color]$Base1,
    [System.Drawing.Color]$Base2,
    [System.Drawing.Color]$Glyph,
    [double]$PlateScale = 0.78
  )

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

  # Nen gradient thuong hieu
  $rect = New-Object System.Drawing.Rectangle -ArgumentList 0, 0, $Size, $Size
  $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush -ArgumentList @(
    $rect, $Base1, $Base2, [single]45
  )
  $g.FillRectangle($grad, $rect)

  # Dia trang giua icon
  $plate = [double]$Size * $PlateScale
  $offset = ([double]$Size - $plate) / 2
  $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $g.FillEllipse($white, [single]$offset, [single]$offset, [single]$plate, [single]$plate)

  # Chu cai dai dien app
  $fontSize = [single]([double]$Size * $PlateScale * 0.62)
  $font = New-Object System.Drawing.Font -ArgumentList @(
    "Segoe UI", $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel
  )
  $glyphBrush = New-Object System.Drawing.SolidBrush($Glyph)
  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = [System.Drawing.StringAlignment]::Center
  $fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
  $zero = [single]0
  $side = [single]$Size
  $area = New-Object System.Drawing.RectangleF -ArgumentList @($zero, $zero, $side, $side)
  $g.DrawString($Letter, $font, $glyphBrush, $area, $fmt)

  $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)

  $fmt.Dispose()
  $glyphBrush.Dispose()
  $font.Dispose()
  $white.Dispose()
  $grad.Dispose()
  $g.Dispose()
  $bmp.Dispose()
}

$targets = if ($App -eq "all") { $appConfigs } else { $appConfigs | Where-Object { $_.Name -eq $App } }

foreach ($cfg in $targets) {
  $appRoot = Join-Path $appsRoot $cfg.Name
  if (-not (Test-Path $appRoot)) {
    Write-Host "Bo qua (khong tim thay app): $($cfg.Name)"
    continue
  }

  $iconDir = Join-Path $appRoot "public\icons"
  New-Item -ItemType Directory -Force -Path $iconDir | Out-Null

  $base1 = ConvertTo-Color $cfg.Base1
  $base2 = ConvertTo-Color $cfg.Base2
  $glyph = ConvertTo-Color $cfg.Glyph
  $letter = $cfg.Letter

  New-AppIcon -Size 192 -Path (Join-Path $iconDir "icon-192.png") -Letter $letter -Base1 $base1 -Base2 $base2 -Glyph $glyph
  New-AppIcon -Size 512 -Path (Join-Path $iconDir "icon-512.png") -Letter $letter -Base1 $base1 -Base2 $base2 -Glyph $glyph
  # Maskable: noi dung trong safe zone ~80% de OS khong cat
  New-AppIcon -Size 512 -Path (Join-Path $iconDir "icon-maskable-512.png") -Letter $letter -Base1 $base1 -Base2 $base2 -Glyph $glyph -PlateScale 0.6
  # iOS apple-touch-icon
  New-AppIcon -Size 180 -Path (Join-Path $appRoot "public\apple-touch-icon.png") -Letter $letter -Base1 $base1 -Base2 $base2 -Glyph $glyph

  Write-Host "Da sinh icon PWA cho $($cfg.Name) -> $iconDir"
}
