package privval

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// SignerBackendMode distinguishes production hardware signing from local development emulation
type SignerBackendMode string

const (
	SignerModeProductionHardware SignerBackendMode = "PRODUCTION_HARDWARE_PKCS11"
	SignerModeDevelopmentMock    SignerBackendMode = "DEVELOPMENT_SIMULATION_ONLY"
)

// PKCS#11 Mechanism and Key Type Constants for Ed25519 (OASIS PKCS#11 v3.0 / Vendor Profiles)
// CRITICAL ARCHITECTURAL NOTE:
// Standard AWS KMS does NOT support Ed25519 (only RSA and NIST curves P-256/P-384/P-521/secp256k1).
// Hardware-backed Ed25519 requires AWS CloudHSM SDK 5+ via PKCS#11 or YubiHSM2 PKCS#11.
const (
	CKK_EC_EDWARDS              uint64 = 0x00000040 // Edwards curve key type
	CKM_EC_EDWARDS_KEY_PAIR_GEN uint64 = 0x00001055 // Keypair generation mechanism
	CKM_EDDSA                   uint64 = 0x00001057 // PureEd25519 signing mechanism
	OID_ED25519                 string = "1.3.101.112"
)

// PKCS11Config specifies the configuration for connecting to a physical or cloud HSM
type PKCS11Config struct {
	LibraryPath     string      `json:"library_path"`    // e.g. "/opt/cloudhsm/lib/libcloudhsm_pkcs11.so" or "yubihsm_pkcs11.dll"
	SlotID          uint        `json:"slot_id"`         // HSM partition / slot ID
	TokenLabel      string      `json:"token_label"`     // Partition token label
	KeyLabel        string      `json:"key_label"`       // Validator signing key label
	KeyIDHex        string      `json:"key_id_hex"`      // CKA_ID attribute in hex
	UserPIN         string      `json:"-"`               // In-memory authentication PIN (never written to disk/logs)
	RequireFIPS     bool        `json:"require_fips"`    // Require FIPS 140-2 Level 3 certified mode
	RemoteKMSAddr   string      `json:"remote_kms_addr"` // Optional TMKMS / remote PrivVal socket (e.g. "tls://tmkms:26658")
	RemoteAuthToken string      `json:"-"`               // Optional HMAC auth token for remote KMS socket
	RemoteTLSConfig *tls.Config `json:"-"`               // Optional explicit TLS/mTLS config for remote KMS socket
	ChainID         string      `json:"chain_id"`        // Optional chain ID forwarded to remote KMS/PrivVal
	StateFilePath   string      `json:"state_file_path,omitempty"` // Optional durable priv_validator_state.json high-water mark path
}

// PKCS11NativeDriver bridges CGo OASIS PKCS#11 C_Initialize/C_OpenSession/C_Login/C_Sign calls
// when built with `-tags pkcs11` (with CGo enabled).
type PKCS11NativeDriver interface {
	OpenSession(cfg PKCS11Config) (sessionID string, pubKey ed25519.PublicKey, err error)
	Sign(sessionID string, data []byte) ([]byte, error)
	CloseSession(sessionID string) error
}

var registeredPKCS11Driver PKCS11NativeDriver

// RegisterPKCS11NativeDriver registers a compiled native PKCS#11 CGo driver implementation.
func RegisterPKCS11NativeDriver(driver PKCS11NativeDriver) {
	registeredPKCS11Driver = driver
}

// SigningAuditEntry records an immutable audit trail entry for every cryptographic signature operation
type SigningAuditEntry struct {
	Timestamp   int64  `json:"timestamp"`
	KeyLabel    string `json:"key_label"`
	Height      int64  `json:"height"`
	Round       int64  `json:"round"`
	Step        Step   `json:"step"`
	BlockHash   string `json:"block_hash"`
	DigestHex   string `json:"digest_hex"`
	Status      string `json:"status"` // "SUCCESS", "REJECTED_DOUBLE_SIGN", "REJECTED_SESSION"
	PrevHashHex string `json:"prev_hash_hex"`
}

// SigningAuditLogger provides a tamper-evident audit trail for HSM signing requests
type SigningAuditLogger struct {
	mu       sync.Mutex
	entries  []SigningAuditEntry
	lastHash string
}

func NewSigningAuditLogger() *SigningAuditLogger {
	return &SigningAuditLogger{
		entries:  make([]SigningAuditEntry, 0),
		lastHash: "0000000000000000000000000000000000000000000000000000000000000000",
	}
}

func (l *SigningAuditLogger) LogSignEvent(keyLabel string, height, round int64, step Step, blockHash string, data []byte, status string) {
	l.mu.Lock()
	defer l.mu.Unlock()

	digest := sha256.Sum256(data)
	entry := SigningAuditEntry{
		Timestamp:   time.Now().Unix(),
		KeyLabel:    keyLabel,
		Height:      height,
		Round:       round,
		Step:        step,
		BlockHash:   blockHash,
		DigestHex:   hex.EncodeToString(digest[:]),
		Status:      status,
		PrevHashHex: l.lastHash,
	}

	// Compute chained hash
	entryData := fmt.Sprintf("%d:%s:%d:%d:%d:%s:%s:%s:%s",
		entry.Timestamp, entry.KeyLabel, entry.Height, entry.Round, entry.Step,
		entry.BlockHash, entry.DigestHex, entry.Status, entry.PrevHashHex)
	entryHash := sha256.Sum256([]byte(entryData))
	l.lastHash = hex.EncodeToString(entryHash[:])

	l.entries = append(l.entries, entry)
}

func (l *SigningAuditLogger) GetEntries() []SigningAuditEntry {
	l.mu.Lock()
	defer l.mu.Unlock()
	res := make([]SigningAuditEntry, len(l.entries))
	copy(res, l.entries)
	return res
}

// PKCS11HardwareBackend represents a production PKCS#11 / TMKMS hardware signer with session management and double-signing safety
type PKCS11HardwareBackend struct {
	mu           sync.RWMutex
	cfg          PKCS11Config
	mode         SignerBackendMode
	publicKey    ed25519.PublicKey
	hsmModel     string
	state        *LastSignedState
	stateFile    string
	auditLogger  *SigningAuditLogger
	sessionOpen  bool
	sessionToken string
	nativeDriver PKCS11NativeDriver
	remoteSigner *RemotePrivValidator
	remoteAddr   string
	fallbackPriv ed25519.PrivateKey // Strictly used ONLY in development simulation mode
}

// NewPKCS11HardwareBackend initializes a PKCS#11 hardware or TMKMS remote KMS signing backend.
// Fails closed if hardware parameters are specified without an active native PKCS#11 CGo driver or remote KMS socket.
func NewPKCS11HardwareBackend(cfg PKCS11Config, pubKey ed25519.PublicKey, hsmModel string) (*PKCS11HardwareBackend, error) {
	libPath := strings.TrimSpace(cfg.LibraryPath)
	remoteAddr := strings.TrimSpace(cfg.RemoteKMSAddr)
	if remoteAddr == "" && libPath == "" {
		remoteAddr = strings.TrimSpace(os.Getenv("TMKMS_ADDRESS"))
	}

	// 1. Native CGo PKCS#11 driver (when built with `-tags pkcs11` and library path is configured)
	if libPath != "" && registeredPKCS11Driver != nil {
		sessID, hwPub, err := registeredPKCS11Driver.OpenSession(cfg)
		if err != nil {
			return nil, fmt.Errorf("failed to open native PKCS#11 session on '%s': %w", libPath, err)
		}
		resolvedPub := pubKey
		if len(hwPub) > 0 {
			if len(pubKey) > 0 && !bytes.Equal(pubKey, hwPub) {
				_ = registeredPKCS11Driver.CloseSession(sessID)
				return nil, fmt.Errorf("PKCS#11 hardware public key mismatch")
			}
			resolvedPub = hwPub
		}
		if len(resolvedPub) != ed25519.PublicKeySize {
			_ = registeredPKCS11Driver.CloseSession(sessID)
			return nil, fmt.Errorf("PKCS#11 hardware backend requires valid 32-byte Ed25519 public key")
		}
		stateObj := loadLastSignedState(cfg.StateFilePath)
		return &PKCS11HardwareBackend{
			cfg:          cfg,
			mode:         SignerModeProductionHardware,
			publicKey:    append(ed25519.PublicKey(nil), resolvedPub...),
			hsmModel:     hsmModel,
			state:        stateObj,
			stateFile:    strings.TrimSpace(cfg.StateFilePath),
			auditLogger:  NewSigningAuditLogger(),
			sessionOpen:  true,
			sessionToken: sessID,
			nativeDriver: registeredPKCS11Driver,
		}, nil
	}

	// 2. Remote hardware KMS / TMKMS PrivValidator socket over TLS/mTLS or Unix socket
	if remoteAddr != "" {
		if cfg.RequireFIPS && strings.HasPrefix(remoteAddr, "tcp://") && !IsLoopbackSocketAddr(remoteAddr) {
			return nil, fmt.Errorf("FIPS mode requires tls:// or unix:// transport for remote KMS socket '%s'", remoteAddr)
		}
		remote, err := NewRemotePrivValidatorTLS(remoteAddr, cfg.RemoteTLSConfig, cfg.RemoteAuthToken)
		if err != nil {
			return nil, fmt.Errorf("failed to connect to TMKMS/remote hardware signer at '%s': %w", remoteAddr, err)
		}
		remotePub, err := remote.GetPubKey()
		if err != nil || len(remotePub) != ed25519.PublicKeySize {
			_ = remote.Close()
			return nil, fmt.Errorf("remote hardware signer did not provide a valid Ed25519 public key: %v", err)
		}
		if len(pubKey) > 0 && !bytes.Equal(pubKey, remotePub) {
			_ = remote.Close()
			return nil, fmt.Errorf("remote hardware signer public key mismatch: expected %s, got %s",
				hex.EncodeToString(pubKey), hex.EncodeToString(remotePub))
		}
		stateObj := loadLastSignedState(cfg.StateFilePath)
		return &PKCS11HardwareBackend{
			cfg:          cfg,
			mode:         SignerModeProductionHardware,
			publicKey:    append(ed25519.PublicKey(nil), remotePub...),
			hsmModel:     hsmModel,
			state:        stateObj,
			stateFile:    strings.TrimSpace(cfg.StateFilePath),
			auditLogger:  NewSigningAuditLogger(),
			sessionOpen:  true,
			sessionToken: "tmkms_remote_session",
			remoteSigner: remote,
			remoteAddr:   remoteAddr,
		}, nil
	}

	// 3. Fail closed if a hardware PKCS#11 library path was specified without CGo driver or TMKMS bridge
	if libPath != "" {
		return nil, fmt.Errorf("production PKCS#11 hardware driver unavailable for '%s': compile with '-tags pkcs11' (CGo libpkcs11) or set RemoteKMSAddr / TMKMS_ADDRESS", libPath)
	}

	if strings.EqualFold(strings.TrimSpace(os.Getenv("SOVRA_ENV")), "production") {
		return nil, fmt.Errorf("production mode forbids unconfigured hardware backend without LibraryPath or TMKMS_ADDRESS")
	}

	stateObj := loadLastSignedState(cfg.StateFilePath)
	return &PKCS11HardwareBackend{
		cfg:          cfg,
		mode:         SignerModeDevelopmentMock,
		publicKey:    append(ed25519.PublicKey(nil), pubKey...),
		hsmModel:     hsmModel,
		state:        stateObj,
		stateFile:    strings.TrimSpace(cfg.StateFilePath),
		auditLogger:  NewSigningAuditLogger(),
		sessionOpen:  true,
		sessionToken: "active_development_session",
	}, nil
}

// NewPKCS11DevelopmentBackend creates a declared development simulation backend
func NewPKCS11DevelopmentBackend(hsmModel string, privKey ed25519.PrivateKey) *PKCS11HardwareBackend {
	pub := privKey.Public().(ed25519.PublicKey)
	return &PKCS11HardwareBackend{
		cfg: PKCS11Config{
			LibraryPath: "",
			KeyLabel:    "dev-validator-key",
			RequireFIPS: false,
		},
		mode:         SignerModeDevelopmentMock,
		publicKey:    pub,
		hsmModel:     hsmModel,
		state:        NewLastSignedState(),
		auditLogger:  NewSigningAuditLogger(),
		sessionOpen:  true,
		sessionToken: "active_mock_session",
		fallbackPriv: privKey,
	}
}

func (p *PKCS11HardwareBackend) GetPublicKey() (ed25519.PublicKey, error) {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if len(p.publicKey) == 0 {
		return nil, fmt.Errorf("public key not loaded from HSM")
	}
	pub := make(ed25519.PublicKey, len(p.publicKey))
	copy(pub, p.publicKey)
	return pub, nil
}

func (p *PKCS11HardwareBackend) Sign(data []byte) ([]byte, error) {
	p.mu.RLock()
	defer p.mu.RUnlock()

	if !p.sessionOpen || p.sessionToken == "" {
		p.auditLogger.LogSignEvent(p.cfg.KeyLabel, 0, 0, 0, "", data, "REJECTED_SESSION_CLOSED")
		return nil, fmt.Errorf("PKCS#11 hardware session is closed or unauthenticated")
	}

	if p.mode == SignerModeDevelopmentMock {
		if len(p.fallbackPriv) == 0 {
			return nil, fmt.Errorf("development mock private key not available")
		}
		sig := ed25519.Sign(p.fallbackPriv, data)
		p.auditLogger.LogSignEvent(p.cfg.KeyLabel, 0, 0, 0, "", data, "SUCCESS_MOCK")
		return sig, nil
	}

	if p.nativeDriver != nil {
		sig, err := p.nativeDriver.Sign(p.sessionToken, data)
		if err != nil {
			p.auditLogger.LogSignEvent(p.cfg.KeyLabel, 0, 0, 0, "", data, "FAILED_HARDWARE_PKCS11")
			return nil, fmt.Errorf("native PKCS#11 C_Sign failed: %w", err)
		}
		if len(p.publicKey) != ed25519.PublicKeySize || !ed25519.Verify(p.publicKey, data, sig) {
			p.auditLogger.LogSignEvent(p.cfg.KeyLabel, 0, 0, 0, "", data, "REJECTED_INVALID_HARDWARE_SIG")
			return nil, fmt.Errorf("native PKCS#11 hardware signature failed Ed25519 verification")
		}
		p.auditLogger.LogSignEvent(p.cfg.KeyLabel, 0, 0, 0, "", data, "SUCCESS_HARDWARE_PKCS11")
		return sig, nil
	}

	if p.remoteSigner != nil {
		sig, err := p.remoteSigner.SignBytes(p.cfg.ChainID, data)
		if err != nil {
			p.auditLogger.LogSignEvent(p.cfg.KeyLabel, 0, 0, 0, "", data, "FAILED_HARDWARE_TMKMS")
			return nil, fmt.Errorf("remote KMS signing failed: %w", err)
		}
		if len(p.publicKey) != ed25519.PublicKeySize || !ed25519.Verify(p.publicKey, data, sig) {
			p.auditLogger.LogSignEvent(p.cfg.KeyLabel, 0, 0, 0, "", data, "REJECTED_INVALID_HARDWARE_SIG")
			return nil, fmt.Errorf("remote KMS signature failed Ed25519 verification")
		}
		p.auditLogger.LogSignEvent(p.cfg.KeyLabel, 0, 0, 0, "", data, "SUCCESS_HARDWARE_TMKMS")
		return sig, nil
	}

	return nil, fmt.Errorf("production PKCS#11 library '%s' requires hardware daemon runtime or TMKMS_ADDRESS", p.cfg.LibraryPath)
}

func (p *PKCS11HardwareBackend) SignConsensusVote(chainID string, vote *Vote) ([]byte, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	if !p.sessionOpen || p.sessionToken == "" {
		return nil, fmt.Errorf("PKCS#11 session closed")
	}

	// Persistent double-signing protection before hardware delegation
	if err := p.state.CheckAndSign(vote.Height, vote.Round, vote.Type, vote.BlockHash); err != nil {
		p.auditLogger.LogSignEvent(p.cfg.KeyLabel, vote.Height, vote.Round, vote.Type, vote.BlockHash, nil, "REJECTED_DOUBLE_SIGN")
		return nil, fmt.Errorf("HSM double-signing veto: %w", err)
	}
	if err := persistLastSignedState(p.stateFile, p.state); err != nil {
		p.auditLogger.LogSignEvent(p.cfg.KeyLabel, vote.Height, vote.Round, vote.Type, vote.BlockHash, nil, "FAILED_STATE_PERSIST")
		return nil, fmt.Errorf("failed to persist HSM high-water mark before signing: %w", err)
	}

	canonical := FormatCanonicalVoteBytes(chainID, vote)

	if p.mode == SignerModeDevelopmentMock {
		sig := ed25519.Sign(p.fallbackPriv, canonical)
		p.auditLogger.LogSignEvent(p.cfg.KeyLabel, vote.Height, vote.Round, vote.Type, vote.BlockHash, canonical, "SUCCESS_MOCK")
		return sig, nil
	}

	if p.nativeDriver != nil {
		sig, err := p.nativeDriver.Sign(p.sessionToken, canonical)
		if err != nil {
			p.auditLogger.LogSignEvent(p.cfg.KeyLabel, vote.Height, vote.Round, vote.Type, vote.BlockHash, canonical, "FAILED_HARDWARE_PKCS11")
			return nil, fmt.Errorf("native PKCS#11 vote signature failed: %w", err)
		}
		if len(p.publicKey) != ed25519.PublicKeySize || !ed25519.Verify(p.publicKey, canonical, sig) {
			p.auditLogger.LogSignEvent(p.cfg.KeyLabel, vote.Height, vote.Round, vote.Type, vote.BlockHash, canonical, "REJECTED_INVALID_HARDWARE_SIG")
			return nil, fmt.Errorf("native PKCS#11 vote signature failed Ed25519 verification")
		}
		p.auditLogger.LogSignEvent(p.cfg.KeyLabel, vote.Height, vote.Round, vote.Type, vote.BlockHash, canonical, "SUCCESS_HARDWARE_PKCS11")
		return sig, nil
	}

	if p.remoteSigner != nil {
		sig, err := p.remoteSigner.SignVote(chainID, vote)
		if err != nil {
			p.auditLogger.LogSignEvent(p.cfg.KeyLabel, vote.Height, vote.Round, vote.Type, vote.BlockHash, canonical, "FAILED_HARDWARE_TMKMS")
			return nil, fmt.Errorf("remote KMS consensus vote rejected: %w", err)
		}
		if len(p.publicKey) != ed25519.PublicKeySize || !ed25519.Verify(p.publicKey, canonical, sig) {
			p.auditLogger.LogSignEvent(p.cfg.KeyLabel, vote.Height, vote.Round, vote.Type, vote.BlockHash, canonical, "REJECTED_INVALID_HARDWARE_SIG")
			return nil, fmt.Errorf("remote KMS vote signature failed Ed25519 verification")
		}
		p.auditLogger.LogSignEvent(p.cfg.KeyLabel, vote.Height, vote.Round, vote.Type, vote.BlockHash, canonical, "SUCCESS_HARDWARE_TMKMS")
		return sig, nil
	}

	return nil, fmt.Errorf("production PKCS#11 hardware dispatch requires active token")
}

func (p *PKCS11HardwareBackend) GetHSMType() string {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if p.mode == SignerModeDevelopmentMock {
		return fmt.Sprintf("[DEVELOPMENT_SIMULATION_ONLY] %s (Software Mock)", p.hsmModel)
	}
	if p.remoteSigner != nil {
		return fmt.Sprintf("[HARDWARE_TMKMS] %s (%s)", p.hsmModel, p.remoteAddr)
	}
	return fmt.Sprintf("[HARDWARE_PKCS11] %s (Lib: %s, Slot: %d)", p.hsmModel, p.cfg.LibraryPath, p.cfg.SlotID)
}

func (p *PKCS11HardwareBackend) Close() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	var closeErr error
	if p.nativeDriver != nil && p.sessionOpen && p.sessionToken != "" {
		if err := p.nativeDriver.CloseSession(p.sessionToken); err != nil {
			closeErr = err
		}
	}
	if p.remoteSigner != nil {
		if err := p.remoteSigner.Close(); err != nil && closeErr == nil {
			closeErr = err
		}
		p.remoteSigner = nil
	}
	p.sessionOpen = false
	p.sessionToken = ""
	p.cfg.UserPIN = ""
	p.cfg.RemoteAuthToken = ""
	return closeErr
}

func (p *PKCS11HardwareBackend) GetAuditLogger() *SigningAuditLogger {
	return p.auditLogger
}

func loadLastSignedState(stateFile string) *LastSignedState {
	st := NewLastSignedState()
	trimmed := strings.TrimSpace(stateFile)
	if trimmed == "" {
		return st
	}
	if bz, err := os.ReadFile(trimmed); err == nil {
		var persisted LastSignedState
		if err := json.Unmarshal(bz, &persisted); err == nil {
			st.Height = persisted.Height
			st.Round = persisted.Round
			st.Step = persisted.Step
			st.BlockHash = persisted.BlockHash
		}
	}
	return st
}

func persistLastSignedState(stateFile string, state *LastSignedState) error {
	trimmed := strings.TrimSpace(stateFile)
	if trimmed == "" || state == nil {
		return nil
	}
	state.mu.Lock()
	bz, err := json.MarshalIndent(state, "", "  ")
	state.mu.Unlock()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(trimmed), 0700); err != nil {
		return err
	}
	return os.WriteFile(trimmed, bz, 0600)
}

// =========================================================================
// BACKWARD-COMPATIBLE SIMULATION DRIVERS (Explicitly Marked Development-Only)
// =========================================================================

// MemoryEnclaveHSM provides an in-memory software emulator for local development and unit tests.
// WARNING: In-memory simulation only. DO NOT USE IN PRODUCTION OR REMOTE TESTNET ENVIRONMENTS.
type MemoryEnclaveHSM struct {
	mu         sync.RWMutex
	privateKey ed25519.PrivateKey
	publicKey  ed25519.PublicKey
	hsmType    string
}

func NewMemoryEnclaveHSM(privKey ed25519.PrivateKey) *MemoryEnclaveHSM {
	return &MemoryEnclaveHSM{
		privateKey: privKey,
		publicKey:  privKey.Public().(ed25519.PublicKey),
		hsmType:    "Memory_Enclave_HSM",
	}
}

func GenerateMemoryEnclaveHSM() (*MemoryEnclaveHSM, error) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("failed to generate ed25519 keypair: %w", err)
	}
	return &MemoryEnclaveHSM{
		privateKey: priv,
		publicKey:  pub,
		hsmType:    "Memory_Enclave_HSM",
	}, nil
}

func (m *MemoryEnclaveHSM) GetPublicKey() (ed25519.PublicKey, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	pub := make(ed25519.PublicKey, len(m.publicKey))
	copy(pub, m.publicKey)
	return pub, nil
}

func (m *MemoryEnclaveHSM) Sign(data []byte) ([]byte, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if len(m.privateKey) == 0 {
		return nil, fmt.Errorf("private key is not loaded in enclave")
	}
	return ed25519.Sign(m.privateKey, data), nil
}

func (m *MemoryEnclaveHSM) GetHSMType() string {
	return m.hsmType
}

func (m *MemoryEnclaveHSM) Close() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.privateKey {
		m.privateKey[i] = 0
	}
	m.privateKey = nil
	return nil
}

// CloudHSMBackend simulates an AWS CloudHSM or YubiHSM2 cluster for local testing.
// WARNING: This is a software simulation driver. It does NOT invoke hardware PKCS#11 libraries.
type CloudHSMBackend struct {
	mu           sync.RWMutex
	endpoint     string
	clusterID    string
	keyHandle    uint32
	sessionToken string
	hsmModel     string
	enclave      *MemoryEnclaveHSM
}

func NewCloudHSMBackend(model string, endpoint, clusterID string, keyHandle uint32, privKey ed25519.PrivateKey) *CloudHSMBackend {
	return &CloudHSMBackend{
		endpoint:     endpoint,
		clusterID:    clusterID,
		keyHandle:    keyHandle,
		sessionToken: "active_authenticated_session",
		hsmModel:     model,
		enclave:      NewMemoryEnclaveHSM(privKey),
	}
}

func (c *CloudHSMBackend) GetPublicKey() (ed25519.PublicKey, error) {
	return c.enclave.GetPublicKey()
}

func (c *CloudHSMBackend) Sign(data []byte) ([]byte, error) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.sessionToken == "" {
		return nil, fmt.Errorf("HSM session expired or unauthenticated")
	}
	return c.enclave.Sign(data)
}

func (c *CloudHSMBackend) GetHSMType() string {
	return fmt.Sprintf("[DEVELOPMENT_SIMULATION] %s (Cluster: %s, KeyHandle: %d)", c.hsmModel, c.clusterID, c.keyHandle)
}

func (c *CloudHSMBackend) Close() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.sessionToken = ""
	return c.enclave.Close()
}
