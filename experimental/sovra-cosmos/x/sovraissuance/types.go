package sovraissuance

import "cosmossdk.io/math"

const (
	ModuleName = "sovraissuance"
	StoreKey   = ModuleName

	BaseDenom    = "usov"
	DisplayDenom = "sov"
	MicroPerSov  = 1_000_000

	// 128-year Bitcoin-inspired 4-year halving cadence (identical to chain/x/issuance/types/constants.go).
	EpochDurationSeconds  = 86400
	HalvingIntervalEpochs = 1460 // 4 * 365 daily epochs
	MaxHalvingEras        = 32   // Era 0..31 = 128 years; Era 32 = 0 uSOV
	TotalPolicyEpochs     = HalvingIntervalEpochs * MaxHalvingEras

	// Era 0 daily Community base subsidy (1x unit) in uSOV. Ratio V:C:S = 2:1:4.
	Era0CommunityBaseDaily int64 = 3_424_657_534

	// Isolated module account names (blocked from direct user MsgSend).
	FeeCollectorName         = "fee_collector"
	CommunityPoolName        = "sovra_community_pool"
	SeederEscrowPoolName     = "sovra_seeder_escrow"
	ValidatorRewardPoolName  = "sovra_validator_reward_pool"
	TreasuryPoolName         = "sovra_treasury"
	BondedTokensPoolName     = "bonded_tokens_pool"
	NotBondedTokensPoolName  = "not_bonded_tokens_pool"

	// Fee & burn parameters (bps).
	DefaultMinTxFeeUsov          int64 = 100
	DefaultFeeBurnBps            int64 = 5000 // 50% fee burn (range 5000..7000)
	MinFeeBurnBps                int64 = 5000
	MaxFeeBurnBps                int64 = 7000
	HandleBurnShareBps           int64 = 8000
	StorageRentBurnShareBps      int64 = 5000
	BoostBurnShareBps            int64 = 8000
	DefaultGenesisCliffSeconds   int64 = 365 * 86400
	DefaultGenesisVestingSeconds int64 = 3 * 365 * 86400
)

type PoolID string

const (
	PoolGenesis   PoolID = "genesis"
	PoolValidator PoolID = "validator"
	PoolCommunity PoolID = "community"
	PoolSeeder    PoolID = "seeder"
)

type ProtocolPhase int

const (
	PhasePreGenesis ProtocolPhase = iota
	PhaseActive
	PhaseTerminal
)

// Formal hard caps in uSOV (integer precision down to 1 uSOV).
var (
	GlobalLifetimeCap = math.NewInt(100_000_000_000_000) // 100,000,000 SOV
	GenesisCap        = math.NewInt(30_000_000_000_000)  //  30,000,000 SOV
	ValidatorCap      = math.NewInt(20_000_000_000_000)  //  20,000,000 SOV (2x)
	CommunityCap      = math.NewInt(10_000_000_000_000)  //  10,000,000 SOV (1x)
	SeederCap         = math.NewInt(40_000_000_000_000)  //  40,000,000 SOV (4x)
	TotalMinableCap   = math.NewInt(70_000_000_000_000)  //  70,000,000 SOV (V+C+S)
)

// VestingEntry models a genesis cliff + linear vesting lock persisted in state.
type VestingEntry struct {
	Address        string `json:"address"`
	OriginalAmount string `json:"original_amount"`
	StartTime      int64  `json:"start_time"`
	CliffTime      int64  `json:"cliff_time"`
	EndTime        int64  `json:"end_time"`
	Label          string `json:"label,omitempty"`
}

// GenesisState captures exact module initialization data.
type GenesisState struct {
	GenesisTimeUnix     int64          `json:"genesis_time_unix"`
	FeeBurnBps          int64          `json:"fee_burn_bps"`
	GenesisAllocated    string         `json:"genesis_allocated"`
	TreasuryAllocation  string         `json:"treasury_allocation"`
	VestingSchedules    []VestingEntry `json:"vesting_schedules,omitempty"`
	LastProcessedEpoch  uint64         `json:"last_processed_epoch"`
	LifetimeMinted      string         `json:"lifetime_minted"`
	LifetimeBurned      string         `json:"lifetime_burned"`
	PoolMintedValidator string         `json:"pool_minted_validator"`
	PoolMintedCommunity string         `json:"pool_minted_community"`
	PoolMintedSeeder    string         `json:"pool_minted_seeder"`
	TerminalPhase       bool           `json:"terminal_phase"`
}
