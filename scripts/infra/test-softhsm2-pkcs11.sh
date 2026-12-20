#!/usr/bin/env bash
set -euo pipefail

# Sovra Phase 10.4 — Linux SoftHSM2 PKCS#11 CGo Integration Test Runner
# Prerequisites (Debian/Ubuntu CI): apt-get install -y softhsm2 opensc gcc libc6-dev

if [[ "$(uname -s)" != "Linux" ]]; then
  echo "BLOCKED: Linux host with SoftHSM2 and GCC CGo required (current OS: $(uname -s))"
  exit 2
fi

for cmd in softhsm2-util pkcs11-tool gcc go; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "BLOCKED: Missing prerequisite binary: $cmd"
    exit 2
  fi
done

TMP_HSM="$(mktemp -d)"
trap 'rm -rf "$TMP_HSM"' EXIT

mkdir -p "$TMP_HSM/tokens"
cat > "$TMP_HSM/softhsm2.conf" <<EOF
directories.tokendir = $TMP_HSM/tokens
objectstore.backend = file
log.level = ERROR
EOF
export SOFTHSM2_CONF="$TMP_HSM/softhsm2.conf"

SOFTHSM_LIB=""
for candidate in /usr/lib/softhsm/libsofthsm2.so /usr/lib/x86_64-linux-gnu/softhsm/libsofthsm2.so /usr/lib/aarch64-linux-gnu/softhsm/libsofthsm2.so; do
  if [[ -f "$candidate" ]]; then
    SOFTHSM_LIB="$candidate"
    break
  fi
done
if [[ -z "$SOFTHSM_LIB" ]]; then
  echo "BLOCKED: libsofthsm2.so shared library not found"
  exit 2
fi

softhsm2-util --init-token --slot 0 --label "SovraVal" --so-pin "123456" --pin "654321"
SLOT_HEX=$(pkcs11-tool --module "$SOFTHSM_LIB" --list-slots | awk '/Slot 0x/{print $2; exit}')
echo "Initialized SoftHSM2 token on slot=$SLOT_HEX ($SOFTHSM_LIB)"

# Generate Ed25519 keypair inside SoftHSM2 token (requires SoftHSM2 >= 2.6 with EdDSA)
pkcs11-tool --module "$SOFTHSM_LIB" --login --pin "654321" --keypairgen --key-type EC:ed25519 --label "val-ed25519"

echo "Compiling and testing Go privval with -tags pkcs11 CGo bindings..."
cd chain
CGO_ENABLED=1 go test -tags pkcs11 -count=1 -v ./privval/...
