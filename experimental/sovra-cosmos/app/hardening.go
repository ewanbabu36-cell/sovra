package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	cmtcfg "github.com/cometbft/cometbft/config"
)

var secretRedactRe = regexp.MustCompile(`(?i)(priv_key|private_key|mnemonic|seed_phrase|api[_-]?key|token|secret|password|stk_|rtk_)([=:"'\s]+)([A-Za-z0-9+/=_\-]{8,})`)

// ScrubSecrets redacts private keys, mnemonics, tokens, and passwords before writing logs.
func ScrubSecrets(msg string) string {
	return secretRedactRe.ReplaceAllString(msg, `${1}${2}[REDACTED]`)
}

// ApplyProductionConfigHardening configures secure defaults for CometBFT nodes:
//   - RPC bound to loopback only (127.0.0.1) unless placed behind an authenticated TLS reverse proxy
//   - Empty CORS origins, bounded open connections, bounded mempool bytes/count, peer limits, no pprof
func ApplyProductionConfigHardening(cfg *cmtcfg.Config, p2pPort, rpcPort int) {
	cfg.RPC.ListenAddress = fmt.Sprintf("tcp://127.0.0.1:%d", rpcPort)
	cfg.RPC.PprofListenAddress = ""
	cfg.RPC.CORSAllowedOrigins = []string{}
	cfg.RPC.MaxOpenConnections = 250
	cfg.RPC.MaxBodyBytes = 1_000_000
	cfg.RPC.TimeoutBroadcastTxCommit = 10 * time.Second

	cfg.P2P.ListenAddress = fmt.Sprintf("tcp://127.0.0.1:%d", p2pPort)
	cfg.P2P.MaxNumInboundPeers = 40
	cfg.P2P.MaxNumOutboundPeers = 20
	cfg.P2P.FlushThrottleTimeout = 100 * time.Millisecond
	cfg.P2P.MaxPacketMsgPayloadSize = 1024

	cfg.Mempool.Size = 5000
	cfg.Mempool.MaxTxsBytes = 64 * 1024 * 1024 // 64 MiB mempool cap
	cfg.Mempool.MaxTxBytes = 1024 * 1024       // 1 MiB single-tx cap
}

// BackupManifest records SHA-256 checksums for every backed-up node file.
// NEVER includes priv_validator_key.json or node_key.json!
type BackupManifest struct {
	CreatedAtUTC string            `json:"created_at_utc"`
	SourceHome   string            `json:"source_home"`
	ChainID      string            `json:"chain_id"`
	ExcludedKeys []string          `json:"excluded_keys"`
	FilesSHA256  map[string]string `json:"files_sha256"`
}

// CreateSafeBackup copies state databases and public config/genesis to outDir with SHA-256 manifest,
// explicitly refusing to export private validator keys (`priv_validator_key.json`, `node_key.json`).
func CreateSafeBackup(homeDir, outDir, chainID string) (*BackupManifest, error) {
	if err := os.MkdirAll(outDir, 0o700); err != nil {
		return nil, err
	}
	excluded := map[string]bool{
		"priv_validator_key.json": true,
		"node_key.json":           true,
	}
	manifest := &BackupManifest{
		CreatedAtUTC: time.Now().UTC().Format(time.RFC3339),
		SourceHome:   homeDir,
		ChainID:      chainID,
		ExcludedKeys: []string{"priv_validator_key.json", "node_key.json"},
		FilesSHA256:  make(map[string]string),
	}

	err := filepath.Walk(homeDir, func(p string, info os.FileInfo, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if info.IsDir() {
			return nil
		}
		base := filepath.Base(p)
		if excluded[base] || strings.EqualFold(base, "LOCK") {
			return nil
		}
		rel, err := filepath.Rel(homeDir, p)
		if err != nil {
			return err
		}
		relSlash := filepath.ToSlash(rel)
		dst := filepath.Join(outDir, rel)
		if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
			return err
		}
		sum, err := copyFileSHA256(p, dst)
		if err != nil {
			return err
		}
		manifest.FilesSHA256[relSlash] = sum
		return nil
	})
	if err != nil {
		return nil, err
	}

	// Deterministic manifest JSON
	keys := make([]string, 0, len(manifest.FilesSHA256))
	for k := range manifest.FilesSHA256 {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	raw, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(outDir, "backup-manifest.json"), raw, 0o600); err != nil {
		return nil, err
	}
	return manifest, nil
}

// VerifySafeBackup verifies every file listed in backup-manifest.json matches its SHA-256 checksum
// and confirms zero private validator keys were leaked into the backup directory.
func VerifySafeBackup(backupDir string) (*BackupManifest, error) {
	raw, err := os.ReadFile(filepath.Join(backupDir, "backup-manifest.json"))
	if err != nil {
		return nil, fmt.Errorf("read backup-manifest.json: %w", err)
	}
	var m BackupManifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("decode backup-manifest.json: %w", err)
	}
	for _, forbidden := range []string{"config/priv_validator_key.json", "config/node_key.json"} {
		if _, err := os.Stat(filepath.Join(backupDir, filepath.FromSlash(forbidden))); err == nil {
			return nil, fmt.Errorf("SECRET_LEAK_IN_BACKUP: %s must never be backed up in plaintext archive", forbidden)
		}
	}
	for rel, expected := range m.FilesSHA256 {
		clean := filepath.Clean(filepath.FromSlash(rel))
		if filepath.IsAbs(clean) || strings.HasPrefix(clean, "..") {
			return nil, fmt.Errorf("PATH_TRAVERSAL_IN_MANIFEST: %s", rel)
		}
		got, err := fileSHA256(filepath.Join(backupDir, clean))
		if err != nil {
			return nil, fmt.Errorf("missing/unreadable backup file %s: %w", rel, err)
		}
		if got != expected {
			return nil, fmt.Errorf("CHECKSUM_MISMATCH for %s: got=%s want=%s", rel, got, expected)
		}
	}
	return &m, nil
}

func copyFileSHA256(src, dst string) (string, error) {
	in, err := os.Open(src)
	if err != nil {
		return "", err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return "", err
	}
	defer out.Close()
	h := sha256.New()
	if _, err := io.Copy(io.MultiWriter(out, h), in); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func fileSHA256(p string) (string, error) {
	f, err := os.Open(p)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
