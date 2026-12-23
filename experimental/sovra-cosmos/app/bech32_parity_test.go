package app

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"

	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"
)

// TestBech32CrossRuntimeParity locks byte-for-byte parity between Go Cosmos SDK sdk.AccAddress
// and TypeScript scripts/core/monetary-policy.ts (tests/security/sovra-coin-phase2-pou-and-bech32.test.ts).
func TestBech32CrossRuntimeParity(t *testing.T) {
	ConfigureSDKPrefixes()

	// Vector 1: 20 zero bytes with HRP "sovra" (BIP-0173 Bech32, distinct from "cosmos1..." checksum)
	zeroAddr := sdk.AccAddress(make([]byte, 20)).String()
	const wantZero = "sovra1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqgamf5"
	if zeroAddr != wantZero {
		t.Fatalf("zero20 Bech32 mismatch: got %s, want %s", zeroAddr, wantZero)
	}

	// Vector 2: compressed secp256k1 generator point G -> RIPEMD160(SHA256(G))
	gHex := "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
	gBytes, err := hex.DecodeString(gHex)
	if err != nil {
		t.Fatal(err)
	}
	pub := &secp256k1.PubKey{Key: gBytes}
	rawHex := hex.EncodeToString(pub.Address())
	const wantGHex = "751e76e8199196d454941c45d1b3a323f1433bd6"
	if rawHex != wantGHex {
		t.Fatalf("secp256k1 G hash160 mismatch: got %s, want %s", rawHex, wantGHex)
	}
	decoded, err := sdk.AccAddressFromBech32(sdk.AccAddress(pub.Address()).String())
	if err != nil || hex.EncodeToString(decoded) != wantGHex {
		t.Fatalf("round-trip decode failed: %v", err)
	}

	// Vector 3: domain-tagged DID derivation SHA-256("SOVRA-COSMOS-ADDR-v1" || did)[:20]
	const testDID = "did:sovra:golden_vector_1"
	sum := sha256.Sum256([]byte("SOVRA-COSMOS-ADDR-v1" + testDID))
	didAddr := sdk.AccAddress(sum[:20]).String()
	if _, err := sdk.AccAddressFromBech32(didAddr); err != nil {
		t.Fatalf("derived DID Bech32 invalid: %v", err)
	}
}
