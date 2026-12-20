#!/usr/bin/env bash
set -euo pipefail

# Sovra Phase 10.1 Controlled Git History Secret Purge Script
# Safety: Dry-run/plan mode by default. Pass --execute ONLY after team freeze & authorization.

EXECUTE=0
if [[ "${1:-}" == "--execute" ]]; then
  EXECUTE=1
fi

EXPOSED_PATHS=(
  "chain/mytestnet/node0/validator-0.key.json"
  "chain/mytestnet/node1/validator-1.key.json"
  "chain/mytestnet/node2/validator-2.key.json"
  "chain/mytestnet/node3/validator-3.key.json"
  "chain/mytestnet/node4/validator.key.json"
)

echo "=== Sovra Git History Cleanup Verification ==="
echo "Repository: $(pwd)"
echo "Current HEAD: $(git rev-parse HEAD)"

if ! command -v git-filter-repo >/dev/null 2>&1; then
  echo "BLOCKED: git-filter-repo is not installed in PATH."
  exit 2
fi

if [[ "$EXECUTE" -ne 1 ]]; then
  echo "DRY-RUN MODE (pass --execute only with release owner authorization)."
  echo "Refs currently containing legacy commit 9bc310b:"
  git branch -a --contains 9bc310b || true
  git tag --contains 9bc310b || true
  echo "Paths scheduled for permanent DAG removal:"
  printf '  - %s\n' "${EXPOSED_PATHS[@]}"
  exit 0
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "ABORTED: Working tree is dirty. Commit or stash verified work before rewriting history."
  exit 1
fi

BACKUP_BUNDLE="../sovra-pre-purge-$(date +%Y%m%d-%H%M%S).bundle"
echo "1. Creating verified recovery bundle at ${BACKUP_BUNDLE}..."
git bundle create "${BACKUP_BUNDLE}" --all
git bundle verify "${BACKUP_BUNDLE}"

FILTER_ARGS=()
for p in "${EXPOSED_PATHS[@]}"; do
  FILTER_ARGS+=(--path "$p")
done

echo "2. Removing exposed validator key paths from full commit history across all refs..."
git filter-repo --invert-paths "${FILTER_ARGS[@]}" --force

echo "3. Verifying commit 9bc310b and exposed paths are unreachable..."
for p in "${EXPOSED_PATHS[@]}"; do
  if [[ -n "$(git log --all --oneline -- "$p")" ]]; then
    echo "FAILED: Path still present in git history: $p"
    exit 1
  fi
done

echo "4. Verification succeeded. Next authorized operator steps:"
echo "   - Inspect reflog/branches and run: gitleaks git . --config .gitleaks.toml --redact"
echo "   - Force-push rewritten refs during scheduled repo freeze:"
echo "     git push --force --all origin && git push --force --tags origin"
echo "   - Instruct all clones to re-clone fresh (never merge pre-purge history)."
