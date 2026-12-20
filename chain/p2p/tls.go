package p2p

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"fmt"
	"math/big"
	"os"
	"strings"
	"time"
)

// BuildEd25519SelfSignedCert generates an ephemeral TLS 1.3 X.509 certificate
// bound directly to a node's Ed25519 identity key.
func BuildEd25519SelfSignedCert(privKey ed25519.PrivateKey) (tls.Certificate, string, error) {
	if len(privKey) != ed25519.PrivateKeySize {
		return tls.Certificate{}, "", fmt.Errorf("invalid Ed25519 private key length %d", len(privKey))
	}
	pub, ok := privKey.Public().(ed25519.PublicKey)
	if !ok {
		return tls.Certificate{}, "", fmt.Errorf("failed to extract Ed25519 public key")
	}
	nodeID := ComputeNodeID(pub)

	serialLimit := new(big.Int).Lsh(big.NewInt(1), 128)
	serial, err := rand.Int(rand.Reader, serialLimit)
	if err != nil {
		return tls.Certificate{}, "", err
	}

	now := time.Now().Add(-5 * time.Minute)
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject: pkix.Name{
			CommonName:   nodeID,
			Organization: []string{"Sovra-L1-P2P"},
		},
		NotBefore:             now,
		NotAfter:              now.Add(365 * 24 * time.Hour),
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth, x509.ExtKeyUsageClientAuth},
		BasicConstraintsValid: true,
		DNSNames:              []string{nodeID, nodeID + ".sovra.p2p"},
	}

	derBytes, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, pub, privKey)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	leaf, err := x509.ParseCertificate(derBytes)
	if err != nil {
		return tls.Certificate{}, "", err
	}

	cert := tls.Certificate{
		Certificate: [][]byte{derBytes},
		PrivateKey:  privKey,
		Leaf:        leaf,
	}
	return cert, nodeID, nil
}

// BuildServerTLSConfig creates a mutual TLS 1.3 listener config that verifies the
// peer presented a valid Ed25519 certificate bound to a 20-byte NodeID.
func BuildServerTLSConfig(privKey ed25519.PrivateKey) (*tls.Config, error) {
	cert, _, err := BuildEd25519SelfSignedCert(privKey)
	if err != nil {
		return nil, err
	}
	return &tls.Config{
		MinVersion:   tls.VersionTLS13,
		Certificates: []tls.Certificate{cert},
		ClientAuth:   tls.RequireAnyClientCert,
		VerifyPeerCertificate: func(rawCerts [][]byte, _ [][]*x509.Certificate) error {
			if len(rawCerts) == 0 {
				return fmt.Errorf("missing peer P2P certificate")
			}
			parsed, err := x509.ParseCertificate(rawCerts[0])
			if err != nil {
				return fmt.Errorf("invalid peer P2P certificate: %w", err)
			}
			peerPub, ok := parsed.PublicKey.(ed25519.PublicKey)
			if !ok || len(peerPub) != ed25519.PublicKeySize {
				return fmt.Errorf("peer P2P certificate must contain Ed25519 public key")
			}
			return nil
		},
	}, nil
}

// BuildClientTLSConfig creates a mutual TLS 1.3 dialer config pinning expectedNodeID
// against ComputeNodeID(peerCert.PublicKey).
func BuildClientTLSConfig(privKey ed25519.PrivateKey, expectedNodeID string) (*tls.Config, error) {
	cert, _, err := BuildEd25519SelfSignedCert(privKey)
	if err != nil {
		return nil, err
	}
	expectedLower := strings.ToLower(strings.TrimSpace(expectedNodeID))
	return &tls.Config{
		MinVersion:         tls.VersionTLS13,
		Certificates:       []tls.Certificate{cert},
		InsecureSkipVerify: true, // Peer trust is pinned by ComputeNodeID(Ed25519 pubkey) in VerifyPeerCertificate
		VerifyPeerCertificate: func(rawCerts [][]byte, _ [][]*x509.Certificate) error {
			if len(rawCerts) == 0 {
				return fmt.Errorf("missing peer P2P certificate")
			}
			parsed, err := x509.ParseCertificate(rawCerts[0])
			if err != nil {
				return fmt.Errorf("invalid peer P2P certificate: %w", err)
			}
			peerPub, ok := parsed.PublicKey.(ed25519.PublicKey)
			if !ok || len(peerPub) != ed25519.PublicKeySize {
				return fmt.Errorf("peer P2P certificate must contain Ed25519 public key")
			}
			actualNodeID := ComputeNodeID(peerPub)
			if expectedLower != "" && actualNodeID != expectedLower {
				return fmt.Errorf("P2P TLS node ID mismatch: expected %s, got %s", expectedLower, actualNodeID)
			}
			return nil
		},
	}, nil
}

func isStrictTLSEnv() bool {
	return strings.EqualFold(os.Getenv("SOVRA_P2P_STRICT_TLS"), "true")
}

func isTLSEnabledForSwitch(cfg P2PConfig) bool {
	if strings.EqualFold(os.Getenv("SOVRA_P2P_DISABLE_TLS"), "true") && !cfg.RequireTLS && !isStrictTLSEnv() {
		return false
	}
	return cfg.RequireTLS || isStrictTLSEnv() || cfg.EnableTLS || len(cfg.NodePrivKey) == ed25519.PrivateKeySize || strings.EqualFold(os.Getenv("SOVRA_P2P_TLS"), "true")
}
