$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    # Delegate to the cross-platform Node entry so the checks never drift apart.
    & node scripts/verify.js
    $result = $LASTEXITCODE
} finally {
    Pop-Location
}
# Windows PowerShell 5.1 does not refresh $LASTEXITCODE when child output is captured.
if ($null -eq $result) { throw 'Verification failed: node exit code unavailable' }
if ($result -ne 0) { throw 'Verification failed' }
