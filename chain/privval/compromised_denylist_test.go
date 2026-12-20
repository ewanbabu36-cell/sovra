package privval

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCompromisedDenylist_RejectsAllBurnedKeysAndAddresses(t *testing.T) {
	list := CompromisedKeyDenylist()
	if len(list) != 5 {
		t.Fatalf("expected 5 compromised key records, got %d", len(list))
	}
	for _, rec := range list {
		if !IsCompromisedPubKeyHex(rec.PubKeyHex) {
			t.Errorf("expected pubkey rejected for %s", rec.SourcePath)
		}
		if !IsCompromisedPubKeyHex("0x" + rec.PubKeyHex) {
			t.Errorf("expected 0x-prefixed pubkey rejected for %s", rec.SourcePath)
		}
		if !IsCompromisedAddress(rec.Address) {
			t.Errorf("expected address rejected for %s", rec.SourcePath)
		}
	}
	// Clean genesis validator pubkey must pass
	if IsCompromisedPubKeyHex("c7772b2686508fbee641cec1739a3dfc9d0a64273056d5d3776d870f742db4a8") {
		t.Fatalf("clean mainnet genesis validator key falsely flagged")
	}
	if IsCompromisedAddress("sovra1568f42ca14f9ce53fdc2c149db2a9e58c7a16698") {
		t.Fatalf("clean mainnet genesis validator address falsely flagged")
	}
}

func TestValidateGenesisJSONNoCompromisedKeys(t *testing.T) {
	// 1. sovra-mainnet-node/genesis.json MUST pass cleanly
	mainnetGenesis, err := os.ReadFile(filepath.Join("..", "sovra-mainnet-node", "genesis.json"))
	if err != nil {
		t.Fatalf("failed reading sovra-mainnet-node/genesis.json: %v", err)
	}
	if err := ValidateGenesisJSONNoCompromisedKeys(mainnetGenesis); err != nil {
		t.Fatalf("expected sovra-mainnet-node/genesis.json clean, got: %v", err)
	}

	// 2. Synthetic poisoned genesis MUST fail
	poisoned := []byte(`{"validators":[{"pub_key":"50dec499bc1281f64488a3ca9500c9c1a4eea67f5147af0450ee0deebf8601be"}]}`)
	if err := ValidateGenesisJSONNoCompromisedKeys(poisoned); err == nil {
		t.Fatalf("expected poisoned genesis rejected by denylist")
	}

	// 3. Root chain/genesis.json currently holds 4 compromised Security Council keys (known OPEN RISK-001 finding)
	rootGenesis, err := os.ReadFile(filepath.Join("..", "genesis.json"))
	if err != nil {
		t.Fatalf("failed reading chain/genesis.json: %v", err)
	}
	if err := ValidateGenesisJSONNoCompromisedKeys(rootGenesis); err == nil {
		t.Log("NOTE: chain/genesis.json is now clean of compromised 9bc310b Security Council keys!")
	} else {
		t.Logf("EXPECTED OPEN FINDING (awaiting owner approval to rotate chain/genesis.json): %v", err)
	}
}
