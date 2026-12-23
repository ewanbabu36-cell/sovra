package sovraissuance

import "cosmossdk.io/math"

// HalvingEraForEpoch returns the 0-indexed 4-year era for a 1-indexed daily epoch.
func HalvingEraForEpoch(epoch uint64) int {
	if epoch < 1 || epoch > TotalPolicyEpochs {
		return MaxHalvingEras
	}
	return int((epoch - 1) / uint64(HalvingIntervalEpochs))
}

// ComputeHalvingBaseDaily computes Era0CommunityBaseDaily >> era (Bitcoin-style bit-shift).
func ComputeHalvingBaseDaily(era int) int64 {
	if era < 0 || era >= MaxHalvingEras {
		return 0
	}
	return Era0CommunityBaseDaily >> uint(era)
}

// GetHalvingEraAllocations returns (totalE, valV, commC, seedS) for one 4-year era.
func GetHalvingEraAllocations(era int) (totalE, valV, commC, seedS math.Int) {
	cDay := ComputeHalvingBaseDaily(era)
	if cDay <= 0 {
		return math.ZeroInt(), math.ZeroInt(), math.ZeroInt(), math.ZeroInt()
	}
	c := math.NewInt(cDay).MulRaw(int64(HalvingIntervalEpochs))
	return c.MulRaw(7), c.MulRaw(2), c, c.MulRaw(4)
}

// ResolveEpoch maps consensus blockTimeUnix relative to genesisTimeUnix using signed arithmetic.
func ResolveEpoch(blockTimeUnix, genesisTimeUnix int64) (uint64, ProtocolPhase) {
	elapsed := blockTimeUnix - genesisTimeUnix
	if elapsed < 0 {
		return 0, PhasePreGenesis
	}
	epoch := uint64(elapsed/int64(EpochDurationSeconds)) + 1
	if epoch > TotalPolicyEpochs {
		return epoch, PhaseTerminal
	}
	return epoch, PhaseActive
}

// ComputeEpochAllowance returns (validatorV, communityC, seederS) for epoch in [1..46720].
func ComputeEpochAllowance(epoch uint64) (valV, commC, seedS math.Int) {
	cBase := ComputeHalvingBaseDaily(HalvingEraForEpoch(epoch))
	if cBase <= 0 {
		return math.ZeroInt(), math.ZeroInt(), math.ZeroInt()
	}
	cDay := math.NewInt(cBase)
	return cDay.MulRaw(2), cDay, cDay.MulRaw(4)
}

// CalculateVestingLocked returns the locked uSOV amount at timestamp atTime.
func CalculateVestingLocked(entry VestingEntry, atTime int64) math.Int {
	orig, ok := math.NewIntFromString(entry.OriginalAmount)
	if !ok || !orig.IsPositive() {
		return math.ZeroInt()
	}
	if atTime < entry.CliffTime {
		return orig
	}
	if atTime >= entry.EndTime {
		return math.ZeroInt()
	}
	dur := entry.EndTime - entry.CliffTime
	if dur <= 0 {
		return math.ZeroInt()
	}
	elapsed := atTime - entry.CliffTime
	unlocked := orig.MulRaw(elapsed).QuoRaw(dur)
	locked := orig.Sub(unlocked)
	if locked.IsNegative() {
		return math.ZeroInt()
	}
	return locked
}

// ComputeFeeBurnSplit splits a fee into (burned, remainder) according to burnBps (clamped [5000..7000]).
func ComputeFeeBurnSplit(fee math.Int, burnBps int64) (burned, remainder math.Int) {
	if !fee.IsPositive() {
		return math.ZeroInt(), math.ZeroInt()
	}
	if burnBps < MinFeeBurnBps {
		burnBps = MinFeeBurnBps
	} else if burnBps > MaxFeeBurnBps {
		burnBps = MaxFeeBurnBps
	}
	burned = fee.MulRaw(burnBps).QuoRaw(10000)
	return burned, fee.Sub(burned)
}
