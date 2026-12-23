package sovraissuance_test

import (
	"testing"

	"cosmossdk.io/math"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

func FuzzResolveEpochAndFeeBurn(f *testing.F) {
	f.Add(int64(1_760_000_000), int64(1_760_000_000), int64(1000), int64(5000))
	f.Add(int64(1_760_000_000-100), int64(1_760_000_000), int64(-1), int64(0))
	f.Add(int64(9_999_999_999), int64(1_760_000_000), int64(100_000_000_000_000), int64(99999))
	f.Add(int64(0), int64(0), int64(1), int64(6999))

	f.Fuzz(func(t *testing.T, blockTime, genTime, feeRaw, burnBps int64) {
		// Guard extreme int64 subtraction wrap only where blockTime-genTime would overflow signed int64
		if (genTime < 0 && blockTime > 0 && blockTime-genTime < 0) || (genTime > 0 && blockTime < 0 && blockTime-genTime > 0) {
			return
		}
		ep, ph := sovraissuance.ResolveEpoch(blockTime, genTime)
		if ph == sovraissuance.PhasePreGenesis && ep != 0 {
			t.Fatalf("pre-genesis returned non-zero epoch %d", ep)
		}
		if ph == sovraissuance.PhaseActive {
			v, c, s := sovraissuance.ComputeEpochAllowance(ep)
			if v.IsNegative() || c.IsNegative() || s.IsNegative() {
				t.Fatalf("negative allowance at epoch %d", ep)
			}
			if !v.Equal(c.MulRaw(2)) || !s.Equal(c.MulRaw(4)) {
				t.Fatalf("2:1:4 invariant broken at epoch %d", ep)
			}
		}
		if ph == sovraissuance.PhaseTerminal {
			v, c, s := sovraissuance.ComputeEpochAllowance(ep)
			if !v.IsZero() || !c.IsZero() || !s.IsZero() {
				t.Fatalf("terminal epoch %d emitted non-zero allowance", ep)
			}
		}

		fee := math.NewInt(feeRaw)
		burned, rem := sovraissuance.ComputeFeeBurnSplit(fee, burnBps)
		if burned.IsNegative() || rem.IsNegative() {
			t.Fatalf("negative fee split for fee=%d bps=%d", feeRaw, burnBps)
		}
		if fee.IsPositive() && !burned.Add(rem).Equal(fee) {
			t.Fatalf("fee conservation broken: %s + %s != %s", burned, rem, fee)
		}
	})
}

func TestEraBatchingMatchesDayByDayOverFull128Years(t *testing.T) {
	// Day-by-day sum across all 46,720 epochs
	dayV, dayC, dayS := math.ZeroInt(), math.ZeroInt(), math.ZeroInt()
	for e := uint64(1); e <= sovraissuance.TotalPolicyEpochs; e++ {
		v, c, s := sovraissuance.ComputeEpochAllowance(e)
		dayV = dayV.Add(v)
		dayC = dayC.Add(c)
		dayS = dayS.Add(s)
	}
	// Era-batched sum across 32 eras
	eraV, eraC, eraS := math.ZeroInt(), math.ZeroInt(), math.ZeroInt()
	for era := 0; era < sovraissuance.MaxHalvingEras; era++ {
		_, v, c, s := sovraissuance.GetHalvingEraAllocations(era)
		eraV = eraV.Add(v)
		eraC = eraC.Add(c)
		eraS = eraS.Add(s)
	}
	if !dayV.Equal(eraV) || !dayC.Equal(eraC) || !dayS.Equal(eraS) {
		t.Fatalf("batched mismatch: day=(%s,%s,%s) era=(%s,%s,%s)", dayV, dayC, dayS, eraV, eraC, eraS)
	}
	if sovraissuance.GenesisCap.Add(eraV).Add(eraC).Add(eraS).GT(sovraissuance.GlobalLifetimeCap) {
		t.Fatalf("128-year batched sum breaches 100M GlobalLifetimeCap!")
	}
}
