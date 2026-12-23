package app

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	abci "github.com/cometbft/cometbft/abci/types"
	sdkerrors "github.com/cosmos/cosmos-sdk/types/errors"
	"github.com/sovra/sovra-cosmos/x/sovraissuance"
)

// Query intercepts deterministic Sovra JSON ABCI query routes and forwards all standard
// Cosmos SDK gRPC queries cleanly to BaseApp.Query.
func (app *SovraApp) Query(ctx context.Context, req *abci.RequestQuery) (*abci.ResponseQuery, error) {
	if req == nil || !strings.HasPrefix(req.Path, "/sovra/") {
		return app.BaseApp.Query(ctx, req)
	}

	height := req.Height
	if height <= 0 {
		height = app.LastBlockHeight()
	}
	qCtx, err := app.CreateQueryContext(height, false)
	if err != nil {
		return &abci.ResponseQuery{
			Code:   uint32(sdkerrors.ErrInvalidHeight.ABCICode()),
			Log:    fmt.Sprintf("failed to create query context at height %d: %v", height, err),
			Height: height,
		}, nil
	}

	writeJSON := func(payload any) *abci.ResponseQuery {
		bz, mErr := json.Marshal(payload)
		if mErr != nil {
			return &abci.ResponseQuery{
				Code:   uint32(sdkerrors.ErrJSONMarshal.ABCICode()),
				Log:    mErr.Error(),
				Height: height,
			}
		}
		return &abci.ResponseQuery{
			Code:   0,
			Value:  bz,
			Height: height,
		}
	}

	switch {
	case req.Path == "/sovra/issuance/params":
		epoch, phase := sovraissuance.ResolveEpoch(qCtx.BlockTime().Unix(), int64(app.IssuanceKeeper.ExportGenesis(qCtx).GenesisTimeUnix))
		return writeJSON(map[string]any{
			"denom":                 sovraissuance.BaseDenom,
			"display_denom":         sovraissuance.DisplayDenom,
			"global_lifetime_cap":   sovraissuance.GlobalLifetimeCap.String(),
			"genesis_cap":           sovraissuance.GenesisCap.String(),
			"validator_cap":         sovraissuance.ValidatorCap.String(),
			"community_cap":         sovraissuance.CommunityCap.String(),
			"seeder_cap":            sovraissuance.SeederCap.String(),
			"fee_burn_bps":          app.IssuanceKeeper.GetFeeBurnBps(qCtx),
			"current_epoch":         epoch,
			"last_processed_epoch":  app.IssuanceKeeper.GetLastProcessedEpoch(qCtx),
			"phase":                 int(phase),
			"lifetime_minted":       app.IssuanceKeeper.GetLifetimeMinted(qCtx).String(),
			"lifetime_burned":       app.IssuanceKeeper.GetLifetimeBurned(qCtx).String(),
			"terminal_phase":        app.IssuanceKeeper.IsTerminalPhase(qCtx),
			"block_height":          height,
			"block_time_unix":       qCtx.BlockTime().Unix(),
		}), nil

	case strings.HasPrefix(req.Path, "/sovra/issuance/vesting/"):
		addr := strings.TrimPrefix(req.Path, "/sovra/issuance/vesting/")
		if addr == "" || strings.Contains(addr, "/") {
			return &abci.ResponseQuery{
				Code:   uint32(sdkerrors.ErrInvalidAddress.ABCICode()),
				Log:    "invalid vesting query address",
				Height: height,
			}, nil
		}
		ve, found := app.IssuanceKeeper.GetVestingSchedule(qCtx, addr)
		locked := app.IssuanceKeeper.GetVestingLocked(qCtx, addr, qCtx.BlockTime().Unix())
		return writeJSON(map[string]any{
			"address":         addr,
			"found":           found,
			"schedule":        ve,
			"locked_usov":     locked.String(),
			"block_time_unix": qCtx.BlockTime().Unix(),
			"block_height":    height,
		}), nil

	case req.Path == "/sovra/gov/status":
		if app.Gov == nil {
			return &abci.ResponseQuery{
				Code:   uint32(sdkerrors.ErrNotFound.ABCICode()),
				Log:    "sovragov engine not initialized",
				Height: height,
			}, nil
		}
		snap := app.Gov.Snapshot()
		upgrNames := make([]string, 0, len(snap.AuthorizedUpgrades))
		for name := range snap.AuthorizedUpgrades {
			upgrNames = append(upgrNames, name)
		}
		sort.Strings(upgrNames)
		upgrades := make(map[string]int64, len(upgrNames))
		for _, name := range upgrNames {
			upgrades[name] = snap.AuthorizedUpgrades[name]
		}
		return writeJSON(map[string]any{
			"chain_id":            snap.Config.ChainID,
			"paused":              app.IsPaused(qCtx),
			"sunset_height":       snap.Config.SunsetHeight,
			"sunset_timestamp":    snap.Config.SunsetTimestamp,
			"council_seat_count":  len(snap.Members),
			"active_seat_count":   len(app.Gov.ActiveMemberPubKeys()),
			"required_approvals":  snap.Config.RequiredApprovals,
			"timelock_delay_sec":  snap.Config.TimelockDelaySeconds,
			"authorized_upgrades": upgrades,
			"upgrade_marker":      app.GetUpgradeMarker(qCtx),
			"block_height":        height,
		}), nil

	case req.Path == "/sovra/staking/bonded":
		bonded, bErr := app.StakingKeeper.TotalBondedTokens(qCtx)
		if bErr != nil {
			return &abci.ResponseQuery{
				Code:   uint32(sdkerrors.ErrLogic.ABCICode()),
				Log:    bErr.Error(),
				Height: height,
			}, nil
		}
		return writeJSON(map[string]any{
			"denom":             sovraissuance.BaseDenom,
			"total_bonded_usov": bonded.String(),
			"block_height":      height,
		}), nil

	default:
		return &abci.ResponseQuery{
			Code:   uint32(sdkerrors.ErrUnknownRequest.ABCICode()),
			Log:    fmt.Sprintf("unknown /sovra query path: %s", req.Path),
			Height: height,
		}, nil
	}
}
