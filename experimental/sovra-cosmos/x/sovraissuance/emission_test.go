package sovraissuance_test

import (
	"testing"

	"cosmossdk.io/math"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

func TestHalvingScheduleAndHardCapInvariants(t *testing.T) {
	// 1. Exact 50% bit-shift halving across all 32 four-year eras (128 years)
	for era := 0; era < sovraissuance.MaxHalvingEras-1; era++ {
		cur := sovraissuance.ComputeHalvingBaseDaily(era)
		nxt := sovraissuance.ComputeHalvingBaseDaily(era + 1)
		if cur <= 0 {
			t.Fatalf("Era %d daily base %d is not positive", era, cur)
		}
		if nxt != (cur >> 1) {
			t.Fatalf("Era %d -> %d mismatch: %d != %d >> 1", era, era+1, nxt, cur)
		}
	}

	if lastBase := sovraissuance.ComputeHalvingBaseDaily(31); lastBase != 1 {
		t.Fatalf("Era 31 expected 1 uSOV base atom, got %d", lastBase)
	}
	if termBase := sovraissuance.ComputeHalvingBaseDaily(32); termBase != 0 {
		t.Fatalf("Era 32 expected 0 uSOV terminal base, got %d", termBase)
	}

	sumC, sumV, sumS, sumE := math.ZeroInt(), math.ZeroInt(), math.ZeroInt(), math.ZeroInt()
	first4YearsE, first20YearsE := math.ZeroInt(), math.ZeroInt()

	for era := 0; era < sovraissuance.MaxHalvingEras; era++ {
		e, v, c, s := sovraissuance.GetHalvingEraAllocations(era)
		if !v.Equal(c.MulRaw(2)) {
			t.Fatalf("Era %d: V (%s) != 2*C (%s)", era, v, c.MulRaw(2))
		}
		if !s.Equal(c.MulRaw(4)) {
			t.Fatalf("Era %d: S (%s) != 4*C (%s)", era, s, c.MulRaw(4))
		}
		if !e.Equal(c.MulRaw(7)) || !e.Equal(v.Add(c).Add(s)) {
			t.Fatalf("Era %d: E (%s) != V+C+S", era, e)
		}
		if era == 0 {
			first4YearsE = e
		}
		if era < 5 {
			first20YearsE = first20YearsE.Add(e)
		}
		sumC = sumC.Add(c)
		sumV = sumV.Add(v)
		sumS = sumS.Add(s)
		sumE = sumE.Add(e)
	}

	if first4YearsE.LT(math.NewInt(34_999_000_000_000)) || first4YearsE.GT(math.NewInt(35_000_000_000_000)) {
		t.Fatalf("First 4 years emission %s outside ~35M SOV", first4YearsE)
	}
	if first20YearsE.LT(math.NewInt(67_812_000_000_000)) || first20YearsE.GT(math.NewInt(67_813_000_000_000)) {
		t.Fatalf("First 20 years emission %s outside ~67.8125M SOV", first20YearsE)
	}

	if sumC.GT(sovraissuance.CommunityCap) || sumC.LT(sovraissuance.CommunityCap.SubRaw(100_000)) {
		t.Fatalf("Cumulative Community %s outside [Cap-100k, Cap]", sumC)
	}
	if sumV.GT(sovraissuance.ValidatorCap) || !sumV.Equal(sumC.MulRaw(2)) {
		t.Fatalf("Cumulative Validator %s inconsistent", sumV)
	}
	if sumS.GT(sovraissuance.SeederCap) || !sumS.Equal(sumC.MulRaw(4)) {
		t.Fatalf("Cumulative Seeder %s inconsistent", sumS)
	}
	expectedMinable := sovraissuance.CommunityCap.Add(sovraissuance.ValidatorCap).Add(sovraissuance.SeederCap)
	if !expectedMinable.Equal(sovraissuance.TotalMinableCap) {
		t.Fatalf("Pool caps sum %s != 70M SOV", expectedMinable)
	}
	if sumE.GT(sovraissuance.TotalMinableCap) || sovraissuance.GenesisCap.Add(sumE).GT(sovraissuance.GlobalLifetimeCap) {
		t.Fatalf("Lifetime emission %s breaches 100M SOV hard cap", sumE)
	}
}

func TestDailyEpochBoundariesAndResolveEpoch(t *testing.T) {
	v1, c1, s1 := sovraissuance.ComputeEpochAllowance(1)
	_, c1460, _ := sovraissuance.ComputeEpochAllowance(1460)
	_, c1461, s1461 := sovraissuance.ComputeEpochAllowance(1461)
	if !c1.Equal(c1460) {
		t.Fatalf("Daily allocation drifted inside Era 0")
	}
	if !c1461.Equal(c1.QuoRaw(2)) || !s1461.Equal(s1.QuoRaw(2)) {
		t.Fatalf("Halving boundary 1460->1461 failed")
	}
	if !v1.Equal(c1.MulRaw(2)) || !s1.Equal(c1.MulRaw(4)) {
		t.Fatalf("2:1:4 ratio broken on epoch 1")
	}

	vLast, cLast, sLast := sovraissuance.ComputeEpochAllowance(46720)
	if !cLast.Equal(math.NewInt(1)) || !vLast.Equal(math.NewInt(2)) || !sLast.Equal(math.NewInt(4)) {
		t.Fatalf("Era 31 final day expected V=2 C=1 S=4, got V=%s C=%s S=%s", vLast, cLast, sLast)
	}
	vZero, cZero, sZero := sovraissuance.ComputeEpochAllowance(46721)
	if !vZero.IsZero() || !cZero.IsZero() || !sZero.IsZero() {
		t.Fatalf("Terminal epoch 46721 expected zeros")
	}

	genesisTime := int64(1_700_000_000)
	if ep, ph := sovraissuance.ResolveEpoch(genesisTime-1, genesisTime); ph != sovraissuance.PhasePreGenesis || ep != 0 {
		t.Fatalf("Pre-genesis failed: epoch=%d phase=%v", ep, ph)
	}
	if ep, ph := sovraissuance.ResolveEpoch(genesisTime, genesisTime); ph != sovraissuance.PhaseActive || ep != 1 {
		t.Fatalf("Genesis second failed: epoch=%d phase=%v", ep, ph)
	}
	if ep, ph := sovraissuance.ResolveEpoch(genesisTime+1460*86400, genesisTime); ph != sovraissuance.PhaseActive || ep != 1461 {
		t.Fatalf("Era 1 boundary failed: epoch=%d phase=%v", ep, ph)
	}
	termSec := genesisTime + int64(sovraissuance.TotalPolicyEpochs)*int64(sovraissuance.EpochDurationSeconds)
	if ep, ph := sovraissuance.ResolveEpoch(termSec-1, genesisTime); ph != sovraissuance.PhaseActive || ep != 46720 {
		t.Fatalf("Final active second failed: epoch=%d phase=%v", ep, ph)
	}
	if ep, ph := sovraissuance.ResolveEpoch(termSec, genesisTime); ph != sovraissuance.PhaseTerminal || ep != 46721 {
		t.Fatalf("Terminal boundary failed: epoch=%d phase=%v", ep, ph)
	}
}

func TestVestingAndFeeBurnSplitMath(t *testing.T) {
	ve := sovraissuance.VestingEntry{
		Address:        "sovra1testvesting",
		OriginalAmount: "1000000000000", // 1M SOV
		StartTime:      1000,
		CliffTime:      1000 + sovraissuance.DefaultGenesisCliffSeconds,
		EndTime:        1000 + sovraissuance.DefaultGenesisCliffSeconds + sovraissuance.DefaultGenesisVestingSeconds,
	}
	if got := sovraissuance.CalculateVestingLocked(ve, ve.CliffTime-1); !got.Equal(math.NewInt(1_000_000_000_000)) {
		t.Fatalf("Before cliff expected 100%% locked, got %s", got)
	}
	mid := ve.CliffTime + (ve.EndTime-ve.CliffTime)/2
	if got := sovraissuance.CalculateVestingLocked(ve, mid); !got.Equal(math.NewInt(500_000_000_000)) {
		t.Fatalf("Mid-vest expected 50%% locked, got %s", got)
	}
	if got := sovraissuance.CalculateVestingLocked(ve, ve.EndTime); !got.IsZero() {
		t.Fatalf("After end expected 0 locked, got %s", got)
	}

	// Fee burn clamped to [5000..7000] bps and strictly conserves fee = burned + rem
	for _, tc := range []struct {
		bps     int64
		wantBps int64
	}{
		{0, 5000},
		{1000, 5000},
		{5000, 5000},
		{6250, 6250},
		{7000, 7000},
		{9999, 7000},
	} {
		fee := math.NewInt(10000)
		burned, rem := sovraissuance.ComputeFeeBurnSplit(fee, tc.bps)
		if !burned.Equal(math.NewInt(tc.wantBps)) {
			t.Fatalf("bps=%d: burned=%s want=%d", tc.bps, burned, tc.wantBps)
		}
		if !burned.Add(rem).Equal(fee) {
			t.Fatalf("bps=%d: conservation failed %s + %s != %s", tc.bps, burned, rem, fee)
		}
	}
	bZero, rZero := sovraissuance.ComputeFeeBurnSplit(math.ZeroInt(), 5000)
	if !bZero.IsZero() || !rZero.IsZero() {
		t.Fatalf("Zero fee must return zeros")
	}

	// Verify handle (80%), storage_rent (50%), and boost (80%) sink bps
	if bps, err := sovraissuance.BurnShareForSink(sovraissuance.BurnSinkHandle); err != nil || bps != 8000 {
		t.Fatalf("handle sink expected 8000 bps, got %d err=%v", bps, err)
	}
	if bps, err := sovraissuance.BurnShareForSink(sovraissuance.BurnSinkStorageRent); err != nil || bps != 5000 {
		t.Fatalf("storage_rent sink expected 5000 bps, got %d err=%v", bps, err)
	}
	if bps, err := sovraissuance.BurnShareForSink(sovraissuance.BurnSinkBoost); err != nil || bps != 8000 {
		t.Fatalf("boost sink expected 8000 bps, got %d err=%v", bps, err)
	}
	if _, err := sovraissuance.BurnShareForSink("invalid_sink"); err == nil {
		t.Fatalf("expected unknown burn sink error")
	}
}
