package privval_test

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"path/filepath"
	"testing"

	"github.com/sovra/chain/privval"
	"github.com/stretchr/testify/require"
)

func TestRemotePrivValidator_EndToEnd(t *testing.T) {
	// 1. Generate validator key
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	tmpDir := t.TempDir()
	stateFile := filepath.Join(tmpDir, "priv_validator_state.json")

	// 2. Setup Memory Enclave HSM and Daemon Server on dynamic loopback port
	hsm := privval.NewMemoryEnclaveHSM(priv)
	server := privval.NewSignerServer("127.0.0.1:0", hsm, stateFile)
	require.NoError(t, server.Start())
	defer server.Stop()

	serverAddr := server.Addr().String()

	// 3. Connect RemotePrivValidator client
	client, err := privval.NewRemotePrivValidator("tcp://" + serverAddr)
	require.NoError(t, err)
	defer client.Close()

	// 4. Verify public key
	clientPub, err := client.GetPubKey()
	require.NoError(t, err)
	require.Equal(t, pub, clientPub)
	require.Equal(t, hex.EncodeToString(pub), client.GetAddress())
	require.Equal(t, "Memory_Enclave_HSM", client.GetHSMType())

	chainID := "sovra-testnet-0"

	// 5. Sign Proposal at Height 1, Round 0
	proposal := &privval.Proposal{
		Height:          1,
		Round:           0,
		POLRound:        -1,
		BlockHash:       "0123456789abcdef",
		ProposerAddress: client.GetAddress(),
	}
	sig, err := client.SignProposal(chainID, proposal)
	require.NoError(t, err)
	require.NotEmpty(t, sig)
	require.Equal(t, hex.EncodeToString(sig), proposal.SignatureHex)

	canonicalProp := privval.FormatCanonicalProposalBytes(chainID, proposal)
	require.True(t, ed25519.Verify(pub, canonicalProp, sig), "proposal signature must verify against pubkey")

	// 6. Sign Prevote at Height 1, Round 0
	prevote := &privval.Vote{
		Type:             privval.StepPrevote,
		Height:           1,
		Round:            0,
		BlockHash:        "0123456789abcdef",
		ValidatorAddress: client.GetAddress(),
	}
	vSig, err := client.SignVote(chainID, prevote)
	require.NoError(t, err)
	require.NotEmpty(t, vSig)

	canonicalVote := privval.FormatCanonicalVoteBytes(chainID, prevote)
	require.True(t, ed25519.Verify(pub, canonicalVote, vSig), "vote signature must verify against pubkey")

	// 7. Double-Signing Protection: Attempt to sign a conflicting prevote at same height & round with DIFFERENT hash
	conflictingPrevote := &privval.Vote{
		Type:             privval.StepPrevote,
		Height:           1,
		Round:            0,
		BlockHash:        "ffffffffffffffff", // Conflicting Byzantine double-sign
		ValidatorAddress: client.GetAddress(),
	}
	_, err = client.SignVote(chainID, conflictingPrevote)
	require.Error(t, err, "signer daemon must reject double-signing attempt")
	require.Contains(t, err.Error(), "double-signing violation")

	// 8. Height Regression Protection: Attempt to sign at Height 0
	staleVote := &privval.Vote{
		Type:             privval.StepPrevote,
		Height:           0,
		Round:            0,
		BlockHash:        "0123456789abcdef",
		ValidatorAddress: client.GetAddress(),
	}
	_, err = client.SignVote(chainID, staleVote)
	require.Error(t, err, "signer daemon must reject height regression")
	require.Contains(t, err.Error(), "double-signing violation")

	// 9. Idempotent Re-sign: Signing the exact same prevote again must succeed
	dupSig, err := client.SignVote(chainID, prevote)
	require.NoError(t, err, "idempotent retry of identical vote must be permitted")
	require.Equal(t, vSig, dupSig)

	// 10. Advance to Precommit at Height 1, Round 0
	precommit := &privval.Vote{
		Type:             privval.StepPrecommit,
		Height:           1,
		Round:            0,
		BlockHash:        "0123456789abcdef",
		ValidatorAddress: client.GetAddress(),
	}
	pcSig, err := client.SignVote(chainID, precommit)
	require.NoError(t, err)
	require.NotEmpty(t, pcSig)

	// 11. Advance to Height 2, Round 0
	h2Proposal := &privval.Proposal{
		Height:          2,
		Round:           0,
		BlockHash:       "aabbccddeeff0011",
		ProposerAddress: client.GetAddress(),
	}
	h2Sig, err := client.SignProposal(chainID, h2Proposal)
	require.NoError(t, err)
	require.NotEmpty(t, h2Sig)
}

func TestCloudHSMBackend_SessionAndSigning(t *testing.T) {
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	cloudHSM := privval.NewCloudHSMBackend(
		"AWS_CloudHSM_v3",
		"cloudhsm.us-east-1.amazonaws.com",
		"cluster-sovra-prod-001",
		42,
		priv,
	)
	defer cloudHSM.Close()

	require.Contains(t, cloudHSM.GetHSMType(), "AWS_CloudHSM_v3")
	require.Contains(t, cloudHSM.GetHSMType(), "cluster-sovra-prod-001")

	pub, err := cloudHSM.GetPublicKey()
	require.NoError(t, err)
	require.Equal(t, priv.Public().(ed25519.PublicKey), pub)

	testData := []byte("SOVRA_CLOUD_HSM_TEST_PAYLOAD")
	sig, err := cloudHSM.Sign(testData)
	require.NoError(t, err)
	require.True(t, ed25519.Verify(pub, testData, sig))
}

func TestPKCS11HardwareBackend_LifecycleAndAuditLogging(t *testing.T) {
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	backend := privval.NewPKCS11DevelopmentBackend("YubiHSM2_PKCS11", priv)
	defer backend.Close()

	require.Contains(t, backend.GetHSMType(), "[DEVELOPMENT_SIMULATION_ONLY]")

	pub, err := backend.GetPublicKey()
	require.NoError(t, err)
	require.Equal(t, priv.Public().(ed25519.PublicKey), pub)

	// 1. Sign consensus vote
	chainID := "sovra-testnet-0"
	vote := &privval.Vote{
		Type:             privval.StepPrecommit,
		Height:           10,
		Round:            0,
		BlockHash:        "blockhash001",
		ValidatorAddress: "sovra1test",
	}

	sig, err := backend.SignConsensusVote(chainID, vote)
	require.NoError(t, err)
	require.NotEmpty(t, sig)

	// 2. Double-signing prevention veto at same height/round/step with different hash
	conflictingVote := &privval.Vote{
		Type:             privval.StepPrecommit,
		Height:           10,
		Round:            0,
		BlockHash:        "conflicting_hash_999",
		ValidatorAddress: "sovra1test",
	}

	_, err = backend.SignConsensusVote(chainID, conflictingVote)
	require.Error(t, err, "double signing at same height/round with different hash must be blocked by HSM backend")

	// 3. Verify audit logger recorded entries
	entries := backend.GetAuditLogger().GetEntries()
	require.GreaterOrEqual(t, len(entries), 2)
	require.Equal(t, "SUCCESS_MOCK", entries[0].Status)
	require.Equal(t, "REJECTED_DOUBLE_SIGN", entries[1].Status)
}

func TestRemotePrivValidator_AuthTokenEnforcement(t *testing.T) {
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	tmpDir := t.TempDir()
	hsm := privval.NewMemoryEnclaveHSM(priv)
	server := privval.NewSignerServer("127.0.0.1:0", hsm, filepath.Join(tmpDir, "priv_state.json"))
	server.SetAuthToken("super-secret-privval-token-32bytes!")
	require.NoError(t, server.Start())
	defer server.Stop()

	addr := "tcp://" + server.Addr().String()

	// Unauthenticated / wrong token must fail closed
	_, err = privval.NewRemotePrivValidator(addr, "wrong-token")
	require.Error(t, err)
	require.Contains(t, err.Error(), "unauthorized")

	// Valid token connects and verifies pubkey cleanly
	client, err := privval.NewRemotePrivValidator(addr, "super-secret-privval-token-32bytes!")
	require.NoError(t, err)
	defer client.Close()
	pub, err := client.GetPubKey()
	require.NoError(t, err)
	require.NotEmpty(t, pub)
}

func TestRemotePrivValidator_MutualTLS_And_StrictEnforcement(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	tmpDir := t.TempDir()
	hsm := privval.NewMemoryEnclaveHSM(priv)
	server := privval.NewSignerServer("tls://127.0.0.1:0", hsm, filepath.Join(tmpDir, "tls_state.json"))
	require.NoError(t, server.Start())
	defer server.Stop()

	// Dial via tls:// with InsecureSkipVerify test TLS config for ephemeral self-signed test cert
	serverAddr := "tls://" + server.Addr().String()
	clientTLS, err := privval.LoadClientTLSFromEnv("127.0.0.1")
	require.NoError(t, err)
	clientTLS.InsecureSkipVerify = true // Test-only for ephemeral self-signed cert
	client, err := privval.NewRemotePrivValidatorTLS(serverAddr, clientTLS)
	require.NoError(t, err)
	defer client.Close()

	gotPub, err := client.GetPubKey()
	require.NoError(t, err)
	require.Equal(t, pub, gotPub)

	// Verify strict TLS fails closed for non-loopback tcp:// transport
	t.Setenv("SOVRA_PRIVVAL_TLS_REQUIRED", "true")
	_, err = privval.NewRemotePrivValidator("tcp://10.0.0.50:26658")
	require.Error(t, err)
	require.Contains(t, err.Error(), "TLS is required")
}

func TestPKCS11HardwareBackend_FailClosedAndRemoteKMSDispatch(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	// 1. Unbound PKCS#11 library path without compiled CGo libpkcs11 or TMKMS remote socket must fail closed
	_, err = privval.NewPKCS11HardwareBackend(privval.PKCS11Config{
		LibraryPath: "/opt/cloudhsm/lib/libcloudhsm_pkcs11.so",
		SlotID:      1,
		KeyLabel:    "val-ed25519",
	}, pub, "AWS_CloudHSM")
	require.Error(t, err)
	require.Contains(t, err.Error(), "hardware driver unavailable")

	// 2. Wire real TLS SignerServer acting as external TMKMS / CloudHSM daemon
	tmpDir := t.TempDir()
	hsm := privval.NewMemoryEnclaveHSM(priv)
	server := privval.NewSignerServer("tls://127.0.0.1:0", hsm, filepath.Join(tmpDir, "tmkms_state.json"))
	authToken := "tmkms-hardware-channel-secret-64bytes"
	server.SetAuthToken(authToken)
	require.NoError(t, server.Start())
	defer server.Stop()

	clientTLS, err := privval.LoadClientTLSFromEnv("127.0.0.1")
	require.NoError(t, err)
	clientTLS.InsecureSkipVerify = true // ephemeral self-signed test cert

	backend, err := privval.NewPKCS11HardwareBackend(privval.PKCS11Config{
		KeyLabel:        "prod-validator-ed25519",
		RequireFIPS:     true,
		RemoteKMSAddr:   "tls://" + server.Addr().String(),
		RemoteAuthToken: authToken,
		RemoteTLSConfig: clientTLS,
		ChainID:         "sovra-mainnet-1",
	}, pub, "YubiHSM2_TMKMS")
	require.NoError(t, err)
	defer backend.Close()

	require.Contains(t, backend.GetHSMType(), "[HARDWARE_TMKMS]")

	// Sign consensus vote -> verified against Ed25519 public key + logged
	vote := &privval.Vote{
		Type:             privval.StepPrecommit,
		Height:           42,
		Round:            1,
		BlockHash:        "block_abc_042",
		ValidatorAddress: "sovra1hwval",
	}
	sig, err := backend.SignConsensusVote("sovra-mainnet-1", vote)
	require.NoError(t, err)
	canonical := privval.FormatCanonicalVoteBytes("sovra-mainnet-1", vote)
	require.True(t, ed25519.Verify(pub, canonical, sig))

	// Double-sign at same height/round/step must be vetoed before reaching wire
	_, err = backend.SignConsensusVote("sovra-mainnet-1", &privval.Vote{
		Type:             privval.StepPrecommit,
		Height:           42,
		Round:            1,
		BlockHash:        "equivocating_block_xyz",
		ValidatorAddress: "sovra1hwval",
	})
	require.Error(t, err)
	require.Contains(t, err.Error(), "double-signing veto")

	entries := backend.GetAuditLogger().GetEntries()
	require.GreaterOrEqual(t, len(entries), 2)
	require.Equal(t, "SUCCESS_HARDWARE_TMKMS", entries[0].Status)
	require.Equal(t, "REJECTED_DOUBLE_SIGN", entries[1].Status)
	require.NoError(t, backend.Close())

	// 3. Reconstruct fresh backend pointed at persisted StateFilePath and verify equivocation veto survives restart
	hwStateFile := filepath.Join(tmpDir, "hw_privval_state.json")
	backendPersist1, err := privval.NewPKCS11HardwareBackend(privval.PKCS11Config{
		KeyLabel:        "prod-validator-ed25519",
		RemoteKMSAddr:   "tls://" + server.Addr().String(),
		RemoteAuthToken: authToken,
		RemoteTLSConfig: clientTLS,
		ChainID:         "sovra-mainnet-1",
		StateFilePath:   hwStateFile,
	}, pub, "YubiHSM2_TMKMS")
	require.NoError(t, err)
	_, err = backendPersist1.SignConsensusVote("sovra-mainnet-1", &privval.Vote{
		Type:      privval.StepPrecommit,
		Height:    99,
		Round:     0,
		BlockHash: "canonical_block_99",
	})
	require.NoError(t, err)
	require.NoError(t, backendPersist1.Close())

	backendPersist2, err := privval.NewPKCS11HardwareBackend(privval.PKCS11Config{
		KeyLabel:        "prod-validator-ed25519",
		RemoteKMSAddr:   "tls://" + server.Addr().String(),
		RemoteAuthToken: authToken,
		RemoteTLSConfig: clientTLS,
		ChainID:         "sovra-mainnet-1",
		StateFilePath:   hwStateFile,
	}, pub, "YubiHSM2_TMKMS")
	require.NoError(t, err)
	defer backendPersist2.Close()
	_, err = backendPersist2.SignConsensusVote("sovra-mainnet-1", &privval.Vote{
		Type:      privval.StepPrecommit,
		Height:    99,
		Round:     0,
		BlockHash: "conflicting_fork_99",
	})
	require.Error(t, err)
	require.Contains(t, err.Error(), "double-signing veto")
}
