package app

import (
	"sync"

	coreaddress "cosmossdk.io/core/address"
	txsigning "cosmossdk.io/x/tx/signing"
	evidencetypes "cosmossdk.io/x/evidence/types"
	upgradetypes "cosmossdk.io/x/upgrade/types"
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/codec"
	"github.com/cosmos/cosmos-sdk/codec/address"
	codectypes "github.com/cosmos/cosmos-sdk/codec/types"
	"github.com/cosmos/cosmos-sdk/std"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/tx/signing"
	authtx "github.com/cosmos/cosmos-sdk/x/auth/tx"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	distrtypes "github.com/cosmos/cosmos-sdk/x/distribution/types"
	govv1 "github.com/cosmos/cosmos-sdk/x/gov/types/v1"
	govv1beta1 "github.com/cosmos/cosmos-sdk/x/gov/types/v1beta1"
	slashingtypes "github.com/cosmos/cosmos-sdk/x/slashing/types"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"
	"github.com/cosmos/gogoproto/proto"
)

const (
	Bech32PrefixAccAddr  = "sovra"
	Bech32PrefixAccPub   = "sovrapub"
	Bech32PrefixValAddr  = "sovravaloper"
	Bech32PrefixValPub   = "sovravaloperpub"
	Bech32PrefixConsAddr = "sovravalcons"
	Bech32PrefixConsPub  = "sovravalconspub"
)

var sdkConfigOnce sync.Once

// ConfigureSDKPrefixes configures global Bech32 prefixes once per process.
func ConfigureSDKPrefixes() {
	sdkConfigOnce.Do(func() {
		cfg := sdk.GetConfig()
		cfg.SetBech32PrefixForAccount(Bech32PrefixAccAddr, Bech32PrefixAccPub)
		cfg.SetBech32PrefixForValidator(Bech32PrefixValAddr, Bech32PrefixValPub)
		cfg.SetBech32PrefixForConsensusNode(Bech32PrefixConsAddr, Bech32PrefixConsPub)
		cfg.Seal()
	})
}

// EncodingConfig bundles the Cosmos SDK codec, interface registry, tx config, and address codecs.
type EncodingConfig struct {
	InterfaceRegistry codectypes.InterfaceRegistry
	Codec             codec.Codec
	Amino             *codec.LegacyAmino
	TxConfig          client.TxConfig
	AddressCodec      coreaddress.Codec
	ValidatorCodec    coreaddress.Codec
	ConsensusCodec    coreaddress.Codec
}

// MakeEncodingConfig creates a deterministic Protobuf + Amino encoding configuration for Sovra.
func MakeEncodingConfig() EncodingConfig {
	ConfigureSDKPrefixes()

	addrCodec := address.NewBech32Codec(Bech32PrefixAccAddr)
	valCodec := address.NewBech32Codec(Bech32PrefixValAddr)
	consCodec := address.NewBech32Codec(Bech32PrefixConsAddr)
	amino := codec.NewLegacyAmino()
	interfaceRegistry, err := codectypes.NewInterfaceRegistryWithOptions(codectypes.InterfaceRegistryOptions{
		ProtoFiles: proto.HybridResolver,
		SigningOptions: txsigning.Options{
			AddressCodec:          addrCodec,
			ValidatorAddressCodec: valCodec,
		},
	})
	if err != nil {
		panic(err)
	}
	std.RegisterLegacyAminoCodec(amino)
	std.RegisterInterfaces(interfaceRegistry)
	authtypes.RegisterLegacyAminoCodec(amino)
	authtypes.RegisterInterfaces(interfaceRegistry)
	banktypes.RegisterLegacyAminoCodec(amino)
	banktypes.RegisterInterfaces(interfaceRegistry)
	stakingtypes.RegisterLegacyAminoCodec(amino)
	stakingtypes.RegisterInterfaces(interfaceRegistry)
	slashingtypes.RegisterLegacyAminoCodec(amino)
	slashingtypes.RegisterInterfaces(interfaceRegistry)
	distrtypes.RegisterLegacyAminoCodec(amino)
	distrtypes.RegisterInterfaces(interfaceRegistry)
	govv1.RegisterLegacyAminoCodec(amino)
	govv1.RegisterInterfaces(interfaceRegistry)
	govv1beta1.RegisterLegacyAminoCodec(amino)
	govv1beta1.RegisterInterfaces(interfaceRegistry)
	evidencetypes.RegisterLegacyAminoCodec(amino)
	evidencetypes.RegisterInterfaces(interfaceRegistry)
	upgradetypes.RegisterLegacyAminoCodec(amino)
	upgradetypes.RegisterInterfaces(interfaceRegistry)

	cdc := codec.NewProtoCodec(interfaceRegistry)
	txCfg, err := authtx.NewTxConfigWithOptions(cdc, authtx.ConfigOptions{
		EnabledSignModes: []signing.SignMode{
			signing.SignMode_SIGN_MODE_DIRECT,
		},
		SigningOptions: &txsigning.Options{
			AddressCodec:          addrCodec,
			ValidatorAddressCodec: valCodec,
		},
	})
	if err != nil {
		panic(err)
	}

	return EncodingConfig{
		InterfaceRegistry: interfaceRegistry,
		Codec:             cdc,
		Amino:             amino,
		TxConfig:          txCfg,
		AddressCodec:      addrCodec,
		ValidatorCodec:    valCodec,
		ConsensusCodec:    consCodec,
	}
}
