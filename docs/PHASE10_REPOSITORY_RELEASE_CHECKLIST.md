# PHASE 10.1 — Repository Release Checklist

| Check ID | Gate Description | Current Status | Blocking Scope |
| :--- | :--- | :---: | :--- |
| `REL-01` | `.gitignore` excludes `.env`, `.env.*`, `docker/.env`, `*.key.json`, `*.pem`, `*.key`, `*.keystore`, `*.jks`, `priv_validator_key.json`, `node_key.json` | **PASS** | All releases |
| `REL-02` | `HEAD` contains zero tracked plaintext validator `.key.json` or `.jks` signing keys | **PASS** | All releases |
| `REL-03` | `chain/sovra-mainnet-node/genesis.json` has zero validator address overlap with exposed commit `9bc310b` | **PASS** | Mainnet |
| `REL-04` | Redacted workspace & history secret scan executed (`gitleaks`) with 0 live third-party API secrets found | **PASS** | All releases |
| `REL-05` | Repo-level `.gitleaks.toml` and executable purge tooling (`scripts/security/git-history-purge.sh`) created | **PASS** | All releases |
| `REL-06` | `docker/.env` (untracked) placeholder secrets replaced in Vault/KMS before container/staging deploy | **PENDING / EXTERNAL** | Staging / Prod |
| `REL-07` | Full DAG purge via `git-filter-repo` + verified bundle backup + authorized `origin` force-push across all refs | **BLOCKED (Auth & `git-filter-repo` missing locally)** | Public Repo / Public Mainnet |
| `REL-08` | Local `chain/mytestnet` validator keystores rotated/retired before any external peer testing | **CONDITIONAL (Testnet only; compromised historical pubkeys)** | External Testnet / Public Mainnet |
