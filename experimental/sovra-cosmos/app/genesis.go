package app

import (
	"crypto/ed25519"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"cosmossdk.io/math"
	cmtproto "github.com/cometbft/cometbft/proto/tendermint/types"
	cmttypes "github.com/cometbft/cometbft/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/sovra/sovra-cosmos/x/sovragov"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

const (
	DefaultMaxBytes int64 = 2 * 1024 * 1024 // 2 MiB block size cap
	DefaultMaxGas   int64 = 20_000_000      // Explicit bounded gas (rejects -1!)
	MinValidators         = 4
)

// GenesisAccount represents a funded account balance in app_state.
type GenesisAccount struct {
	Address string `json:"address"`
	Amount  string `json:"amount"` // Integer uSOV string
}

// GenesisValidatorStake optionally pre-bonds a CometBFT validator in x/staking at height 0
// so totalBonded > 0 immediately from Block 1 (activating slashing/evidence/distribution).
type GenesisValidatorStake struct {
	Moniker          string `json:"moniker"`
	DelegatorAddress string `json:"delegator_address"`
	ConsensusPubKey  string `json:"consensus_pub_key_hex"` // 32-byte Ed25519 hex
	SelfBondUsov     string `json:"self_bond_usov"`        // Integer uSOV string (>= 1_000_000)
	CommissionRate   string `json:"commission_rate,omitempty"`
}

// AppGenesisState is the canonical Sovra prototype application genesis payload.
type AppGenesisState struct {
	Accounts          []GenesisAccount           `json:"accounts"`
	StakingValidators []GenesisValidatorStake    `json:"staking_validators,omitempty"`
	Issuance          sovraissuance.GenesisState `json:"issuance"`
	Council           sovragov.CouncilConfig     `json:"council"`
}

// ValidateGenesisDoc enforces ALL Phase 10 genesis invariants:
//   - non-empty chain_id
//   - >= 4 unique validators, power > 0, zero compromised keys
//   - explicit bounded max_gas > 0 (rejects -1!)
//   - sum(accounts) == 30,000,000,000,000 uSOV (GenesisCap)
//   - valid Security Council config with zero compromised or duplicate keys
func ValidateGenesisDoc(genDoc *cmttypes.GenesisDoc) (*AppGenesisState, error) {
	if genDoc == nil {
		return nil, errors.New("genesis doc is nil")
	}
	if genDoc.ChainID == "" {
		return nil, errors.New("genesis chain_id cannot be empty")
	}
	if genDoc.ConsensusParams == nil || genDoc.ConsensusParams.Block.MaxGas <= 0 {
		got := int64(0)
		if genDoc.ConsensusParams != nil {
			got = genDoc.ConsensusParams.Block.MaxGas
		}
		return nil, fmt.Errorf("INVALID_MAX_GAS: block.max_gas must be > 0, got %d", got)
	}
	if len(genDoc.Validators) < MinValidators {
		return nil, fmt.Errorf("INSUFFICIENT_VALIDATORS: require >= %d validators, got %d", MinValidators, len(genDoc.Validators))
	}

	seenValPubs := make(map[string]bool, len(genDoc.Validators))
	for i, v := range genDoc.Validators {
		if v.Power <= 0 {
			return nil, fmt.Errorf("INVALID_VALIDATOR_POWER: validator %d (%s) power=%d <= 0", i, v.Name, v.Power)
		}
		if v.PubKey == nil {
			return nil, fmt.Errorf("INVALID_VALIDATOR_PUBKEY: validator %d (%s) pubkey is nil", i, v.Name)
		}
		rawPub := v.PubKey.Bytes()
		if len(rawPub) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("INVALID_VALIDATOR_PUBKEY: validator %d (%s) expected 32-byte ed25519 key, got %d", i, v.Name, len(rawPub))
		}
		if bad, why := sovragov.IsCompromisedPubKey(ed25519.PublicKey(rawPub)); bad {
			return nil, fmt.Errorf("COMPROMISED_VALIDATOR_KEY: validator %d (%s) matches denylist %s", i, v.Name, why)
		}
		pubHex := hex.EncodeToString(rawPub)
		if seenValPubs[pubHex] {
			return nil, fmt.Errorf("DUPLICATE_VALIDATOR_PUBKEY: validator %d (%s)", i, v.Name)
		}
		seenValPubs[pubHex] = true
	}

	var state AppGenesisState
	if err := json.Unmarshal(genDoc.AppState, &state); err != nil {
		return nil, fmt.Errorf("decode app_state: %w", err)
	}
	if err := ValidateAppGenesisState(&state, genDoc.ChainID); err != nil {
		return nil, err
	}
	return &state, nil
}

// ValidateAppGenesisState checks monetary supply cap, account validity, and council policy.
func ValidateAppGenesisState(state *AppGenesisState, chainID string) error {
	if state == nil {
		return errors.New("app genesis state is nil")
	}
	ConfigureSDKPrefixes()

	sum := math.ZeroInt()
	seenAddr := make(map[string]bool, len(state.Accounts))
	for _, acc := range state.Accounts {
		if _, err := sdk.AccAddressFromBech32(acc.Address); err != nil {
			return fmt.Errorf("invalid genesis account address %q: %w", acc.Address, err)
		}
		if seenAddr[acc.Address] {
			return fmt.Errorf("duplicate genesis account address: %s", acc.Address)
		}
		seenAddr[acc.Address] = true
		if bad, why := sovragov.IsCompromisedAddress(acc.Address); bad {
			return fmt.Errorf("COMPROMISED_ACCOUNT_ADDRESS: %s matches denylist %s", acc.Address, why)
		}
		amt, ok := math.NewIntFromString(acc.Amount)
		if !ok || !amt.IsPositive() {
			return fmt.Errorf("invalid genesis balance %q for %s", acc.Amount, acc.Address)
		}
		sum = sum.Add(amt)
	}
	if !sum.Equal(sovraissuance.GenesisCap) {
		return fmt.Errorf("GENESIS_CAP_VIOLATION: sum(accounts)=%s != GenesisCap %s uSOV", sum, sovraissuance.GenesisCap)
	}
	if state.Issuance.GenesisAllocated != sovraissuance.GenesisCap.String() {
		return fmt.Errorf("GENESIS_ALLOCATED_MISMATCH: %q != %s", state.Issuance.GenesisAllocated, sovraissuance.GenesisCap)
	}
	// Optional pre-bonded validator integrity checks (zero compromised keys, funded delegator)
	if len(state.StakingValidators) > 0 {
		balByAddr := make(map[string]math.Int, len(state.Accounts))
		for _, acc := range state.Accounts {
			amt, _ := math.NewIntFromString(acc.Amount)
			balByAddr[acc.Address] = amt
		}
		bondedByDel := make(map[string]math.Int)
		seenCons := make(map[string]bool, len(state.StakingValidators))
		for i, sv := range state.StakingValidators {
			if _, err := sdk.AccAddressFromBech32(sv.DelegatorAddress); err != nil {
				return fmt.Errorf("staking_validators[%d] invalid delegator_address %q: %w", i, sv.DelegatorAddress, err)
			}
			pubRaw, err := hex.DecodeString(sv.ConsensusPubKey)
			if err != nil || len(pubRaw) != ed25519.PublicKeySize {
				return fmt.Errorf("staking_validators[%d] expected 32-byte ed25519 consensus_pub_key_hex", i)
			}
			if bad, why := sovragov.IsCompromisedPubKey(ed25519.PublicKey(pubRaw)); bad {
				return fmt.Errorf("COMPROMISED_STAKING_VALIDATOR_KEY: staking_validators[%d] matches denylist %s", i, why)
			}
			norm := hex.EncodeToString(pubRaw)
			if seenCons[norm] {
				return fmt.Errorf("DUPLICATE_STAKING_VALIDATOR_KEY: staking_validators[%d]", i)
			}
			seenCons[norm] = true
			bond, ok := math.NewIntFromString(sv.SelfBondUsov)
			if !ok || bond.LT(math.NewInt(1_000_000)) {
				return fmt.Errorf("INVALID_SELF_BOND: staking_validators[%d] self_bond_usov=%q must be >= 1000000", i, sv.SelfBondUsov)
			}
			prev := bondedByDel[sv.DelegatorAddress]
			if prev.IsNil() {
				prev = math.ZeroInt()
			}
			next := prev.Add(bond)
			if next.GT(balByAddr[sv.DelegatorAddress]) {
				return fmt.Errorf("INSUFFICIENT_DELEGATOR_GENESIS_BALANCE: %s bond=%s > balance=%s", sv.DelegatorAddress, next, balByAddr[sv.DelegatorAddress])
			}
			bondedByDel[sv.DelegatorAddress] = next
		}
	}

	if state.Council.ChainID != "" && state.Council.ChainID != chainID {
		return fmt.Errorf("COUNCIL_CHAIN_ID_MISMATCH: %q != %q", state.Council.ChainID, chainID)
	}
	cfg := state.Council
	cfg.ChainID = chainID
	if _, err := sovragov.NewEngine(cfg); err != nil {
		return fmt.Errorf("INVALID_COUNCIL_CONFIG: %w", err)
	}
	return nil
}

// BuildConsensusParams returns explicit bounded CometBFT consensus parameters (never max_gas = -1).
func BuildConsensusParams() *cmttypes.ConsensusParams {
	cp := cmttypes.DefaultConsensusParams()
	cp.Block.MaxBytes = DefaultMaxBytes
	cp.Block.MaxGas = DefaultMaxGas
	cp.Evidence.MaxAgeNumBlocks = 100_000
	cp.Evidence.MaxAgeDuration = 48 * time.Hour
	cp.Validator.PubKeyTypes = []string{cmttypes.ABCIPubKeyTypeEd25519}
	cp.Version.App = 1
	return cp
}

// BuildGenesisDoc creates a signed-ready CometBFT GenesisDoc strictly adhering to Phase 10 invariants.
func BuildGenesisDoc(
	chainID string,
	genesisTime time.Time,
	validators []cmttypes.GenesisValidator,
	appState AppGenesisState,
) (*cmttypes.GenesisDoc, error) {
	appState.Council.ChainID = chainID
	appState.Issuance.GenesisTimeUnix = genesisTime.Unix()
	appState.Issuance.GenesisAllocated = sovraissuance.GenesisCap.String()
	if appState.Issuance.FeeBurnBps == 0 {
		appState.Issuance.FeeBurnBps = sovraissuance.DefaultFeeBurnBps
	}

	raw, err := json.MarshalIndent(appState, "", "  ")
	if err != nil {
		return nil, err
	}
	doc := &cmttypes.GenesisDoc{
		GenesisTime:     genesisTime.UTC(),
		ChainID:         chainID,
		InitialHeight:   1,
		ConsensusParams: BuildConsensusParams(),
		Validators:      validators,
		AppState:        raw,
	}
	if _, err := ValidateGenesisDoc(doc); err != nil {
		return nil, err
	}
	return doc, nil
}

// Unused import sanity check (cmtproto kept only if needed for ABCI checks).
var _ = cmtproto.ConsensusParams{}
