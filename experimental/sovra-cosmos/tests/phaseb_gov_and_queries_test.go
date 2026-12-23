package tests

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	cmtproto "github.com/cometbft/cometbft/proto/tendermint/types"
	cmtdb "github.com/cosmos/cosmos-db"
	sdked25519 "github.com/cosmos/cosmos-sdk/crypto/keys/ed25519"
	sdk "github.com/cosmos/cosmos-sdk/types"
	govv1 "github.com/cosmos/cosmos-sdk/x/gov/types/v1"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"

	sovraapp "github.com/sovra/sovra-cosmos/app"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

func TestPhaseB_XGovAndDeterministicABCIQueries(t *testing.T) {
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, alice, bob, _ := makeTestValsAndGenesis(t, "sovra-phaseb-gov", genTime)
	sApp, _ := initStandaloneApp(t, genDoc, cmtdb.NewMemDB(), t.TempDir())
	runBlock(t, sApp, 1, genTime, nil)

	aliceAddr := sdk.AccAddress(alice.PubKey().Address())
	bobAddr := sdk.AccAddress(bob.PubKey().Address())
	valOpAddr := sdk.ValAddress(aliceAddr)
	consPub := sdked25519.GenPrivKey().PubKey()
	consAddrBytes := consPub.Address().Bytes()

	// Alice bonds 2M SOV so coin-holder x/gov voting power is live.
	createMsg, err := stakingtypes.NewMsgCreateValidator(
		valOpAddr.String(),
		consPub,
		sdk.NewCoin(sovraissuance.BaseDenom, math.NewInt(2_000_000_000_000)),
		stakingtypes.Description{Moniker: "gov-val-0"},
		stakingtypes.NewCommissionRates(
			math.LegacyMustNewDecFromStr("0.10"),
			math.LegacyMustNewDecFromStr("0.20"),
			math.LegacyMustNewDecFromStr("0.05"),
		),
		math.NewInt(100_000_000),
	)
	if err != nil {
		t.Fatal(err)
	}
	txCreate, err := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), alice, []sdk.Msg{createMsg},
		1_000, 400_000, genDoc.ChainID, sApp.AccountNumber(aliceAddr), sApp.AccountSequence(aliceAddr), "create-gov-val",
	)
	if err != nil {
		t.Fatal(err)
	}
	fb2, _ := runBlock(t, sApp, 2, genTime.Add(5*time.Second), [][]byte{txCreate})
	if fb2.TxResults[0].Code != 0 {
		t.Fatalf("MsgCreateValidator failed: %s", fb2.TxResults[0].Log)
	}

	votes := []abci.VoteInfo{{Validator: abci.Validator{Address: consAddrBytes, Power: 2_000_000}, BlockIdFlag: cmtproto.BlockIDFlagCommit}}

	// 1. Bob submits a text-only coin-holder x/gov v1 proposal with 1,000 SOV min deposit
	minDep := sdk.NewCoins(sdk.NewCoin(sovraissuance.BaseDenom, math.NewInt(1_000_000_000)))
	propMsg, err := govv1.NewMsgSubmitProposal(nil, minDep, bobAddr.String(), "ipfs://meta", "Phase B Signaling", "Test coin-holder gov", false)
	if err != nil {
		t.Fatal(err)
	}
	txProp, err := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), bob, []sdk.Msg{propMsg},
		1_000, 350_000, genDoc.ChainID, sApp.AccountNumber(bobAddr), sApp.AccountSequence(bobAddr), "submit-prop",
	)
	if err != nil {
		t.Fatal(err)
	}
	fb3, _ := runBlockWithVotes(t, sApp, 3, genTime.Add(10*time.Second), consAddrBytes, votes, nil, [][]byte{txProp})
	if fb3.TxResults[0].Code != 0 {
		t.Fatalf("MsgSubmitProposal failed: code=%d log=%s", fb3.TxResults[0].Code, fb3.TxResults[0].Log)
	}

	// 2. Alice votes YES on proposal #1
	voteMsg := govv1.NewMsgVote(aliceAddr, 1, govv1.VoteOption_VOTE_OPTION_YES, "yes")
	txVote, err := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), alice, []sdk.Msg{voteMsg},
		1_000, 250_000, genDoc.ChainID, sApp.AccountNumber(aliceAddr), sApp.AccountSequence(aliceAddr), "vote-yes",
	)
	if err != nil {
		t.Fatal(err)
	}
	fb4, _ := runBlockWithVotes(t, sApp, 4, genTime.Add(15*time.Second), consAddrBytes, votes, nil, [][]byte{txVote})
	if fb4.TxResults[0].Code != 0 {
		t.Fatalf("MsgVote failed: code=%d log=%s", fb4.TxResults[0].Code, fb4.TxResults[0].Log)
	}

	// 3. Advance past 7-day voting period -> tally PASSES and Bob's deposit refunds cleanly!
	bobBeforeTally := sApp.BalanceOf(bobAddr)
	runBlockWithVotes(t, sApp, 5, genTime.Add(8*24*time.Hour), consAddrBytes, votes, nil, nil)
	if got := sApp.BalanceOf(bobAddr); !got.Equal(bobBeforeTally.Add(math.NewInt(1_000_000_000))) {
		t.Fatalf("expected Bob deposit refund +1000 SOV: got=%s want=%s", got, bobBeforeTally.Add(math.NewInt(1_000_000_000)))
	}

	// 4. Verify Proposal #1 status via GovKeeper
	qCtx, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
	prop, err := sApp.GovKeeper.Proposals.Get(qCtx, 1)
	if err != nil {
		t.Fatalf("Proposals.Get(1): %v", err)
	}
	if prop.Status != govv1.ProposalStatus_PROPOSAL_STATUS_PASSED {
		t.Fatalf("expected proposal 1 PASSED, got %s", prop.Status)
	}

	// 5. Test NO_WITH_VETO deposit burn + supply invariant conservation!
	prop2Msg, _ := govv1.NewMsgSubmitProposal(nil, minDep, bobAddr.String(), "meta2", "Veto Me", "Should burn deposit", false)
	txProp2, _ := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), bob, []sdk.Msg{prop2Msg},
		1_000, 350_000, genDoc.ChainID, sApp.AccountNumber(bobAddr), sApp.AccountSequence(bobAddr), "submit-prop-2",
	)
	fb6, _ := runBlockWithVotes(t, sApp, 6, genTime.Add(8*24*time.Hour+5*time.Second), consAddrBytes, votes, nil, [][]byte{txProp2})
	if fb6.TxResults[0].Code != 0 {
		t.Fatalf("prop2 failed: %s", fb6.TxResults[0].Log)
	}
	vetoMsg := govv1.NewMsgVote(aliceAddr, 2, govv1.VoteOption_VOTE_OPTION_NO_WITH_VETO, "veto")
	txVeto, _ := sovraapp.BuildSignedTx(
		sApp.EncodingConfig(), alice, []sdk.Msg{vetoMsg},
		1_000, 250_000, genDoc.ChainID, sApp.AccountNumber(aliceAddr), sApp.AccountSequence(aliceAddr), "vote-veto",
	)
	fb7, _ := runBlockWithVotes(t, sApp, 7, genTime.Add(8*24*time.Hour+10*time.Second), consAddrBytes, votes, nil, [][]byte{txVeto})
	if fb7.TxResults[0].Code != 0 {
		t.Fatalf("veto failed: %s", fb7.TxResults[0].Log)
	}
	// Advance past 7-day voting period -> deposit burned AND ReconcileExternalBurn keeps invariant green!
	runBlockWithVotes(t, sApp, 8, genTime.Add(16*24*time.Hour), consAddrBytes, votes, nil, nil)
	qCtx2, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
	if _, err := sApp.VerifyAllEconomicInvariants(qCtx2, false); err != nil {
		t.Fatalf("economic invariant broken after veto deposit burn: %v", err)
	}

	// 6. Test ALL 4 deterministic ABCI JSON query routes + unknown route rejection
	assertQuery := func(path string) map[string]any {
		t.Helper()
		resp, err := sApp.Query(context.Background(), &abci.RequestQuery{Path: path})
		if err != nil {
			t.Fatalf("Query(%s) err: %v", path, err)
		}
		if resp.Code != 0 {
			t.Fatalf("Query(%s) code=%d log=%s", path, resp.Code, resp.Log)
		}
		var out map[string]any
		if err := json.Unmarshal(resp.Value, &out); err != nil {
			t.Fatalf("Query(%s) invalid JSON: %v", path, err)
		}
		return out
	}

	iss := assertQuery("/sovra/issuance/params")
	if iss["global_lifetime_cap"] != "100000000000000" || iss["denom"] != "usov" {
		t.Fatalf("unexpected /sovra/issuance/params: %v", iss)
	}

	vest := assertQuery("/sovra/issuance/vesting/" + aliceAddr.String())
	if vest["address"] != aliceAddr.String() || vest["locked_usov"] != "0" {
		t.Fatalf("unexpected /sovra/issuance/vesting: %v", vest)
	}

	govStat := assertQuery("/sovra/gov/status")
	if govStat["chain_id"] != "sovra-phaseb-gov" || govStat["paused"] != false || int(govStat["council_seat_count"].(float64)) != 5 {
		t.Fatalf("unexpected /sovra/gov/status: %v", govStat)
	}

	bonded := assertQuery("/sovra/staking/bonded")
	if bonded["total_bonded_usov"] != "2000000000000" {
		t.Fatalf("unexpected /sovra/staking/bonded: %v", bonded)
	}

	unknownResp, err := sApp.Query(context.Background(), &abci.RequestQuery{Path: "/sovra/does/not/exist"})
	if err != nil || unknownResp.Code == 0 {
		t.Fatalf("expected non-zero ABCI code for unknown /sovra route, got code=%d err=%v", unknownResp.Code, err)
	}
}
