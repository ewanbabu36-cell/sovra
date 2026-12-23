// Test-only helper binary for signing real Cosmos SDK SIGN_MODE_DIRECT protobuf transactions
// against ephemeral local E2E clusters. NEVER touches validator keys or bypasses AnteHandler.
package main

import (
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"cosmossdk.io/math"
	cmttypes "github.com/cometbft/cometbft/types"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"

	sovraapp "github.com/sovra/sovra-cosmos/app"
)

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: sovra-txtest <patch-e2e-genesis|sign-send|encode-bal-req|decode-bal-resp> [flags]")
		os.Exit(2)
	}
	sovraapp.ConfigureSDKPrefixes()
	switch os.Args[1] {
	case "patch-e2e-genesis":
		must(cmdPatchGenesis(os.Args[2:]))
	case "sign-send":
		must(cmdSignSend(os.Args[2:]))
	case "encode-bal-req":
		must(cmdEncodeBalReq(os.Args[2:]))
	case "decode-bal-resp":
		must(cmdDecodeBalResp(os.Args[2:]))
	default:
		fmt.Fprintf(os.Stderr, "unknown subcommand: %s\n", os.Args[1])
		os.Exit(2)
	}
}

func must(err error) {
	if err != nil {
		fmt.Fprintf(os.Stderr, "sovra-txtest error: %v\n", err)
		os.Exit(1)
	}
}

func cmdPatchGenesis(args []string) error {
	fs := flag.NewFlagSet("patch-e2e-genesis", flag.ContinueOnError)
	dir := fs.String("dir", "", "Ephemeral init-testnet directory containing node0..nodeN")
	nodes := fs.Int("nodes", 4, "Number of validator nodes")
	fundUsov := fs.Int64("fund-usov", 1_000_000_000, "uSOV shifted from last user genesis account to fresh E2E sender")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *dir == "" || *fundUsov <= 0 {
		return fmt.Errorf("--dir and positive --fund-usov required")
	}

	genPath := filepath.Join(*dir, "node0", "config", "genesis.json")
	genDoc, err := cmttypes.GenesisDocFromFile(genPath)
	if err != nil {
		return err
	}
	var appState sovraapp.AppGenesisState
	if err := json.Unmarshal(genDoc.AppState, &appState); err != nil {
		return err
	}
	if len(appState.Accounts) == 0 {
		return fmt.Errorf("genesis has no accounts")
	}

	lastIdx := len(appState.Accounts) - 1
	lastBal, ok := math.NewIntFromString(appState.Accounts[lastIdx].Amount)
	shift := math.NewInt(*fundUsov)
	if !ok || lastBal.LTE(shift) {
		return fmt.Errorf("last genesis account insufficient for E2E funding split")
	}
	appState.Accounts[lastIdx].Amount = lastBal.Sub(shift).String()

	senderPriv := secp256k1.GenPrivKey()
	recipientPriv := secp256k1.GenPrivKey()
	senderAddr := sdk.AccAddress(senderPriv.PubKey().Address()).String()
	recipientAddr := sdk.AccAddress(recipientPriv.PubKey().Address()).String()
	senderAccNum := uint64(len(appState.Accounts))
	appState.Accounts = append(appState.Accounts, sovraapp.GenesisAccount{
		Address: senderAddr,
		Amount:  shift.String(),
	})

	rawAppState, err := json.MarshalIndent(appState, "", "  ")
	if err != nil {
		return err
	}
	genDoc.AppState = rawAppState
	if _, err := sovraapp.ValidateGenesisDoc(genDoc); err != nil {
		return err
	}

	for i := 0; i < *nodes; i++ {
		dst := filepath.Join(*dir, fmt.Sprintf("node%d", i), "config", "genesis.json")
		if err := genDoc.SaveAs(dst); err != nil {
			return err
		}
	}

	out, _ := json.Marshal(map[string]any{
		"chain_id":       genDoc.ChainID,
		"sender_addr":    senderAddr,
		"recipient_addr": recipientAddr,
		"sender_priv":    hex.EncodeToString(senderPriv.Key),
		"sender_acc_num": senderAccNum,
		"funded_usov":    shift.String(),
	})
	fmt.Println(string(out))
	return nil
}

func cmdSignSend(args []string) error {
	fs := flag.NewFlagSet("sign-send", flag.ContinueOnError)
	privHex := fs.String("priv-hex", "", "Hex-encoded secp256k1 test private key")
	toStr := fs.String("to", "", "Recipient sovra1... address")
	amount := fs.Int64("amount", 0, "Amount in uSOV")
	fee := fs.Int64("fee", 500, "Fee in uSOV")
	gas := fs.Uint64("gas", 200_000, "Gas limit")
	chainID := fs.String("chain-id", "", "Chain ID")
	accNum := fs.Uint64("acc-num", 0, "Account number")
	seq := fs.Uint64("seq", 0, "Sequence (nonce)")
	memo := fs.String("memo", "sovra-e2e-signed-tx", "Tx memo")
	if err := fs.Parse(args); err != nil {
		return err
	}
	keyBytes, err := hex.DecodeString(*privHex)
	if err != nil || len(keyBytes) != 32 {
		return fmt.Errorf("invalid --priv-hex")
	}
	toAddr, err := sdk.AccAddressFromBech32(*toStr)
	if err != nil {
		return err
	}
	priv := &secp256k1.PrivKey{Key: keyBytes}
	encCfg := sovraapp.MakeEncodingConfig()
	txBytes, err := sovraapp.BuildSignedSendTx(encCfg, priv, toAddr, *amount, *fee, *gas, *chainID, *accNum, *seq, *memo)
	if err != nil {
		return err
	}
	fmt.Println(hex.EncodeToString(txBytes))
	return nil
}

func cmdEncodeBalReq(args []string) error {
	fs := flag.NewFlagSet("encode-bal-req", flag.ContinueOnError)
	addr := fs.String("addr", "", "Account sovra1... address")
	denom := fs.String("denom", "usov", "Coin denom")
	if err := fs.Parse(args); err != nil {
		return err
	}
	req := &banktypes.QueryBalanceRequest{Address: *addr, Denom: *denom}
	bz, err := req.Marshal()
	if err != nil {
		return err
	}
	fmt.Println(hex.EncodeToString(bz))
	return nil
}

func cmdDecodeBalResp(args []string) error {
	fs := flag.NewFlagSet("decode-bal-resp", flag.ContinueOnError)
	valB64 := fs.String("b64", "", "Base64 value from ABCI /cosmos.bank.v1beta1.Query/Balance")
	if err := fs.Parse(args); err != nil {
		return err
	}
	raw, err := base64.StdEncoding.DecodeString(*valB64)
	if err != nil {
		return err
	}
	var resp banktypes.QueryBalanceResponse
	if err := resp.Unmarshal(raw); err != nil {
		return err
	}
	if resp.Balance == nil {
		fmt.Println("0")
		return nil
	}
	fmt.Println(resp.Balance.Amount.String())
	return nil
}
