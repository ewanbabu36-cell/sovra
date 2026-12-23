package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	cmtlog "cosmossdk.io/log"
	cmtcfg "github.com/cometbft/cometbft/config"
	"github.com/cometbft/cometbft/libs/log"
	cmtnode "github.com/cometbft/cometbft/node"
	"github.com/cometbft/cometbft/p2p"
	"github.com/cometbft/cometbft/privval"
	"github.com/cometbft/cometbft/proxy"
	cmttypes "github.com/cometbft/cometbft/types"
	cmtdb "github.com/cosmos/cosmos-db"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	"github.com/cosmos/cosmos-sdk/server"
	sdk "github.com/cosmos/cosmos-sdk/types"

	sovraapp "github.com/sovra/sovra-cosmos/app"
	"github.com/sovra/sovra-cosmos/x/sovragov"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	switch os.Args[1] {
	case "init-testnet":
		if err := cmdInitTestnet(os.Args[2:]); err != nil {
			fmt.Fprintf(os.Stderr, "init-testnet error: %v\n", err)
			os.Exit(1)
		}
	case "start":
		if err := cmdStart(os.Args[2:]); err != nil {
			fmt.Fprintf(os.Stderr, "start error: %v\n", err)
			os.Exit(1)
		}
	case "status":
		if err := cmdStatus(os.Args[2:]); err != nil {
			fmt.Fprintf(os.Stderr, "status error: %v\n", err)
			os.Exit(1)
		}
	case "backup":
		if err := cmdBackup(os.Args[2:]); err != nil {
			fmt.Fprintf(os.Stderr, "backup error: %v\n", err)
			os.Exit(1)
		}
	case "verify-backup":
		if err := cmdVerifyBackup(os.Args[2:]); err != nil {
			fmt.Fprintf(os.Stderr, "verify-backup error: %v\n", err)
			os.Exit(1)
		}
	case "version":
		fmt.Println("sovra-cosmosd 0.2.0-phase11-cosmos (cometbft v0.38.27 + cosmos-sdk v0.53.9 + staking/slashing/distr/evidence)")
	default:
		usage()
		os.Exit(2)
	}
}

func usage() {
	fmt.Println("Usage: sovra-cosmosd <init-testnet|start|status|backup|verify-backup|version> [flags]")
}

func cmdInitTestnet(args []string) error {
	fs := flag.NewFlagSet("init-testnet", flag.ContinueOnError)
	dir := fs.String("dir", "", "Target directory for generated validator homes")
	numVals := fs.Int("validators", 4, "Number of validator nodes (>= 4)")
	chainID := fs.String("chain-id", "sovra-proto-1", "Chain ID")
	baseP2P := fs.Int("base-p2p", 27656, "Base P2P port (stride 10 per node)")
	baseRPC := fs.Int("base-rpc", 27657, "Base RPC port (stride 10 per node)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *dir == "" {
		return fmt.Errorf("--dir is required")
	}
	if *numVals < sovraapp.MinValidators {
		return fmt.Errorf("--validators must be >= %d", sovraapp.MinValidators)
	}
	sovraapp.ConfigureSDKPrefixes()

	type valBundle struct {
		home    string
		nodeID  string
		p2pPort int
		rpcPort int
		cfg     *cmtcfg.Config
		genVal  cmttypes.GenesisValidator
	}
	bundles := make([]valBundle, 0, *numVals)
	genVals := make([]cmttypes.GenesisValidator, 0, *numVals)
	peers := make([]string, 0, *numVals)

	for i := 0; i < *numVals; i++ {
		home := filepath.Join(*dir, fmt.Sprintf("node%d", i))
		cfg := cmtcfg.DefaultConfig()
		cfg.SetRoot(home)
		cfg.Moniker = fmt.Sprintf("sovra-proto-val-%d", i)
		for _, sub := range []string{"config", "data"} {
			if err := os.MkdirAll(filepath.Join(home, sub), 0o700); err != nil {
				return err
			}
		}

		pv := privval.LoadOrGenFilePV(cfg.PrivValidatorKeyFile(), cfg.PrivValidatorStateFile())
		pub, err := pv.GetPubKey()
		if err != nil {
			return err
		}
		nk, err := p2p.LoadOrGenNodeKey(cfg.NodeKeyFile())
		if err != nil {
			return err
		}

		p2pPort := *baseP2P + i*10
		rpcPort := *baseRPC + i*10
		sovraapp.ApplyProductionConfigHardening(cfg, p2pPort, rpcPort)
		cfg.P2P.AllowDuplicateIP = true
		cfg.P2P.AddrBookStrict = false
		cfg.Consensus.TimeoutPropose = 500 * time.Millisecond
		cfg.Consensus.TimeoutPrevote = 300 * time.Millisecond
		cfg.Consensus.TimeoutPrecommit = 300 * time.Millisecond
		cfg.Consensus.TimeoutCommit = 500 * time.Millisecond

		gv := cmttypes.GenesisValidator{
			Address: pub.Address(),
			PubKey:  pub,
			Power:   100,
			Name:    cfg.Moniker,
		}
		genVals = append(genVals, gv)
		peers = append(peers, fmt.Sprintf("%s@127.0.0.1:%d", nk.ID(), p2pPort))
		bundles = append(bundles, valBundle{
			home:    home,
			nodeID:  string(nk.ID()),
			p2pPort: p2pPort,
			rpcPort: rpcPort,
			cfg:     cfg,
			genVal:  gv,
		})
	}

	// Generate 5 fresh ephemeral test council Ed25519 keys (public keys only go into genesis!).
	members := make([]sovragov.CouncilMember, 5)
	for i := 0; i < 5; i++ {
		pub, _, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return err
		}
		members[i] = sovragov.CouncilMember{
			Seat:      i + 1,
			DID:       fmt.Sprintf("did:sovra:proto-council-%d", i+1),
			PubKeyHex: hex.EncodeToString(pub),
			Label:     fmt.Sprintf("proto-seat-%d", i+1),
		}
	}

	// Generate 4 dedicated validator operator accounts (1,000 SOV self-bond each) + 2 user accounts
	// totaling exact GenesisCap (30,000,000,000,000 uSOV) so totalBonded > 0 immediately from Block 1.
	const selfBondUsov int64 = 1_000_000_000 // 1,000 SOV per validator -> power 1,000 each
	genAccounts := make([]sovraapp.GenesisAccount, 0, len(bundles)+2)
	stakingVals := make([]sovraapp.GenesisValidatorStake, 0, len(bundles))
	totalBondedGen := int64(0)
	for i, b := range bundles {
		opKey := secp256k1.GenPrivKey()
		opAddr := sdk.AccAddress(opKey.PubKey().Address()).String()
		genAccounts = append(genAccounts, sovraapp.GenesisAccount{
			Address: opAddr,
			Amount:  fmt.Sprintf("%d", selfBondUsov),
		})
		stakingVals = append(stakingVals, sovraapp.GenesisValidatorStake{
			Moniker:          fmt.Sprintf("sovra-proto-val-%d", i),
			DelegatorAddress: opAddr,
			ConsensusPubKey:  hex.EncodeToString(b.genVal.PubKey.Bytes()),
			SelfBondUsov:     fmt.Sprintf("%d", selfBondUsov),
			CommissionRate:   "0.10",
		})
		b.genVal.Power = selfBondUsov / 1_000_000 // aligned with Cosmos SDK DefaultPowerReduction
		genVals[i].Power = b.genVal.Power
		totalBondedGen += selfBondUsov
	}
	userA := secp256k1.GenPrivKey()
	userB := secp256k1.GenPrivKey()
	addrA := sdk.AccAddress(userA.PubKey().Address()).String()
	addrB := sdk.AccAddress(userB.PubKey().Address()).String()
	remGenesis := int64(30_000_000_000_000) - totalBondedGen
	userAAmt := remGenesis - 10_000_000_000_000
	genAccounts = append(genAccounts,
		sovraapp.GenesisAccount{Address: addrA, Amount: fmt.Sprintf("%d", userAAmt)},
		sovraapp.GenesisAccount{Address: addrB, Amount: "10000000000000"},
	)
	appState := sovraapp.AppGenesisState{
		Accounts:          genAccounts,
		StakingValidators: stakingVals,
		Issuance: sovraissuance.GenesisState{
			FeeBurnBps:         sovraissuance.DefaultFeeBurnBps,
			GenesisAllocated:   sovraissuance.GenesisCap.String(),
			TreasuryAllocation: "0",
		},
		Council: sovragov.CouncilConfig{
			ChainID:              *chainID,
			RequiredApprovals:    3,
			TimelockDelaySeconds: 3600,
			SunsetHeight:         5_000_000,
			Members:              members,
		},
	}

	genDoc, err := sovraapp.BuildGenesisDoc(*chainID, time.Now().UTC(), genVals, appState)
	if err != nil {
		return err
	}

	for i, b := range bundles {
		if err := genDoc.SaveAs(b.cfg.GenesisFile()); err != nil {
			return err
		}
		var otherPeers []string
		for j, p := range peers {
			if j != i {
				otherPeers = append(otherPeers, p)
			}
		}
		b.cfg.P2P.PersistentPeers = strings.Join(otherPeers, ",")
		cmtcfg.WriteConfigFile(filepath.Join(b.home, "config", "config.toml"), b.cfg)
	}

	fmt.Printf("Initialized %d validator homes under %s (chain_id=%s, genesis_cap=%s uSOV)\n",
		*numVals, *dir, *chainID, sovraissuance.GenesisCap.String())
	for i, b := range bundles {
		fmt.Printf("  node%d: id=%s p2p=127.0.0.1:%d rpc=http://127.0.0.1:%d\n", i, b.nodeID, b.p2pPort, b.rpcPort)
	}
	return nil
}

func cmdStart(args []string) error {
	fs := flag.NewFlagSet("start", flag.ContinueOnError)
	home := fs.String("home", "", "Validator home directory")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *home == "" {
		return fmt.Errorf("--home is required")
	}

	cfg := cmtcfg.DefaultConfig()
	cfg.SetRoot(*home)
	if err := cfg.ValidateBasic(); err != nil {
		// Load config.toml via viper or custom parser; simplest: use CometBFT config loader helper
		_ = err
	}
	loadedCfg, err := loadCometConfig(*home)
	if err != nil {
		return err
	}

	genDoc, err := cmttypes.GenesisDocFromFile(loadedCfg.GenesisFile())
	if err != nil {
		return fmt.Errorf("load genesis: %w", err)
	}
	if _, err := sovraapp.ValidateGenesisDoc(genDoc); err != nil {
		return fmt.Errorf("genesis validation failed: %w", err)
	}

	appDB, err := cmtdb.NewGoLevelDB("application", filepath.Join(*home, "data"), nil)
	if err != nil {
		return fmt.Errorf("open application db: %w", err)
	}
	defer appDB.Close()

	sdkLogger := cmtlog.NewLogger(os.Stdout, cmtlog.LevelOption(0))
	sApp := sovraapp.NewSovraApp(sdkLogger, appDB, *home, genDoc.ChainID)
	abciApp := server.NewCometABCIWrapper(sApp)

	pv := privval.LoadFilePV(loadedCfg.PrivValidatorKeyFile(), loadedCfg.PrivValidatorStateFile())
	nk, err := p2p.LoadNodeKey(loadedCfg.NodeKeyFile())
	if err != nil {
		return err
	}

	cmtLogger := log.NewTMLogger(log.NewSyncWriter(os.Stdout))
	cmtLogger = log.NewFilter(cmtLogger, log.AllowError())
	node, err := cmtnode.NewNode(
		loadedCfg,
		pv,
		nk,
		proxy.NewLocalClientCreator(abciApp),
		cmtnode.DefaultGenesisDocProviderFunc(loadedCfg),
		cmtcfg.DefaultDBProvider,
		cmtnode.DefaultMetricsProvider(loadedCfg.Instrumentation),
		cmtLogger,
	)
	if err != nil {
		return fmt.Errorf("create cometbft node: %w", err)
	}
	if err := node.Start(); err != nil {
		return fmt.Errorf("start cometbft node: %w", err)
	}
	fmt.Printf("Started sovra-cosmosd moniker=%s chain_id=%s rpc=%s\n", loadedCfg.Moniker, genDoc.ChainID, loadedCfg.RPC.ListenAddress)

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	if err := node.Stop(); err != nil {
		return err
	}
	node.Wait()
	return nil
}

func loadCometConfig(home string) (*cmtcfg.Config, error) {
	cfg := cmtcfg.DefaultConfig()
	cfg.SetRoot(home)
	raw, err := os.ReadFile(filepath.Join(home, "config", "config.toml"))
	if err != nil {
		return nil, err
	}
	// Minimal deterministic parser for fields written by init-testnet (no extra viper dep needed).
	section := ""
	for _, line := range strings.Split(string(raw), "\n") {
		t := strings.TrimSpace(line)
		if t == "" || strings.HasPrefix(t, "#") {
			continue
		}
		if strings.HasPrefix(t, "[") && strings.HasSuffix(t, "]") {
			section = strings.Trim(t, "[]")
			continue
		}
		parts := strings.SplitN(t, "=", 2)
		if len(parts) != 2 {
			continue
		}
		k := strings.TrimSpace(parts[0])
		v := strings.Trim(strings.TrimSpace(parts[1]), `"`)
		switch section + "." + k {
		case ".moniker":
			cfg.Moniker = v
		case "rpc.laddr":
			cfg.RPC.ListenAddress = v
		case "p2p.laddr":
			cfg.P2P.ListenAddress = v
		case "p2p.persistent_peers":
			cfg.P2P.PersistentPeers = v
		case "p2p.allow_duplicate_ip":
			cfg.P2P.AllowDuplicateIP = (v == "true")
		case "p2p.addr_book_strict":
			cfg.P2P.AddrBookStrict = (v == "true")
		case "consensus.timeout_propose":
			if d, e := time.ParseDuration(v); e == nil {
				cfg.Consensus.TimeoutPropose = d
			}
		case "consensus.timeout_prevote":
			if d, e := time.ParseDuration(v); e == nil {
				cfg.Consensus.TimeoutPrevote = d
			}
		case "consensus.timeout_precommit":
			if d, e := time.ParseDuration(v); e == nil {
				cfg.Consensus.TimeoutPrecommit = d
			}
		case "consensus.timeout_commit":
			if d, e := time.ParseDuration(v); e == nil {
				cfg.Consensus.TimeoutCommit = d
			}
		}
	}
	return cfg, nil
}

func cmdBackup(args []string) error {
	fs := flag.NewFlagSet("backup", flag.ContinueOnError)
	home := fs.String("home", "", "Validator home directory")
	out := fs.String("out", "", "Destination backup directory")
	chainID := fs.String("chain-id", "", "Chain ID metadata")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *home == "" || *out == "" {
		return fmt.Errorf("--home and --out are required")
	}
	m, err := sovraapp.CreateSafeBackup(*home, *out, *chainID)
	if err != nil {
		return err
	}
	fmt.Printf("Backup complete: files=%d excluded=%v out=%s\n", len(m.FilesSHA256), m.ExcludedKeys, *out)
	return nil
}

func cmdVerifyBackup(args []string) error {
	fs := flag.NewFlagSet("verify-backup", flag.ContinueOnError)
	dir := fs.String("dir", "", "Backup directory containing backup-manifest.json")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *dir == "" {
		return fmt.Errorf("--dir is required")
	}
	m, err := sovraapp.VerifySafeBackup(*dir)
	if err != nil {
		return err
	}
	fmt.Printf("Backup VERIFIED: chain_id=%s files=%d created=%s\n", m.ChainID, len(m.FilesSHA256), m.CreatedAtUTC)
	return nil
}

func cmdStatus(args []string) error {
	fs := flag.NewFlagSet("status", flag.ContinueOnError)
	rpcURL := fs.String("rpc", "http://127.0.0.1:27657", "CometBFT RPC URL")
	if err := fs.Parse(args); err != nil {
		return err
	}
	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Get(strings.TrimRight(*rpcURL, "/") + "/status")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}
	var pretty map[string]any
	if json.Unmarshal(body, &pretty) == nil {
		out, _ := json.MarshalIndent(pretty, "", "  ")
		fmt.Println(string(out))
		return nil
	}
	fmt.Println(string(body))
	return nil
}
