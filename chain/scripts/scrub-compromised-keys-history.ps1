# Sovra Git History Purge & Key-Ceremony Verification Script
# Scans Git history for historically leaked plaintext validator keys (e.g., commit 9bc310b)
# and prints or (only with -Execute) runs git filter-repo cleanly after operator sign-off.
#
# Exit Codes:
#   0 = Clean (zero historically tracked occurrences of the 5 compromised paths remain)
#   2 = Dry-run alert (one or more compromised paths found; no history modified)
#   non-zero (other) = Tooling/execution failure (e.g. git-filter-repo unavailable or error)
param(
  [switch]$Execute = $false
)

$ErrorActionPreference = 'Stop'

$LeakedPaths = @(
  'chain/mytestnet/node0/validator-0.key.json',
  'chain/mytestnet/node1/validator-1.key.json',
  'chain/mytestnet/node2/validator-2.key.json',
  'chain/mytestnet/node3/validator-3.key.json',
  'chain/mytestnet/node4/validator.key.json'
)

Write-Host '[Sovra Git Hygiene] Auditing commit 9bc310b and plaintext key paths in Git history...'
$histMatches = @()
foreach ($p in $LeakedPaths) {
  $commits = git log --all --oneline -- $p 2>$null
  if ($commits) {
    $histMatches += "$p -> $($commits -join '; ')"
  }
}

if ($histMatches.Count -eq 0) {
  Write-Host '[OK] Zero historically tracked validator-*.key.json files remain in Git history.'
  exit 0
}

Write-Host "[ALERT] Found $($histMatches.Count) plaintext key paths in historical commits:"
$histMatches | ForEach-Object { Write-Host "  - $_" }

if (-not $Execute) {
  Write-Host ''
  Write-Host '[DRY-RUN] No history modified. When authorized for coordinated force-push, run:'
  Write-Host '  git filter-repo --invert-paths \'
  foreach ($p in $LeakedPaths) {
    Write-Host "    --path $p \"
  }
  Write-Host '    --force'
  exit 2
}

$filterArgs = @('--invert-paths', '--force')
foreach ($p in $LeakedPaths) {
  $filterArgs += '--path'
  $filterArgs += $p
}
$gfrCmd = Get-Command git-filter-repo -ErrorAction SilentlyContinue
if ($gfrCmd) {
  & $gfrCmd.Source @filterArgs
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
  & python -m git_filter_repo @filterArgs
} else {
  throw 'git-filter-repo is not installed on PATH or Python module. Install via: pip install git-filter-repo'
}
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host '[DONE] Git history scrubbed. Note: git-filter-repo removes origin remote; re-add origin, delete refs/original/* if present, force-push branches/tags, and trigger fresh HSM genesis ceremony.'
