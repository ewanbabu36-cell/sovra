# Opt-in installer for Sovra's local Git pre-push hygiene hook.
# Does NOT run automatically; operators execute this script explicitly when ready.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\security\install-pre-push-hook.ps1 [-Force]

[CmdletBinding()]
param(
  [switch]$Force
)

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$gitDir = Join-Path $repoRoot '.git'
if (-not (Test-Path $gitDir)) {
  Write-Error "Not a Git repository root: $repoRoot"
  exit 1
}

$hooksDir = Join-Path $gitDir 'hooks'
if (-not (Test-Path $hooksDir)) {
  New-Item -ItemType Directory -Path $hooksDir | Out-Null
}

$hookPath = Join-Path $hooksDir 'pre-push'
if ((Test-Path $hookPath) -and -not $Force) {
  Write-Error "Existing pre-push hook found at $hookPath. Re-run with -Force to overwrite."
  exit 1
}

$hookContent = @'
#!/usr/bin/env sh
# Sovra opt-in pre-push hygiene guard (installed via scripts/security/install-pre-push-hook.ps1)
set -eu

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

echo "[sovra-pre-push] Running scripts/security/pre-push-hygiene-check.ts..."
node --experimental-strip-types scripts/security/pre-push-hygiene-check.ts
'@

# Write UTF-8 without BOM + LF line endings so Git for Windows sh executes cleanly.
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($hookPath, ($hookContent -replace "`r`n", "`n") + "`n", $utf8NoBom)

Write-Host "[OK] Installed opt-in pre-push hook at: $hookPath"
Write-Host "     Verify with: node --experimental-strip-types scripts/security/pre-push-hygiene-check.ts"
