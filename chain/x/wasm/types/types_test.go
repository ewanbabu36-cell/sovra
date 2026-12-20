package types_test

import (
	"bytes"
	"strings"
	"testing"

	"github.com/sovra/chain/x/wasm/types"
)

func TestWasmTypesKeysAndDeterminism(t *testing.T) {
	k1 := types.CodeKey(1)
	k2 := types.CodeKey(2)
	if bytes.Equal(k1, k2) || len(k1) != 9 || k1[0] != 0x40 {
		t.Fatalf("unexpected CodeKey encoding")
	}

	addr1 := types.BuildContractAddress(1, 1)
	addr2 := types.BuildContractAddress(1, 2)
	if addr1 == addr2 || !strings.HasPrefix(addr1, "sovra1wasm") {
		t.Fatalf("unexpected BuildContractAddress output: %s vs %s", addr1, addr2)
	}

	ck := types.ContractKey(addr1)
	if !bytes.HasPrefix(ck, types.KeyPrefixContract) {
		t.Fatalf("ContractKey missing prefix")
	}

	sk := types.ContractStoreKey(addr1, []byte("balance"))
	if !bytes.HasPrefix(sk, types.ContractStorePrefix(addr1)) {
		t.Fatalf("ContractStoreKey missing contract prefix")
	}

	cfg := types.DefaultWasmConfig()
	if cfg.MaxBytecodeSize != 800*1024 || cfg.MemoryLimitPages != 32 || cfg.MaxGas != 10_000_000 {
		t.Fatalf("unexpected DefaultWasmConfig: %+v", cfg)
	}
}
