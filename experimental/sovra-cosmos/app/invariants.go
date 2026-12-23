package app

import (
	"fmt"

	"cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

// EconomicInvariantReport captures every verified monetary invariant across x/bank,
// x/auth, x/sovraissuance, x/staking, and x/distribution.
type EconomicInvariantReport struct {
	TotalSupply     math.Int `json:"total_supply"`
	LifetimeMinted  math.Int `json:"lifetime_minted"`
	LifetimeBurned  math.Int `json:"lifetime_burned"`
	SumAllBalances  math.Int `json:"sum_all_balances"`
	FeeCollectorBal math.Int `json:"fee_collector_balance"`
	BondedPoolBal   math.Int `json:"bonded_pool_balance"`
	NotBondedBal    math.Int `json:"not_bonded_pool_balance"`
	AccountCount    int      `json:"account_count"`
}

// VerifyAllEconomicInvariants performs an exhaustive conservation audit inside sdk.Context:
//  1. lifetime_minted <= GlobalLifetimeCap (100M SOV)
//  2. 0 <= lifetime_burned <= lifetime_minted
//  3. Each pool minted <= its formal hard cap (G=30M, V=20M, C=10M, S=40M)
//  4. bank.GetSupply("usov") == lifetime_minted - lifetime_burned
//  5. sum(every account + module balance in x/bank) == bank.GetSupply("usov") (zero leakage/inflation!)
//  6. Zero negative balances across every account
//  7. Optionally assert fee_collector == 0 immediately after EndBlocker (double-burn / leakage guard)
func (app *SovraApp) VerifyAllEconomicInvariants(ctx sdk.Context, expectFeeCollectorEmpty bool) (EconomicInvariantReport, error) {
	if err := app.IssuanceKeeper.VerifySupplyInvariant(ctx); err != nil {
		return EconomicInvariantReport{}, err
	}

	supply := app.BankKeeper.GetSupply(ctx, sovraissuance.BaseDenom).Amount
	minted := app.IssuanceKeeper.GetLifetimeMinted(ctx)
	burned := app.IssuanceKeeper.GetLifetimeBurned(ctx)
	expectedSupply := minted.Sub(burned)
	if !supply.Equal(expectedSupply) {
		return EconomicInvariantReport{}, fmt.Errorf("SUPPLY_MISMATCH: bank=%s != minted(%s)-burned(%s)", supply, minted, burned)
	}

	sumBal := math.ZeroInt()
	accCount := 0
	var negErr error
	app.BankKeeper.IterateAllBalances(ctx, func(addr sdk.AccAddress, coin sdk.Coin) bool {
		if coin.Amount.IsNegative() {
			negErr = fmt.Errorf("NEGATIVE_BALANCE: addr=%s coin=%s", addr.String(), coin.String())
			return true
		}
		if coin.Denom == sovraissuance.BaseDenom {
			sumBal = sumBal.Add(coin.Amount)
			accCount++
		}
		return false
	})
	if negErr != nil {
		return EconomicInvariantReport{}, negErr
	}
	if !sumBal.Equal(supply) {
		return EconomicInvariantReport{}, fmt.Errorf("BALANCE_SUM_MISMATCH: sum(balances)=%s != bank.supply=%s", sumBal, supply)
	}

	feeAddr := app.AccountKeeper.GetModuleAddress(authtypes.FeeCollectorName)
	feeBal := app.BankKeeper.GetBalance(ctx, feeAddr, sovraissuance.BaseDenom).Amount
	if expectFeeCollectorEmpty && !feeBal.IsZero() {
		return EconomicInvariantReport{}, fmt.Errorf("FEE_COLLECTOR_NOT_DRAINED: remaining=%s uSOV", feeBal)
	}

	bondedBal := app.BankKeeper.GetBalance(ctx, app.AccountKeeper.GetModuleAddress(sovraissuance.BondedTokensPoolName), sovraissuance.BaseDenom).Amount
	notBondedBal := app.BankKeeper.GetBalance(ctx, app.AccountKeeper.GetModuleAddress(sovraissuance.NotBondedTokensPoolName), sovraissuance.BaseDenom).Amount

	return EconomicInvariantReport{
		TotalSupply:     supply,
		LifetimeMinted:  minted,
		LifetimeBurned:  burned,
		SumAllBalances:  sumBal,
		FeeCollectorBal: feeBal,
		BondedPoolBal:   bondedBal,
		NotBondedBal:    notBondedBal,
		AccountCount:    accCount,
	}, nil
}
