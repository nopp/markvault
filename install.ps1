# MarkVault one-line installer for Windows (PowerShell)
# Usage:
#   irm https://github.com/nopp/markvault/releases/latest/download/install.ps1 | iex

$ErrorActionPreference = "Stop"

$Repo = "nopp/markvault"
$Version = $env:MARKVAULT_VERSION

Write-Host "==> Resolving latest MarkVault release..." -ForegroundColor Yellow

if (-not $Version) {
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ "User-Agent" = "MarkVault-Installer" }
    $Tag = $release.tag_name
} else {
    $Tag = if ($Version.StartsWith("v")) { $Version } else { "v$Version" }
}

if (-not $Tag) {
    throw "Could not determine MarkVault release tag."
}

$Ver = $Tag.TrimStart("v")
$InstallerName = "MarkVault_${Ver}_x64-setup.exe"
$DownloadUrl = "https://github.com/$Repo/releases/download/$Tag/$InstallerName"
$TempFile = Join-Path $env:TEMP $InstallerName

Write-Host "==> Downloading MarkVault $Tag ($InstallerName)..." -ForegroundColor Yellow
Invoke-WebRequest -Uri $DownloadUrl -OutFile $TempFile -UseBasicParsing

Write-Host "==> Launching installer..." -ForegroundColor Yellow
if ($env:MARKVAULT_SILENT -eq "1") {
    Start-Process -FilePath $TempFile -ArgumentList "/S" -Wait
} else {
    Start-Process -FilePath $TempFile -Wait
}

Remove-Item -Path $TempFile -Force -ErrorAction SilentlyContinue
Write-Host "✓ MarkVault $Tag installation complete." -ForegroundColor Green
