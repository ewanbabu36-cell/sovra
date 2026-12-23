package tests

import (
	"crypto/ed25519"
	"encoding/hex"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	cmtlog "cosmossdk.io/log"
	"cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	cmtcfg "github.com/cometbft/cometbft/config"
	"github.com/cometbft/cometbft/p2p"
	cmtproto "github.com/cometbft/cometbft/proto/tendermint/types"
	cmttypes "github.com/cometbft/cometbft/types"
	cmtdb "github.com/cosmos/cosmos-db"
	sdked25519 "github.com/cosmos/cosmos-sdk/crypto/keys/ed25519"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	distrtypes "github.com/cosmos/cosmos-sdk/x/distribution/types"
	slashingtypes "github.com/cosmos/cosmos-sdk/x/slashing/types"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"

	sovraapp "github.com/sovra/sovra-cosmos/app"
	"github.com/sovra/sovra-cosmos/x/sovragov"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

func runBlockWithVotes(
	t *testing.T,
	sApp *sovraapp.SovraApp,
	height int64,
	blockTime time.Time,
	proposerAddr []byte,
	votes []abci.VoteInfo,
	misbehavior []abci.Misbehavior,
	txs [][]byte,
) (*abci.ResponseFinalizeBlock, []byte) {
	t.Helper()
	fb, err := sApp.FinalizeBlock(&abci.RequestFinalizeBlock{
		Height:             height,
		Time:               blockTime,
		ProposerAddress:    proposerAddr,
		DecidedLastCommit:  abci.CommitInfo{Votes: votes},
		Misbehavior:        misbehavior,
		Txs:                txs,
	})
	if err != nil {
		t.Fatalf("FinalizeBlock h=%d: %v", height, err)
	}
	if _, err := sApp.Commit(); err != nil {
		t.Fatalf("Commit h=%d: %v", height, err)
	}
	return fb, fb.AppHash
}

// Phase 11.4 + 11.8: Full x/staking + x/distribution lifecycle + unbonding maturity + exhaustive invariants
func TestP11_StakingDistributionAndUnbondingLifecycle(t *testing.T) {
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, alice, bob, _ := makeTestValsAndGenesis(t, "sovra-p11-stake", genTime)
	sApp, _ := initStandaloneApp(t, genDoc, cmtdb.NewMemDB(), t.TempDir())
	runBlock(t, sApp, 1, genTime.Add(-time.Second), nil)

	aliceAddr := sdk.AccAddress(alice.PubKey().Address())
	bobAddr := sdk.AccAddress(bob.PubKey().Address())
	valOpAddr := sdk.ValAddress(aliceAddr)
	consPriv := sdked25519.GenPrivKey()
	consPub := consPriv.PubKey()
	consAddrBytes := consPub.Address().Bytes()

	selfStake := math.NewInt(1_000_000_000_000) // 1M SOV
	createMsg, err := stakingtypes.NewMsgCreateValidator(
		valOpAddr.String(),
		consPub,
		sdk.NewCoin(sovraissuance.BaseDenom, selfStake),
		stakingtypes.Description{Moniker: "p11-val-0"},
		stakingtypes.NewCommissionRates(
			math.LegacyMustNewDecFromStr("0.10"),
			math.LegacyMustNewDecFromStr("0.20"),
			math.LegacyMustNewDecFromStr("0.05"),
		),
		math.NewInt(100_000_000),
	)
	if err != nil {
		t.Fatalf("NewMsgCreateValidator: %v", err)
	}
	txCreate, err := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), alice, []sdk.Msg{createMsg},
		1_000, 400_000, genDoc.ChainID, sApp.AccountNumber(aliceAddr), sApp.AccountSequence(aliceAddr), "create-val",
	)
	if err != nil {
		t.Fatal(err)
	}
	fb2, _ := runBlock(t, sApp, 2, genTime, [][]byte{txCreate})
	if fb2.TxResults[0].Code != 0 {
		t.Fatalf("MsgCreateValidator failed: code=%d log=%s", fb2.TxResults[0].Code, fb2.TxResults[0].Log)
	}
	if len(fb2.ValidatorUpdates) != 1 || fb2.ValidatorUpdates[0].Power != 1_000_000 {
		t.Fatalf("expected 1 ValidatorUpdate with power 1_000_000, got %+v", fb2.ValidatorUpdates)
	}

	// Bob delegates 500k SOV to alice's validator
	delAmt := math.NewInt(500_000_000_000)
	delMsg := stakingtypes.NewMsgDelegate(bobAddr.String(), valOpAddr.String(), sdk.NewCoin(sovraissuance.BaseDenom, delAmt))
	txDel, err := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), bob, []sdk.Msg{delMsg},
		1_000, 300_000, genDoc.ChainID, sApp.AccountNumber(bobAddr), sApp.AccountSequence(bobAddr), "bob-del",
	)
	if err != nil {
		t.Fatal(err)
	}
	// Block 3: distribute block 2's unburned fee (500 uSOV) to proposer + execute Bob's delegation
	votes := []abci.VoteInfo{{Validator: abci.Validator{Address: consAddrBytes, Power: 1_000_000}, BlockIdFlag: cmtproto.BlockIDFlagCommit}}
	fb3, _ := runBlockWithVotes(t, sApp, 3, genTime.Add(5*time.Second), consAddrBytes, votes, nil, [][]byte{txDel})
	if fb3.TxResults[0].Code != 0 {
		t.Fatalf("MsgDelegate failed: %s", fb3.TxResults[0].Log)
	}

	// Block 4: Bob sends a tx paying 100,000 uSOV fee (50k burned, 50k distributed in block 5)
	txFee, _ := sovraapp.BuildSignedSendTx(
		sApp.EncodingConfig(), bob, aliceAddr, 1_000, 100_000, 200_000,
		genDoc.ChainID, sApp.AccountNumber(bobAddr), sApp.AccountSequence(bobAddr), "fee-gen",
	)
	votesUpdated := []abci.VoteInfo{{Validator: abci.Validator{Address: consAddrBytes, Power: 1_500_000}, BlockIdFlag: cmtproto.BlockIDFlagCommit}}
	fb4, _ := runBlockWithVotes(t, sApp, 4, genTime.Add(10*time.Second), consAddrBytes, votesUpdated, nil, [][]byte{txFee})
	if fb4.TxResults[0].Code != 0 {
		t.Fatalf("fee tx failed: %s", fb4.TxResults[0].Log)
	}

	// Block 5: x/distribution drains fee_collector and allocates 50,000 uSOV (2% community tax, 10% commission, rest pro-rata!)
	runBlockWithVotes(t, sApp, 5, genTime.Add(15*time.Second), consAddrBytes, votesUpdated, nil, nil)
	if feeLeft := sApp.ModuleBalance(authtypes.FeeCollectorName); !feeLeft.IsZero() {
		t.Fatalf("fee_collector not drained after x/distribution BeginBlocker: %s", feeLeft)
	}
	qCtx, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
	rep, err := sApp.VerifyAllEconomicInvariants(qCtx, true)
	if err != nil {
		t.Fatalf("economic invariant failed: %v", err)
	}
	if rep.BondedPoolBal.LT(selfStake.Add(delAmt)) {
		t.Fatalf("bonded_tokens_pool %s < %s", rep.BondedPoolBal, selfStake.Add(delAmt))
	}

	// Block 6: Bob withdraws delegator rewards + Alice withdraws commission
	wDel := distrtypes.NewMsgWithdrawDelegatorReward(bobAddr.String(), valOpAddr.String())
	txWDel, _ := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), bob, []sdk.Msg{wDel},
		100, 250_000, genDoc.ChainID, sApp.AccountNumber(bobAddr), sApp.AccountSequence(bobAddr), "withdraw-del",
	)
	wCom := distrtypes.NewMsgWithdrawValidatorCommission(valOpAddr.String())
	txWCom, _ := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), alice, []sdk.Msg{wCom},
		100, 250_000, genDoc.ChainID, sApp.AccountNumber(aliceAddr), sApp.AccountSequence(aliceAddr), "withdraw-com",
	)
	fb6, _ := runBlockWithVotes(t, sApp, 6, genTime.Add(20*time.Second), consAddrBytes, votesUpdated, nil, [][]byte{txWDel, txWCom})
	if fb6.TxResults[0].Code != 0 || fb6.TxResults[1].Code != 0 {
		t.Fatalf("withdraw failed: del=%s com=%s", fb6.TxResults[0].Log, fb6.TxResults[1].Log)
	}

	// Block 7: Bob undelegates 200k SOV -> locked for 14 days
	undelAmt := math.NewInt(200_000_000_000)
	undelMsg := stakingtypes.NewMsgUndelegate(bobAddr.String(), valOpAddr.String(), sdk.NewCoin(sovraissuance.BaseDenom, undelAmt))
	txUndel, _ := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), bob, []sdk.Msg{undelMsg},
		100, 250_000, genDoc.ChainID, sApp.AccountNumber(bobAddr), sApp.AccountSequence(bobAddr), "undel",
	)
	bobBeforeUndel := sApp.BalanceOf(bobAddr)
	fb7, _ := runBlockWithVotes(t, sApp, 7, genTime.Add(25*time.Second), consAddrBytes, votesUpdated, nil, [][]byte{txUndel})
	if fb7.TxResults[0].Code != 0 {
		t.Fatalf("MsgUndelegate failed: %s", fb7.TxResults[0].Log)
	}
	// Block 8 at +13 days: STILL locked in unbonding
	runBlockWithVotes(t, sApp, 8, genTime.Add(13*24*time.Hour), consAddrBytes, votesUpdated, nil, nil)
	if sApp.BalanceOf(bobAddr).GTE(bobBeforeUndel.Add(undelAmt).SubRaw(1000)) {
		t.Fatalf("unbonding matured too early at day 13!")
	}
	// Block 9 at +15 days: matured and returned to Bob!
	runBlockWithVotes(t, sApp, 9, genTime.Add(15*24*time.Hour), consAddrBytes, votesUpdated, nil, nil)
	if got := sApp.BalanceOf(bobAddr); got.LT(bobBeforeUndel.Add(undelAmt).SubRaw(1000)) {
		t.Fatalf("unbonding did not return funds after 14 days: got=%s before=%s", got, bobBeforeUndel)
	}

	// Drain block 9 fee check via block 10 and verify ALL invariants
	runBlockWithVotes(t, sApp, 10, genTime.Add(15*24*time.Hour+5*time.Second), consAddrBytes, votesUpdated, nil, nil)
	qCtx2, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
	if _, err := sApp.VerifyAllEconomicInvariants(qCtx2, true); err != nil {
		t.Fatalf("post-unbonding invariant failed: %v", err)
	}
}

// Phase 11.4: Downtime slashing + jailing + unjail timing + Double-sign evidence slashing & tombstoning
func TestP11_DowntimeSlashingJailingAndDoubleSignEvidence(t *testing.T) {
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, alice, _, _ := makeTestValsAndGenesis(t, "sovra-p11-slash", genTime)
	sApp, _ := initStandaloneApp(t, genDoc, cmtdb.NewMemDB(), t.TempDir())
	runBlock(t, sApp, 1, genTime.Add(-time.Second), nil)

	aliceAddr := sdk.AccAddress(alice.PubKey().Address())
	valOpAddr := sdk.ValAddress(aliceAddr)
	consPriv := sdked25519.GenPrivKey()
	consPub := consPriv.PubKey()
	consAddrBytes := consPub.Address().Bytes()

	selfStake := math.NewInt(1_000_000_000_000)
	createMsg, _ := stakingtypes.NewMsgCreateValidator(
		valOpAddr.String(), consPub, sdk.NewCoin(sovraissuance.BaseDenom, selfStake),
		stakingtypes.Description{Moniker: "slash-val"},
		stakingtypes.NewCommissionRates(math.LegacyMustNewDecFromStr("0.05"), math.LegacyMustNewDecFromStr("0.10"), math.LegacyMustNewDecFromStr("0.01")),
		math.NewInt(1),
	)
	txCreate, _ := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), alice, []sdk.Msg{createMsg},
		1_000, 400_000, genDoc.ChainID, sApp.AccountNumber(aliceAddr), sApp.AccountSequence(aliceAddr), "create",
	)
	fb2, _ := runBlock(t, sApp, 2, genTime, [][]byte{txCreate})
	if fb2.TxResults[0].Code != 0 {
		t.Fatalf("create validator failed: %s", fb2.TxResults[0].Log)
	}

	// Simulate 60 consecutive missed blocks (> 50% of SignedBlocksWindow=100) -> downtime slash (1%) + jail!
	absentVotes := []abci.VoteInfo{{Validator: abci.Validator{Address: consAddrBytes, Power: 1_000_000}, BlockIdFlag: cmtproto.BlockIDFlagAbsent}}
	h := int64(3)
	tNow := genTime
	for i := 0; i < 102; i++ {
		tNow = tNow.Add(time.Second)
		runBlockWithVotes(t, sApp, h, tNow, consAddrBytes, absentVotes, nil, nil)
		h++
	}
	qCtx, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
	val, err := sApp.StakingKeeper.GetValidator(qCtx, valOpAddr)
	if err != nil {
		t.Fatal(err)
	}
	if !val.IsJailed() {
		t.Fatalf("expected validator jailed after downtime!")
	}
	if !val.Tokens.LT(selfStake) {
		t.Fatalf("expected downtime slash < %s, got %s", selfStake, val.Tokens)
	}

	// Early unjail BEFORE 10m DowntimeJailDuration MUST fail
	unjailMsg := slashingtypes.NewMsgUnjail(valOpAddr.String())
	txUnjailEarly, _ := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), alice, []sdk.Msg{unjailMsg},
		100, 200_000, genDoc.ChainID, sApp.AccountNumber(aliceAddr), sApp.AccountSequence(aliceAddr), "unjail-early",
	)
	fbEarly, _ := runBlockWithVotes(t, sApp, h, tNow.Add(time.Minute), nil, nil, nil, [][]byte{txUnjailEarly})
	if fbEarly.TxResults[0].Code == 0 {
		t.Fatalf("expected early MsgUnjail rejected while jail duration active")
	}
	h++

	// Unjail AFTER 10m SUCCEEDS
	tAfterJail := tNow.Add(11 * time.Minute)
	txUnjailOK, _ := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), alice, []sdk.Msg{unjailMsg},
		100, 200_000, genDoc.ChainID, sApp.AccountNumber(aliceAddr), sApp.AccountSequence(aliceAddr), "unjail-ok",
	)
	fbOK, _ := runBlockWithVotes(t, sApp, h, tAfterJail, nil, nil, nil, [][]byte{txUnjailOK})
	if fbOK.TxResults[0].Code != 0 {
		t.Fatalf("expected MsgUnjail to succeed after cooldown, got: %s", fbOK.TxResults[0].Log)
	}
	h++

	// Now inject CometBFT DuplicateVote Misbehavior evidence -> 5% slash + permanent tombstone!
	tokensBeforeDS := func() math.Int {
		qc, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
		v, _ := sApp.StakingKeeper.GetValidator(qc, valOpAddr)
		return v.Tokens
	}()
	ev := []abci.Misbehavior{{
		Type:             abci.MisbehaviorType_DUPLICATE_VOTE,
		Validator:        abci.Validator{Address: consAddrBytes, Power: 990_000},
		Height:           h - 1,
		Time:             tAfterJail,
		TotalVotingPower: 990_000,
	}}
	runBlockWithVotes(t, sApp, h, tAfterJail.Add(time.Second), nil, nil, ev, nil)
	h++

	qCtxDS, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
	valDS, _ := sApp.StakingKeeper.GetValidator(qCtxDS, valOpAddr)
	if !valDS.IsJailed() || !valDS.Tokens.LT(tokensBeforeDS) {
		t.Fatalf("expected double-sign slash & jail: jailed=%v tokens=%s before=%s", valDS.IsJailed(), valDS.Tokens, tokensBeforeDS)
	}
	signInfo, _ := sApp.SlashingKeeper.GetValidatorSigningInfo(qCtxDS, consAddrBytes)
	if !signInfo.Tombstoned {
		t.Fatalf("expected validator permanently tombstoned after DuplicateVote evidence!")
	}

	// Attempt to unjail a tombstoned validator -> MUST ALWAYS fail even 1 hour later
	txUnjailTomb, _ := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), alice, []sdk.Msg{unjailMsg},
		100, 200_000, genDoc.ChainID, sApp.AccountNumber(aliceAddr), sApp.AccountSequence(aliceAddr), "unjail-tomb",
	)
	fbTomb, _ := runBlockWithVotes(t, sApp, h, tAfterJail.Add(2*time.Hour), nil, nil, nil, [][]byte{txUnjailTomb})
	if fbTomb.TxResults[0].Code == 0 {
		t.Fatalf("CRITICAL: tombstoned validator was allowed to unjail!")
	}
}

// Phase 11.8: Vesting spend-lock enforcement + mint restriction defense-in-depth
func TestP11_VestingSpendLockAndMintRestriction(t *testing.T) {
	genTime := time.Unix(1_760_000_000, 0).UTC()
	_, valPrivs, alice, bob, cf := makeTestValsAndGenesis(t, "sovra-p11-vest", genTime)
	aliceAddr := sdk.AccAddress(alice.PubKey().Address())
	bobAddr := sdk.AccAddress(bob.PubKey().Address())

	genVals := make([]cmttypes.GenesisValidator, len(valPrivs))
	for i, pk := range valPrivs {
		genVals[i] = cmttypes.GenesisValidator{Address: pk.PubKey().Address(), PubKey: pk.PubKey(), Power: 100, Name: fmt.Sprintf("v-%d", i)}
	}
	cliff := genTime.Unix() + sovraissuance.DefaultGenesisCliffSeconds
	end := cliff + sovraissuance.DefaultGenesisVestingSeconds
	vestDoc, err := sovraapp.BuildGenesisDoc("sovra-p11-vest", genTime, genVals, sovraapp.AppGenesisState{
		Accounts: []sovraapp.GenesisAccount{
			{Address: aliceAddr.String(), Amount: "20000000000000"},
			{Address: bobAddr.String(), Amount: "10000000000000"},
		},
		Issuance: sovraissuance.GenesisState{
			FeeBurnBps:       5000,
			GenesisAllocated: sovraissuance.GenesisCap.String(),
			VestingSchedules: []sovraissuance.VestingEntry{{
				Address:        aliceAddr.String(),
				OriginalAmount: "15000000000000", // 15M SOV locked
				StartTime:      genTime.Unix(),
				CliffTime:      cliff,
				EndTime:        end,
				Label:          "genesis-team-vest",
			}},
		},
		Council: cf.cfg,
	})
	if err != nil {
		t.Fatal(err)
	}

	sApp, _ := initStandaloneApp(t, vestDoc, cmtdb.NewMemDB(), t.TempDir())
	runBlock(t, sApp, 1, genTime.Add(-time.Second), nil)

	// 1. Before cliff: attempt to send 6M SOV (would leave 14M < 15M locked) -> REJECTED!
	txTooMuch, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 6_000_000_000_000, 100, 200_000, vestDoc.ChainID, sApp.AccountNumber(aliceAddr), 0, "too-much")
	fbTooMuch, _ := runBlock(t, sApp, 2, genTime, [][]byte{txTooMuch})
	if fbTooMuch.TxResults[0].Code == 0 || !strings.Contains(fbTooMuch.TxResults[0].Log, "VESTING_LOCKED") {
		t.Fatalf("expected VESTING_LOCKED rejection, got code=%d log=%s", fbTooMuch.TxResults[0].Code, fbTooMuch.TxResults[0].Log)
	}

	// 2. Before cliff: send 4M SOV (leaves ~16M >= 15M locked) -> SUCCEEDS!
	txOK, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 4_000_000_000_000, 100, 200_000, vestDoc.ChainID, sApp.AccountNumber(aliceAddr), 1, "unlocked-ok")
	fbOK, _ := runBlock(t, sApp, 3, genTime.Add(time.Second), [][]byte{txOK})
	if fbOK.TxResults[0].Code != 0 {
		t.Fatalf("expected unlocked send to succeed: %s", fbOK.TxResults[0].Log)
	}

	// 3. Mid-vest (50% unlocked -> 7.5M locked): sending 8M SOV succeeds!
	mid := time.Unix(cliff+(end-cliff)/2, 0).UTC()
	txMid, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 8_000_000_000_000, 100, 200_000, vestDoc.ChainID, sApp.AccountNumber(aliceAddr), 2, "mid-vest")
	fbMid, _ := runBlock(t, sApp, 4, mid, [][]byte{txMid})
	if fbMid.TxResults[0].Code != 0 {
		t.Fatalf("expected mid-vest send to succeed: %s", fbMid.TxResults[0].Log)
	}

	// 4. Mint restriction rejects unauthorized denom and cap overflow
	badCtx := sApp.NewUncachedContext(false, cmtproto.Header{Height: 5, Time: mid})
	if err := sApp.BankKeeper.MintCoins(badCtx, sovraissuance.CommunityPoolName, sdk.NewCoins(sdk.NewInt64Coin("evilcoin", 1))); err == nil {
		t.Fatalf("expected UNAUTHORIZED_DENOM_MINT rejection")
	}
	if err := sApp.BankKeeper.MintCoins(badCtx, sovraissuance.CommunityPoolName, sdk.NewCoins(sdk.NewCoin(sovraissuance.BaseDenom, sovraissuance.GlobalLifetimeCap))); err == nil {
		t.Fatalf("expected GLOBAL_CAP_EXCEEDED rejection")
	}
}

// Phase 11.9: Persistent IAVL x/sovragov snapshot across hard GoLevelDB restart
func TestP11_PersistentGovSnapshotAcrossHardRestart(t *testing.T) {
	home := t.TempDir()
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, _, _, cf := makeTestValsAndGenesis(t, "sovra-p11-govpers", genTime)
	db, err := cmtdb.NewGoLevelDB("govpers", home, nil)
	if err != nil {
		t.Fatal(err)
	}
	sApp, _ := initStandaloneApp(t, genDoc, db, home)
	runBlock(t, sApp, 1, genTime, nil)

	// Revoke seat 0 + pause chain + commit snapshot to IAVL store
	revoke := sovragov.Proposal{
		ID:          "pers-revoke-0",
		ChainID:     genDoc.ChainID,
		Nonce:       99,
		Action:      sovragov.ActionKeyRevoke,
		PayloadJSON: fmt.Sprintf(`{"pub_key":"%s"}`, cf.members[0].PubKeyHex),
		CreatedAt:   genTime.Unix(),
		ExpiresAt:   genTime.Unix() + 10000,
	}
	if err := sApp.Gov.CreateProposal(revoke, 1, genTime.Unix()); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 3; i++ {
		sig := ed25519.Sign(cf.privs[i], revoke.CanonicalSignBytes())
		if _, _, err := sApp.Gov.SubmitApproval(revoke.ID, sovragov.ProposalSignature{PubKeyHex: cf.members[i].PubKeyHex, SigHex: hex.EncodeToString(sig)}, 1, genTime.Unix()); err != nil {
			t.Fatal(err)
		}
	}
	if err := sApp.Gov.ExecuteProposal(revoke.ID, 1, genTime.Unix()+60); err != nil {
		t.Fatal(err)
	}
	sApp.QueueGovSnapshotSave()
	runBlock(t, sApp, 2, genTime.Add(60*time.Second), nil)
	_ = db.Close()

	// Reopen brand-new SovraApp instance -> revoked seat & consumed nonce MUST persist!
	db2, err := cmtdb.NewGoLevelDB("govpers", home, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer db2.Close()
	reloaded := sovraapp.NewSovraApp(cmtlog.NewNopLogger(), db2, home, genDoc.ChainID)
	if reloaded.Gov == nil || !reloaded.Gov.IsMemberRevoked(cf.members[0].PubKeyHex) {
		t.Fatalf("persisted revocation lost across hard restart!")
	}
	replay := revoke
	replay.ID = "pers-replay-99"
	if err := reloaded.Gov.CreateProposal(replay, 2, genTime.Unix()+61); err == nil {
		t.Fatalf("expected replay nonce 99 blocked after hard restart!")
	}
}

// Phase 11.8: Exact full-era batching handles 130-year recovery in milliseconds
func TestP11_EraBatching128YearRecovery(t *testing.T) {
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, _, _, _ := makeTestValsAndGenesis(t, "sovra-p11-batch", genTime)
	sApp, _ := initStandaloneApp(t, genDoc, cmtdb.NewMemDB(), t.TempDir())

	start := time.Now()
	runBlock(t, sApp, 1, genTime, nil)
	runBlock(t, sApp, 2, genTime.Add(130*365*24*time.Hour), nil)
	elapsed := time.Since(start)
	t.Logf("130-year catch-up completed in %v", elapsed)

	qCtx, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
	if !sApp.IssuanceKeeper.IsTerminalPhase(qCtx) {
		t.Fatalf("expected terminal phase after 130 years")
	}
	if sApp.IssuanceKeeper.GetLastProcessedEpoch(qCtx) != sovraissuance.TotalPolicyEpochs {
		t.Fatalf("expected lastProcessed=%d, got %d", sovraissuance.TotalPolicyEpochs, sApp.IssuanceKeeper.GetLastProcessedEpoch(qCtx))
	}
	rep, err := sApp.VerifyAllEconomicInvariants(qCtx, true)
	if err != nil {
		t.Fatalf("invariant failed after 130-year catch-up: %v", err)
	}
	if rep.LifetimeMinted.GT(sovraissuance.GlobalLifetimeCap) {
		t.Fatalf("minted %s > 100M GlobalLifetimeCap", rep.LifetimeMinted)
	}
}

// Phase 11.10: Safe backup (no private keys), tamper detection, and real RTO restoration drill
func TestP11_BackupRestoreDRDrill(t *testing.T) {
	home := t.TempDir()
	backupDir := filepath.Join(t.TempDir(), "backup")
	restoreDir := filepath.Join(t.TempDir(), "restored")

	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, alice, bob, _ := makeTestValsAndGenesis(t, "sovra-p11-dr", genTime)
	_ = os.MkdirAll(filepath.Join(home, "config"), 0o700)
	_ = os.MkdirAll(filepath.Join(home, "data"), 0o700)
	_ = genDoc.SaveAs(filepath.Join(home, "config", "genesis.json"))
	// Plant synthetic secret keys to prove backup NEVER exports them!
	_ = os.WriteFile(filepath.Join(home, "config", "priv_validator_key.json"), []byte(`{"synthetic":"do-not-export"}`), 0o600)
	_ = os.WriteFile(filepath.Join(home, "config", "node_key.json"), []byte(`{"synthetic":"do-not-export"}`), 0o600)

	db, err := cmtdb.NewGoLevelDB("application", filepath.Join(home, "data"), nil)
	if err != nil {
		t.Fatal(err)
	}
	sApp, _ := initStandaloneApp(t, genDoc, db, home)
	runBlock(t, sApp, 1, genTime.Add(-time.Second), nil)
	aliceAddr := sdk.AccAddress(alice.PubKey().Address())
	bobAddr := sdk.AccAddress(bob.PubKey().Address())
	tx, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 7_777_000, 500, 200_000, genDoc.ChainID, sApp.AccountNumber(aliceAddr), 0, "dr-tx")
	_, refHash := runBlock(t, sApp, 2, genTime, [][]byte{tx})
	_ = db.Close()

	// Create backup & verify
	if _, err := sovraapp.CreateSafeBackup(home, backupDir, genDoc.ChainID); err != nil {
		t.Fatal(err)
	}
	if _, err := sovraapp.VerifySafeBackup(backupDir); err != nil {
		t.Fatalf("VerifySafeBackup clean: %v", err)
	}
	// Confirm synthetic private keys were excluded
	for _, secret := range []string{"config/priv_validator_key.json", "config/node_key.json"} {
		if _, err := os.Stat(filepath.Join(backupDir, filepath.FromSlash(secret))); err == nil {
			t.Fatalf("SECRET_LEAK: %s was copied into backup!", secret)
		}
	}

	// Restore into brand-new directory and measure real RTO
	t0 := time.Now()
	if err := copyDir(backupDir, restoreDir); err != nil {
		t.Fatal(err)
	}
	dbRest, err := cmtdb.NewGoLevelDB("application", filepath.Join(restoreDir, "data"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer dbRest.Close()
	appRest := sovraapp.NewSovraApp(cmtlog.NewNopLogger(), dbRest, restoreDir, genDoc.ChainID)
	rto := time.Since(t0)
	t.Logf("Measured local DR restore RTO=%v (height=%d)", rto, appRest.LastBlockHeight())

	if appRest.LastBlockHeight() != 2 {
		t.Fatalf("restored height=%d want=2", appRest.LastBlockHeight())
	}
	if got := hex.EncodeToString(appRest.LastCommitID().Hash); got != hex.EncodeToString(refHash) {
		t.Fatalf("restored AppHash=%s want=%x", got, refHash)
	}
	if !appRest.BalanceOf(bobAddr).Equal(math.NewInt(10_000_000_000_000 + 7_777_000)) {
		t.Fatalf("restored bob balance mismatch: %s", appRest.BalanceOf(bobAddr))
	}

	// Tamper 1 byte in backup genesis.json -> MUST fail CHECKSUM_MISMATCH
	tamperPath := filepath.Join(backupDir, "config", "genesis.json")
	raw, _ := os.ReadFile(tamperPath)
	raw[len(raw)-1] ^= 0x01
	_ = os.WriteFile(tamperPath, raw, 0o600)
	if _, err := sovraapp.VerifySafeBackup(backupDir); err == nil || !strings.Contains(err.Error(), "CHECKSUM_MISMATCH") {
		t.Fatalf("expected CHECKSUM_MISMATCH on tampered backup, got %v", err)
	}
}

func copyDir(src, dst string) error {
	return filepath.Walk(src, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		target := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(target, 0o700)
		}
		in, err := os.Open(p)
		if err != nil {
			return err
		}
		defer in.Close()
		out, err := os.Create(target)
		if err != nil {
			return err
		}
		defer out.Close()
		_, err = io.Copy(out, in)
		return err
	})
}

// Controlled loopback TCP relay supporting live WAN latency injection and hard 2-vs-2 partition drops.
type tcpRelay struct {
	ln       net.Listener
	target   string
	blocked  atomic.Bool
	delayMs  atomic.Int64
	mu       sync.Mutex
	conns    []net.Conn
	closed   atomic.Bool
}

func newTCPRelay(t *testing.T, target string) *tcpRelay {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	r := &tcpRelay{ln: ln, target: target}
	go r.acceptLoop()
	t.Cleanup(r.close)
	return r
}

func (r *tcpRelay) addr() string { return r.ln.Addr().String() }

func (r *tcpRelay) setBlocked(b bool) {
	r.blocked.Store(b)
	if b {
		r.mu.Lock()
		for _, c := range r.conns {
			_ = c.Close()
		}
		r.conns = nil
		r.mu.Unlock()
	}
}

func (r *tcpRelay) close() {
	if r.closed.Swap(true) {
		return
	}
	_ = r.ln.Close()
	r.setBlocked(true)
}

func (r *tcpRelay) acceptLoop() {
	for {
		client, err := r.ln.Accept()
		if err != nil {
			return
		}
		if r.blocked.Load() {
			_ = client.Close()
			continue
		}
		upstream, err := net.DialTimeout("tcp", r.target, 2*time.Second)
		if err != nil {
			_ = client.Close()
			continue
		}
		r.mu.Lock()
		r.conns = append(r.conns, client, upstream)
		r.mu.Unlock()
		pipe := func(dst, src net.Conn) {
			defer dst.Close()
			defer src.Close()
			buf := make([]byte, 4096)
			for {
				if r.blocked.Load() {
					return
				}
				n, err := src.Read(buf)
				if n > 0 {
					if d := r.delayMs.Load(); d > 0 {
						time.Sleep(time.Duration(d) * time.Millisecond)
					}
					if _, werr := dst.Write(buf[:n]); werr != nil {
						return
					}
				}
				if err != nil {
					return
				}
			}
		}
		go pipe(upstream, client)
		go pipe(client, upstream)
	}
}

// Phase 11.7: TRUE two-sided 2-vs-2 split-brain partition + WAN latency injection (ALL 4 nodes stay running!)
func TestP11_TrueTwoSided2vs2PartitionAndLatency(t *testing.T) {
	root := t.TempDir()
	portBase := 29500
	genDoc, valPrivs, _, _, _ := makeTestValsAndGenesis(t, "sovra-p11-2v2", time.Now().UTC().Truncate(time.Second))

	homes := make([]string, 4)
	nodeIDs := make([]string, 4)
	p2pPorts := make([]int, 4)
	for i := 0; i < 4; i++ {
		homes[i] = filepath.Join(root, fmt.Sprintf("node%d", i))
		_ = os.MkdirAll(filepath.Join(homes[i], "config"), 0o700)
		p2pPorts[i] = portBase + i*10
	}
	// Pre-gen node keys using CometBFT p2p package via startEmbeddedNode helper:
	// First generate keys cleanly
	nodes := make([]*embeddedNode, 4)
	relays := make([]*tcpRelay, 0, 8)
	// Direct intra-partition pairs: (0<->1) and (2<->3). Cross-partition links go through controllable TCP relays!
	crossRelays := map[string]*tcpRelay{}
	for i := 0; i < 2; i++ {
		for j := 2; j < 4; j++ {
			relIJ := newTCPRelay(t, fmt.Sprintf("127.0.0.1:%d", p2pPorts[j]))
			relJI := newTCPRelay(t, fmt.Sprintf("127.0.0.1:%d", p2pPorts[i]))
			crossRelays[fmt.Sprintf("%d->%d", i, j)] = relIJ
			crossRelays[fmt.Sprintf("%d->%d", j, i)] = relJI
			relays = append(relays, relIJ, relJI)
		}
	}

	// Pre-generate node IDs with a quick temp FilePV/nodeKey load via cfg
	for i := 0; i < 4; i++ {
		cfg := cmtcfg.DefaultConfig()
		cfg.SetRoot(homes[i])
		nKey, err := loadOrGenNodeID(cfg.NodeKeyFile())
		if err != nil {
			t.Fatal(err)
		}
		nodeIDs[i] = nKey
	}

	for i := 0; i < 4; i++ {
		var peers []string
		for j := 0; j < 4; j++ {
			if i == j {
				continue
			}
			sameHalf := (i < 2 && j < 2) || (i >= 2 && j >= 2)
			if sameHalf {
				peers = append(peers, fmt.Sprintf("%s@127.0.0.1:%d", nodeIDs[j], p2pPorts[j]))
			} else {
				peers = append(peers, fmt.Sprintf("%s@%s", nodeIDs[j], crossRelays[fmt.Sprintf("%d->%d", i, j)].addr()))
			}
		}
		nodes[i] = startEmbeddedNode(t, homes[i], genDoc, valPrivs[i], p2pPorts[i], p2pPorts[i]+1, strings.Join(peers, ","))
	}
	t.Cleanup(func() {
		for _, en := range nodes {
			drainNodePeers(en)
		}
		// Wait > 4 * PeerQueryMaj23SleepDuration (200ms) so queryMaj23Routine exits before blockStore.Close().
		time.Sleep(450 * time.Millisecond)
		for _, en := range nodes {
			if en != nil && en.node != nil && en.node.IsRunning() {
				_ = en.node.Stop()
			}
		}
		for _, en := range nodes {
			if en != nil && en.node != nil {
				en.node.Wait()
			}
		}
		time.Sleep(350 * time.Millisecond)
		for _, en := range nodes {
			if en != nil {
				for _, db := range en.cmtDBs {
					_ = db.Close()
				}
				if en.appDB != nil {
					_ = en.appDB.Close()
				}
			}
		}
	})

	// Phase A: Normal mesh advances to height 3
	for _, en := range nodes {
		waitHeight(t, en.node, 3, 20*time.Second)
	}

	// Phase B: Inject 40ms WAN latency across cross-partition relays -> liveness holds!
	for _, r := range relays {
		r.delayMs.Store(40)
	}
	latH := nodes[0].node.BlockStore().Height() + 2
	waitHeight(t, nodes[0].node, latH, 20*time.Second)
	for _, r := range relays {
		r.delayMs.Store(0)
	}

	// Phase C: HARD 2-vs-2 split-brain (ALL 4 nodes remain UP; cross-partition TCP dropped!)
	for _, r := range relays {
		r.setBlocked(true)
	}
	time.Sleep(600 * time.Millisecond)
	snap := make([]int64, 4)
	for i, en := range nodes {
		snap[i] = en.node.BlockStore().Height()
	}
	time.Sleep(2500 * time.Millisecond)
	for i, en := range nodes {
		cur := en.node.BlockStore().Height()
		if cur > snap[i] {
			t.Fatalf("SAFETY_FAILURE: node%d in 2/4 partition advanced %d -> %d!", i, snap[i], cur)
		}
	}
	// Verify zero conflicting committed blocks at every common height
	minCommon := snap[0]
	for _, h := range snap {
		if h < minCommon {
			minCommon = h
		}
	}
	refBlkHash := hex.EncodeToString(nodes[0].node.BlockStore().LoadBlockMeta(minCommon).BlockID.Hash)
	for i := 1; i < 4; i++ {
		got := hex.EncodeToString(nodes[i].node.BlockStore().LoadBlockMeta(minCommon).BlockID.Hash)
		if got != refBlkHash {
			t.Fatalf("FORK_DETECTED at h=%d: node%d=%s != node0=%s", minCommon, i, got, refBlkHash)
		}
	}

	// Phase D: Heal partition -> re-enable relays & explicitly redial cross-partition peers -> all 4 converge!
	for _, r := range relays {
		r.setBlocked(false)
	}
	for i := 0; i < 2; i++ {
		for j := 2; j < 4; j++ {
			addrStr := fmt.Sprintf("%s@%s", nodeIDs[j], crossRelays[fmt.Sprintf("%d->%d", i, j)].addr())
			if na, err := p2p.NewNetAddressString(addrStr); err == nil {
				_ = nodes[i].node.Switch().DialPeerWithAddress(na)
			}
		}
	}
	healedH := minCommon + 3
	for i, en := range nodes {
		waitHeight(t, en.node, healedH, 25*time.Second)
		if i > 0 {
			h0 := hex.EncodeToString(nodes[0].node.BlockStore().LoadBlockMeta(healedH).Header.AppHash)
			hi := hex.EncodeToString(en.node.BlockStore().LoadBlockMeta(healedH).Header.AppHash)
			if h0 != hi {
				t.Fatalf("POST_HEAL_DIVERGENCE at h=%d: node%d=%s != node0=%s", healedH, i, hi, h0)
			}
		}
	}
}

// Phase 11.10 / 11.11: Secret scrubbing & hardened node config validation
func TestP11_SecretScrubbingAndHardenedConfig(t *testing.T) {
	fakePriv := "SYNTH" + "ETICKEY99"
	fakeTok := "stk_" + "synthetic" + "token99"
	in := fmt.Sprintf(`rpc error priv_key="%s" mnemonic="abandon ability able about above" token=%s`, fakePriv, fakeTok)
	out := sovraapp.ScrubSecrets(in)
	for _, leak := range []string{fakePriv, fakeTok} {
		if strings.Contains(out, leak) {
			t.Fatalf("ScrubSecrets leaked %q in %q", leak, out)
		}
	}

	cfg := cmtcfg.DefaultConfig()
	sovraapp.ApplyProductionConfigHardening(cfg, 26656, 26657)
	if !strings.HasPrefix(cfg.RPC.ListenAddress, "tcp://127.0.0.1:") {
		t.Fatalf("RPC must bind loopback by default, got %s", cfg.RPC.ListenAddress)
	}
	if cfg.RPC.PprofListenAddress != "" {
		t.Fatalf("pprof must be disabled by default")
	}
	if len(cfg.RPC.CORSAllowedOrigins) != 0 {
		t.Fatalf("CORS origins must be empty by default")
	}
	if cfg.Mempool.MaxTxsBytes <= 0 || cfg.Mempool.Size <= 0 {
		t.Fatalf("mempool must be strictly bounded")
	}
}

func loadOrGenNodeID(path string) (string, error) {
	nk, err := p2p.LoadOrGenNodeKey(path)
	if err != nil {
		return "", err
	}
	return string(nk.ID()), nil
}
