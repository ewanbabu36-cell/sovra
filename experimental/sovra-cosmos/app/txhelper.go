package app

import (
	"context"
	"fmt"

	"cosmossdk.io/math"
	cryptotypes "github.com/cosmos/cosmos-sdk/crypto/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/tx/signing"
	authsigning "github.com/cosmos/cosmos-sdk/x/auth/signing"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

// BuildSignedTx signs one or more Cosmos SDK messages with chain_id-bound SIGN_MODE_DIRECT.
func BuildSignedTx(
	encCfg EncodingConfig,
	priv cryptotypes.PrivKey,
	msgs []sdk.Msg,
	feeUsov int64,
	gasLimit uint64,
	chainID string,
	accNum uint64,
	seq uint64,
	memo string,
) ([]byte, error) {
	fromAddr := sdk.AccAddress(priv.PubKey().Address())
	txBuilder := encCfg.TxConfig.NewTxBuilder()
	if err := txBuilder.SetMsgs(msgs...); err != nil {
		return nil, err
	}
	txBuilder.SetGasLimit(gasLimit)
	txBuilder.SetFeeAmount(sdk.NewCoins(sdk.NewCoin(sovraissuance.BaseDenom, math.NewInt(feeUsov))))
	txBuilder.SetMemo(memo)

	sigV2 := signing.SignatureV2{
		PubKey: priv.PubKey(),
		Data: &signing.SingleSignatureData{
			SignMode:  signing.SignMode_SIGN_MODE_DIRECT,
			Signature: nil,
		},
		Sequence: seq,
	}
	if err := txBuilder.SetSignatures(sigV2); err != nil {
		return nil, err
	}

	signerData := authsigning.SignerData{
		ChainID:       chainID,
		AccountNumber: accNum,
		Sequence:      seq,
		PubKey:        priv.PubKey(),
		Address:       fromAddr.String(),
	}
	signBytes, err := authsigning.GetSignBytesAdapter(
		context.Background(),
		encCfg.TxConfig.SignModeHandler(),
		signing.SignMode_SIGN_MODE_DIRECT,
		signerData,
		txBuilder.GetTx(),
	)
	if err != nil {
		return nil, fmt.Errorf("GetSignBytesAdapter: %w", err)
	}
	sigBytes, err := priv.Sign(signBytes)
	if err != nil {
		return nil, fmt.Errorf("priv.Sign: %w", err)
	}
	sigV2.Data = &signing.SingleSignatureData{
		SignMode:  signing.SignMode_SIGN_MODE_DIRECT,
		Signature: sigBytes,
	}
	if err := txBuilder.SetSignatures(sigV2); err != nil {
		return nil, err
	}
	return encCfg.TxConfig.TxEncoder()(txBuilder.GetTx())
}

// BuildSignedSendTx constructs a canonical chain_id-bound SIGN_MODE_DIRECT banktypes.MsgSend tx.
func BuildSignedSendTx(
	encCfg EncodingConfig,
	priv cryptotypes.PrivKey,
	toAddr sdk.AccAddress,
	amountUsov int64,
	feeUsov int64,
	gasLimit uint64,
	chainID string,
	accNum uint64,
	seq uint64,
	memo string,
) ([]byte, error) {
	fromAddr := sdk.AccAddress(priv.PubKey().Address())
	msg := banktypes.NewMsgSend(
		fromAddr,
		toAddr,
		sdk.NewCoins(sdk.NewCoin(sovraissuance.BaseDenom, math.NewInt(amountUsov))),
	)
	return BuildSignedTx(encCfg, priv, []sdk.Msg{msg}, feeUsov, gasLimit, chainID, accNum, seq, memo)
}
