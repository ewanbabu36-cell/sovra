package sovragov_test

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"strings"
	"testing"

	"github.com/sovra/sovra-cosmos/x/sovragov"
)

type testSigner struct {
	member sovragov.CouncilMember
	priv   ed25519.PrivateKey
}

func newTestCouncil(t *testing.T, sunsetHeight, sunsetTS, timelock int64) (*sovragov.Engine, []testSigner) {
	t.Helper()
	signers := make([]testSigner, 5)
	members := make([]sovragov.CouncilMember, 5)
	for i := 0; i < 5; i++ {
		pub, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatalf("ed25519.GenerateKey: %v", err)
		}
		m := sovragov.CouncilMember{
			Seat:      i + 1,
			DID:       fmt.Sprintf("did:sovra:test-council-%d", i+1),
			PubKeyHex: hex.EncodeToString(pub),
			Label:     fmt.Sprintf("test-seat-%d", i+1),
		}
		signers[i] = testSigner{member: m, priv: priv}
		members[i] = m
	}
	eng, err := sovragov.NewEngine(sovragov.CouncilConfig{
		ChainID:              "sovra-proto-test-1",
		RequiredApprovals:    3,
		TimelockDelaySeconds: timelock,
		SunsetHeight:         sunsetHeight,
		SunsetTimestamp:      sunsetTS,
		Members:              members,
	})
	if err != nil {
		t.Fatalf("NewEngine: %v", err)
	}
	return eng, signers
}

func signProposal(s testSigner, p sovragov.Proposal) sovragov.ProposalSignature {
	sig := ed25519.Sign(s.priv, p.CanonicalSignBytes())
	return sovragov.ProposalSignature{
		PubKeyHex: s.member.PubKeyHex,
		SigHex:    hex.EncodeToString(sig),
	}
}

func TestCouncilQuorumTimelockAndUpgradeAuth(t *testing.T) {
	eng, signers := newTestCouncil(t, 1000, 2_000_000, 3600)
	prop := sovragov.Proposal{
		ID:            "prop-upgr-1",
		ChainID:       "sovra-proto-test-1",
		Nonce:         1,
		Action:        sovragov.ActionUpgradeAuthorize,
		PayloadJSON:   `{"name":"sovra-v2-upgrade","height":50}`,
		CreatedAt:     1000,
		CreatedHeight: 10,
		ExpiresAt:     10000,
	}
	if err := eng.CreateProposal(prop, 10, 1000); err != nil {
		t.Fatalf("CreateProposal: %v", err)
	}

	// Execute unsigned must fail
	if err := eng.ExecuteProposal(prop.ID, 10, 5000); err == nil {
		t.Fatalf("expected error executing unsigned proposal")
	}
	// Two valid approvals (< 3) must not meet quorum
	if ready, cnt, err := eng.SubmitApproval(prop.ID, signProposal(signers[0], prop), 10, 1000); err != nil || ready || cnt != 1 {
		t.Fatalf("approval 1 unexpected: ready=%v cnt=%d err=%v", ready, cnt, err)
	}
	// Duplicate signer rejected
	if _, _, err := eng.SubmitApproval(prop.ID, signProposal(signers[0], prop), 10, 1000); err == nil {
		t.Fatalf("expected duplicate signature rejection")
	}
	if ready, cnt, err := eng.SubmitApproval(prop.ID, signProposal(signers[1], prop), 10, 1000); err != nil || ready || cnt != 2 {
		t.Fatalf("approval 2 unexpected: ready=%v cnt=%d err=%v", ready, cnt, err)
	}
	if err := eng.ExecuteProposal(prop.ID, 10, 5000); err == nil {
		t.Fatalf("expected quorum error with 2/3 approvals")
	}

	// Third approval unlocks timelock at blockTime + 3600
	if ready, cnt, err := eng.SubmitApproval(prop.ID, signProposal(signers[2], prop), 10, 1000); err != nil || !ready || cnt != 3 {
		t.Fatalf("approval 3 unexpected: ready=%v cnt=%d err=%v", ready, cnt, err)
	}
	// Before timelock must fail
	if err := eng.ExecuteProposal(prop.ID, 11, 4599); err == nil || !strings.Contains(err.Error(), "TIMELOCK_ACTIVE") {
		t.Fatalf("expected TIMELOCK_ACTIVE, got %v", err)
	}
	// At timelock succeeds
	if err := eng.ExecuteProposal(prop.ID, 11, 4600); err != nil {
		t.Fatalf("ExecuteProposal at timelock: %v", err)
	}
	if h, ok := eng.AuthorizedUpgradeHeight("sovra-v2-upgrade"); !ok || h != 50 {
		t.Fatalf("expected authorized upgrade height 50, got ok=%v h=%d", ok, h)
	}

	// Replay nonce rejected
	replay := prop
	replay.ID = "prop-upgr-replay"
	if err := eng.CreateProposal(replay, 12, 4601); err == nil {
		t.Fatalf("expected replay nonce rejection")
	}
}

func TestCouncilRejectsForgedWrongChainAndRevokedKeys(t *testing.T) {
	eng, signers := newTestCouncil(t, 1000, 2_000_000, 60)

	// Wrong chain ID rejected
	badChain := sovragov.Proposal{
		ID:          "prop-bad-chain",
		ChainID:     "sovra-other-chain",
		Nonce:       9,
		Action:      sovragov.ActionEmergencyPause,
		PayloadJSON: "{}",
		CreatedAt:   1000,
		ExpiresAt:   5000,
	}
	if err := eng.CreateProposal(badChain, 1, 1000); err == nil {
		t.Fatalf("expected chain_id mismatch error")
	}

	// Outsider forged signature rejected
	outsiderPub, outsiderPriv, _ := ed25519.GenerateKey(rand.Reader)
	pause := sovragov.Proposal{
		ID:          "prop-pause",
		ChainID:     "sovra-proto-test-1",
		Nonce:       2,
		Action:      sovragov.ActionEmergencyPause,
		PayloadJSON: "{}",
		CreatedAt:   1000,
		ExpiresAt:   5000,
	}
	if err := eng.CreateProposal(pause, 1, 1000); err != nil {
		t.Fatalf("CreateProposal pause: %v", err)
	}
	badSig := ed25519.Sign(outsiderPriv, pause.CanonicalSignBytes())
	if _, _, err := eng.SubmitApproval(pause.ID, sovragov.ProposalSignature{
		PubKeyHex: hex.EncodeToString(outsiderPub),
		SigHex:    hex.EncodeToString(badSig),
	}, 1, 1000); err == nil {
		t.Fatalf("expected unauthorized signer rejection")
	}

	// Tampered signature from valid member rejected
	tampered := signProposal(signers[0], pause)
	tb, _ := hex.DecodeString(tampered.SigHex)
	tb[0] ^= 0xFF
	tampered.SigHex = hex.EncodeToString(tb)
	if _, _, err := eng.SubmitApproval(pause.ID, tampered, 1, 1000); err == nil {
		t.Fatalf("expected invalid signature rejection")
	}

	// Emergency pause executes IMMEDIATELY (bypasses timelock) once quorum valid
	for i := 0; i < 3; i++ {
		if _, _, err := eng.SubmitApproval(pause.ID, signProposal(signers[i], pause), 1, 1000); err != nil {
			t.Fatalf("pause approval %d: %v", i, err)
		}
	}
	if err := eng.ExecuteProposal(pause.ID, 1, 1000); err != nil {
		t.Fatalf("emergency pause should bypass timelock: %v", err)
	}
	if !eng.IsPaused() {
		t.Fatalf("expected engine paused=true")
	}

	// Revoke seat 0 and prove seat 0 can no longer approve
	revoke := sovragov.Proposal{
		ID:          "prop-revoke",
		ChainID:     "sovra-proto-test-1",
		Nonce:       3,
		Action:      sovragov.ActionKeyRevoke,
		PayloadJSON: fmt.Sprintf(`{"pub_key":"%s"}`, signers[0].member.PubKeyHex),
		CreatedAt:   1000,
		ExpiresAt:   5000,
	}
	if err := eng.CreateProposal(revoke, 2, 1001); err != nil {
		t.Fatalf("CreateProposal revoke: %v", err)
	}
	for i := 1; i <= 3; i++ {
		if _, _, err := eng.SubmitApproval(revoke.ID, signProposal(signers[i], revoke), 2, 1001); err != nil {
			t.Fatalf("revoke approval %d: %v", i, err)
		}
	}
	if err := eng.ExecuteProposal(revoke.ID, 2, 1061); err != nil {
		t.Fatalf("ExecuteProposal revoke: %v", err)
	}
	if !eng.IsMemberRevoked(signers[0].member.PubKeyHex) {
		t.Fatalf("expected seat 0 revoked")
	}

	after := sovragov.Proposal{
		ID:          "prop-after-revoke",
		ChainID:     "sovra-proto-test-1",
		Nonce:       4,
		Action:      sovragov.ActionEmergencyResume,
		PayloadJSON: "{}",
		CreatedAt:   1062,
		ExpiresAt:   5000,
	}
	if err := eng.CreateProposal(after, 3, 1062); err != nil {
		t.Fatalf("CreateProposal after: %v", err)
	}
	if _, _, err := eng.SubmitApproval(after.ID, signProposal(signers[0], after), 3, 1062); err == nil || !strings.Contains(err.Error(), "REVOKED_SIGNER") {
		t.Fatalf("expected REVOKED_SIGNER, got %v", err)
	}

	// Sunset height and timestamp enforcement
	if _, _, err := eng.SubmitApproval(after.ID, signProposal(signers[1], after), 1000, 1062); err == nil || !strings.Contains(err.Error(), "SUNSETTED") {
		t.Fatalf("expected height sunset rejection, got %v", err)
	}
	if _, _, err := eng.SubmitApproval(after.ID, signProposal(signers[1], after), 10, 2_000_000); err == nil || !strings.Contains(err.Error(), "SUNSETTED") {
		t.Fatalf("expected timestamp sunset rejection, got %v", err)
	}
}

func TestCouncilDenylistAndDuplicatePubKeyGuards(t *testing.T) {
	// Verify all 5 burned public-key metadata entries exist and reject legacy addresses
	if len(sovragov.CompromisedHistoricalDenylist) != 5 {
		t.Fatalf("expected 5 historical denylist entries, got %d", len(sovragov.CompromisedHistoricalDenylist))
	}
	for _, entry := range sovragov.CompromisedHistoricalDenylist {
		if bad, _ := sovragov.IsCompromisedAddress(entry.Address); !bad {
			t.Fatalf("expected compromised address %s rejected", entry.Address)
		}
	}

	// Duplicate pubkey across different DIDs rejected at engine construction
	pub, _, _ := ed25519.GenerateKey(rand.Reader)
	pubHex := hex.EncodeToString(pub)
	p2, _, _ := ed25519.GenerateKey(rand.Reader)
	_, err := sovragov.NewEngine(sovragov.CouncilConfig{
		ChainID:           "sovra-proto-test-1",
		RequiredApprovals: 2,
		Members: []sovragov.CouncilMember{
			{Seat: 1, DID: "did:sovra:a", PubKeyHex: pubHex},
			{Seat: 2, DID: "did:sovra:b", PubKeyHex: pubHex},
			{Seat: 3, DID: "did:sovra:c", PubKeyHex: hex.EncodeToString(p2)},
		},
	})
	if err == nil || !strings.Contains(err.Error(), "duplicate council public key") {
		t.Fatalf("expected duplicate pubkey rejection, got %v", err)
	}

	// Clean raw multisig check
	eng, signers := newTestCouncil(t, 1000, 2_000_000, 0)
	digest := []byte("sovra-upgrade-manifest-sha256-test")
	sigs := []sovragov.ProposalSignature{
		{PubKeyHex: signers[0].member.PubKeyHex, SigHex: hex.EncodeToString(ed25519.Sign(signers[0].priv, digest))},
		{PubKeyHex: signers[1].member.PubKeyHex, SigHex: hex.EncodeToString(ed25519.Sign(signers[1].priv, digest))},
		{PubKeyHex: signers[2].member.PubKeyHex, SigHex: hex.EncodeToString(ed25519.Sign(signers[2].priv, digest))},
	}
	if err := eng.VerifyRawMultisig(digest, sigs, 1, 1000); err != nil {
		t.Fatalf("VerifyRawMultisig valid 3/5: %v", err)
	}
	if err := eng.VerifyRawMultisig(digest, sigs[:2], 1, 1000); err == nil {
		t.Fatalf("VerifyRawMultisig 2/5 should fail")
	}
}
