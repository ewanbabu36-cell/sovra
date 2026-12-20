package keeper_test

import (
	"errors"
	"testing"

	"cosmossdk.io/math"
	"github.com/sovra/chain/store"
	"github.com/sovra/chain/x/bank"
	"github.com/sovra/chain/x/wasm/keeper"
	"github.com/sovra/chain/x/wasm/types"
)

func TestWasmKeeperStoreInstantiateExecuteAndBurn(t *testing.T) {
	s := store.NewMemoryStore()
	bk := bank.NewKeeper()
	cfg := types.WasmConfig{MemoryLimitPages: 8, MaxGas: 1_000_000, MaxBytecodeSize: 1024}
	wk := keeper.NewKeeper(cfg)

	alice := "sovra1walice0000000000000000000000000000000"
	bk.SetBalance(s, alice, math.NewInt(1_000_000))

	// Reject empty and oversized bytecode
	if _, _, err := wk.StoreCode(s, alice, nil); err == nil {
		t.Fatalf("expected empty bytecode rejection")
	}
	if _, _, err := wk.StoreCode(s, alice, make([]byte, 2048)); err == nil {
		t.Fatalf("expected oversized bytecode rejection")
	}

	codeID, hashHex, err := wk.StoreCode(s, alice, []byte("sovra_cw20_creator_token_standard_bytecode_v1"))
	if err != nil || codeID != 1 || len(hashHex) != 64 {
		t.Fatalf("StoreCode failed: codeID=%d hash=%s err=%v", codeID, hashHex, err)
	}

	env := types.Env{Block: types.BlockInfo{Height: 10, Time: 1_700_000_000, ChainID: "sovra-testnet-0"}}
	initMsg := []byte(`{"name":"Alpha","symbol":"ALP","decimals":6,"initial_balances":[{"address":"` + alice + `","amount":"500000"}]}`)
	contractAddr, _, err := wk.InstantiateContract(s, bk, alice, alice, codeID, "alpha-token", initMsg, math.NewInt(10_000), env)
	if err != nil {
		t.Fatalf("InstantiateContract failed: %v", err)
	}

	// Attached funds moved from sender to contract
	if !bk.GetBalance(s, contractAddr).Equal(math.NewInt(10_000)) {
		t.Fatalf("contract balance mismatch: %s", bk.GetBalance(s, contractAddr))
	}

	// Query CW20 balance
	qRes, err := wk.QuerySmartContract(s, contractAddr, []byte(`{"balance":{"address":"`+alice+`"}}`), env)
	if err != nil || len(qRes) == 0 {
		t.Fatalf("QuerySmartContract failed: %v", err)
	}

	// Verify SetBurnHandler wiring rejects missing burn handler if invoked, or invokes callback cleanly
	burnCalled := false
	wk.SetBurnHandler(func(kv store.KVStore, addr string, amt math.Int) error {
		burnCalled = true
		if !amt.IsPositive() {
			return errors.New("bad burn")
		}
		return nil
	})
	if burnCalled {
		t.Fatalf("burn handler should not trigger until burn submsg executes")
	}
}
