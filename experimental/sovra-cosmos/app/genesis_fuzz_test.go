package app_test

import (
	"encoding/json"
	"testing"

	cmttypes "github.com/cometbft/cometbft/types"
	sovraapp "github.com/sovra/sovra-cosmos/app"
)

func FuzzValidateGenesisDoc(f *testing.F) {
	f.Add([]byte(`{}`))
	f.Add([]byte(`{"chain_id":"sovra-x","consensus_params":{"block":{"max_gas":"-1"}},"validators":[],"app_state":{}}`))
	f.Add([]byte(`{"chain_id":"","validators":null}`))
	f.Add([]byte(`not-json`))

	f.Fuzz(func(t *testing.T, raw []byte) {
		var doc cmttypes.GenesisDoc
		if err := json.Unmarshal(raw, &doc); err != nil {
			return
		}
		_, _ = sovraapp.ValidateGenesisDoc(&doc)
	})
}
