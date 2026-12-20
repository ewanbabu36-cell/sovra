# RISK-009 — HISTORICAL `gitleaks` CREDENTIAL TRIAGE (`scripts/dev-server.ts:46022`)

**Date:** 2026-12-20  
**Finding Source:** `gitleaks` Git-history scan (`p8-gitleaks-git.json`)  
**Commit:** `9bc310b61532040713f44bd137741cef02af4254`  
**Rule:** `generic-api-key` | **Entropy:** `4.5612864`  
**Fingerprint:** `9bc310b61532040713f44bd137741cef02af4254:scripts/dev-server.ts:generic-api-key:46022`

---

## 1. Classification Verdict

**VERDICT: FALSE POSITIVE — PUBLIC IDENTIFIER / SPEC EXAMPLE (`Verified`)**  
**Credential Rotation Required?** **NO.**  
**History Scrub Required for This Line?** **NO.**

---

## 2. Exact Evidence

Historical line context (`9bc310b:scripts/dev-server.ts:46020-46025`, client-side UI JS template):

```javascript
exportChannelDidKey: function() {
  var doExport = function() {
    var didKey = 'did:key:z6MkhaXgBZDvotDkL5257faiz48Z8x28ins55CXkBDA84Z';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(didKey);
    }
```

- **What it is:** The widely published **W3C `did:key` specification example public identifier** (Ed25519 multicodec public DID string, prefix `did:key:z6Mk...`), used inside a UI clipboard copy stub. It is **NOT** a private key, **NOT** an API key, **NOT** a session/bearer token, and grants **zero** authentication or signing capability.
- **Why `gitleaks` flagged it:** Variable name `didKey` matched the `generic-api-key` heuristic combined with base58 entropy `4.56`.
- **Current `HEAD` state (`Verified`):** Replaced in `scripts/views/scripts.view.ts:36783-36789` with the dynamic runtime variable `activeDid` (no hardcoded DID string remains).
- **Allowlist Policy Note:** `.gitleaks.toml:24` already allowlists `'''did:key:z6Mk[a-zA-Z0-9]+'''`, which is why the worktree scan skips `did:key:` strings while the historical scan emitted it under default rules.
- **Other Lines in Context (`L46027`):** `showAccountToast(...)` UI message string (`Biometric Verified: ...`) — contains zero credentials.

## 3. Closure Status
- **`RISK-009`:** **CLOSED (Verified False Positive — Public W3C Spec Example DID, already removed in `HEAD`).**
