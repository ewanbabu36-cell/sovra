#!/usr/bin/env bash
# Sovra Multi-Org Testnet WAN Fault Injection, Backup & State-Sync Script (Linux Only)
# Status on Windows dev host: NOT VERIFIED (requires Linux host with iproute2, age, cosmovisor).
set -euo pipefail

cmd="${1:-help}"
iface="${IFACE:-eth0}"

case "$cmd" in
  inject-latency)
    echo "Adding 150ms +- 40ms jitter and 3% packet loss on $iface..."
    sudo tc qdisc replace dev "$iface" root netem delay 150ms 40ms loss 3%
    ;;
  clear-faults)
    sudo tc qdisc del dev "$iface" root || true
    echo "Cleared tc netem rules on $iface"
    ;;
  encrypted-backup)
    home="${2:?Usage: encrypted-backup <node-home> <out-file.tar.gz.age> <age-recipient-pubkey>}"
    out="${3:?Missing output path}"
    recipient="${4:?Missing age public key}"
    tmp_dir="$(mktemp -d)"
    trap 'rm -rf "$tmp_dir"' EXIT
    sovra-cosmosd backup --home "$home" --out "$tmp_dir/snap" --chain-id "${SOVRA_L1_CHAIN_ID:-sovra-testnet-1}"
    sovra-cosmosd verify-backup --dir "$tmp_dir/snap"
    tar -C "$tmp_dir/snap" -czf - . | age -r "$recipient" -o "$out"
    sha256sum "$out" > "$out.sha256"
    echo "Encrypted key-free backup written to $out"
    ;;
  statesync-check)
    rpc="${2:?Usage: statesync-check <rpc-url>}"
    curl -sf "$rpc/status" | jq '{network: .result.node_info.network, height: .result.sync_info.latest_block_height, catching_up: .result.sync_info.catching_up}'
    ;;
  *)
    echo "Usage: $0 {inject-latency|clear-faults|encrypted-backup|statesync-check}"
    exit 2
    ;;
esac
