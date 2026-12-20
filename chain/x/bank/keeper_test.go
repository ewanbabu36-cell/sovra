package bank_test

import (
	"testing"

	"cosmossdk.io/math"
	"github.com/sovra/chain/store"
	"github.com/sovra/chain/x/bank"
)

func TestBankKeeperBalancesAndSendCoins(t *testing.T) {
	s := store.NewMemoryStore()
	k := bank.NewKeeper()

	alice := "sovra1alice00000000000000000000000000000000"
	bob := "sovra1bob0000000000000000000000000000000000"

	if !k.GetBalance(s, alice).IsZero() {
		t.Fatalf("expected zero balance for unfunded account")
	}

	k.SetBalance(s, alice, math.NewInt(1_000_000))
	if !k.GetBalance(s, alice).Equal(math.NewInt(1_000_000)) {
		t.Fatalf("expected 1000000 uSOV balance")
	}

	// Non-positive transfer rejected
	if err := k.SendCoins(s, alice, bob, math.ZeroInt()); err == nil {
		t.Fatalf("expected error on zero transfer")
	}
	if err := k.SendCoins(s, alice, bob, math.NewInt(-50)); err == nil {
		t.Fatalf("expected error on negative transfer")
	}

	// Overdraft rejected cleanly
	if err := k.SendCoins(s, alice, bob, math.NewInt(2_000_000)); err == nil {
		t.Fatalf("expected insufficient balance error")
	}
	if !k.GetBalance(s, alice).Equal(math.NewInt(1_000_000)) {
		t.Fatalf("failed transfer must not mutate sender balance")
	}

	// Valid transfer updates both balances accurately
	if err := k.SendCoins(s, alice, bob, math.NewInt(350_000)); err != nil {
		t.Fatalf("SendCoins failed: %v", err)
	}
	if !k.GetBalance(s, alice).Equal(math.NewInt(650_000)) {
		t.Fatalf("unexpected sender balance: %s", k.GetBalance(s, alice))
	}
	if !k.GetBalance(s, bob).Equal(math.NewInt(350_000)) {
		t.Fatalf("unexpected recipient balance: %s", k.GetBalance(s, bob))
	}
}

func TestBankKeeperMintBurnAndModuleTransfers(t *testing.T) {
	s := store.NewMemoryStore()
	k := bank.NewKeeper()

	modRewards := "fee_collector"
	modEscrow := "staking_escrow"
	user := "sovra1user000000000000000000000000000000000"

	if err := k.MintCoins(s, modRewards, math.ZeroInt()); err == nil {
		t.Fatalf("expected zero mint error")
	}
	if err := k.MintCoins(s, modRewards, math.NewInt(500_000)); err != nil {
		t.Fatalf("MintCoins failed: %v", err)
	}
	if !k.GetTotalSupply(s).Equal(math.NewInt(500_000)) {
		t.Fatalf("expected total supply 500000, got %s", k.GetTotalSupply(s))
	}

	if err := k.SendCoinsFromModuleToAccount(s, modRewards, user, math.NewInt(200_000)); err != nil {
		t.Fatalf("module to account transfer failed: %v", err)
	}
	if !k.GetBalance(s, user).Equal(math.NewInt(200_000)) {
		t.Fatalf("expected user balance 200000, got %s", k.GetBalance(s, user))
	}

	if err := k.SendCoinsFromAccountToModule(s, user, modEscrow, math.NewInt(75_000)); err != nil {
		t.Fatalf("account to module transfer failed: %v", err)
	}
	if err := k.SendCoinsFromModuleToModule(s, modEscrow, modRewards, math.NewInt(75_000)); err != nil {
		t.Fatalf("module to module transfer failed: %v", err)
	}

	// Burn within module balance succeeds and reduces supply
	if err := k.BurnCoins(s, modRewards, math.NewInt(125_000)); err != nil {
		t.Fatalf("BurnCoins failed: %v", err)
	}
	if !k.GetTotalSupply(s).Equal(math.NewInt(375_000)) {
		t.Fatalf("expected total supply 375000 after burn, got %s", k.GetTotalSupply(s))
	}

	// Over-burn rejected without mutating supply or module balance
	if err := k.BurnCoins(s, modRewards, math.NewInt(9_999_999)); err == nil {
		t.Fatalf("expected error on burn exceeding module balance")
	}
	if !k.GetTotalSupply(s).Equal(math.NewInt(375_000)) {
		t.Fatalf("supply mutated after failed burn")
	}
}
