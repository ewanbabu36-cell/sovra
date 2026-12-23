package sovragov_test

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/sovra/sovra-cosmos/x/sovragov"
)

func TestCouncilSnapshotRestorePreservesRevocationsAndNonces(t *testing.T) {
	eng, signers := newTestCouncil(t, 1000, 2_000_000, 60)

	// Revoke seat 0 and execute an upgrade authorization
	revoke := sovragov.Proposal{
		ID:          "snap-revoke-0",
		ChainID:     "sovra-proto-test-1",
		Nonce:       42,
		Action:      sovragov.ActionKeyRevoke,
		PayloadJSON: `{"pub_key":"` + signers[0].member.PubKeyHex + `"}`,
		CreatedAt:   1000,
		ExpiresAt:   5000,
	}
	if err := eng.CreateProposal(revoke, 1, 1000); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 3; i++ {
		if _, _, err := eng.SubmitApproval(revoke.ID, signProposal(signers[i], revoke), 1, 1000); err != nil {
			t.Fatal(err)
		}
	}
	if err := eng.ExecuteProposal(revoke.ID, 1, 1060); err != nil {
		t.Fatal(err)
	}

	snap1 := eng.Snapshot()
	raw1, err := json.Marshal(snap1)
	if err != nil {
		t.Fatal(err)
	}
	snap2 := eng.Snapshot()
	raw2, err := json.Marshal(snap2)
	if string(raw1) != string(raw2) {
		t.Fatalf("council snapshot JSON is not deterministic!")
	}

	var decoded sovragov.EngineSnapshot
	if err := json.Unmarshal(raw1, &decoded); err != nil {
		t.Fatal(err)
	}
	restored, err := sovragov.RestoreEngine(decoded)
	if err != nil {
		t.Fatalf("RestoreEngine: %v", err)
	}
	if !restored.IsMemberRevoked(signers[0].member.PubKeyHex) {
		t.Fatalf("revoked member lost across restore!")
	}

	// Nonce replay MUST remain blocked after restore
	replay := revoke
	replay.ID = "snap-replay-42"
	if err := restored.CreateProposal(replay, 2, 1061); err == nil || !strings.Contains(err.Error(), "replay nonce") {
		t.Fatalf("expected replay nonce rejection after restore, got %v", err)
	}

	// Revoked seat MUST remain rejected after restore
	next := sovragov.Proposal{
		ID:          "snap-pause-1",
		ChainID:     "sovra-proto-test-1",
		Nonce:       43,
		Action:      sovragov.ActionEmergencyPause,
		PayloadJSON: "{}",
		CreatedAt:   1061,
		ExpiresAt:   5000,
	}
	if err := restored.CreateProposal(next, 2, 1061); err != nil {
		t.Fatal(err)
	}
	if _, _, err := restored.SubmitApproval(next.ID, signProposal(signers[0], next), 2, 1061); err == nil || !strings.Contains(err.Error(), "REVOKED_SIGNER") {
		t.Fatalf("expected REVOKED_SIGNER after restore, got %v", err)
	}
}

func FuzzGovVerifyAndDenylist(f *testing.F) {
	f.Add("sovra-proto-test-1", "deadbeef", "00112233", int64(10), int64(1000))
	f.Add("sovra-mainnet-1", sovragov.CompromisedHistoricalDenylist[0].Address, "ff", int64(0), int64(-5))
	f.Add("", "", "", int64(-1), int64(0))

	var members []sovragov.CouncilMember
	for i := 0; i < 5; i++ {
		pub, _, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			f.Fatal(err)
		}
		members = append(members, sovragov.CouncilMember{
			Seat:      i + 1,
			DID:       fmt.Sprintf("did:sovra:fuzz-%d", i+1),
			PubKeyHex: hex.EncodeToString(pub),
		})
	}
	eng, err := sovragov.NewEngine(sovragov.CouncilConfig{
		ChainID:              "sovra-proto-test-1",
		RequiredApprovals:    3,
		TimelockDelaySeconds: 60,
		SunsetHeight:         1000,
		SunsetTimestamp:      2_000_000,
		Members:              members,
	})
	if err != nil {
		f.Fatal(err)
	}
	f.Fuzz(func(t *testing.T, chainID, pubHex, sigHex string, height, blockTime int64) {
		_, _, _ = sovragov.IsCompromisedPubKeyHex(pubHex)
		_, _ = sovragov.IsCompromisedAddress(pubHex)
		p := sovragov.Proposal{
			ID:          "fuzz-prop",
			ChainID:     chainID,
			Nonce:       1,
			Action:      sovragov.ActionParamChange,
			PayloadJSON: sigHex,
			CreatedAt:   blockTime,
			ExpiresAt:   blockTime + 100,
		}
		_ = p.CanonicalSignBytes()
		err := eng.VerifyRawMultisig([]byte(sigHex), []sovragov.ProposalSignature{
			{PubKeyHex: pubHex, SigHex: sigHex},
		}, height, blockTime)
		if err == nil {
			// Fuzz input must never satisfy a 3-of-5 Ed25519 quorum with 1 signature
			t.Fatalf("CRITICAL: fuzz input bypassed 3-of-5 VerifyRawMultisig!")
		}
		// Random raw bytes must never match a valid 32-byte pubkey bypass check
		if len(pubHex) == hex.EncodedLen(ed25519.PublicKeySize) {
			if raw, e := hex.DecodeString(pubHex); e == nil && len(raw) == ed25519.PublicKeySize {
				_ = eng.IsMemberRevoked(pubHex)
			}
		}
	})
}
