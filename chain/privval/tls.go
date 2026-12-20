package privval

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"fmt"
	"math/big"
	"net"
	"os"
	"strings"
	"time"
)

// IsPrivvalTLSRequired enforces TLS for non-loopback remote signing links
// when SOVRA_PRIVVAL_TLS_REQUIRED=true or in production environments.
func IsPrivvalTLSRequired() bool {
	if strings.EqualFold(os.Getenv("SOVRA_PRIVVAL_TLS_REQUIRED"), "true") {
		return true
	}
	envProd := strings.EqualFold(os.Getenv("NODE_ENV"), "production") || strings.EqualFold(os.Getenv("SOVRA_ENV"), "production")
	if envProd && !strings.EqualFold(os.Getenv("SOVRA_ALLOW_INSECURE_PLAINTEXT_PRIVVAL"), "true") {
		return true
	}
	return false
}

// IsLoopbackSocketAddr returns true only for unix:// sockets and loopback IPs.
func IsLoopbackSocketAddr(rawAddr string) bool {
	addr := strings.TrimSpace(rawAddr)
	if strings.HasPrefix(addr, "unix://") {
		return true
	}
	addr = strings.TrimPrefix(addr, "tcp://")
	addr = strings.TrimPrefix(addr, "tls://")
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		host = addr
	}
	host = strings.Trim(host, "[]")
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// LoadServerTLSFromEnv builds server TLS 1.3 config from env vars or an ephemeral cert when tls:// is requested.
func LoadServerTLSFromEnv(allowEphemeral bool) (*tls.Config, error) {
	certPath := strings.TrimSpace(os.Getenv("SOVRA_PRIVVAL_TLS_CERT"))
	keyPath := strings.TrimSpace(os.Getenv("SOVRA_PRIVVAL_TLS_KEY"))
	caPath := strings.TrimSpace(os.Getenv("SOVRA_PRIVVAL_TLS_CA"))

	var cert tls.Certificate
	var err error
	if certPath != "" && keyPath != "" {
		cert, err = tls.LoadX509KeyPair(certPath, keyPath)
		if err != nil {
			return nil, fmt.Errorf("failed to load privval TLS keypair: %w", err)
		}
	} else if allowEphemeral {
		cert, err = generateEphemeralTLSCert("sovra-privval-server")
		if err != nil {
			return nil, err
		}
	} else {
		return nil, fmt.Errorf("SOVRA_PRIVVAL_TLS_CERT and SOVRA_PRIVVAL_TLS_KEY must be configured for privval TLS")
	}

	cfg := &tls.Config{
		MinVersion:   tls.VersionTLS13,
		Certificates: []tls.Certificate{cert},
	}
	if caPath != "" {
		caBz, err := os.ReadFile(caPath)
		if err != nil {
			return nil, fmt.Errorf("failed to read SOVRA_PRIVVAL_TLS_CA: %w", err)
		}
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM(caBz) {
			return nil, fmt.Errorf("invalid PEM certificates in SOVRA_PRIVVAL_TLS_CA")
		}
		cfg.ClientCAs = pool
		cfg.ClientAuth = tls.RequireAndVerifyClientCert
	}
	return cfg, nil
}

// LoadClientTLSFromEnv builds client TLS 1.3 config from env vars.
func LoadClientTLSFromEnv(serverHost string) (*tls.Config, error) {
	caPath := strings.TrimSpace(os.Getenv("SOVRA_PRIVVAL_TLS_CA"))
	certPath := strings.TrimSpace(os.Getenv("SOVRA_PRIVVAL_TLS_CERT"))
	keyPath := strings.TrimSpace(os.Getenv("SOVRA_PRIVVAL_TLS_KEY"))

	cfg := &tls.Config{
		MinVersion: tls.VersionTLS13,
	}
	if serverHost != "" {
		cfg.ServerName = serverHost
	}
	if caPath != "" {
		caBz, err := os.ReadFile(caPath)
		if err != nil {
			return nil, fmt.Errorf("failed to read SOVRA_PRIVVAL_TLS_CA: %w", err)
		}
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM(caBz) {
			return nil, fmt.Errorf("invalid PEM in SOVRA_PRIVVAL_TLS_CA")
		}
		cfg.RootCAs = pool
	}
	if certPath != "" && keyPath != "" {
		cert, err := tls.LoadX509KeyPair(certPath, keyPath)
		if err != nil {
			return nil, fmt.Errorf("failed to load privval client TLS keypair: %w", err)
		}
		cfg.Certificates = []tls.Certificate{cert}
	}
	return cfg, nil
}

func generateEphemeralTLSCert(cn string) (tls.Certificate, error) {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return tls.Certificate{}, err
	}
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: cn},
		NotBefore:    time.Now().Add(-time.Minute),
		NotAfter:     time.Now().Add(24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth, x509.ExtKeyUsageClientAuth},
		IPAddresses:  []net.IP{net.ParseIP("127.0.0.1")},
		DNSNames:     []string{"localhost", cn},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &priv.PublicKey, priv)
	if err != nil {
		return tls.Certificate{}, err
	}
	return tls.Certificate{
		Certificate: [][]byte{der},
		PrivateKey:  priv,
	}, nil
}
