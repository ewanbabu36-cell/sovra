package vm_test

import (
	"encoding/json"
	"testing"

	"github.com/sovra/chain/x/wasm/types"
	"github.com/sovra/chain/x/wasm/vm"
)

type mapStorage struct {
	data map[string][]byte
}

func newMapStorage() *mapStorage { return &mapStorage{data: map[string][]byte{}} }
func (m *mapStorage) Get(key []byte) []byte { return m.data[string(key)] }
func (m *mapStorage) Set(key, val []byte) { cp := make([]byte, len(val)); copy(cp, val); m.data[string(key)] = cp }
func (m *mapStorage) Delete(key []byte) { delete(m.data, string(key)) }
func (m *mapStorage) GetContractKey(_ string, key []byte) []byte { return m.Get(key) }
func (m *mapStorage) SetContractKey(_ string, key, val []byte) { m.Set(key, val) }
func (m *mapStorage) DeleteContractKey(_ string, key []byte) { m.Delete(key) }

func TestWasmVMBytecodeChecksAndCW20Execution(t *testing.T) {
	if !vm.IsWasmBytecode([]byte{0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00}) {
		t.Fatalf("expected valid WASM magic header check to succeed")
	}
	if vm.IsWasmBytecode([]byte("not_wasm")) {
		t.Fatalf("expected non-WASM header to be rejected")
	}

	wvm := vm.NewWasmVM(types.DefaultWasmConfig())
	st := newMapStorage()
	env := types.Env{Block: types.BlockInfo{Height: 1, Time: 1700000000, ChainID: "sovra-testnet-0"}, Contract: types.ContractInfoSummary{Address: "sovra1contract"}}

	// Reject unknown bytecode + msg format
	if _, err := wvm.Instantiate([]byte("unknown_garbage"), st, env, types.MessageInfo{Sender: "sovra1alice"}, []byte(`{"foo":"bar"}`)); err == nil {
		t.Fatalf("expected unrecognized bytecode error")
	}

	// Execute minimal valid WASM binary via pure-Go wazero runtime (\0asm version 1)
	minimalWasm := []byte{0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00}
	resp, err := wvm.Instantiate(minimalWasm, st, env, types.MessageInfo{Sender: "sovra1alice"}, []byte(`{}`))
	if err != nil || resp == nil {
		t.Fatalf("minimal wazero execution failed: %v", err)
	}

	// Reject empty execution
	if _, err := wvm.Execute(nil, st, env, types.MessageInfo{Sender: "sovra1alice"}, []byte(`{}`)); err == nil {
		t.Fatalf("expected empty bytecode execution error")
	}

	// Execute CW20 transfer & query via VM directly
	cwCode := []byte("sovra_cw20_creator_token_standard_bytecode_v1")
	if _, err := wvm.Instantiate(cwCode, st, env, types.MessageInfo{Sender: "sovra1a"}, []byte(`{"name":"Creator","symbol":"CRT","decimals":6,"initial_balances":[{"address":"sovra1a","amount":"1000"}]}`)); err != nil {
		t.Fatalf("cw20 instantiate failed: %v", err)
	}
	if _, err := wvm.Execute(cwCode, st, env, types.MessageInfo{Sender: "sovra1a"}, []byte(`{"transfer":{"recipient":"sovra1b","amount":"400"}}`)); err != nil {
		t.Fatalf("cw20 transfer failed: %v", err)
	}
	qBz, err := wvm.Query(cwCode, st, env, []byte(`{"balance":{"address":"sovra1b"}}`))
	if err != nil {
		t.Fatalf("cw20 query failed: %v", err)
	}
	var out struct{ Balance string `json:"balance"` }
	if err := json.Unmarshal(qBz, &out); err != nil || out.Balance != "400" {
		t.Fatalf("expected bob balance 400, got %s (err=%v)", string(qBz), err)
	}
}
