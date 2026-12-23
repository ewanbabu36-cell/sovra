package app

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"time"

	"cosmossdk.io/log"
	"cosmossdk.io/math"
	storetypes "cosmossdk.io/store/types"
	evidence "cosmossdk.io/x/evidence"
	evidencekeeper "cosmossdk.io/x/evidence/keeper"
	evidencetypes "cosmossdk.io/x/evidence/types"
	upgrade "cosmossdk.io/x/upgrade"
	upgradekeeper "cosmossdk.io/x/upgrade/keeper"
	upgradetypes "cosmossdk.io/x/upgrade/types"

	abci "github.com/cometbft/cometbft/abci/types"
	cmtdb "github.com/cosmos/cosmos-db"
	"github.com/cosmos/cosmos-sdk/baseapp"
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/codec"
	sdked25519 "github.com/cosmos/cosmos-sdk/crypto/keys/ed25519"
	"github.com/cosmos/cosmos-sdk/runtime"
	sdk "github.com/cosmos/cosmos-sdk/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	"github.com/cosmos/cosmos-sdk/types/module"
	"github.com/cosmos/cosmos-sdk/x/auth/ante"
	authkeeper "github.com/cosmos/cosmos-sdk/x/auth/keeper"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	bankkeeper "github.com/cosmos/cosmos-sdk/x/bank/keeper"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	consensusparamkeeper "github.com/cosmos/cosmos-sdk/x/consensus/keeper"
	consensusparamtypes "github.com/cosmos/cosmos-sdk/x/consensus/types"
	distrkeeper "github.com/cosmos/cosmos-sdk/x/distribution/keeper"
	distrtypes "github.com/cosmos/cosmos-sdk/x/distribution/types"
	gov "github.com/cosmos/cosmos-sdk/x/gov"
	govkeeper "github.com/cosmos/cosmos-sdk/x/gov/keeper"
	govtypes "github.com/cosmos/cosmos-sdk/x/gov/types"
	govv1 "github.com/cosmos/cosmos-sdk/x/gov/types/v1"
	slashing "github.com/cosmos/cosmos-sdk/x/slashing"
	slashingkeeper "github.com/cosmos/cosmos-sdk/x/slashing/keeper"
	slashingtypes "github.com/cosmos/cosmos-sdk/x/slashing/types"
	stakingkeeper "github.com/cosmos/cosmos-sdk/x/staking/keeper"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"

	"github.com/sovra/sovra-cosmos/x/sovragov"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

const (
	AppName     = "sovra-cosmos"
	GovStoreKey = "sovragov"
)

var (
	keyGovPaused  = []byte("paused")
	keyUpgrMarker = []byte("upgrade_marker")
)

// maccPerms declares module account privileges. User accounts cannot MsgSend into these accounts.
var maccPerms = map[string][]string{
	authtypes.FeeCollectorName:            {authtypes.Burner},
	distrtypes.ModuleName:                 nil,
	govtypes.ModuleName:                   {authtypes.Burner},
	sovraissuance.CommunityPoolName:       {authtypes.Minter},
	sovraissuance.SeederEscrowPoolName:    {authtypes.Minter},
	sovraissuance.ValidatorRewardPoolName: {authtypes.Minter},
	sovraissuance.TreasuryPoolName:        nil,
	sovraissuance.BondedTokensPoolName:    {authtypes.Burner, authtypes.Staking},
	sovraissuance.NotBondedTokensPoolName: {authtypes.Burner, authtypes.Staking},
}

// SovraApp is a real Cosmos SDK v0.53 BaseApp wired to CometBFT v0.38 ABCI 2.0
// with IAVL Merkle CommitMultiStore, x/auth, x/bank, x/upgrade, x/sovraissuance, and x/sovragov.
type SovraApp struct {
	*baseapp.BaseApp

	encCfg   EncodingConfig
	cdc      codec.Codec
	txConfig client.TxConfig
	keys     map[string]*storetypes.KVStoreKey
	logger   log.Logger

	AccountKeeper         authkeeper.AccountKeeper
	BankKeeper            bankkeeper.BaseKeeper
	StakingKeeper         *stakingkeeper.Keeper
	SlashingKeeper        slashingkeeper.Keeper
	DistrKeeper           distrkeeper.Keeper
	GovKeeper             *govkeeper.Keeper
	EvidenceKeeper        *evidencekeeper.Keeper
	ConsensusParamsKeeper consensusparamkeeper.Keeper
	UpgradeKeeper         *upgradekeeper.Keeper
	IssuanceKeeper        *sovraissuance.Keeper
	Gov                   *sovragov.Engine

	govAuthority   string
	pendingPause   *bool
	pendingUpgrade *upgradetypes.Plan
	pendingGovSave bool
}

// emergencyPauseDecorator rejects user transactions when the Security Council emergency pause is active.
type emergencyPauseDecorator struct {
	app *SovraApp
}

func (d emergencyPauseDecorator) AnteHandle(ctx sdk.Context, tx sdk.Tx, simulate bool, next sdk.AnteHandler) (sdk.Context, error) {
	if d.app.IsPaused(ctx) {
		return ctx, sdkerrors.ErrUnauthorized.Wrap("chain paused by Security Council emergency action")
	}
	return next(ctx, tx, simulate)
}

// minFeeChecker enforces DefaultMinTxFeeUsov (100 uSOV) to prevent zero-fee spam.
func minFeeChecker(ctx sdk.Context, tx sdk.Tx) (sdk.Coins, int64, error) {
	feeTx, ok := tx.(sdk.FeeTx)
	if !ok {
		return nil, 0, sdkerrors.ErrTxDecode.Wrap("tx must implement FeeTx")
	}
	feeCoins := feeTx.GetFee()
	minReq := math.NewInt(sovraissuance.DefaultMinTxFeeUsov)
	got := feeCoins.AmountOf(sovraissuance.BaseDenom)
	if !ctx.IsCheckTx() && !ctx.IsReCheckTx() {
		if got.LT(minReq) {
			return nil, 0, sdkerrors.ErrInsufficientFee.Wrapf("minimum fee %s%s, got %s%s", minReq, sovraissuance.BaseDenom, got, sovraissuance.BaseDenom)
		}
	} else {
		if got.LT(minReq) {
			return nil, 0, sdkerrors.ErrInsufficientFee.Wrapf("minimum fee %s%s, got %s%s", minReq, sovraissuance.BaseDenom, got, sovraissuance.BaseDenom)
		}
	}
	return feeCoins, 0, nil
}

// NewSovraApp constructs an isolated Cosmos SDK application backed by a real IAVL CommitMultiStore.
func NewSovraApp(
	logger log.Logger,
	db cmtdb.DB,
	homePath string,
	chainID string,
	baseAppOpts ...func(*baseapp.BaseApp),
) *SovraApp {
	encCfg := MakeEncodingConfig()
	cdc := encCfg.Codec
	txCfg := encCfg.TxConfig

	opts := append([]func(*baseapp.BaseApp){
		baseapp.SetChainID(chainID),
	}, baseAppOpts...)
	bApp := baseapp.NewBaseApp(AppName, logger, db, txCfg.TxDecoder(), opts...)
	bApp.SetInterfaceRegistry(encCfg.InterfaceRegistry)
	bApp.SetTxEncoder(txCfg.TxEncoder())
	bApp.SetVersion("0.2.0-phase11-cosmos")

	keys := storetypes.NewKVStoreKeys(
		authtypes.StoreKey,
		banktypes.StoreKey,
		stakingtypes.StoreKey,
		slashingtypes.StoreKey,
		distrtypes.StoreKey,
		govtypes.StoreKey,
		evidencetypes.StoreKey,
		consensusparamtypes.StoreKey,
		upgradetypes.StoreKey,
		sovraissuance.StoreKey,
		GovStoreKey,
	)

	// Deterministic authority address derived from module name "sovragov" (never hardcoded key!).
	govAuthAddr := authtypes.NewModuleAddress("sovragov")
	govAuthority := govAuthAddr.String()

	authStoreSvc := runtime.NewKVStoreService(keys[authtypes.StoreKey])
	bankStoreSvc := runtime.NewKVStoreService(keys[banktypes.StoreKey])
	stakingStoreSvc := runtime.NewKVStoreService(keys[stakingtypes.StoreKey])
	slashingStoreSvc := runtime.NewKVStoreService(keys[slashingtypes.StoreKey])
	distrStoreSvc := runtime.NewKVStoreService(keys[distrtypes.StoreKey])
	govStoreSvc := runtime.NewKVStoreService(keys[govtypes.StoreKey])
	evidenceStoreSvc := runtime.NewKVStoreService(keys[evidencetypes.StoreKey])
	upgradeStoreSvc := runtime.NewKVStoreService(keys[upgradetypes.StoreKey])

	accountKeeper := authkeeper.NewAccountKeeper(
		cdc,
		authStoreSvc,
		authtypes.ProtoBaseAccount,
		maccPerms,
		encCfg.AddressCodec,
		Bech32PrefixAccAddr,
		govAuthority,
	)

	blockedAddrs := make(map[string]bool, len(maccPerms))
	for modName := range maccPerms {
		blockedAddrs[authtypes.NewModuleAddress(modName).String()] = true
	}

	bankKeeper := bankkeeper.NewBaseKeeper(
		cdc,
		bankStoreSvc,
		accountKeeper,
		blockedAddrs,
		govAuthority,
		logger,
	)

	var issuanceKeeper *sovraissuance.Keeper
	// Enforce minting cap & denom policy at x/bank boundary (defense-in-depth) BEFORE passing bankKeeper to downstream keepers!
	bankKeeper = bankKeeper.WithMintCoinsRestriction(func(ctx context.Context, coins sdk.Coins) error {
		sdkCtx := sdk.UnwrapSDKContext(ctx)
		for _, c := range coins {
			if c.Denom != sovraissuance.BaseDenom {
				return sdkerrors.ErrInvalidCoins.Wrapf("UNAUTHORIZED_DENOM_MINT: %s", c.Denom)
			}
			if issuanceKeeper != nil {
				minted := issuanceKeeper.GetLifetimeMinted(sdkCtx)
				if minted.Add(c.Amount).GT(sovraissuance.GlobalLifetimeCap) {
					return sdkerrors.ErrInvalidRequest.Wrapf("GLOBAL_CAP_EXCEEDED: minted=%s add=%s", minted, c.Amount)
				}
			}
		}
		return nil
	})

	// Enforce genesis cliff + linear vesting spend-locks on ALL x/bank transfers.
	bankKeeper.AppendSendRestriction(func(ctx context.Context, fromAddr, toAddr sdk.AccAddress, amt sdk.Coins) (sdk.AccAddress, error) {
		sdkCtx := sdk.UnwrapSDKContext(ctx)
		if sdkCtx.BlockHeight() == 0 || issuanceKeeper == nil {
			return toAddr, nil
		}
		if acc := accountKeeper.GetAccount(sdkCtx, fromAddr); acc != nil {
			if _, isMod := acc.(sdk.ModuleAccountI); isMod {
				return toAddr, nil
			}
		}
		sendUsov := amt.AmountOf(sovraissuance.BaseDenom)
		if !sendUsov.IsPositive() {
			return toAddr, nil
		}
		locked := issuanceKeeper.GetVestingLocked(sdkCtx, fromAddr.String(), sdkCtx.BlockTime().Unix())
		if !locked.IsPositive() {
			return toAddr, nil
		}
		bal := bankKeeper.GetBalance(sdkCtx, fromAddr, sovraissuance.BaseDenom).Amount
		if bal.Sub(sendUsov).LT(locked) {
			return toAddr, sdkerrors.ErrInsufficientFunds.Wrapf(
				"VESTING_LOCKED: addr=%s bal=%s send=%s locked=%s",
				fromAddr.String(), bal, sendUsov, locked,
			)
		}
		return toAddr, nil
	})

	issuanceKeeper = sovraissuance.NewKeeper(keys[sovraissuance.StoreKey], bankKeeperAdapter{bk: bankKeeper})

	stakingKeeper := stakingkeeper.NewKeeper(
		cdc,
		stakingStoreSvc,
		accountKeeper,
		bankKeeper,
		govAuthority,
		encCfg.ValidatorCodec,
		encCfg.ConsensusCodec,
	)

	distrKeeper := distrkeeper.NewKeeper(
		cdc,
		distrStoreSvc,
		accountKeeper,
		bankKeeper,
		stakingKeeper,
		authtypes.FeeCollectorName,
		govAuthority,
	)

	slashingKeeper := slashingkeeper.NewKeeper(
		cdc,
		encCfg.Amino,
		slashingStoreSvc,
		stakingKeeper,
		govAuthority,
	)

	stakingKeeper.SetHooks(
		stakingtypes.NewMultiStakingHooks(
			distrKeeper.Hooks(),
			slashingKeeper.Hooks(),
		),
	)

	evidenceKeeper := evidencekeeper.NewKeeper(
		cdc,
		evidenceStoreSvc,
		stakingKeeper,
		slashingKeeper,
		encCfg.AddressCodec,
		runtime.ProvideCometInfoService(),
	)
	evidenceKeeper.SetRouter(evidencetypes.NewRouter())

	// Coin-holder governance (x/gov v1) runs alongside x/sovragov Security Council emergency controls.
	govModuleAuthority := authtypes.NewModuleAddress(govtypes.ModuleName).String()
	govKeeper := govkeeper.NewKeeper(
		cdc,
		govStoreSvc,
		accountKeeper,
		bankKeeper,
		stakingKeeper,
		distrKeeper,
		bApp.MsgServiceRouter(),
		govtypes.DefaultConfig(),
		govModuleAuthority,
	)

	consensusParamsKeeper := consensusparamkeeper.NewKeeper(
		cdc,
		runtime.NewKVStoreService(keys[consensusparamtypes.StoreKey]),
		govAuthority,
		runtime.EventService{},
	)
	bApp.SetParamStore(consensusParamsKeeper.ParamsStore)

	upgradeKeeper := upgradekeeper.NewKeeper(
		map[int64]bool{},
		upgradeStoreSvc,
		cdc,
		homePath,
		bApp,
		govAuthority,
	)

	app := &SovraApp{
		BaseApp:               bApp,
		encCfg:                encCfg,
		cdc:                   cdc,
		txConfig:              txCfg,
		keys:                  keys,
		logger:                logger,
		AccountKeeper:         accountKeeper,
		BankKeeper:            bankKeeper,
		StakingKeeper:         stakingKeeper,
		SlashingKeeper:        slashingKeeper,
		DistrKeeper:           distrKeeper,
		GovKeeper:             govKeeper,
		EvidenceKeeper:        evidenceKeeper,
		ConsensusParamsKeeper: consensusParamsKeeper,
		UpgradeKeeper:         upgradeKeeper,
		IssuanceKeeper:        issuanceKeeper,
		govAuthority:          govAuthority,
	}

	// Register real Cosmos SDK Msg & Query services.
	banktypes.RegisterMsgServer(bApp.MsgServiceRouter(), bankkeeper.NewMsgServerImpl(bankKeeper))
	banktypes.RegisterQueryServer(bApp.GRPCQueryRouter(), bankkeeper.NewQuerier(&bankKeeper))
	authtypes.RegisterQueryServer(bApp.GRPCQueryRouter(), authkeeper.NewQueryServer(accountKeeper))
	stakingtypes.RegisterMsgServer(bApp.MsgServiceRouter(), stakingkeeper.NewMsgServerImpl(stakingKeeper))
	stakingtypes.RegisterQueryServer(bApp.GRPCQueryRouter(), stakingkeeper.NewQuerier(stakingKeeper))
	slashingtypes.RegisterMsgServer(bApp.MsgServiceRouter(), slashingkeeper.NewMsgServerImpl(slashingKeeper))
	slashingtypes.RegisterQueryServer(bApp.GRPCQueryRouter(), slashingkeeper.NewQuerier(slashingKeeper))
	distrtypes.RegisterMsgServer(bApp.MsgServiceRouter(), distrkeeper.NewMsgServerImpl(distrKeeper))
	distrtypes.RegisterQueryServer(bApp.GRPCQueryRouter(), distrkeeper.NewQuerier(distrKeeper))
	govv1.RegisterMsgServer(bApp.MsgServiceRouter(), govkeeper.NewMsgServerImpl(govKeeper))
	govv1.RegisterQueryServer(bApp.GRPCQueryRouter(), govkeeper.NewQueryServer(govKeeper))
	evidencetypes.RegisterMsgServer(bApp.MsgServiceRouter(), evidencekeeper.NewMsgServerImpl(*evidenceKeeper))
	evidencetypes.RegisterQueryServer(bApp.GRPCQueryRouter(), evidencekeeper.NewQuerier(evidenceKeeper))

	// Real AnteHandler: pause check + gas setup + basic validate + chain_id DIRECT sig verify + min fee + nonce increment.
	sdkAnte, err := ante.NewAnteHandler(ante.HandlerOptions{
		AccountKeeper:   accountKeeper,
		BankKeeper:      bankKeeper,
		SignModeHandler: txCfg.SignModeHandler(),
		SigGasConsumer:  ante.DefaultSigVerificationGasConsumer,
		TxFeeChecker:    minFeeChecker,
	})
	if err != nil {
		panic(fmt.Errorf("failed to build ante handler: %w", err))
	}
	bApp.SetAnteHandler(func(ctx sdk.Context, tx sdk.Tx, simulate bool) (sdk.Context, error) {
		return emergencyPauseDecorator{app: app}.AnteHandle(ctx, tx, simulate, sdkAnte)
	})

	bApp.SetInitChainer(app.InitChainer)
	bApp.SetPreBlocker(app.PreBlocker)
	bApp.SetBeginBlocker(app.BeginBlocker)
	bApp.SetEndBlocker(app.EndBlocker)

	// Default Cosmovisor upgrade handler (v1 -> v2) wired deterministically on all nodes.
	app.RegisterSampleUpgradeHandler("v1-to-v2", "v2")

	bApp.MountKVStores(keys)
	if err := bApp.LoadLatestVersion(); err != nil {
		panic(fmt.Errorf("failed to load latest version: %w", err))
	}

	// Reload persisted Security Council engine state from IAVL store on restart.
	if app.LastBlockHeight() >= 1 {
		if qCtx, err := app.CreateQueryContext(app.LastBlockHeight(), false); err == nil {
			if restored, err := sovragov.LoadFromStore(qCtx.KVStore(keys[GovStoreKey])); err != nil {
				logger.Error("failed to restore x/sovragov snapshot", "err", err)
			} else if restored != nil {
				app.Gov = restored
			}
		}
	}

	return app
}

// bankKeeperAdapter bridges bankkeeper.BaseKeeper (context.Context) to sovraissuance.BankKeeper (sdk.Context).
type bankKeeperAdapter struct {
	bk bankkeeper.BaseKeeper
}

func (a bankKeeperAdapter) MintCoins(ctx sdk.Context, moduleName string, amt sdk.Coins) error {
	return a.bk.MintCoins(ctx, moduleName, amt)
}

func (a bankKeeperAdapter) BurnCoins(ctx sdk.Context, moduleName string, amt sdk.Coins) error {
	return a.bk.BurnCoins(ctx, moduleName, amt)
}

func (a bankKeeperAdapter) SendCoinsFromModuleToModule(ctx sdk.Context, senderModule, recipientModule string, amt sdk.Coins) error {
	return a.bk.SendCoinsFromModuleToModule(ctx, senderModule, recipientModule, amt)
}

func (a bankKeeperAdapter) GetSupply(ctx sdk.Context, denom string) sdk.Coin {
	return a.bk.GetSupply(ctx, denom)
}

// EncodingConfig exposes codec and tx builder helpers for clients and tests.
func (app *SovraApp) EncodingConfig() EncodingConfig {
	return app.encCfg
}

// InitChainer validates genesis strictly (no burned keys, == 30T uSOV, >= 4 vals, max_gas > 0)
// and initializes x/auth, x/bank, x/upgrade, x/sovraissuance, and x/sovragov.
func (app *SovraApp) InitChainer(ctx sdk.Context, req *abci.RequestInitChain) (*abci.ResponseInitChain, error) {
	// Validate CometBFT validator updates passed into InitChain.
	if len(req.Validators) < MinValidators {
		return nil, fmt.Errorf("INSUFFICIENT_VALIDATORS: got %d, want >= %d", len(req.Validators), MinValidators)
	}
	seenVal := make(map[string]bool, len(req.Validators))
	for i, v := range req.Validators {
		if v.Power <= 0 {
			return nil, fmt.Errorf("INVALID_VALIDATOR_POWER at %d: %d", i, v.Power)
		}
		ed := v.PubKey.GetEd25519()
		if len(ed) != 32 {
			return nil, fmt.Errorf("INVALID_VALIDATOR_PUBKEY at %d: expected 32-byte ed25519", i)
		}
		if bad, why := sovragov.IsCompromisedPubKey(ed); bad {
			return nil, fmt.Errorf("COMPROMISED_VALIDATOR_KEY at %d: %s", i, why)
		}
		k := hex.EncodeToString(ed)
		if seenVal[k] {
			return nil, fmt.Errorf("DUPLICATE_VALIDATOR_PUBKEY at %d", i)
		}
		seenVal[k] = true
	}

	var state AppGenesisState
	if err := json.Unmarshal(req.AppStateBytes, &state); err != nil {
		return nil, fmt.Errorf("decode app_state: %w", err)
	}
	if err := ValidateAppGenesisState(&state, req.ChainId); err != nil {
		return nil, err
	}

	// Build x/auth genesis (base accounts + module accounts).
	var genAccs authtypes.GenesisAccounts
	for i, acc := range state.Accounts {
		addr, _ := sdk.AccAddressFromBech32(acc.Address)
		genAccs = append(genAccs, authtypes.NewBaseAccount(addr, nil, uint64(i), 0))
	}
	authGen := authtypes.NewGenesisState(authtypes.DefaultParams(), genAccs)
	app.AccountKeeper.InitGenesis(ctx, *authGen)

	// Build x/bank genesis with exact 30T uSOV supply.
	bankGen := banktypes.DefaultGenesisState()
	totalSupply := math.ZeroInt()
	for _, acc := range state.Accounts {
		amt, _ := math.NewIntFromString(acc.Amount)
		bankGen.Balances = append(bankGen.Balances, banktypes.Balance{
			Address: acc.Address,
			Coins:   sdk.NewCoins(sdk.NewCoin(sovraissuance.BaseDenom, amt)),
		})
		totalSupply = totalSupply.Add(amt)
	}
	bankGen.Supply = sdk.NewCoins(sdk.NewCoin(sovraissuance.BaseDenom, totalSupply))
	app.BankKeeper.InitGenesis(ctx, bankGen)

	// Ensure module accounts exist in x/auth in STRICTLY DETERMINISTIC sorted order!
	// (Random Go map iteration order assigns different AccountNumbers across validators -> AppHash fork.)
	modNames := make([]string, 0, len(maccPerms))
	for modName := range maccPerms {
		modNames = append(modNames, modName)
	}
	sort.Strings(modNames)
	for _, modName := range modNames {
		app.AccountKeeper.GetModuleAccount(ctx, modName)
	}

	// Initialize x/staking, x/slashing, x/distribution, x/evidence with Sovra parameters.
	stakingGen := stakingtypes.DefaultGenesisState()
	stakingGen.Params.BondDenom = sovraissuance.BaseDenom
	stakingGen.Params.UnbondingTime = 14 * 24 * time.Hour
	stakingGen.Params.MaxValidators = 100
	app.StakingKeeper.InitGenesis(ctx, stakingGen)

	slashingGen := slashingtypes.DefaultGenesisState()
	slashingGen.Params.SignedBlocksWindow = 100
	slashingGen.Params.MinSignedPerWindow = math.LegacyMustNewDecFromStr("0.50")
	slashingGen.Params.DowntimeJailDuration = 10 * time.Minute
	slashingGen.Params.SlashFractionDoubleSign = math.LegacyMustNewDecFromStr("0.05")
	slashingGen.Params.SlashFractionDowntime = math.LegacyMustNewDecFromStr("0.01")
	app.SlashingKeeper.InitGenesis(ctx, app.StakingKeeper, slashingGen)

	distrGen := distrtypes.DefaultGenesisState()
	distrGen.Params.CommunityTax = math.LegacyMustNewDecFromStr("0.02")
	distrGen.Params.WithdrawAddrEnabled = true
	app.DistrKeeper.InitGenesis(ctx, *distrGen)

	// Initialize coin-holder x/gov v1 with usov bond denom, 7-day voting period, 33.4% quorum/veto, 50% threshold.
	govGen := govv1.DefaultGenesisState()
	votingPeriod := 7 * 24 * time.Hour
	maxDepositPeriod := 7 * 24 * time.Hour
	expeditedPeriod := 48 * time.Hour
	govGen.Params.MinDeposit = sdk.NewCoins(sdk.NewCoin(sovraissuance.BaseDenom, math.NewInt(1_000_000_000))) // 1,000 SOV
	govGen.Params.ExpeditedMinDeposit = sdk.NewCoins(sdk.NewCoin(sovraissuance.BaseDenom, math.NewInt(5_000_000_000)))
	govGen.Params.VotingPeriod = &votingPeriod
	govGen.Params.MaxDepositPeriod = &maxDepositPeriod
	govGen.Params.ExpeditedVotingPeriod = &expeditedPeriod
	govGen.Params.Quorum = "0.334000000000000000"
	govGen.Params.Threshold = "0.500000000000000000"
	govGen.Params.VetoThreshold = "0.334000000000000000"
	govGen.Params.BurnProposalDepositPrevote = false
	govGen.Params.BurnVoteQuorum = false
	govGen.Params.BurnVoteVeto = true
	gov.InitGenesis(ctx, app.AccountKeeper, app.BankKeeper, app.GovKeeper, govGen)

	evidence.InitGenesis(ctx, *app.EvidenceKeeper, evidencetypes.DefaultGenesisState())
	// Seed a non-colliding schema sentinel (KeyPrefixEvidence uses 0x00) so iavl v1.2.2 always persists
	// a valid version root for the evidence store across hard restarts even before any misbehavior occurs.
	ctx.KVStore(app.keys[evidencetypes.StoreKey]).Set([]byte{0xFF}, []byte{0x01})

	// Initialize x/upgrade version map.
	app.UpgradeKeeper.SetInitVersionMap(module.VersionMap{
		authtypes.ModuleName:     1,
		banktypes.ModuleName:     1,
		stakingtypes.ModuleName:  1,
		slashingtypes.ModuleName: 1,
		distrtypes.ModuleName:    1,
		govtypes.ModuleName:      1,
		evidencetypes.ModuleName: 1,
		sovraissuance.ModuleName: 1,
		GovStoreKey:              1,
	})
	if err := app.UpgradeKeeper.SetModuleVersionMap(ctx, app.UpgradeKeeper.GetInitVersionMap()); err != nil {
		return nil, err
	}

	// Initialize x/sovraissuance and enforce 30T == bank supply invariant.
	if err := app.IssuanceKeeper.InitGenesis(ctx, state.Issuance); err != nil {
		return nil, err
	}

	// Initialize x/sovragov Security Council engine and persist complete snapshot in IAVL store.
	cfg := state.Council
	cfg.ChainID = req.ChainId
	eng, err := sovragov.NewEngine(cfg)
	if err != nil {
		return nil, err
	}
	app.Gov = eng

	govStore := ctx.KVStore(app.keys[GovStoreKey])
	govStore.Set(keyGovPaused, []byte{0x00})
	govStore.Set(keyUpgrMarker, []byte("v1"))
	if err := app.Gov.SaveToStore(govStore); err != nil {
		return nil, err
	}

	// Optional genesis validator pre-bonding in x/staking so totalBonded > 0 immediately from Block 1.
	initValidators := req.Validators
	if len(state.StakingValidators) > 0 {
		stakingMsgSrv := stakingkeeper.NewMsgServerImpl(app.StakingKeeper)
		for _, sv := range state.StakingValidators {
			delAddr, err := sdk.AccAddressFromBech32(sv.DelegatorAddress)
			if err != nil {
				return nil, fmt.Errorf("invalid staking delegator %q: %w", sv.DelegatorAddress, err)
			}
			pubBytes, err := hex.DecodeString(sv.ConsensusPubKey)
			if err != nil || len(pubBytes) != 32 {
				return nil, fmt.Errorf("invalid consensus pubkey for %s", sv.Moniker)
			}
			bondAmt, ok := math.NewIntFromString(sv.SelfBondUsov)
			if !ok || !bondAmt.IsPositive() {
				return nil, fmt.Errorf("invalid self bond for %s", sv.Moniker)
			}
			rateStr := sv.CommissionRate
			if rateStr == "" {
				rateStr = "0.10"
			}
			rate, err := math.LegacyNewDecFromStr(rateStr)
			if err != nil {
				return nil, fmt.Errorf("invalid commission rate %q for %s: %w", rateStr, sv.Moniker, err)
			}
			createMsg, err := stakingtypes.NewMsgCreateValidator(
				sdk.ValAddress(delAddr).String(),
				&sdked25519.PubKey{Key: pubBytes},
				sdk.NewCoin(sovraissuance.BaseDenom, bondAmt),
				stakingtypes.Description{Moniker: sv.Moniker},
				stakingtypes.NewCommissionRates(rate, math.LegacyMustNewDecFromStr("0.20"), math.LegacyMustNewDecFromStr("0.05")),
				math.NewInt(1_000_000),
			)
			if err != nil {
				return nil, fmt.Errorf("NewMsgCreateValidator(%s): %w", sv.Moniker, err)
			}
			if _, err := stakingMsgSrv.CreateValidator(ctx, createMsg); err != nil {
				return nil, fmt.Errorf("CreateValidator(%s): %w", sv.Moniker, err)
			}
		}
		valUpdates, err := app.StakingKeeper.EndBlocker(ctx)
		if err != nil {
			return nil, fmt.Errorf("staking EndBlocker during InitChain: %w", err)
		}
		if len(valUpdates) > 0 {
			initValidators = valUpdates
		}
	}

	return &abci.ResponseInitChain{
		ConsensusParams: req.ConsensusParams,
		Validators:      initValidators,
	}, nil
}

// PreBlocker runs x/upgrade height-gated plan checks cleanly before BeginBlock.
func (app *SovraApp) PreBlocker(ctx sdk.Context, _ *abci.RequestFinalizeBlock) (*sdk.ResponsePreBlock, error) {
	resp, err := upgrade.PreBlocker(ctx, app.UpgradeKeeper)
	if err != nil {
		return nil, err
	}
	return &sdk.ResponsePreBlock{
		ConsensusParamsChanged: resp.IsConsensusParamsChanged(),
	}, nil
}

// BeginBlocker runs evidence handling, fee distribution, downtime slashing, staking history,
// persistent x/sovragov state updates, and deterministic catch-up epoch minting in x/sovraissuance.
func (app *SovraApp) BeginBlocker(ctx sdk.Context) (sdk.BeginBlock, error) {
	totalBonded, err := app.StakingKeeper.TotalBondedTokens(ctx)
	if err != nil {
		return sdk.BeginBlock{}, err
	}
	if totalBonded.IsPositive() {
		if err := app.EvidenceKeeper.BeginBlocker(ctx); err != nil {
			return sdk.BeginBlock{}, err
		}
		if err := app.DistrKeeper.BeginBlocker(ctx); err != nil {
			return sdk.BeginBlock{}, err
		}
		if err := slashing.BeginBlocker(ctx, app.SlashingKeeper); err != nil {
			return sdk.BeginBlock{}, err
		}
		// Reconcile legitimate stake burns performed by x/evidence (double-sign) and x/slashing (downtime).
		if err := app.IssuanceKeeper.ReconcileExternalBurn(ctx); err != nil {
			return sdk.BeginBlock{}, err
		}
	}
	if err := app.StakingKeeper.BeginBlocker(ctx); err != nil {
		return sdk.BeginBlock{}, err
	}

	if app.pendingPause != nil {
		app.SetPaused(ctx, *app.pendingPause)
		app.pendingPause = nil
		app.pendingGovSave = true
	}
	if app.pendingUpgrade != nil {
		plan := *app.pendingUpgrade
		app.pendingUpgrade = nil
		app.pendingGovSave = true
		if err := app.UpgradeKeeper.ScheduleUpgrade(ctx, plan); err != nil {
			return sdk.BeginBlock{}, err
		}
	}
	if app.pendingGovSave && app.Gov != nil {
		app.pendingGovSave = false
		if err := app.Gov.SaveToStore(ctx.KVStore(app.keys[GovStoreKey])); err != nil {
			return sdk.BeginBlock{}, err
		}
	}
	if err := app.IssuanceKeeper.BeginBlocker(ctx); err != nil {
		return sdk.BeginBlock{}, err
	}
	return sdk.BeginBlock{}, nil
}

// EndBlocker atomically burns FeeBurnBps of collected tx fees, routes unburned remainder
// to sovra_validator_reward_pool when 0 validators are bonded in x/staking (otherwise x/distribution
// allocates it on the next BeginBlocker to validator commissions, delegators, and community pool),
// returns deterministic x/staking ValidatorUpdates, and enforces supply invariants.
func (app *SovraApp) EndBlocker(ctx sdk.Context) (sdk.EndBlock, error) {
	feeCollectorAddr := app.AccountKeeper.GetModuleAddress(authtypes.FeeCollectorName)
	feeBal := app.BankKeeper.GetBalance(ctx, feeCollectorAddr, sovraissuance.BaseDenom)
	if feeBal.Amount.IsPositive() {
		_, rem, err := app.IssuanceKeeper.ProcessFeeBurn(ctx, feeBal.Amount)
		if err != nil {
			return sdk.EndBlock{}, err
		}
		totalBonded, err := app.StakingKeeper.TotalBondedTokens(ctx)
		if err != nil {
			return sdk.EndBlock{}, err
		}
		if rem.IsPositive() && totalBonded.IsZero() {
			if err := app.BankKeeper.SendCoinsFromModuleToModule(
				ctx,
				authtypes.FeeCollectorName,
				sovraissuance.ValidatorRewardPoolName,
				sdk.NewCoins(sdk.NewCoin(sovraissuance.BaseDenom, rem)),
			); err != nil {
				return sdk.EndBlock{}, err
			}
		}
	}
	// Tally passing/vetoed coin-holder x/gov v1 proposals and reconcile any burned deposits.
	if err := gov.EndBlocker(ctx, app.GovKeeper); err != nil {
		return sdk.EndBlock{}, err
	}
	if err := app.IssuanceKeeper.ReconcileExternalBurn(ctx); err != nil {
		return sdk.EndBlock{}, err
	}
	valUpdates, err := app.StakingKeeper.EndBlocker(ctx)
	if err != nil {
		return sdk.EndBlock{}, err
	}
	if err := app.IssuanceKeeper.VerifySupplyInvariant(ctx); err != nil {
		return sdk.EndBlock{}, err
	}
	return sdk.EndBlock{ValidatorUpdates: valUpdates}, nil
}

// IsPaused reads the persisted emergency pause flag from the IAVL gov store.
func (app *SovraApp) IsPaused(ctx sdk.Context) bool {
	bz := ctx.KVStore(app.keys[GovStoreKey]).Get(keyGovPaused)
	return len(bz) > 0 && bz[0] == 0x01
}

// SetPaused updates the persisted emergency pause flag (called only after Security Council quorum verification).
func (app *SovraApp) SetPaused(ctx sdk.Context, paused bool) {
	b := byte(0x00)
	if paused {
		b = 0x01
	}
	ctx.KVStore(app.keys[GovStoreKey]).Set(keyGovPaused, []byte{b})
}

// GetUpgradeMarker returns the current state schema marker persisted in gov store.
func (app *SovraApp) GetUpgradeMarker(ctx sdk.Context) string {
	return string(ctx.KVStore(app.keys[GovStoreKey]).Get(keyUpgrMarker))
}

// SetUpgradeMarker sets the state schema marker inside an upgrade handler.
func (app *SovraApp) SetUpgradeMarker(ctx sdk.Context, marker string) {
	ctx.KVStore(app.keys[GovStoreKey]).Set(keyUpgrMarker, []byte(marker))
}

// QueueGovSnapshotSave schedules persisting the full Security Council state on the next block.
func (app *SovraApp) QueueGovSnapshotSave() {
	app.pendingGovSave = true
}

// QueueEmergencyPauseFromGov executes a council-verified emergency pause/resume on the next block.
// Fails closed if Gov is not paused/resumed via cryptographic 3-of-5 quorum first.
func (app *SovraApp) QueueEmergencyPauseFromGov() {
	paused := app.Gov.IsPaused()
	app.pendingPause = &paused
	app.pendingGovSave = true
}

// QueueAuthorizedUpgrade schedules a height-gated x/upgrade plan ONLY if authorized by Security Council quorum.
func (app *SovraApp) QueueAuthorizedUpgrade(name string) error {
	if app.Gov == nil {
		return fmt.Errorf("governance engine not initialized")
	}
	h, ok := app.Gov.AuthorizedUpgradeHeight(name)
	if !ok {
		return fmt.Errorf("UNAUTHORIZED_UPGRADE: %q has no Security Council authorization", name)
	}
	app.pendingUpgrade = &upgradetypes.Plan{
		Name:   name,
		Height: h,
		Info:   "sovra-phase10-council-authorized-upgrade",
	}
	return nil
}

// GetUpgradeMarkerAt returns the persisted upgrade marker at the latest committed height.
func (app *SovraApp) GetUpgradeMarkerAtLatest() string {
	qCtx, err := app.CreateQueryContext(app.LastBlockHeight(), false)
	if err != nil {
		return ""
	}
	return app.GetUpgradeMarker(qCtx)
}

// ScheduleUpgrade registers a height-gated x/upgrade plan inside a block context.
func (app *SovraApp) ScheduleUpgrade(ctx sdk.Context, name string, height int64) error {
	return app.UpgradeKeeper.ScheduleUpgrade(ctx, upgradetypes.Plan{
		Name:   name,
		Height: height,
		Info:   "sovra-phase10-upgrade-simulation",
	})
}

// RegisterSampleUpgradeHandler installs a deterministic upgrade migration handler for Phase 10 testing.
func (app *SovraApp) RegisterSampleUpgradeHandler(name, nextMarker string) {
	app.UpgradeKeeper.SetUpgradeHandler(name, func(ctx context.Context, plan upgradetypes.Plan, vm module.VersionMap) (module.VersionMap, error) {
		sdkCtx := sdk.UnwrapSDKContext(ctx)
		app.SetUpgradeMarker(sdkCtx, nextMarker)
		vm[GovStoreKey] = 2
		return vm, nil
	})
}

// BalanceOf returns an account's uSOV balance from the latest committed state.
func (app *SovraApp) BalanceOf(addr sdk.AccAddress) math.Int {
	qCtx, err := app.CreateQueryContext(app.LastBlockHeight(), false)
	if err != nil {
		app.logger.Error("BalanceOf CreateQueryContext failed", "height", app.LastBlockHeight(), "err", err)
		return math.ZeroInt()
	}
	return app.BankKeeper.GetBalance(qCtx, addr, sovraissuance.BaseDenom).Amount
}

// TotalBondedTokensLatest returns total uSOV bonded in x/staking at latest committed height.
func (app *SovraApp) TotalBondedTokensLatest() math.Int {
	qCtx, err := app.CreateQueryContext(app.LastBlockHeight(), false)
	if err != nil {
		return math.ZeroInt()
	}
	bonded, err := app.StakingKeeper.TotalBondedTokens(qCtx)
	if err != nil {
		return math.ZeroInt()
	}
	return bonded
}

// ModuleBalance returns a module account's uSOV balance from the latest committed state.
func (app *SovraApp) ModuleBalance(modName string) math.Int {
	return app.BalanceOf(app.AccountKeeper.GetModuleAddress(modName))
}

// AccountSequence returns an account's sequence (nonce) from the latest committed state.
func (app *SovraApp) AccountSequence(addr sdk.AccAddress) uint64 {
	qCtx, err := app.CreateQueryContext(app.LastBlockHeight(), false)
	if err != nil {
		return 0
	}
	seq, err := app.AccountKeeper.GetSequence(qCtx, addr)
	if err != nil {
		return 0
	}
	return seq
}

// AccountNumber returns an account's number from the latest committed state.
func (app *SovraApp) AccountNumber(addr sdk.AccAddress) uint64 {
	qCtx, err := app.CreateQueryContext(app.LastBlockHeight(), false)
	if err != nil {
		return 0
	}
	acc := app.AccountKeeper.GetAccount(qCtx, addr)
	if acc == nil {
		return 0
	}
	return acc.GetAccountNumber()
}
