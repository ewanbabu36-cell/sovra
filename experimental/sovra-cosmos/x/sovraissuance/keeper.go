package sovraissuance

import (
	"encoding/binary"
	"encoding/json"
	"fmt"

	"cosmossdk.io/math"
	storetypes "cosmossdk.io/store/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
)

var (
	keyGenesisTime        = []byte{0x01}
	keyFeeBurnBps         = []byte{0x02}
	keyLifetimeMinted     = []byte{0x03}
	keyLifetimeBurned     = []byte{0x04}
	keyLastProcessedEpoch = []byte{0x05}
	keyTerminalPhase      = []byte{0x06}
	keyTreasuryAlloc      = []byte{0x07}
	prefixPoolMinted      = []byte{0x10}
	prefixVesting         = []byte{0x20}
)

// BankKeeper defines the minimal atomic Cosmos SDK bank interface used by x/sovraissuance.
// Using the SAME sdk.Context store guarantees full rollback atomicity (fixing legacy app.go closure bug!).
type BankKeeper interface {
	MintCoins(ctx sdk.Context, moduleName string, amt sdk.Coins) error
	BurnCoins(ctx sdk.Context, moduleName string, amt sdk.Coins) error
	SendCoinsFromModuleToModule(ctx sdk.Context, senderModule, recipientModule string, amt sdk.Coins) error
	GetSupply(ctx sdk.Context, denom string) sdk.Coin
}

// Keeper enforces Sovra monetary policy on top of a real Cosmos SDK IAVL KVStore.
type Keeper struct {
	storeKey storetypes.StoreKey
	bank     BankKeeper
}

func NewKeeper(storeKey storetypes.StoreKey, bank BankKeeper) *Keeper {
	return &Keeper{storeKey: storeKey, bank: bank}
}

func (k *Keeper) store(ctx sdk.Context) storetypes.KVStore {
	return ctx.KVStore(k.storeKey)
}

func (k *Keeper) setInt(ctx sdk.Context, key []byte, v math.Int) {
	bz, err := v.Marshal()
	if err != nil {
		panic(err)
	}
	k.store(ctx).Set(key, bz)
}

func (k *Keeper) getInt(ctx sdk.Context, key []byte) math.Int {
	bz := k.store(ctx).Get(key)
	if len(bz) == 0 {
		return math.ZeroInt()
	}
	var v math.Int
	if err := v.Unmarshal(bz); err != nil {
		panic(fmt.Errorf("corrupt math.Int at %x: %w", key, err))
	}
	return v
}

func (k *Keeper) setUint64(ctx sdk.Context, key []byte, v uint64) {
	bz := make([]byte, 8)
	binary.BigEndian.PutUint64(bz, v)
	k.store(ctx).Set(key, bz)
}

func (k *Keeper) getUint64(ctx sdk.Context, key []byte) uint64 {
	bz := k.store(ctx).Get(key)
	if len(bz) < 8 {
		return 0
	}
	return binary.BigEndian.Uint64(bz)
}

func poolKey(p PoolID) []byte {
	return append(append([]byte{}, prefixPoolMinted...), []byte(p)...)
}

func vestingKey(addr string) []byte {
	return append(append([]byte{}, prefixVesting...), []byte(addr)...)
}

func poolCap(p PoolID) math.Int {
	switch p {
	case PoolGenesis:
		return GenesisCap
	case PoolValidator:
		return ValidatorCap
	case PoolCommunity:
		return CommunityCap
	case PoolSeeder:
		return SeederCap
	default:
		return math.ZeroInt()
	}
}

func poolModuleAccount(p PoolID) string {
	switch p {
	case PoolValidator:
		return ValidatorRewardPoolName
	case PoolCommunity:
		return CommunityPoolName
	case PoolSeeder:
		return SeederEscrowPoolName
	default:
		return ""
	}
}

// InitGenesis strictly enforces GenesisAllocated == GenesisCap (30M SOV) and persists vesting/burn params.
func (k *Keeper) InitGenesis(ctx sdk.Context, gs GenesisState) error {
	alloc, ok := math.NewIntFromString(gs.GenesisAllocated)
	if !ok || !alloc.Equal(GenesisCap) {
		return fmt.Errorf("GENESIS_CAP_VIOLATION: allocated %q != GenesisCap %s uSOV", gs.GenesisAllocated, GenesisCap)
	}
	burnBps := gs.FeeBurnBps
	if burnBps == 0 {
		burnBps = DefaultFeeBurnBps
	}
	if burnBps < MinFeeBurnBps || burnBps > MaxFeeBurnBps {
		return fmt.Errorf("INVALID_FEE_BURN_BPS: %d outside [%d..%d]", burnBps, MinFeeBurnBps, MaxFeeBurnBps)
	}
	treasuryAlloc := math.ZeroInt()
	if gs.TreasuryAllocation != "" {
		t, ok := math.NewIntFromString(gs.TreasuryAllocation)
		if !ok || t.IsNegative() || t.GT(GenesisCap) {
			return fmt.Errorf("INVALID_TREASURY_ALLOCATION: %q", gs.TreasuryAllocation)
		}
		treasuryAlloc = t
	}

	k.setUint64(ctx, keyGenesisTime, uint64(gs.GenesisTimeUnix))
	k.setUint64(ctx, keyFeeBurnBps, uint64(burnBps))
	k.setInt(ctx, keyTreasuryAlloc, treasuryAlloc)

	minted := alloc
	if gs.LifetimeMinted != "" {
		if m, ok := math.NewIntFromString(gs.LifetimeMinted); ok {
			minted = m
		}
	}
	if minted.GT(GlobalLifetimeCap) {
		return fmt.Errorf("GLOBAL_CAP_VIOLATION: lifetime_minted %s > %s", minted, GlobalLifetimeCap)
	}
	burned := math.ZeroInt()
	if gs.LifetimeBurned != "" {
		if b, ok := math.NewIntFromString(gs.LifetimeBurned); ok && !b.IsNegative() {
			burned = b
		}
	}

	k.setInt(ctx, keyLifetimeMinted, minted)
	k.setInt(ctx, keyLifetimeBurned, burned)
	k.setInt(ctx, poolKey(PoolGenesis), GenesisCap)
	k.setInt(ctx, poolKey(PoolValidator), mustParseZero(gs.PoolMintedValidator))
	k.setInt(ctx, poolKey(PoolCommunity), mustParseZero(gs.PoolMintedCommunity))
	k.setInt(ctx, poolKey(PoolSeeder), mustParseZero(gs.PoolMintedSeeder))
	k.setUint64(ctx, keyLastProcessedEpoch, gs.LastProcessedEpoch)
	termByte := byte(0x00)
	if gs.TerminalPhase {
		termByte = 0x01
	}
	k.store(ctx).Set(keyTerminalPhase, []byte{termByte})

	for _, ve := range gs.VestingSchedules {
		if ve.Address == "" {
			return fmt.Errorf("vesting schedule missing address")
		}
		amt, ok := math.NewIntFromString(ve.OriginalAmount)
		if !ok || !amt.IsPositive() {
			return fmt.Errorf("invalid vesting amount for %s", ve.Address)
		}
		bz, err := json.Marshal(ve)
		if err != nil {
			return err
		}
		k.store(ctx).Set(vestingKey(ve.Address), bz)
	}
	return k.VerifySupplyInvariant(ctx)
}

// BeginBlocker advances epochs deterministically using block header time (never time.Now()!).
// Unlike legacy chain/x/issuance (which dropped skipped days!), this catches up EVERY epoch
// from lastProcessed+1 through currentEpoch inside the SAME atomic Cosmos SDK block context.
func (k *Keeper) BeginBlocker(ctx sdk.Context) error {
	genesisTime := int64(k.getUint64(ctx, keyGenesisTime))
	blockTime := ctx.BlockTime().Unix()
	epoch, phase := ResolveEpoch(blockTime, genesisTime)

	if phase == PhasePreGenesis {
		return nil
	}
	if k.IsTerminalPhase(ctx) {
		return nil
	}

	lastProcessed := k.getUint64(ctx, keyLastProcessedEpoch)
	if phase == PhaseTerminal {
		epoch = TotalPolicyEpochs
	}
	if epoch < lastProcessed {
		return fmt.Errorf("BFT_TIME_REGRESSION: epoch %d < lastProcessed %d", epoch, lastProcessed)
	}
	if epoch == lastProcessed {
		return nil
	}

	for e := lastProcessed + 1; e <= epoch; {
		// Exact full-era batching optimization: when jumping across an entire 1,460-epoch era
		// (e.g., multi-decade outage recovery), mint all 1,460 identical daily allowances in 1 atomic write!
		era := HalvingEraForEpoch(e)
		if era >= MaxHalvingEras {
			k.setUint64(ctx, keyLastProcessedEpoch, epoch)
			break
		}
		eraStart := uint64(era)*uint64(HalvingIntervalEpochs) + 1
		eraEnd := uint64(era+1) * uint64(HalvingIntervalEpochs)
		spanEnd := epoch
		if spanEnd > eraEnd {
			spanEnd = eraEnd
		}
		count := spanEnd - e + 1
		if e == eraStart && count == uint64(HalvingIntervalEpochs) {
			_, vEra, cEra, sEra := GetHalvingEraAllocations(era)
			if err := k.mintPool(ctx, PoolValidator, vEra); err != nil {
				return err
			}
			if err := k.mintPool(ctx, PoolCommunity, cEra); err != nil {
				return err
			}
			if err := k.mintPool(ctx, PoolSeeder, sEra); err != nil {
				return err
			}
		} else {
			vDay, cDay, sDay := ComputeEpochAllowance(e)
			if err := k.mintPool(ctx, PoolValidator, vDay.MulRaw(int64(count))); err != nil {
				return err
			}
			if err := k.mintPool(ctx, PoolCommunity, cDay.MulRaw(int64(count))); err != nil {
				return err
			}
			if err := k.mintPool(ctx, PoolSeeder, sDay.MulRaw(int64(count))); err != nil {
				return err
			}
		}
		k.setUint64(ctx, keyLastProcessedEpoch, spanEnd)
		e = spanEnd + 1
	}

	if phase == PhaseTerminal {
		k.store(ctx).Set(keyTerminalPhase, []byte{0x01})
	}
	return k.VerifySupplyInvariant(ctx)
}

func (k *Keeper) mintPool(ctx sdk.Context, p PoolID, amt math.Int) error {
	if !amt.IsPositive() {
		return nil
	}
	curPool := k.getInt(ctx, poolKey(p))
	capAmt := poolCap(p)
	if curPool.Add(amt).GT(capAmt) {
		return fmt.Errorf("POOL_CAP_EXCEEDED: pool=%s cur=%s add=%s cap=%s", p, curPool, amt, capAmt)
	}
	lifetime := k.getInt(ctx, keyLifetimeMinted)
	if lifetime.Add(amt).GT(GlobalLifetimeCap) {
		return fmt.Errorf("GLOBAL_CAP_EXCEEDED: cur=%s add=%s cap=%s", lifetime, amt, GlobalLifetimeCap)
	}
	modAcc := poolModuleAccount(p)
	if k.bank != nil && modAcc != "" {
		if err := k.bank.MintCoins(ctx, modAcc, sdk.NewCoins(sdk.NewCoin(BaseDenom, amt))); err != nil {
			return err
		}
	}
	k.setInt(ctx, poolKey(p), curPool.Add(amt))
	k.setInt(ctx, keyLifetimeMinted, lifetime.Add(amt))
	return nil
}

// ExecuteBurn permanently burns uSOV from an isolated module account inside the atomic context.
func (k *Keeper) ExecuteBurn(ctx sdk.Context, moduleName string, amt math.Int) error {
	if !amt.IsPositive() {
		return nil
	}
	if k.bank != nil {
		if err := k.bank.BurnCoins(ctx, moduleName, sdk.NewCoins(sdk.NewCoin(BaseDenom, amt))); err != nil {
			return err
		}
	}
	k.setInt(ctx, keyLifetimeBurned, k.getInt(ctx, keyLifetimeBurned).Add(amt))
	return k.VerifySupplyInvariant(ctx)
}

// ProcessFeeBurn burns FeeBurnBps (default 50%) of collected fees atomically.
func (k *Keeper) ProcessFeeBurn(ctx sdk.Context, feeAmt math.Int) (burned math.Int, remaining math.Int, err error) {
	bps := int64(k.getUint64(ctx, keyFeeBurnBps))
	burned, remaining = ComputeFeeBurnSplit(feeAmt, bps)
	if burned.IsPositive() {
		if err = k.ExecuteBurn(ctx, FeeCollectorName, burned); err != nil {
			return math.ZeroInt(), math.ZeroInt(), err
		}
	}
	return burned, remaining, nil
}

// BurnSinkKind enumerates protocol deflationary sink categories.
type BurnSinkKind string

const (
	BurnSinkHandle      BurnSinkKind = "handle"
	BurnSinkStorageRent BurnSinkKind = "storage_rent"
	BurnSinkBoost       BurnSinkKind = "boost"
)

// BurnShareForSink returns the configured basis-point burn share for a sink kind.
func BurnShareForSink(kind BurnSinkKind) (int64, error) {
	switch kind {
	case BurnSinkHandle:
		return HandleBurnShareBps, nil
	case BurnSinkStorageRent:
		return StorageRentBurnShareBps, nil
	case BurnSinkBoost:
		return BoostBurnShareBps, nil
	default:
		return 0, fmt.Errorf("UNKNOWN_BURN_SINK: %q", kind)
	}
}

// ProcessBurnSink splits a sink fee into (burned, remainder) using exact integer bps math
// (handle=80%, storage_rent=50%, boost=80%) and executes an atomic permanent burn from sourceModule.
func (k *Keeper) ProcessBurnSink(ctx sdk.Context, sourceModule string, kind BurnSinkKind, feeAmt math.Int) (burned math.Int, remaining math.Int, err error) {
	if !feeAmt.IsPositive() {
		return math.ZeroInt(), math.ZeroInt(), nil
	}
	bps, err := BurnShareForSink(kind)
	if err != nil {
		return math.ZeroInt(), math.ZeroInt(), err
	}
	burned = feeAmt.MulRaw(bps).QuoRaw(10_000)
	remaining = feeAmt.Sub(burned)
	if !burned.Add(remaining).Equal(feeAmt) {
		return math.ZeroInt(), math.ZeroInt(), fmt.Errorf("BURN_CONSERVATION_VIOLATION")
	}
	if burned.IsPositive() {
		if err := k.ExecuteBurn(ctx, sourceModule, burned); err != nil {
			return math.ZeroInt(), math.ZeroInt(), err
		}
	}
	return burned, remaining, nil
}

// ReconcileExternalBurn records legitimate protocol-enforced token burns performed directly
// by x/slashing (downtime slash) or x/evidence (double-sign slash) into lifetime_burned.
// Fails closed if actual bank supply ever EXCEEDS minted - burned (unauthorized inflation!).
func (k *Keeper) ReconcileExternalBurn(ctx sdk.Context) error {
	if k.bank == nil {
		return nil
	}
	minted := k.GetLifetimeMinted(ctx)
	burned := k.GetLifetimeBurned(ctx)
	expected := minted.Sub(burned)
	actual := k.bank.GetSupply(ctx, BaseDenom).Amount
	if actual.GT(expected) {
		return fmt.Errorf("INVARIANT: unauthorized supply inflation bank=%s > minted-burned=%s", actual, expected)
	}
	if actual.LT(expected) {
		delta := expected.Sub(actual)
		k.setInt(ctx, keyLifetimeBurned, burned.Add(delta))
	}
	return k.VerifySupplyInvariant(ctx)
}

// VerifySupplyInvariant checks hard caps, pool caps, and bank supply == minted - burned.
func (k *Keeper) VerifySupplyInvariant(ctx sdk.Context) error {
	minted := k.GetLifetimeMinted(ctx)
	burned := k.GetLifetimeBurned(ctx)
	if minted.GT(GlobalLifetimeCap) {
		return fmt.Errorf("INVARIANT: lifetime_minted %s > GlobalLifetimeCap %s", minted, GlobalLifetimeCap)
	}
	if burned.IsNegative() || burned.GT(minted) {
		return fmt.Errorf("INVARIANT: invalid lifetime_burned %s (minted=%s)", burned, minted)
	}
	if k.GetPoolMinted(ctx, PoolGenesis).GT(GenesisCap) ||
		k.GetPoolMinted(ctx, PoolValidator).GT(ValidatorCap) ||
		k.GetPoolMinted(ctx, PoolCommunity).GT(CommunityCap) ||
		k.GetPoolMinted(ctx, PoolSeeder).GT(SeederCap) {
		return fmt.Errorf("INVARIANT: pool cap breached")
	}
	if k.bank != nil {
		expected := minted.Sub(burned)
		actual := k.bank.GetSupply(ctx, BaseDenom).Amount
		if !actual.Equal(expected) {
			return fmt.Errorf("INVARIANT: bank supply %s != minted-burned %s", actual, expected)
		}
	}
	return nil
}

// ExportGenesis exports ALL module state including counters, pool totals, and vesting schedules.
func (k *Keeper) ExportGenesis(ctx sdk.Context) GenesisState {
	var vesting []VestingEntry
	iter := storetypes.KVStorePrefixIterator(k.store(ctx), prefixVesting)
	defer iter.Close()
	for ; iter.Valid(); iter.Next() {
		var ve VestingEntry
		if err := json.Unmarshal(iter.Value(), &ve); err == nil {
			vesting = append(vesting, ve)
		}
	}
	return GenesisState{
		GenesisTimeUnix:     int64(k.getUint64(ctx, keyGenesisTime)),
		FeeBurnBps:          int64(k.getUint64(ctx, keyFeeBurnBps)),
		GenesisAllocated:    GenesisCap.String(),
		TreasuryAllocation:  k.getInt(ctx, keyTreasuryAlloc).String(),
		VestingSchedules:    vesting,
		LastProcessedEpoch:  k.getUint64(ctx, keyLastProcessedEpoch),
		LifetimeMinted:      k.GetLifetimeMinted(ctx).String(),
		LifetimeBurned:      k.GetLifetimeBurned(ctx).String(),
		PoolMintedValidator: k.GetPoolMinted(ctx, PoolValidator).String(),
		PoolMintedCommunity: k.GetPoolMinted(ctx, PoolCommunity).String(),
		PoolMintedSeeder:    k.GetPoolMinted(ctx, PoolSeeder).String(),
		TerminalPhase:       k.IsTerminalPhase(ctx),
	}
}

// GetVestingSchedule returns the persisted vesting entry for addr, if present.
func (k *Keeper) GetVestingSchedule(ctx sdk.Context, addr string) (VestingEntry, bool) {
	bz := k.store(ctx).Get(vestingKey(addr))
	if len(bz) == 0 {
		return VestingEntry{}, false
	}
	var ve VestingEntry
	if err := json.Unmarshal(bz, &ve); err != nil {
		return VestingEntry{}, false
	}
	return ve, true
}

// GetVestingLocked returns the locked uSOV balance for addr at blockTimeUnix (0 if none/vested).
func (k *Keeper) GetVestingLocked(ctx sdk.Context, addr string, blockTimeUnix int64) math.Int {
	ve, ok := k.GetVestingSchedule(ctx, addr)
	if !ok {
		return math.ZeroInt()
	}
	return CalculateVestingLocked(ve, blockTimeUnix)
}

// GetFeeBurnBps returns the configured fee burn basis points.
func (k *Keeper) GetFeeBurnBps(ctx sdk.Context) int64 {
	return int64(k.getUint64(ctx, keyFeeBurnBps))
}

func (k *Keeper) GetLifetimeMinted(ctx sdk.Context) math.Int {
	return k.getInt(ctx, keyLifetimeMinted)
}

func (k *Keeper) GetLifetimeBurned(ctx sdk.Context) math.Int {
	return k.getInt(ctx, keyLifetimeBurned)
}

func (k *Keeper) GetPoolMinted(ctx sdk.Context, p PoolID) math.Int {
	return k.getInt(ctx, poolKey(p))
}

func (k *Keeper) GetLastProcessedEpoch(ctx sdk.Context) uint64 {
	return k.getUint64(ctx, keyLastProcessedEpoch)
}

func (k *Keeper) IsTerminalPhase(ctx sdk.Context) bool {
	bz := k.store(ctx).Get(keyTerminalPhase)
	return len(bz) > 0 && bz[0] == 0x01
}

func mustParseZero(s string) math.Int {
	if s == "" {
		return math.ZeroInt()
	}
	v, ok := math.NewIntFromString(s)
	if !ok {
		return math.ZeroInt()
	}
	return v
}
