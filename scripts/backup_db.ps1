param(
    [string]$OutputDir = "",
    [string]$DbName = $env:POSTGRES_DB,
    [string]$DbUser = $env:POSTGRES_USER,
    [string]$DbHost = $env:POSTGRES_HOST,
    [string]$DbPort = $env:POSTGRES_PORT
)

if (-not $OutputDir) {
    $baseDir = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { $HOME }
    $OutputDir = Join-Path $baseDir "kds_group_backups"
}
if (-not $DbName) { $DbName = "kds_group" }
if (-not $DbUser) { $DbUser = "kds_user" }
if (-not $DbHost) { $DbHost = "127.0.0.1" }
if (-not $DbPort) { $DbPort = "5433" }

if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    throw "pg_dump was not found in PATH. Install PostgreSQL client tools first."
}

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$outFile = Join-Path $OutputDir "kds_${DbName}_${timestamp}.dump"

Write-Host "Creating compressed PostgreSQL backup (custom format) at $outFile..."
pg_dump -h $DbHost -p $DbPort -U $DbUser -F c -Z 6 -f $outFile $DbName
if ($LASTEXITCODE -ne 0) {
    if (Test-Path $outFile) { Remove-Item -Force $outFile -ErrorAction SilentlyContinue }
    throw "pg_dump failed with exit code $LASTEXITCODE"
}
if (-not (Test-Path $outFile) -or (Get-Item $outFile).Length -le 0) {
    if (Test-Path $outFile) { Remove-Item -Force $outFile -ErrorAction SilentlyContinue }
    throw "Backup file was not created or is empty: $outFile"
}
$sizeKb = [Math]::Round((Get-Item $outFile).Length / 1KB, 2)
Write-Host "Backup complete: $outFile ($sizeKb KB)"
