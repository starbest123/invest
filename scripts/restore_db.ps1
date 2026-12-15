param(
    [Parameter(Mandatory = $true)]
    [string]$BackupFile,
    [string]$DbName = $env:POSTGRES_DB,
    [string]$DbUser = $env:POSTGRES_USER,
    [string]$DbHost = $env:POSTGRES_HOST,
    [string]$DbPort = $env:POSTGRES_PORT,
    [switch]$Force
)

if (-not (Test-Path $BackupFile)) {
    throw "Backup file not found: $BackupFile"
}
if (-not $DbName) { $DbName = "kds_group" }
if (-not $DbUser) { $DbUser = "kds_user" }
if (-not $DbHost) { $DbHost = "127.0.0.1" }
if (-not $DbPort) { $DbPort = "5433" }

if (-not $Force) {
    Write-Warning "You are about to restore '$BackupFile' into database '$DbName' on ${DbHost}:${DbPort} (user: $DbUser)."
    Write-Warning "This will overwrite existing data in '$DbName'."
    $expected = "RESTORE $DbName"
    $confirmation = Read-Host "Type '$expected' to confirm"
    if ($confirmation -ne $expected) {
        Write-Error "Restore cancelled: confirmation did not match."
        exit 1
    }
}

$isCustomFormat = $BackupFile.ToLower().EndsWith(".dump")
if (-not $isCustomFormat) {
    $stream = [System.IO.File]::OpenRead((Resolve-Path $BackupFile))
    try {
        $header = New-Object byte[] 5
        $readCount = $stream.Read($header, 0, 5)
        if ($readCount -eq 5 -and [System.Text.Encoding]::ASCII.GetString($header) -eq "PGDMP") {
            $isCustomFormat = $true
        }
    } finally {
        $stream.Dispose()
    }
}

Write-Host "Restoring PostgreSQL backup from $BackupFile into $DbName (single transaction)..."
if ($isCustomFormat) {
    if (-not (Get-Command pg_restore -ErrorAction SilentlyContinue)) {
        throw "pg_restore was not found in PATH. Install PostgreSQL client tools first."
    }
    pg_restore --single-transaction --exit-on-error --clean --if-exists --no-owner --no-privileges -h $DbHost -p $DbPort -U $DbUser -d $DbName $BackupFile
    if ($LASTEXITCODE -ne 0) {
        throw "pg_restore failed with exit code $LASTEXITCODE"
    }
} else {
    if (-not (Get-Command psql -ErrorAction SilentlyContinue)) {
        throw "psql was not found in PATH. Install PostgreSQL client tools first."
    }
    psql --single-transaction -h $DbHost -p $DbPort -U $DbUser -d $DbName -v ON_ERROR_STOP=1 -f $BackupFile
    if ($LASTEXITCODE -ne 0) {
        throw "psql restore failed with exit code $LASTEXITCODE"
    }
}
Write-Host "Restore complete."
