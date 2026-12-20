package privval

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
)

// CompromisedKeyRecord captures public-only identifiers for historically exposed
// testnet validator keys (Git commits 9bc310b, 50b9c46, c40011b). ZERO private keys stored.
type CompromisedKeyRecord struct {
	SourcePath string
	Address    string
	PubKeyHex  string
	SHA256Fp16 string
}

var compromised9bc310bKeys = []CompromisedKeyRecord{
	{
		SourcePath: "chain/mytestnet/node0/validator-0.key.json",
		Address:    "sovra12a806ca82d506a025d580d40600abc77a69e10e7",
		PubKeyHex:  "50dec499bc1281f64488a3ca9500c9c1a4eea67f5147af0450ee0deebf8601be",
		SHA256Fp16: "2a806ca82d506a02",
	},
	{
		SourcePath: "chain/mytestnet/node1/validator-1.key.json",
		Address:    "sovra1664a83c922035ce28bb723e4e92aed1e60e26ea1",
		PubKeyHex:  "a81cd7b53eb1edcfc9abce54679faf08ccaa002bd5898b63431f29cc964e67e3",
		SHA256Fp16: "664a83c922035ce2",
	},
	{
		SourcePath: "chain/mytestnet/node2/validator-2.key.json",
		Address:    "sovra1cb55be9a3d2afab1c9bcbffb88367bec797d11cb",
		PubKeyHex:  "d6cbcf5c5acf4688995801c2993a53f4c5ff164bd897362909fb2f1a5ede7724",
		SHA256Fp16: "cb55be9a3d2afab1",
	},
	{
		SourcePath: "chain/mytestnet/node3/validator-3.key.json",
		Address:    "sovra1d96f6140a4c4ae797d9e3a5badf467eb756d3d20",
		PubKeyHex:  "b5fc366f668f7d6dfc43a9b2942895ccb9e4eea5d7b1ca46f1e8c710347977ec",
		SHA256Fp16: "d96f6140a4c4ae79",
	},
	{
		SourcePath: "chain/mytestnet/node4/validator.key.json",
		Address:    "sovra1d59f04a06ab02d384cd7f52e16fa76024dbd4372",
		PubKeyHex:  "66ad84c25014b5122ea6fb7b5f38f86dc3a6b29ef8e23f778e3467996401f5b4",
		SHA256Fp16: "d59f04a06ab02d38",
	},
}

// CompromisedKeyDenylist returns a copy of all permanently burned public key identifiers.
func CompromisedKeyDenylist() []CompromisedKeyRecord {
	out := make([]CompromisedKeyRecord, len(compromised9bc310bKeys))
	copy(out, compromised9bc310bKeys)
	return out
}

// IsCompromisedPubKeyHex checks whether an Ed25519 hex public key matches any burned 9bc310b key
// (or derives the same SHA-256[:8] fingerprint / sovra1 address).
func IsCompromisedPubKeyHex(pubKeyHex string) bool {
	clean := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(pubKeyHex, "0x")))
	if clean == "" {
		return false
	}
	for _, rec := range compromised9bc310bKeys {
		if clean == rec.PubKeyHex {
			return true
		}
	}
	raw, err := hex.DecodeString(clean)
	if err != nil || len(raw) != 32 {
		return false
	}
	sum := sha256.Sum256(raw)
	fp16 := hex.EncodeToString(sum[:8])
	for _, rec := range compromised9bc310bKeys {
		if fp16 == rec.SHA256Fp16 {
			return true
		}
	}
	return false
}

// IsCompromisedAddress returns true if addr matches any burned 9bc310b validator address.
func IsCompromisedAddress(addr string) bool {
	clean := strings.ToLower(strings.TrimSpace(addr))
	for _, rec := range compromised9bc310bKeys {
		if clean == rec.Address {
			return true
		}
	}
	return false
}

// ValidateGenesisJSONNoCompromisedKeys scans any JSON genesis/config blob for compromised
// validator or governance Security Council public keys or addresses.
func ValidateGenesisJSONNoCompromisedKeys(raw []byte) error {
	if !json.Valid(raw) {
		return fmt.Errorf("invalid JSON input")
	}
	lower := strings.ToLower(string(raw))
	var hits []string
	for _, rec := range compromised9bc310bKeys {
		if strings.Contains(lower, rec.PubKeyHex) {
			hits = append(hits, fmt.Sprintf("pubkey(%s)", rec.SourcePath))
		}
		if strings.Contains(lower, rec.Address) {
			hits = append(hits, fmt.Sprintf("addr(%s)", rec.SourcePath))
		}
	}
	if len(hits) > 0 {
		return fmt.Errorf("RISK-001 DENYLIST VIOLATION: found %d compromised historical key reference(s): %s", len(hits), strings.Join(hits, ", "))
	}
	return nil
}
