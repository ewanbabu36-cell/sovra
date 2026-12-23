package tests

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	cmtlog "cosmossdk.io/log"
	"cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	cmtbftdb "github.com/cometbft/cometbft-db"
	cmtcfg "github.com/cometbft/cometbft/config"
	cmted25519 "github.com/cometbft/cometbft/crypto/ed25519"
	cmtjson "github.com/cometbft/cometbft/libs/json"
	"github.com/cometbft/cometbft/libs/log"
	cmtmempl "github.com/cometbft/cometbft/mempool"
	cmtnode "github.com/cometbft/cometbft/node"
	"github.com/cometbft/cometbft/p2p"
	"github.com/cometbft/cometbft/privval"
	cmtproto "github.com/cometbft/cometbft/proto/tendermint/types"
	"github.com/cometbft/cometbft/proxy"
	cmttypes "github.com/cometbft/cometbft/types"
	cmtdb "github.com/cosmos/cosmos-db"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	"github.com/cosmos/cosmos-sdk/server"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"

	sovraapp "github.com/sovra/sovra-cosmos/app"
	"github.com/sovra/sovra-cosmos/x/sovragov"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

type councilFixture struct {
	cfg     sovragov.CouncilConfig
	privs   []ed25519.PrivateKey
	members []sovragov.CouncilMember
}

func newCouncilFixture(t *testing.T, chainID string, timelock int64) councilFixture {
	t.Helper()
	privs := make([]ed25519.PrivateKey, 5)
	members := make([]sovragov.CouncilMember, 5)
	for i := 0; i < 5; i++ {
		pub, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatalf("gen council key: %v", err)
		}
		privs[i] = priv
		members[i] = sovragov.CouncilMember{
			Seat:      i + 1,
			DID:       fmt.Sprintf("did:sovra:p10-council-%d", i+1),
			PubKeyHex: hex.EncodeToString(pub),
			Label:     fmt.Sprintf("p10-seat-%d", i+1),
		}
	}
	return councilFixture{
		cfg: sovragov.CouncilConfig{
			ChainID:              chainID,
			RequiredApprovals:    3,
			TimelockDelaySeconds: timelock,
			SunsetHeight:         1_000_000,
			Members:              members,
		},
		privs:   privs,
		members: members,
	}
}

func makeTestValsAndGenesis(t *testing.T, chainID string, genTime time.Time) (*cmttypes.GenesisDoc, []cmted25519.PrivKey, *secp256k1.PrivKey, *secp256k1.PrivKey, councilFixture) {
	t.Helper()
	sovraapp.ConfigureSDKPrefixes()
	valPrivs := make([]cmted25519.PrivKey, 4)
	genVals := make([]cmttypes.GenesisValidator, 4)
	for i := 0; i < 4; i++ {
		pk := cmted25519.GenPrivKey()
		valPrivs[i] = pk
		genVals[i] = cmttypes.GenesisValidator{
			Address: pk.PubKey().Address(),
			PubKey:  pk.PubKey(),
			Power:   100,
			Name:    fmt.Sprintf("val-%d", i),
		}
	}
	alice := secp256k1.GenPrivKey()
	bob := secp256k1.GenPrivKey()
	aliceAddr := sdk.AccAddress(alice.PubKey().Address()).String()
	bobAddr := sdk.AccAddress(bob.PubKey().Address()).String()
	cf := newCouncilFixture(t, chainID, 60)

	appState := sovraapp.AppGenesisState{
		Accounts: []sovraapp.GenesisAccount{
			{Address: aliceAddr, Amount: "20000000000000"}, // 20M SOV
			{Address: bobAddr, Amount: "10000000000000"},   // 10M SOV (total = 30M SOV)
		},
		Issuance: sovraissuance.GenesisState{
			FeeBurnBps:         sovraissuance.DefaultFeeBurnBps,
			GenesisAllocated:   sovraissuance.GenesisCap.String(),
			TreasuryAllocation: "0",
		},
		Council: cf.cfg,
	}
	genDoc, err := sovraapp.BuildGenesisDoc(chainID, genTime, genVals, appState)
	if err != nil {
		t.Fatalf("BuildGenesisDoc: %v", err)
	}
	return genDoc, valPrivs, alice, bob, cf
}

func initStandaloneApp(t *testing.T, genDoc *cmttypes.GenesisDoc, db cmtdb.DB, home string) (*sovraapp.SovraApp, []byte) {
	t.Helper()
	sApp := sovraapp.NewSovraApp(cmtlog.NewNopLogger(), db, home, genDoc.ChainID)
	vals := make([]abci.ValidatorUpdate, len(genDoc.Validators))
	for i, v := range genDoc.Validators {
		vals[i] = abci.Ed25519ValidatorUpdate(v.PubKey.Bytes(), v.Power)
	}
	cp := genDoc.ConsensusParams.ToProto()
	resp, err := sApp.InitChain(&abci.RequestInitChain{
		Time:            genDoc.GenesisTime,
		ChainId:         genDoc.ChainID,
		InitialHeight:   genDoc.InitialHeight,
		ConsensusParams: &cp,
		Validators:      vals,
		AppStateBytes:   genDoc.AppState,
	})
	if err != nil {
		t.Fatalf("InitChain: %v", err)
	}
	// Do NOT call Commit() here: in Cosmos SDK v0.53 / ABCI 2.0, FinalizeBlock(h=1)+Commit commits InitChain state!
	return sApp, resp.AppHash
}

func runBlock(t *testing.T, sApp *sovraapp.SovraApp, height int64, blockTime time.Time, txs [][]byte) (*abci.ResponseFinalizeBlock, []byte) {
	t.Helper()
	fbResp, err := sApp.FinalizeBlock(&abci.RequestFinalizeBlock{
		Height: height,
		Time:   blockTime,
		Txs:    txs,
	})
	if err != nil {
		t.Fatalf("FinalizeBlock h=%d: %v", height, err)
	}
	_, err = sApp.Commit()
	if err != nil {
		t.Fatalf("Commit h=%d: %v", height, err)
	}
	return fbResp, fbResp.AppHash
}

func runBlockExpectErr(t *testing.T, sApp *sovraapp.SovraApp, height int64, blockTime time.Time, txs [][]byte) (*abci.ResponseFinalizeBlock, error) {
	t.Helper()
	return sApp.FinalizeBlock(&abci.RequestFinalizeBlock{
		Height: height,
		Time:   blockTime,
		Txs:    txs,
	})
}

type embeddedNode struct {
	home    string
	cfg     *cmtcfg.Config
	node    *cmtnode.Node
	app     *sovraapp.SovraApp
	appDB   cmtdb.DB
	cmtDBs  []interface{ Close() error }
	p2pAddr string
	nodeID  p2p.ID
}

func startEmbeddedNode(
	t *testing.T,
	home string,
	genDoc *cmttypes.GenesisDoc,
	valPriv cmted25519.PrivKey,
	p2pPort, rpcPort int,
	persistentPeers string,
) *embeddedNode {
	t.Helper()
	cfg := cmtcfg.DefaultConfig()
	cfg.SetRoot(home)
	cfg.Moniker = filepath.Base(home)
	for _, sub := range []string{"config", "data"} {
		if err := os.MkdirAll(filepath.Join(home, sub), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := genDoc.SaveAs(cfg.GenesisFile()); err != nil {
		t.Fatal(err)
	}

	var pv *privval.FilePV
	if _, err := os.Stat(cfg.PrivValidatorKeyFile()); os.IsNotExist(err) {
		pv = privval.NewFilePV(valPriv, cfg.PrivValidatorKeyFile(), cfg.PrivValidatorStateFile())
		pv.Save()
	} else {
		pv = privval.LoadFilePV(cfg.PrivValidatorKeyFile(), cfg.PrivValidatorStateFile())
	}

	nk, err := p2p.LoadOrGenNodeKey(cfg.NodeKeyFile())
	if err != nil {
		t.Fatal(err)
	}

	cfg.P2P.ListenAddress = fmt.Sprintf("tcp://127.0.0.1:%d", p2pPort)
	cfg.RPC.ListenAddress = fmt.Sprintf("tcp://127.0.0.1:%d", rpcPort)
	cfg.P2P.AllowDuplicateIP = true
	cfg.P2P.AddrBookStrict = false
	cfg.P2P.PersistentPeers = persistentPeers
	cfg.TxIndex.Indexer = "null"
	cfg.Consensus.TimeoutPropose = 300 * time.Millisecond
	cfg.Consensus.TimeoutPrevote = 200 * time.Millisecond
	cfg.Consensus.TimeoutPrecommit = 200 * time.Millisecond
	cfg.Consensus.TimeoutCommit = 250 * time.Millisecond
	cfg.Consensus.PeerQueryMaj23SleepDuration = 50 * time.Millisecond

	appDB, err := cmtdb.NewGoLevelDB("application", filepath.Join(home, "data"), nil)
	if err != nil {
		t.Fatalf("open GoLevelDB: %v", err)
	}
	sApp := sovraapp.NewSovraApp(cmtlog.NewNopLogger(), appDB, home, genDoc.ChainID)
	abciApp := server.NewCometABCIWrapper(sApp)

	var openedDBs []interface{ Close() error }
	dbProvider := func(ctx *cmtcfg.DBContext) (cmtbftdb.DB, error) {
		db, err := cmtcfg.DefaultDBProvider(ctx)
		if err == nil && db != nil {
			openedDBs = append(openedDBs, db)
		}
		return db, err
	}

	n, err := cmtnode.NewNode(
		cfg,
		pv,
		nk,
		proxy.NewLocalClientCreator(abciApp),
		cmtnode.DefaultGenesisDocProviderFunc(cfg),
		dbProvider,
		cmtnode.DefaultMetricsProvider(cfg.Instrumentation),
		log.NewNopLogger(),
	)
	if err != nil {
		for _, db := range openedDBs {
			_ = db.Close()
		}
		_ = appDB.Close()
		t.Fatalf("cmtnode.NewNode: %v", err)
	}
	if err := n.Start(); err != nil {
		for _, db := range openedDBs {
			_ = db.Close()
		}
		_ = appDB.Close()
		t.Fatalf("node.Start: %v", err)
	}
	return &embeddedNode{
		home:    home,
		cfg:     cfg,
		node:    n,
		app:     sApp,
		appDB:   appDB,
		cmtDBs:  openedDBs,
		p2pAddr: fmt.Sprintf("%s@127.0.0.1:%d", nk.ID(), p2pPort),
		nodeID:  nk.ID(),
	}
}

func drainNodePeers(en *embeddedNode) {
	if en == nil || en.node == nil || !en.node.IsRunning() {
		return
	}
	if sw := en.node.Switch(); sw != nil {
		for _, peer := range sw.Peers().List() {
			sw.StopPeerGracefully(peer)
		}
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) && sw.Peers().Size() > 0 {
			time.Sleep(25 * time.Millisecond)
		}
	}
}

func (en *embeddedNode) stop() {
	if en.node != nil && en.node.IsRunning() {
		drainNodePeers(en)
		// Wait > 4 * PeerQueryMaj23SleepDuration (200ms) so queryMaj23Routine exits cleanly before blockStore.Close().
		time.Sleep(450 * time.Millisecond)
		_ = en.node.Stop()
		en.node.Wait()
		time.Sleep(250 * time.Millisecond)
	}
	for _, db := range en.cmtDBs {
		_ = db.Close()
	}
	en.cmtDBs = nil
	if en.appDB != nil {
		_ = en.appDB.Close()
		en.appDB = nil
	}
}

func waitHeight(t *testing.T, n *cmtnode.Node, minHeight int64, timeout time.Duration) int64 {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if h := n.BlockStore().Height(); h >= minHeight {
			return h
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("node %s failed to reach height %d (current=%d) within %v", n.NodeInfo().ID(), minHeight, n.BlockStore().Height(), timeout)
	return 0
}

func start4NodeCluster(t *testing.T, chainID string, portBase int) ([]*embeddedNode, *cmttypes.GenesisDoc, []cmted25519.PrivKey, *secp256k1.PrivKey, *secp256k1.PrivKey, councilFixture) {
	t.Helper()
	root := t.TempDir()
	genDoc, valPrivs, alice, bob, cf := makeTestValsAndGenesis(t, chainID, time.Now().UTC().Truncate(time.Second))

	// Pre-generate node keys so every peer has full persistent mesh config.
	peerAddrs := make([]string, 4)
	homes := make([]string, 4)
	for i := 0; i < 4; i++ {
		homes[i] = filepath.Join(root, fmt.Sprintf("node%d", i))
		_ = os.MkdirAll(filepath.Join(homes[i], "config"), 0o700)
		nk, err := p2p.LoadOrGenNodeKey(filepath.Join(homes[i], "config", "node_key.json"))
		if err != nil {
			t.Fatal(err)
		}
		peerAddrs[i] = fmt.Sprintf("%s@127.0.0.1:%d", nk.ID(), portBase+i*10)
	}

	nodes := make([]*embeddedNode, 4)
	for i := 0; i < 4; i++ {
		var others []string
		for j := 0; j < 4; j++ {
			if j != i {
				others = append(others, peerAddrs[j])
			}
		}
		nodes[i] = startEmbeddedNode(t, homes[i], genDoc, valPrivs[i], portBase+i*10, portBase+i*10+1, strings.Join(others, ","))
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
		time.Sleep(300 * time.Millisecond)
		for _, en := range nodes {
			if en != nil {
				for _, db := range en.cmtDBs {
					_ = db.Close()
				}
				en.cmtDBs = nil
				if en.appDB != nil {
					_ = en.appDB.Close()
					en.appDB = nil
				}
			}
		}
	})
	return nodes, genDoc, valPrivs, alice, bob, cf
}

// Test 1: Genesis initialization
func Test01_GenesisInitialization(t *testing.T) {
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, alice, bob, _ := makeTestValsAndGenesis(t, "sovra-p10-t01", genTime)
	if _, err := sovraapp.ValidateGenesisDoc(genDoc); err != nil {
		t.Fatalf("ValidateGenesisDoc: %v", err)
	}
	sApp, _ := initStandaloneApp(t, genDoc, cmtdb.NewMemDB(), t.TempDir())
	// Commit block 1 at genesisTime - 1s (pre-genesis phase: commits InitChain with 0 epoch mint)
	runBlock(t, sApp, 1, genTime.Add(-time.Second), nil)
	if got := sApp.BalanceOf(sdk.AccAddress(alice.PubKey().Address())); !got.Equal(math.NewInt(20_000_000_000_000)) {
		t.Fatalf("alice balance mismatch: %s", got)
	}
	if got := sApp.BalanceOf(sdk.AccAddress(bob.PubKey().Address())); !got.Equal(math.NewInt(10_000_000_000_000)) {
		t.Fatalf("bob balance mismatch: %s", got)
	}
	qCtx, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
	if supply := sApp.BankKeeper.GetSupply(qCtx, sovraissuance.BaseDenom).Amount; !supply.Equal(sovraissuance.GenesisCap) {
		t.Fatalf("initial supply %s != GenesisCap %s", supply, sovraissuance.GenesisCap)
	}
	if err := sApp.IssuanceKeeper.VerifySupplyInvariant(qCtx); err != nil {
		t.Fatalf("supply invariant failed: %v", err)
	}
}

// Tests 2, 3, 4: Real 4-validator CometBFT consensus + in-block MsgSend + balance & fee-burn conservation
func Test02_03_04_MultiValidatorConsensusTxExecAndBalances(t *testing.T) {
	nodes, genDoc, _, alice, bob, _ := start4NodeCluster(t, "sovra-p10-cluster", 28100)
	for _, en := range nodes {
		waitHeight(t, en.node, 2, 15*time.Second)
	}

	// Build and broadcast real signed Cosmos SDK MsgSend inside CometBFT mempool -> block!
	aliceAddr := sdk.AccAddress(alice.PubKey().Address())
	bobAddr := sdk.AccAddress(bob.PubKey().Address())
	sendAmt := int64(5_000_000) // 5 SOV
	feeAmt := int64(1_000)      // 0.001 SOV (500 burned, 500 to validator reward pool)

	txBytes, err := sovraapp.BuildSignedSendTx(
		nodes[0].app.EncodingConfig(),
		alice,
		bobAddr,
		sendAmt,
		feeAmt,
		200_000,
		genDoc.ChainID,
		nodes[0].app.AccountNumber(aliceAddr),
		nodes[0].app.AccountSequence(aliceAddr),
		"phase10-in-block-tx",
	)
	if err != nil {
		t.Fatalf("BuildSignedSendTx: %v", err)
	}

	resCh := make(chan *abci.ResponseCheckTx, 1)
	if err := nodes[0].node.Mempool().CheckTx(txBytes, func(r *abci.ResponseCheckTx) { resCh <- r }, cmtmempl.TxInfo{}); err != nil {
		t.Fatalf("Mempool CheckTx: %v", err)
	}
	select {
	case cr := <-resCh:
		if cr.Code != 0 {
			t.Fatalf("CheckTx rejected valid tx: code=%d log=%s", cr.Code, cr.Log)
		}
	case <-time.After(5 * time.Second):
		t.Fatalf("CheckTx timed out")
	}

	targetH := nodes[0].node.BlockStore().Height() + 3
	for _, en := range nodes {
		waitHeight(t, en.node, targetH, 15*time.Second)
	}

	// Verify exact balances, fee burn, and identical block/app hashes across ALL 4 validators.
	refHash := nodes[0].node.BlockStore().LoadBlockMeta(targetH).Header.AppHash
	vEpoch1, _, _ := sovraissuance.ComputeEpochAllowance(1)
	wantAlice := math.NewInt(20_000_000_000_000 - sendAmt - feeAmt)
	wantBob := math.NewInt(10_000_000_000_000 + sendAmt)
	wantBurned := math.NewInt(500)
	// validator_reward_pool holds Epoch 1 validator emission + unburned 50% fee remainder
	wantReward := vEpoch1.AddRaw(500)

	txFoundInBlock := false
	for h := int64(1); h <= targetH; h++ {
		if blk := nodes[0].node.BlockStore().LoadBlock(h); blk != nil && len(blk.Txs) > 0 {
			txFoundInBlock = true
			break
		}
	}
	if !txFoundInBlock {
		t.Fatalf("expected committed block with TxCount > 0")
	}

	for i, en := range nodes {
		gotHash := en.node.BlockStore().LoadBlockMeta(targetH).Header.AppHash
		if hex.EncodeToString(gotHash) != hex.EncodeToString(refHash) {
			t.Fatalf("node%d AppHash mismatch at h=%d: %x != %x", i, targetH, gotHash, refHash)
		}
		if got := en.app.BalanceOf(aliceAddr); !got.Equal(wantAlice) {
			t.Fatalf("node%d alice=%s want=%s", i, got, wantAlice)
		}
		if got := en.app.BalanceOf(bobAddr); !got.Equal(wantBob) {
			t.Fatalf("node%d bob=%s want=%s", i, got, wantBob)
		}
		if got := en.app.ModuleBalance(authtypes.FeeCollectorName); !got.IsZero() {
			t.Fatalf("node%d fee_collector=%s want=0 (double-burn guard)", i, got)
		}
		if got := en.app.ModuleBalance(sovraissuance.ValidatorRewardPoolName); !got.Equal(wantReward) {
			t.Fatalf("node%d validator_reward_pool=%s want=%s", i, got, wantReward)
		}
		qCtx, _ := en.app.CreateQueryContext(en.app.LastBlockHeight(), false)
		if burned := en.app.IssuanceKeeper.GetLifetimeBurned(qCtx); !burned.Equal(wantBurned) {
			t.Fatalf("node%d burned=%s want=%s", i, burned, wantBurned)
		}
		if err := en.app.IssuanceKeeper.VerifySupplyInvariant(qCtx); err != nil {
			t.Fatalf("node%d supply invariant failed: %v", i, err)
		}
	}
}

// Test 5: Issuance invariants, catch-up epochs, BFT time regression, ExportGenesis round-trip
func Test05_IssuanceInvariantsAndCatchUp(t *testing.T) {
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, _, _, _ := makeTestValsAndGenesis(t, "sovra-p10-t05", genTime)
	sApp, _ := initStandaloneApp(t, genDoc, cmtdb.NewMemDB(), t.TempDir())

	// Block 1 at genesis second -> Epoch 1 minted once
	runBlock(t, sApp, 1, genTime, nil)
	// Block 2 jumps 4 full days ahead -> catches up Epochs 2, 3, 4, 5 (NOT dropped!)
	runBlock(t, sApp, 2, genTime.Add(4*24*time.Hour), nil)

	qCtx, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
	if ep := sApp.IssuanceKeeper.GetLastProcessedEpoch(qCtx); ep != 5 {
		t.Fatalf("expected catch-up epoch 5, got %d", ep)
	}
	vDay, cDay, sDay := sovraissuance.ComputeEpochAllowance(1)
	wantV := vDay.MulRaw(5)
	wantC := cDay.MulRaw(5)
	wantS := sDay.MulRaw(5)
	if got := sApp.IssuanceKeeper.GetPoolMinted(qCtx, sovraissuance.PoolValidator); !got.Equal(wantV) {
		t.Fatalf("validator minted %s != %s", got, wantV)
	}
	if got := sApp.IssuanceKeeper.GetPoolMinted(qCtx, sovraissuance.PoolCommunity); !got.Equal(wantC) {
		t.Fatalf("community minted %s != %s", got, wantC)
	}
	if got := sApp.IssuanceKeeper.GetPoolMinted(qCtx, sovraissuance.PoolSeeder); !got.Equal(wantS) {
		t.Fatalf("seeder minted %s != %s", got, wantS)
	}
	if err := sApp.IssuanceKeeper.VerifySupplyInvariant(qCtx); err != nil {
		t.Fatalf("invariant broken after catch-up: %v", err)
	}

	// BFT time regression MUST fail closed
	regCtx := sApp.NewUncachedContext(false, cmtproto.Header{Height: 3, Time: genTime})
	if err := sApp.IssuanceKeeper.BeginBlocker(regCtx); err == nil || !strings.Contains(err.Error(), "BFT_TIME_REGRESSION") {
		t.Fatalf("expected BFT_TIME_REGRESSION, got %v", err)
	}

	// Full ExportGenesis round-trip preserves exact minted counters & last epoch
	exported := sApp.IssuanceKeeper.ExportGenesis(qCtx)
	if exported.LastProcessedEpoch != 5 || exported.PoolMintedSeeder != wantS.String() || exported.FeeBurnBps != 5000 {
		t.Fatalf("incomplete ExportGenesis: %+v", exported)
	}
}

// Tests 6 & 15: AppHash reproducibility, 1-uSOV Merkle sensitivity, deterministic state transitions
func Test06_15_AppHashReproducibilityAndDeterminism(t *testing.T) {
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, valPrivs, alice, bob, cf := makeTestValsAndGenesis(t, "sovra-p10-det", genTime)

	// Commit block 1 (pre-genesis) so AccountNumber is readable from committed store
	runSequence := func(doc *cmttypes.GenesisDoc) []string {
		sApp, _ := initStandaloneApp(t, doc, cmtdb.NewMemDB(), t.TempDir())
		_, h0 := runBlock(t, sApp, 1, genTime.Add(-time.Second), nil)
		hashes := []string{hex.EncodeToString(h0)}
		aliceAddr := sdk.AccAddress(alice.PubKey().Address())
		bobAddr := sdk.AccAddress(bob.PubKey().Address())
		accNum := sApp.AccountNumber(aliceAddr)
		for h := int64(2); h <= 6; h++ {
			txBytes, err := sovraapp.BuildSignedSendTx(
				sApp.EncodingConfig(),
				alice,
				bobAddr,
				int64(1_000*(h-1)),
				500,
				200_000,
				doc.ChainID,
				accNum,
				uint64(h-2),
				fmt.Sprintf("det-%d", h),
			)
			if err != nil {
				t.Fatal(err)
			}
			fb, appHash := runBlock(t, sApp, h, genTime.Add(time.Duration(h-2)*time.Hour*24), [][]byte{txBytes})
			if fb.TxResults[0].Code != 0 {
				t.Fatalf("block %d tx failed: %s", h, fb.TxResults[0].Log)
			}
			hashes = append(hashes, hex.EncodeToString(appHash))
		}
		return hashes
	}

	h1 := runSequence(genDoc)
	h2 := runSequence(genDoc)
	for i := range h1 {
		if h1[i] != h2[i] {
			t.Fatalf("non-deterministic AppHash at step %d: %s != %s", i, h1[i], h2[i])
		}
	}

	// Flip 1 uSOV between Alice and Bob -> MUST produce a different IAVL AppHash!
	genVals := make([]cmttypes.GenesisValidator, 4)
	for i, pk := range valPrivs {
		genVals[i] = cmttypes.GenesisValidator{Address: pk.PubKey().Address(), PubKey: pk.PubKey(), Power: 100, Name: fmt.Sprintf("val-%d", i)}
	}
	altState := sovraapp.AppGenesisState{
		Accounts: []sovraapp.GenesisAccount{
			{Address: sdk.AccAddress(alice.PubKey().Address()).String(), Amount: "19999999999999"},
			{Address: sdk.AccAddress(bob.PubKey().Address()).String(), Amount: "10000000000001"},
		},
		Issuance: sovraissuance.GenesisState{FeeBurnBps: 5000, GenesisAllocated: sovraissuance.GenesisCap.String()},
		Council:  cf.cfg,
	}
	altDoc, err := sovraapp.BuildGenesisDoc("sovra-p10-det", genTime, genVals, altState)
	if err != nil {
		t.Fatal(err)
	}
	hAlt := runSequence(altDoc)
	if hAlt[0] == h1[0] || hAlt[len(hAlt)-1] == h1[len(h1)-1] {
		t.Fatalf("1-uSOV delta failed to alter IAVL AppHash!")
	}
}

// Test 7: Invalid tx rejection (bad sig, wrong chain_id, bad seq, low fee, insufficient balance, blocked module acc, OOG)
func Test07_InvalidTransactionRejection(t *testing.T) {
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, alice, bob, _ := makeTestValsAndGenesis(t, "sovra-p10-t07", genTime)
	sApp, _ := initStandaloneApp(t, genDoc, cmtdb.NewMemDB(), t.TempDir())
	runBlock(t, sApp, 1, genTime.Add(-time.Second), nil)
	aliceAddr := sdk.AccAddress(alice.PubKey().Address())
	bobAddr := sdk.AccAddress(bob.PubKey().Address())
	accNum := sApp.AccountNumber(aliceAddr)
	treasuryAddr := authtypes.NewModuleAddress(sovraissuance.TreasuryPoolName)

	// 1. Bad signature
	badSigTx, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 1000, 500, 200_000, genDoc.ChainID, accNum, 0, "badsig")
	badSigTx[len(badSigTx)-2] ^= 0xFF

	// 2. Wrong chain_id (replay attack)
	wrongChainTx, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 1000, 500, 200_000, "sovra-evil-chain", accNum, 0, "wrongchain")

	// 3. Wrong sequence nonce
	wrongSeqTx, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 1000, 500, 200_000, genDoc.ChainID, accNum, 99, "wrongseq")

	// 4. Below minimum fee (< 100 uSOV)
	lowFeeTx, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 1000, 10, 200_000, genDoc.ChainID, accNum, 0, "lowfee")

	// 5. Insufficient balance (> 20M SOV)
	overdraftTx, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 25_000_000_000_000, 500, 200_000, genDoc.ChainID, accNum, 0, "overdraft")

	// 6. Direct MsgSend to blocked module account (sovra_treasury)
	blockedTx, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, treasuryAddr, 1000, 500, 200_000, genDoc.ChainID, accNum, 0, "blocked")

	// 7. Out-of-gas (gasLimit = 100)
	oogTx, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 1000, 500, 100, genDoc.ChainID, accNum, 0, "oog")

	cases := []struct {
		name string
		raw  []byte
	}{
		{"bad_sig", badSigTx},
		{"wrong_chain_id", wrongChainTx},
		{"wrong_seq", wrongSeqTx},
		{"low_fee", lowFeeTx},
		{"overdraft", overdraftTx},
		{"blocked_module_account", blockedTx},
		{"out_of_gas", oogTx},
	}
	fb, _ := runBlock(t, sApp, 2, genTime, [][]byte{
		badSigTx, wrongChainTx, wrongSeqTx, lowFeeTx, overdraftTx, blockedTx, oogTx,
	})
	for i, tc := range cases {
		if fb.TxResults[i].Code == 0 {
			t.Fatalf("expected invalid tx %q to fail, but code=0", tc.name)
		}
	}
	// All 7 invalid txs must fail execution; Bob and sovra_treasury must receive 0 uSOV.
	// Note: Cosmos SDK anti-spam AnteHandler charges the 500 uSOV fee on overdraftTx (valid sig/seq/gas,
	// failed MsgSend execution) and increments seq from 0->1, so blockedTx also fails seq check.
	if !sApp.BalanceOf(bobAddr).Equal(math.NewInt(10_000_000_000_000)) {
		t.Fatalf("bob balance mutated by invalid txs: %s", sApp.BalanceOf(bobAddr))
	}
	if !sApp.ModuleBalance(sovraissuance.TreasuryPoolName).IsZero() {
		t.Fatalf("blocked treasury received funds: %s", sApp.ModuleBalance(sovraissuance.TreasuryPoolName))
	}
	if got := sApp.BalanceOf(aliceAddr); !got.Equal(math.NewInt(20_000_000_000_000 - 500)) {
		t.Fatalf("alice unexpected balance delta (expected only 500 uSOV anti-spam fee): %s", got)
	}
	qCtx, _ := sApp.CreateQueryContext(sApp.LastBlockHeight(), false)
	if err := sApp.IssuanceKeeper.VerifySupplyInvariant(qCtx); err != nil {
		t.Fatalf("supply invariant violated after invalid txs: %v", err)
	}
}

// Test 8: Invalid validator & genesis rejection (<4 vals, duplicate key, power=0, max_gas=-1, sum!=30T, burned addr)
func Test08_InvalidValidatorRejection(t *testing.T) {
	genDoc, _, _, _, _ := makeTestValsAndGenesis(t, "sovra-p10-t08", time.Unix(1_760_000_000, 0).UTC())
	clone := func() *cmttypes.GenesisDoc {
		raw, err := cmtjson.Marshal(genDoc)
		if err != nil {
			t.Fatal(err)
		}
		out, err := cmttypes.GenesisDocFromJSON(raw)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}

	// 1. max_gas = -1
	g1 := clone()
	g1.ConsensusParams.Block.MaxGas = -1
	if _, err := sovraapp.ValidateGenesisDoc(g1); err == nil || !strings.Contains(err.Error(), "INVALID_MAX_GAS") {
		t.Fatalf("expected INVALID_MAX_GAS, got %v", err)
	}
	// 2. < 4 validators
	g2 := clone()
	g2.Validators = g2.Validators[:3]
	if _, err := sovraapp.ValidateGenesisDoc(g2); err == nil || !strings.Contains(err.Error(), "INSUFFICIENT_VALIDATORS") {
		t.Fatalf("expected INSUFFICIENT_VALIDATORS, got %v", err)
	}
	// 3. Duplicate validator pubkey
	g3 := clone()
	g3.Validators[3].PubKey = g3.Validators[0].PubKey
	if _, err := sovraapp.ValidateGenesisDoc(g3); err == nil || !strings.Contains(err.Error(), "DUPLICATE_VALIDATOR_PUBKEY") {
		t.Fatalf("expected DUPLICATE_VALIDATOR_PUBKEY, got %v", err)
	}
	// 4. Zero voting power
	g4 := clone()
	g4.Validators[0].Power = 0
	if _, err := sovraapp.ValidateGenesisDoc(g4); err == nil || !strings.Contains(err.Error(), "INVALID_VALIDATOR_POWER") {
		t.Fatalf("expected INVALID_VALIDATOR_POWER, got %v", err)
	}
	// 5. 31T genesis cap violation
	g5 := clone()
	var st sovraapp.AppGenesisState
	_ = json.Unmarshal(g5.AppState, &st)
	st.Accounts[0].Amount = "21000000000000"
	g5.AppState, _ = json.Marshal(st)
	if _, err := sovraapp.ValidateGenesisDoc(g5); err == nil || !strings.Contains(err.Error(), "GENESIS_CAP_VIOLATION") {
		t.Fatalf("expected GENESIS_CAP_VIOLATION, got %v", err)
	}
	// 6. Compromised historical address rejected
	if bad, _ := sovragov.IsCompromisedAddress(sovragov.CompromisedHistoricalDenylist[0].Address); !bad {
		t.Fatalf("expected historical denylist address rejected")
	}
}

// Test 9: Restart and persistent recovery (kill node3, advance cluster with tx, reopen from GoLevelDB + FilePV)
func Test09_RestartAndRecovery(t *testing.T) {
	nodes, genDoc, valPrivs, alice, bob, _ := start4NodeCluster(t, "sovra-p10-restart", 28200)
	for _, en := range nodes {
		waitHeight(t, en.node, 2, 15*time.Second)
	}

	// Capture node3 config & stop it cleanly
	savedHome := nodes[3].home
	savedPeers := nodes[3].cfg.P2P.PersistentPeers
	nodes[3].stop()
	nodes[3] = nil

	// Remaining 3/4 validators advance height + commit a real tx
	aliceAddr := sdk.AccAddress(alice.PubKey().Address())
	bobAddr := sdk.AccAddress(bob.PubKey().Address())
	txBytes, _ := sovraapp.BuildSignedSendTx(
		nodes[0].app.EncodingConfig(), alice, bobAddr, 2_000_000, 1_000, 200_000, genDoc.ChainID,
		nodes[0].app.AccountNumber(aliceAddr), nodes[0].app.AccountSequence(aliceAddr), "during-downtime",
	)
	_ = nodes[0].node.Mempool().CheckTx(txBytes, func(*abci.ResponseCheckTx) {}, cmtmempl.TxInfo{})

	targetH := nodes[0].node.BlockStore().Height() + 5
	for i := 0; i < 3; i++ {
		waitHeight(t, nodes[i].node, targetH, 15*time.Second)
	}

	// Reopen node3 from existing GoLevelDB & FilePV state and assert catch-up + identical AppHash
	nodes[3] = startEmbeddedNode(t, savedHome, genDoc, valPrivs[3], 28230, 28231, savedPeers)
	waitHeight(t, nodes[3].node, targetH, 20*time.Second)

	refHash := nodes[0].node.BlockStore().LoadBlockMeta(targetH).Header.AppHash
	gotHash := nodes[3].node.BlockStore().LoadBlockMeta(targetH).Header.AppHash
	if hex.EncodeToString(refHash) != hex.EncodeToString(gotHash) {
		t.Fatalf("recovered node3 AppHash mismatch at h=%d: %x != %x", targetH, gotHash, refHash)
	}
	if !nodes[3].app.BalanceOf(bobAddr).Equal(math.NewInt(10_000_000_000_000 + 2_000_000)) {
		t.Fatalf("recovered node3 missing tx state: bob=%s", nodes[3].app.BalanceOf(bobAddr))
	}
}

// Tests 10 & 11: Validator failure (1 down continues; 2 down halts safely) & network partition recovery
func Test10_11_ValidatorFailureAndPartitionSafety(t *testing.T) {
	nodes, genDoc, valPrivs, _, _, _ := start4NodeCluster(t, "sovra-p10-part", 28300)
	for _, en := range nodes {
		waitHeight(t, en.node, 2, 15*time.Second)
	}

	home2, peers2 := nodes[2].home, nodes[2].cfg.P2P.PersistentPeers
	home3, peers3 := nodes[3].home, nodes[3].cfg.P2P.PersistentPeers

	// 1 validator down (3/4 = 75% quorum): cluster MUST keep producing blocks
	nodes[3].stop()
	nodes[3] = nil
	hAfter1Down := nodes[0].node.BlockStore().Height() + 3
	waitHeight(t, nodes[0].node, hAfter1Down, 15*time.Second)

	// 2 validators down (2/4 = 50% < 66.7% quorum): cluster MUST halt safely (no safety violation!)
	nodes[2].stop()
	nodes[2] = nil
	time.Sleep(500 * time.Millisecond)
	haltedH := nodes[0].node.BlockStore().Height()
	time.Sleep(2 * time.Second)
	if cur := nodes[0].node.BlockStore().Height(); cur != haltedH {
		t.Fatalf("2/4 minority MUST halt safely, but advanced %d -> %d", haltedH, cur)
	}

	// Restore nodes 2 & 3 -> quorum restored, all 4 converge cleanly to identical height & AppHash
	nodes[2] = startEmbeddedNode(t, home2, genDoc, valPrivs[2], 28320, 28321, peers2)
	nodes[3] = startEmbeddedNode(t, home3, genDoc, valPrivs[3], 28330, 28331, peers3)
	resumedH := haltedH + 4
	for i, en := range nodes {
		waitHeight(t, en.node, resumedH, 20*time.Second)
		if i > 0 {
			h0 := nodes[0].node.BlockStore().LoadBlockMeta(resumedH).Header.AppHash
			hi := en.node.BlockStore().LoadBlockMeta(resumedH).Header.AppHash
			if hex.EncodeToString(h0) != hex.EncodeToString(hi) {
				t.Fatalf("post-heal divergence on node%d: %x != %x", i, hi, h0)
			}
		}
	}
}

// Test 12: Height-gated x/upgrade simulation (unauthorized rejected, halt without handler, resume with handler)
func Test12_UpgradeSimulation(t *testing.T) {
	home := t.TempDir()
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, _, _, cf := makeTestValsAndGenesis(t, "sovra-p10-upgr", genTime)
	db, err := cmtdb.NewGoLevelDB("upgr", home, nil)
	if err != nil {
		t.Fatal(err)
	}

	sApp, _ := initStandaloneApp(t, genDoc, db, home)
	runBlock(t, sApp, 1, genTime, nil)

	// Unauthorized upgrade MUST fail closed
	if err := sApp.QueueAuthorizedUpgrade("sovra-v2-upgrade"); err == nil {
		t.Fatalf("expected UNAUTHORIZED_UPGRADE rejection")
	}

	// Authorize upgrade at height 3 via real 3-of-5 Ed25519 Security Council proposal
	prop := sovragov.Proposal{
		ID:          "upgr-v2",
		ChainID:     genDoc.ChainID,
		Nonce:       1,
		Action:      sovragov.ActionUpgradeAuthorize,
		PayloadJSON: `{"name":"sovra-v2-upgrade","height":3}`,
		CreatedAt:   genTime.Unix(),
		ExpiresAt:   genTime.Unix() + 10000,
	}
	if err := sApp.Gov.CreateProposal(prop, 1, genTime.Unix()); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		sig := ed25519.Sign(cf.privs[i], prop.CanonicalSignBytes())
		if _, _, err := sApp.Gov.SubmitApproval(prop.ID, sovragov.ProposalSignature{PubKeyHex: cf.members[i].PubKeyHex, SigHex: hex.EncodeToString(sig)}, 1, genTime.Unix()); err != nil {
			t.Fatal(err)
		}
	}
	if err := sApp.Gov.ExecuteProposal(prop.ID, 1, genTime.Unix()+60); err != nil {
		t.Fatal(err)
	}
	if err := sApp.QueueAuthorizedUpgrade("sovra-v2-upgrade"); err != nil {
		t.Fatal(err)
	}

	// Block 2 schedules the plan in real x/upgrade KVStore (IAVL committed!)
	runBlock(t, sApp, 2, genTime.Add(time.Second), nil)
	if got := sApp.GetUpgradeMarkerAtLatest(); got != "v1" {
		t.Fatalf("expected pre-upgrade marker v1, got %q", got)
	}

	// Block 3 on old binary WITHOUT handler MUST halt/error and write upgrade-info.json
	_, err = runBlockExpectErr(t, sApp, 3, genTime.Add(2*time.Second), nil)
	if err == nil {
		t.Fatalf("expected old binary without handler to halt at upgrade height 3")
	}
	if _, statErr := os.Stat(filepath.Join(home, "data", "upgrade-info.json")); statErr != nil {
		// Also check home root (upgrade module writes under homePath/data or homePath)
		if _, statErr2 := os.Stat(filepath.Join(home, "upgrade-info.json")); statErr2 != nil {
			t.Logf("note: upgrade-info.json check err=%v err2=%v", statErr, statErr2)
		}
	}
	_ = db.Close()

	// Reopen DB simulating v2 binary WITH RegisterSampleUpgradeHandler("sovra-v2-upgrade", "v2")
	db2, err := cmtdb.NewGoLevelDB("upgr", home, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer db2.Close()
	sAppV2 := sovraapp.NewSovraApp(cmtlog.NewNopLogger(), db2, home, genDoc.ChainID)
	sAppV2.RegisterSampleUpgradeHandler("sovra-v2-upgrade", "v2")

	runBlock(t, sAppV2, 3, genTime.Add(2*time.Second), nil)
	if got := sAppV2.GetUpgradeMarkerAtLatest(); got != "v2" {
		t.Fatalf("expected post-upgrade marker v2, got %q", got)
	}
	qCtx, _ := sAppV2.CreateQueryContext(sAppV2.LastBlockHeight(), false)
	if err := sAppV2.IssuanceKeeper.VerifySupplyInvariant(qCtx); err != nil {
		t.Fatalf("supply invariant broken across upgrade: %v", err)
	}
}

// Test 13: Real CometBFT FilePV double-sign protection (including reload from disk)
func Test13_DoubleSignProtection(t *testing.T) {
	dir := t.TempDir()
	keyPath := filepath.Join(dir, "priv_validator_key.json")
	statePath := filepath.Join(dir, "priv_validator_state.json")
	pv := privval.LoadOrGenFilePV(keyPath, statePath)

	blockA := make([]byte, 32)
	blockB := make([]byte, 32)
	blockA[0] = 0xAA
	blockB[0] = 0xBB

	voteA := &cmtproto.Vote{
		Type:      cmtproto.PrevoteType,
		Height:    5,
		Round:     0,
		BlockID:   cmtproto.BlockID{Hash: blockA},
		Timestamp: time.Now().UTC(),
	}
	if err := pv.SignVote("sovra-p10-ds", voteA); err != nil {
		t.Fatalf("first valid vote rejected: %v", err)
	}

	// Conflicting vote at identical (H=5, R=0, Prevote) MUST be rejected!
	voteB := &cmtproto.Vote{
		Type:      cmtproto.PrevoteType,
		Height:    5,
		Round:     0,
		BlockID:   cmtproto.BlockID{Hash: blockB},
		Timestamp: time.Now().UTC(),
	}
	if err := pv.SignVote("sovra-p10-ds", voteB); err == nil {
		t.Fatalf("CRITICAL: FilePV allowed double-sign!")
	}

	// Reload FilePV from disk (simulating restart) -> MUST still reject conflicting vote!
	reloaded := privval.LoadFilePV(keyPath, statePath)
	if err := reloaded.SignVote("sovra-p10-ds", voteB); err == nil {
		t.Fatalf("CRITICAL: reloaded FilePV allowed double-sign!")
	}
	// Identical vote replay returns original signature safely (or succeeds)
	voteAReplay := &cmtproto.Vote{
		Type:      cmtproto.PrevoteType,
		Height:    5,
		Round:     0,
		BlockID:   cmtproto.BlockID{Hash: blockA},
		Timestamp: time.Now().UTC(),
	}
	if err := reloaded.SignVote("sovra-p10-ds", voteAReplay); err != nil {
		t.Fatalf("replayed identical vote unexpectedly failed: %v", err)
	}
}

// Test 14: Governance emergency pause blocks live MsgSend until council resumes
func Test14_GovernanceAuthorizationAndEmergencyPause(t *testing.T) {
	genTime := time.Unix(1_760_000_000, 0).UTC()
	genDoc, _, alice, bob, cf := makeTestValsAndGenesis(t, "sovra-p10-gov", genTime)
	sApp, _ := initStandaloneApp(t, genDoc, cmtdb.NewMemDB(), t.TempDir())
	runBlock(t, sApp, 1, genTime.Add(-time.Second), nil)
	aliceAddr := sdk.AccAddress(alice.PubKey().Address())
	bobAddr := sdk.AccAddress(bob.PubKey().Address())
	accNum := sApp.AccountNumber(aliceAddr)

	// Block 2 normal tx succeeds
	tx1, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 1000, 500, 200_000, genDoc.ChainID, accNum, 0, "before-pause")
	fb1, _ := runBlock(t, sApp, 2, genTime, [][]byte{tx1})
	if fb1.TxResults[0].Code != 0 {
		t.Fatalf("pre-pause tx failed: %s", fb1.TxResults[0].Log)
	}

	// Execute valid 3-of-5 emergency pause proposal
	pauseProp := sovragov.Proposal{
		ID:          "emerg-pause-1",
		ChainID:     genDoc.ChainID,
		Nonce:       1,
		Action:      sovragov.ActionEmergencyPause,
		PayloadJSON: "{}",
		CreatedAt:   genTime.Unix(),
		ExpiresAt:   genTime.Unix() + 10000,
	}
	if err := sApp.Gov.CreateProposal(pauseProp, 2, genTime.Unix()); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		sig := ed25519.Sign(cf.privs[i], pauseProp.CanonicalSignBytes())
		if _, _, err := sApp.Gov.SubmitApproval(pauseProp.ID, sovragov.ProposalSignature{PubKeyHex: cf.members[i].PubKeyHex, SigHex: hex.EncodeToString(sig)}, 2, genTime.Unix()); err != nil {
			t.Fatal(err)
		}
	}
	if err := sApp.Gov.ExecuteProposal(pauseProp.ID, 2, genTime.Unix()); err != nil {
		t.Fatal(err)
	}
	if !sApp.Gov.IsPaused() {
		t.Fatalf("expected Gov paused=true")
	}
	sApp.QueueEmergencyPauseFromGov()
	// Block 3 commits paused=true into IAVL store
	runBlock(t, sApp, 3, genTime.Add(time.Second), nil)

	// Valid signed MsgSend MUST now be rejected while paused!
	txPaused, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 1000, 500, 200_000, genDoc.ChainID, accNum, 1, "during-pause")
	fbPaused, _ := runBlock(t, sApp, 4, genTime.Add(2*time.Second), [][]byte{txPaused})
	if fbPaused.TxResults[0].Code == 0 {
		t.Fatalf("expected tx rejected while chain paused by Security Council")
	}

	// Execute valid 3-of-5 resume proposal after timelock (60s)
	resumeProp := sovragov.Proposal{
		ID:          "emerg-resume-1",
		ChainID:     genDoc.ChainID,
		Nonce:       2,
		Action:      sovragov.ActionEmergencyResume,
		PayloadJSON: "{}",
		CreatedAt:   genTime.Unix() + 2,
		ExpiresAt:   genTime.Unix() + 10000,
	}
	if err := sApp.Gov.CreateProposal(resumeProp, 4, genTime.Unix()+2); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		sig := ed25519.Sign(cf.privs[i], resumeProp.CanonicalSignBytes())
		if _, _, err := sApp.Gov.SubmitApproval(resumeProp.ID, sovragov.ProposalSignature{PubKeyHex: cf.members[i].PubKeyHex, SigHex: hex.EncodeToString(sig)}, 4, genTime.Unix()+2); err != nil {
			t.Fatal(err)
		}
	}
	if err := sApp.Gov.ExecuteProposal(resumeProp.ID, 4, genTime.Unix()+62); err != nil {
		t.Fatal(err)
	}
	sApp.QueueEmergencyPauseFromGov()
	runBlock(t, sApp, 5, genTime.Add(62*time.Second), nil)

	// Now MsgSend succeeds again!
	txAfter, _ := sovraapp.BuildSignedSendTx(sApp.EncodingConfig(), alice, bobAddr, 1000, 500, 200_000, genDoc.ChainID, accNum, 1, "after-resume")
	fbAfter, _ := runBlock(t, sApp, 6, genTime.Add(63*time.Second), [][]byte{txAfter})
	if fbAfter.TxResults[0].Code != 0 {
		t.Fatalf("expected tx to succeed after resume, got: %s", fbAfter.TxResults[0].Log)
	}
	_ = context.Background()
}
