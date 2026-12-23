package tests

import (
	"encoding/hex"
	"fmt"
	"testing"
	"time"

	"cosmossdk.io/math"
	cmted25519 "github.com/cometbft/cometbft/crypto/ed25519"
	cmttypes "github.com/cometbft/cometbft/types"
	cmtdb "github.com/cosmos/cosmos-db"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"

	sovraapp "github.com/sovra/sovra-cosmos/app"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

func TestP3_PreBondedGenesisValidatorsAndBoundedMaxGas(t *testing.T) {
	sovraapp.ConfigureSDKPrefixes()
	genTime := time.Unix(1_760_000_000, 0).UTC()
	const selfBond int64 = 1_000_000_000 // 1,000 SOV per validator

	genVals := make([]cmttypes.GenesisValidator, 4)
	accounts := make([]sovraapp.GenesisAccount, 0, 6)
	stakes := make([]sovraapp.GenesisValidatorStake, 0, 4)
	for i := 0; i < 4; i++ {
		consPriv := cmted25519.GenPrivKey()
		opPriv := secp256k1.GenPrivKey()
		opAddr := sdk.AccAddress(opPriv.PubKey().Address()).String()
		genVals[i] = cmttypes.GenesisValidator{
			Address: consPriv.PubKey().Address(),
			PubKey:  consPriv.PubKey(),
			Power:   selfBond / 1_000_000,
			Name:    fmt.Sprintf("prebond-val-%d", i),
		}
		accounts = append(accounts, sovraapp.GenesisAccount{
			Address: opAddr,
			Amount:  fmt.Sprintf("%d", selfBond),
		})
		stakes = append(stakes, sovraapp.GenesisValidatorStake{
			Moniker:          fmt.Sprintf("prebond-val-%d", i),
			DelegatorAddress: opAddr,
			ConsensusPubKey:  hex.EncodeToString(consPriv.PubKey().Bytes()),
			SelfBondUsov:     fmt.Sprintf("%d", selfBond),
			CommissionRate:   "0.10",
		})
	}
	userA := secp256k1.GenPrivKey()
	userB := secp256k1.GenPrivKey()
	accounts = append(accounts,
		sovraapp.GenesisAccount{Address: sdk.AccAddress(userA.PubKey().Address()).String(), Amount: "19996000000000"},
		sovraapp.GenesisAccount{Address: sdk.AccAddress(userB.PubKey().Address()).String(), Amount: "10000000000000"},
	)

	cf := newCouncilFixture(t, "sovra-p3-prebond", 60)
	genDoc, err := sovraapp.BuildGenesisDoc("sovra-p3-prebond", genTime, genVals, sovraapp.AppGenesisState{
		Accounts:          accounts,
		StakingValidators: stakes,
		Issuance: sovraissuance.GenesisState{
			FeeBurnBps:       sovraissuance.DefaultFeeBurnBps,
			GenesisAllocated: sovraissuance.GenesisCap.String(),
		},
		Council: cf.cfg,
	})
	if err != nil {
		t.Fatalf("BuildGenesisDoc failed: %v", err)
	}
	if genDoc.ConsensusParams.Block.MaxGas <= 0 {
		t.Fatalf("expected bounded max_gas > 0, got %d", genDoc.ConsensusParams.Block.MaxGas)
	}

	sApp, _ := initStandaloneApp(t, genDoc, cmtdb.NewMemDB(), t.TempDir())
	runBlock(t, sApp, 1, genTime.Add(time.Second), nil)

	wantBonded := math.NewInt(4 * selfBond)
	if got := sApp.TotalBondedTokensLatest(); !got.Equal(wantBonded) {
		t.Fatalf("expected totalBonded=%s immediately at Block 1, got %s", wantBonded, got)
	}
	if marker := sApp.GetUpgradeMarkerAtLatest(); marker != "v1" {
		t.Fatalf("expected initial upgrade marker v1, got %q", marker)
	}
}
