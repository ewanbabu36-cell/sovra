package sovragov

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
)

// CompromisedKeyEntry holds PUBLIC metadata only for permanently burned historical keys.
// ZERO private keys are stored anywhere in this module.
type CompromisedKeyEntry struct {
	Label      string
	Address    string
	SHA256FP16 string
}

// CompromisedHistoricalDenylist tracks the 5 permanently burned plaintext Ed25519 keys
// exposed in legacy Git history (9bc310b). RISK-001 remains OPEN until history purge & audit.
var CompromisedHistoricalDenylist = []CompromisedKeyEntry{
	{Label: "legacy-node0", Address: "sovra12a806ca82d506a025d580d40600abc77a69e10e7", SHA256FP16: "2a806ca82d506a02"},
	{Label: "legacy-node1", Address: "sovra1664a83c922035ce28bb723e4e92aed1e60e26ea1", SHA256FP16: "664a83c922035ce2"},
	{Label: "legacy-node2", Address: "sovra1cb55be9a3d2afab1c9bcbffb88367bec797d11cb", SHA256FP16: "cb55be9a3d2afab1"},
	{Label: "legacy-node3", Address: "sovra1d96f6140a4c4ae797d9e3a5badf467eb756d3d20", SHA256FP16: "d96f6140a4c4ae79"},
	{Label: "legacy-node4", Address: "sovra1d59f04a06ab02d384cd7f52e16fa76024dbd4372", SHA256FP16: "d59f04a06ab02d38"},
}

// PubKeyFP16 returns the first 16 hex chars of SHA-256(pubKey).
func PubKeyFP16(pubKey []byte) string {
	sum := sha256.Sum256(pubKey)
	return hex.EncodeToString(sum[:])[:16]
}

// IsCompromisedPubKey checks whether an Ed25519 public key matches the historical denylist.
func IsCompromisedPubKey(pubKey ed25519.PublicKey) (bool, string) {
	if len(pubKey) != ed25519.PublicKeySize {
		return false, ""
	}
	fp := PubKeyFP16(pubKey)
	for _, entry := range CompromisedHistoricalDenylist {
		if fp == entry.SHA256FP16 {
			return true, fmt.Sprintf("%s (fp16=%s)", entry.Label, fp)
		}
	}
	return false, ""
}

// IsCompromisedPubKeyHex decodes hex and checks the historical denylist.
func IsCompromisedPubKeyHex(pubHex string) (bool, string, error) {
	raw, err := hex.DecodeString(strings.TrimSpace(pubHex))
	if err != nil || len(raw) != ed25519.PublicKeySize {
		return false, "", fmt.Errorf("invalid ed25519 pubkey hex (expected 32 bytes)")
	}
	bad, why := IsCompromisedPubKey(ed25519.PublicKey(raw))
	return bad, why, nil
}

// IsCompromisedAddress checks a legacy sovra1... address against the historical denylist.
func IsCompromisedAddress(addr string) (bool, string) {
	lower := strings.ToLower(strings.TrimSpace(addr))
	for _, entry := range CompromisedHistoricalDenylist {
		if lower == entry.Address {
			return true, entry.Label
		}
	}
	return false, ""
}
