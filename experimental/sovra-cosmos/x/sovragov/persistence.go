package sovragov

import (
	"encoding/json"
	"fmt"
	"sort"

	storetypes "cosmossdk.io/store/types"
)

var keyCouncilSnapshot = []byte("council_state_v1")

// EngineSnapshot is a deterministic, restart-safe JSON snapshot persisted inside IAVL KVStore.
type EngineSnapshot struct {
	Config             CouncilConfig       `json:"config"`
	Members            []CouncilMember     `json:"members"`
	Proposals          []Proposal          `json:"proposals"`
	ConsumedNonces     []uint64            `json:"consumed_nonces"`
	EmergencyPause     bool                `json:"emergency_pause"`
	AuthorizedUpgrades map[string]int64    `json:"authorized_upgrades"`
}

// Snapshot exports the complete Engine state in strictly deterministic sorted order
// (safe for consensus AppHash commitment across all validators).
func (e *Engine) Snapshot() EngineSnapshot {
	members := make([]CouncilMember, 0, len(e.memberByPub))
	for _, m := range e.memberByPub {
		members = append(members, *m)
	}
	sort.Slice(members, func(i, j int) bool {
		if members[i].Seat != members[j].Seat {
			return members[i].Seat < members[j].Seat
		}
		return members[i].PubKeyHex < members[j].PubKeyHex
	})

	proposals := make([]Proposal, 0, len(e.proposals))
	for _, p := range e.proposals {
		cp := *p
		if len(p.Signatures) > 0 {
			cp.Signatures = append([]ProposalSignature(nil), p.Signatures...)
		}
		proposals = append(proposals, cp)
	}
	sort.Slice(proposals, func(i, j int) bool { return proposals[i].ID < proposals[j].ID })

	nonces := make([]uint64, 0, len(e.consumedNonces))
	for n, used := range e.consumedNonces {
		if used {
			nonces = append(nonces, n)
		}
	}
	sort.Slice(nonces, func(i, j int) bool { return nonces[i] < nonces[j] })

	upgr := make(map[string]int64, len(e.authorizedUpgr))
	for k, v := range e.authorizedUpgr {
		upgr[k] = v
	}

	cfg := e.cfg
	cfg.Members = members
	return EngineSnapshot{
		Config:             cfg,
		Members:            members,
		Proposals:          proposals,
		ConsumedNonces:     nonces,
		EmergencyPause:     e.emergencyPause,
		AuthorizedUpgrades: upgr,
	}
}

// RestoreEngine reconstructs an Engine from a persisted Snapshot while re-validating
// every member public key against the compromised denylist and uniqueness constraints.
func RestoreEngine(snap EngineSnapshot) (*Engine, error) {
	cfg := snap.Config
	if len(snap.Members) > 0 {
		cfg.Members = snap.Members
	}
	eng, err := NewEngine(cfg)
	if err != nil {
		return nil, fmt.Errorf("restore council config: %w", err)
	}
	eng.emergencyPause = snap.EmergencyPause
	for _, n := range snap.ConsumedNonces {
		eng.consumedNonces[n] = true
	}
	for name, h := range snap.AuthorizedUpgrades {
		eng.authorizedUpgr[name] = h
	}
	for _, p := range snap.Proposals {
		cp := p
		if len(p.Signatures) > 0 {
			cp.Signatures = append([]ProposalSignature(nil), p.Signatures...)
		}
		eng.proposals[cp.ID] = &cp
	}
	return eng, nil
}

// SaveToStore persists the complete deterministic Engine snapshot into an IAVL KVStore.
func (e *Engine) SaveToStore(store storetypes.KVStore) error {
	raw, err := json.Marshal(e.Snapshot())
	if err != nil {
		return fmt.Errorf("marshal council snapshot: %w", err)
	}
	store.Set(keyCouncilSnapshot, raw)
	return nil
}

// LoadFromStore loads and validates a persisted Engine snapshot from an IAVL KVStore.
// Returns (nil, nil) if no snapshot exists yet.
func LoadFromStore(store storetypes.KVStore) (*Engine, error) {
	raw := store.Get(keyCouncilSnapshot)
	if len(raw) == 0 {
		return nil, nil
	}
	var snap EngineSnapshot
	if err := json.Unmarshal(raw, &snap); err != nil {
		return nil, fmt.Errorf("unmarshal council snapshot: %w", err)
	}
	return RestoreEngine(snap)
}
