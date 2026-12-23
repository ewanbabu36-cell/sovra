package sovragov

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
)

const (
	ActionEmergencyPause   ActionType = "EMERGENCY_PAUSE"
	ActionEmergencyResume  ActionType = "EMERGENCY_RESUME"
	ActionUpgradeAuthorize ActionType = "UPGRADE_AUTHORIZE"
	ActionKeyRevoke        ActionType = "KEY_REVOKE"
	ActionParamChange      ActionType = "PARAM_CHANGE"
	ActionTreasurySpend    ActionType = "TREASURY_SPEND"
)

// ActionType enumerates authorized governance / emergency action classes.
type ActionType string

// CouncilMember identifies one authorized Security Council seat using Ed25519 public keys.
// ZERO hardcoded production identities exist in this package.
type CouncilMember struct {
	Seat      int    `json:"seat"`
	DID       string `json:"did"`
	PubKeyHex string `json:"pub_key"`
	Label     string `json:"label"`
	Revoked   bool   `json:"revoked"`
}

// CouncilConfig defines threshold, timelock, and automatic sunset parameters.
type CouncilConfig struct {
	ChainID              string          `json:"chain_id"`
	RequiredApprovals    int             `json:"required_approvals"`
	TimelockDelaySeconds int64           `json:"timelock_delay_seconds"`
	SunsetHeight         int64           `json:"sunset_height"`
	SunsetTimestamp      int64           `json:"sunset_timestamp"`
	Members              []CouncilMember `json:"members"`
}

// ProposalSignature binds one council member signature to a proposal digest.
type ProposalSignature struct {
	PubKeyHex string `json:"pub_key"`
	SigHex    string `json:"sig"`
}

// Proposal represents a timelocked governance or emergency action.
type Proposal struct {
	ID            string              `json:"id"`
	ChainID       string              `json:"chain_id"`
	Nonce         uint64              `json:"nonce"`
	Action        ActionType          `json:"action"`
	PayloadJSON   string              `json:"payload_json"`
	CreatedAt     int64               `json:"created_at"`
	CreatedHeight int64               `json:"created_height"`
	ReadyAt       int64               `json:"ready_at"`
	ExpiresAt     int64               `json:"expires_at"`
	Executed      bool                `json:"executed"`
	Signatures    []ProposalSignature `json:"signatures"`
}

// CanonicalSignBytes produces domain-separated, chain-bound bytes signed by council members.
func (p Proposal) CanonicalSignBytes() []byte {
	h := sha256.New()
	h.Write([]byte("SOVRA_COSMOS_GOV_PROPOSAL_V1\x00"))
	h.Write([]byte(p.ChainID + "\x00"))
	h.Write([]byte(p.ID + "\x00"))
	h.Write([]byte(fmt.Sprintf("%d\x00", p.Nonce)))
	h.Write([]byte(string(p.Action) + "\x00"))
	h.Write([]byte(p.PayloadJSON + "\x00"))
	h.Write([]byte(fmt.Sprintf("%d\x00%d", p.CreatedAt, p.ExpiresAt)))
	return h.Sum(nil)
}

// Engine enforces strict cryptographic Security Council authorization, pubkey deduplication,
// denylist rejection, key revocation, timelock, replay nonces, and automatic sunset.
type Engine struct {
	cfg            CouncilConfig
	memberByPub    map[string]*CouncilMember
	proposals      map[string]*Proposal
	consumedNonces map[uint64]bool
	emergencyPause bool
	authorizedUpgr map[string]int64
}

// NewEngine validates and constructs a Security Council governance engine.
// Fails closed on burned keys, duplicate public keys, duplicate DIDs, or invalid thresholds.
func NewEngine(cfg CouncilConfig) (*Engine, error) {
	if strings.TrimSpace(cfg.ChainID) == "" {
		return nil, errors.New("council chain_id cannot be empty")
	}
	if len(cfg.Members) < 3 {
		return nil, fmt.Errorf("council requires >= 3 members, got %d", len(cfg.Members))
	}
	if cfg.RequiredApprovals < 2 || cfg.RequiredApprovals > len(cfg.Members) {
		return nil, fmt.Errorf("invalid required_approvals %d for %d members", cfg.RequiredApprovals, len(cfg.Members))
	}
	if cfg.TimelockDelaySeconds < 0 {
		return nil, errors.New("timelock_delay_seconds cannot be negative")
	}

	byPub := make(map[string]*CouncilMember, len(cfg.Members))
	seenDIDs := make(map[string]bool, len(cfg.Members))
	for i := range cfg.Members {
		m := cfg.Members[i]
		if strings.TrimSpace(m.DID) == "" {
			return nil, fmt.Errorf("member seat %d missing DID", m.Seat)
		}
		if seenDIDs[m.DID] {
			return nil, fmt.Errorf("duplicate council DID: %s", m.DID)
		}
		seenDIDs[m.DID] = true

		bad, why, err := IsCompromisedPubKeyHex(m.PubKeyHex)
		if err != nil {
			return nil, fmt.Errorf("seat %d invalid pubkey: %w", m.Seat, err)
		}
		if bad {
			return nil, fmt.Errorf("COMPROMISED_KEY_REJECTED: seat %d (%s) matches denylist %s", m.Seat, m.DID, why)
		}
		normPub := strings.ToLower(strings.TrimSpace(m.PubKeyHex))
		if _, dup := byPub[normPub]; dup {
			return nil, fmt.Errorf("duplicate council public key: %s", normPub[:12])
		}
		m.PubKeyHex = normPub
		cp := m
		byPub[normPub] = &cp
	}

	return &Engine{
		cfg:            cfg,
		memberByPub:    byPub,
		proposals:      make(map[string]*Proposal),
		consumedNonces: make(map[uint64]bool),
		authorizedUpgr: make(map[string]int64),
	}, nil
}

// IsActive reports whether the Security Council has not automatically sunsetted.
func (e *Engine) IsActive(height, blockTime int64) bool {
	if e.cfg.SunsetHeight > 0 && height >= e.cfg.SunsetHeight {
		return false
	}
	if e.cfg.SunsetTimestamp > 0 && blockTime >= e.cfg.SunsetTimestamp {
		return false
	}
	return true
}

// IsPaused reports current emergency pause flag.
func (e *Engine) IsPaused() bool {
	return e.emergencyPause
}

// AuthorizedUpgradeHeight returns the approved height for an upgrade name, if any.
func (e *Engine) AuthorizedUpgradeHeight(name string) (int64, bool) {
	h, ok := e.authorizedUpgr[name]
	return h, ok
}

// IsMemberRevoked checks whether a member's public key has been revoked.
func (e *Engine) IsMemberRevoked(pubKeyHex string) bool {
	m, ok := e.memberByPub[strings.ToLower(strings.TrimSpace(pubKeyHex))]
	return ok && m.Revoked
}

// CreateProposal registers a new proposal requiring cryptographic council approvals.
func (e *Engine) CreateProposal(p Proposal, height, blockTime int64) error {
	if !e.IsActive(height, blockTime) {
		return errors.New("SECURITY_COUNCIL_SUNSETTED: council authority has expired")
	}
	if p.ID == "" {
		return errors.New("proposal ID is required")
	}
	if p.ChainID != e.cfg.ChainID {
		return fmt.Errorf("proposal chain_id mismatch: got %q, want %q", p.ChainID, e.cfg.ChainID)
	}
	if _, exists := e.proposals[p.ID]; exists {
		return fmt.Errorf("duplicate proposal ID: %s", p.ID)
	}
	if e.consumedNonces[p.Nonce] {
		return fmt.Errorf("replay nonce already consumed: %d", p.Nonce)
	}
	if p.ExpiresAt <= blockTime {
		return errors.New("proposal expiry must be in the future")
	}
	cp := p
	cp.Signatures = nil
	cp.Executed = false
	cp.ReadyAt = 0
	e.proposals[p.ID] = &cp
	return nil
}

// SubmitApproval cryptographically verifies an Ed25519 signature from an active, non-revoked,
// non-compromised Security Council seat, enforcing strict public-key deduplication.
func (e *Engine) SubmitApproval(proposalID string, sig ProposalSignature, height, blockTime int64) (ready bool, validCount int, err error) {
	if !e.IsActive(height, blockTime) {
		return false, 0, errors.New("SECURITY_COUNCIL_SUNSETTED: approvals rejected after sunset")
	}
	p, ok := e.proposals[proposalID]
	if !ok {
		return false, 0, fmt.Errorf("unknown proposal: %s", proposalID)
	}
	if p.Executed {
		return false, len(p.Signatures), errors.New("proposal already executed")
	}
	if blockTime > p.ExpiresAt {
		return false, len(p.Signatures), errors.New("proposal expired")
	}

	normPub := strings.ToLower(strings.TrimSpace(sig.PubKeyHex))
	if bad, why, err := IsCompromisedPubKeyHex(normPub); err != nil {
		return false, len(p.Signatures), err
	} else if bad {
		return false, len(p.Signatures), fmt.Errorf("COMPROMISED_KEY_REJECTED: %s", why)
	}

	member, authorized := e.memberByPub[normPub]
	if !authorized {
		return false, len(p.Signatures), errors.New("UNAUTHORIZED_SIGNER: public key is not a council member")
	}
	if member.Revoked {
		return false, len(p.Signatures), fmt.Errorf("REVOKED_SIGNER: council seat %d (%s) is revoked", member.Seat, member.DID)
	}

	for _, existing := range p.Signatures {
		if existing.PubKeyHex == normPub {
			return false, len(p.Signatures), errors.New("DUPLICATE_SIGNATURE: public key already approved this proposal")
		}
	}

	pubBytes, _ := hex.DecodeString(normPub)
	sigBytes, err := hex.DecodeString(strings.TrimSpace(sig.SigHex))
	if err != nil || len(sigBytes) != ed25519.SignatureSize {
		return false, len(p.Signatures), errors.New("INVALID_SIGNATURE_ENCODING: expected 64-byte ed25519 hex")
	}
	digest := p.CanonicalSignBytes()
	if !ed25519.Verify(ed25519.PublicKey(pubBytes), digest, sigBytes) {
		return false, len(p.Signatures), errors.New("INVALID_SIGNATURE: ed25519 verification failed")
	}

	p.Signatures = append(p.Signatures, ProposalSignature{
		PubKeyHex: normPub,
		SigHex:    strings.ToLower(strings.TrimSpace(sig.SigHex)),
	})

	if len(p.Signatures) >= e.cfg.RequiredApprovals && p.ReadyAt == 0 {
		if p.Action == ActionEmergencyPause {
			// Emergency pause halts risk immediately once valid threshold is cryptographically proven.
			p.ReadyAt = blockTime
		} else {
			p.ReadyAt = blockTime + e.cfg.TimelockDelaySeconds
		}
	}
	return len(p.Signatures) >= e.cfg.RequiredApprovals, len(p.Signatures), nil
}

// ExecuteProposal re-verifies threshold, timelock, sunset, and nonce before applying state.
func (e *Engine) ExecuteProposal(proposalID string, height, blockTime int64) error {
	if !e.IsActive(height, blockTime) {
		return errors.New("SECURITY_COUNCIL_SUNSETTED: execution rejected after sunset")
	}
	p, ok := e.proposals[proposalID]
	if !ok {
		return fmt.Errorf("unknown proposal: %s", proposalID)
	}
	if p.Executed {
		return errors.New("proposal already executed")
	}
	if e.consumedNonces[p.Nonce] {
		return errors.New("replay nonce already consumed")
	}
	if blockTime > p.ExpiresAt {
		return errors.New("proposal expired")
	}
	if len(p.Signatures) < e.cfg.RequiredApprovals {
		return fmt.Errorf("QUORUM_NOT_MET: have %d, need %d valid signatures", len(p.Signatures), e.cfg.RequiredApprovals)
	}
	if blockTime < p.ReadyAt {
		return fmt.Errorf("TIMELOCK_ACTIVE: executable at %d (now %d)", p.ReadyAt, blockTime)
	}

	switch p.Action {
	case ActionEmergencyPause:
		e.emergencyPause = true
	case ActionEmergencyResume:
		e.emergencyPause = false
	case ActionKeyRevoke:
		var payload struct {
			PubKeyHex string `json:"pub_key"`
		}
		if err := json.Unmarshal([]byte(p.PayloadJSON), &payload); err != nil {
			return fmt.Errorf("invalid key revoke payload: %w", err)
		}
		target := strings.ToLower(strings.TrimSpace(payload.PubKeyHex))
		m, exists := e.memberByPub[target]
		if !exists {
			return fmt.Errorf("revocation target %s not found", target)
		}
		m.Revoked = true
	case ActionUpgradeAuthorize:
		var payload struct {
			Name   string `json:"name"`
			Height int64  `json:"height"`
		}
		if err := json.Unmarshal([]byte(p.PayloadJSON), &payload); err != nil || payload.Name == "" || payload.Height <= height {
			return errors.New("invalid upgrade authorization payload (require name and height > current)")
		}
		e.authorizedUpgr[payload.Name] = payload.Height
	case ActionParamChange, ActionTreasurySpend:
		if !json.Valid([]byte(p.PayloadJSON)) {
			return errors.New("invalid JSON payload")
		}
	default:
		return fmt.Errorf("unsupported action: %s", p.Action)
	}

	p.Executed = true
	e.consumedNonces[p.Nonce] = true
	return nil
}

// ActiveMemberPubKeys returns sorted hex public keys of non-revoked seats.
func (e *Engine) ActiveMemberPubKeys() []string {
	var out []string
	for pub, m := range e.memberByPub {
		if !m.Revoked {
			out = append(out, pub)
		}
	}
	sort.Strings(out)
	return out
}

// VerifyRawMultisig helper validates an arbitrary byte digest against council threshold without mutating proposals.
func (e *Engine) VerifyRawMultisig(digest []byte, sigs []ProposalSignature, height, blockTime int64) error {
	if !e.IsActive(height, blockTime) {
		return errors.New("SECURITY_COUNCIL_SUNSETTED")
	}
	seen := make(map[string]bool)
	valid := 0
	for _, s := range sigs {
		pub := strings.ToLower(strings.TrimSpace(s.PubKeyHex))
		if seen[pub] {
			return errors.New("DUPLICATE_SIGNATURE")
		}
		m, ok := e.memberByPub[pub]
		if !ok || m.Revoked {
			continue
		}
		if bad, _ := IsCompromisedPubKey(mustDecodeHex(pub)); bad {
			return errors.New("COMPROMISED_KEY_REJECTED")
		}
		pubBytes, err := hex.DecodeString(pub)
		sigBytes, err2 := hex.DecodeString(strings.TrimSpace(s.SigHex))
		if err != nil || err2 != nil || len(pubBytes) != ed25519.PublicKeySize || len(sigBytes) != ed25519.SignatureSize {
			continue
		}
		if ed25519.Verify(ed25519.PublicKey(pubBytes), bytes.Clone(digest), sigBytes) {
			seen[pub] = true
			valid++
		}
	}
	if valid < e.cfg.RequiredApprovals {
		return fmt.Errorf("QUORUM_NOT_MET: have %d, need %d", valid, e.cfg.RequiredApprovals)
	}
	return nil
}

func mustDecodeHex(s string) []byte {
	b, _ := hex.DecodeString(s)
	return b
}
