package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/sovra/chain/x/auth"
)

func TestRotateKeysProducesValidEncryptedKeystoresAndManifest(t *testing.T) {
	tmp := t.TempDir()
	outDir := filepath.Join(tmp, "rotated_keystores")
	manifestPath := filepath.Join(tmp, "manifest.json")
	passphrase := "test-strong-rotation-passphrase-2026"

	manifest, err := RotateKeysToDir(outDir, manifestPath, passphrase)
	if err != nil {
		t.Fatalf("RotateKeysToDir failed: %v", err)
	}
	if len(manifest.RevokedValidators) != 4 || len(manifest.RotatedValidators) != 4 {
		t.Fatalf("expected 4 revoked and 4 rotated validators")
	}
	if manifest.TotalVotingPower != 100 {
		t.Fatalf("expected total voting power 100, got %d", manifest.TotalVotingPower)
	}

	seenAddrs := map[string]bool{}
	for _, rv := range manifest.RotatedValidators {
		if !strings.HasPrefix(rv.Address, "sovra1") {
			t.Fatalf("expected bech32 sovra1 address, got %s", rv.Address)
		}
		if seenAddrs[rv.Address] {
			t.Fatalf("duplicate validator address generated: %s", rv.Address)
		}
		seenAddrs[rv.Address] = true

		ksRaw, err := os.ReadFile(filepath.Join(outDir, rv.Name+".keystore"))
		if err != nil {
			t.Fatalf("missing keystore for %s: %v", rv.Name, err)
		}
		var ks auth.KeystoreJSON
		if err := json.Unmarshal(ksRaw, &ks); err != nil {
			t.Fatalf("invalid keystore JSON: %v", err)
		}
		if _, _, err := auth.DecryptKey(&ks, passphrase); err != nil {
			t.Fatalf("failed to decrypt rotated keystore %s: %v", rv.Name, err)
		}
		if _, _, err := auth.DecryptKey(&ks, "wrong-passphrase"); err == nil {
			t.Fatalf("keystore decrypted with wrong passphrase")
		}
	}

	manifestRaw, err := os.ReadFile(manifestPath)
	if err != nil {
		t.Fatalf("manifest missing: %v", err)
	}
	if strings.Contains(string(manifestRaw), "priv_key") || strings.Contains(string(manifestRaw), passphrase) {
		t.Fatalf("manifest leaked private key or passphrase")
	}
}
