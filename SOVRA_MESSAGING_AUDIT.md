# 5. Sovra — Messaging, Voice/Video Calling & E2EE Audit (Part E)

**Readiness Rating:** **`2.5 / 5`** (Solid messaging CRUD, strict E2EE transport rejection on `/api/chat/e2ee/send`, and real ChaCha20-Poly1305 crypto primitives — **but NO DH ratchet step / break-in recovery, legacy plaintext fallback allowed on `/api/chat/send`, local/centralized transport, and unverified native CallKit/push delivery**).

---

## 1. Critical Cryptographic Truth Check: Is Messaging Truly Signal-Grade E2EE?

**Verdict: `PARTIAL` — Transport-layer E2EE envelope validation is REAL, while full Signal-grade Double Ratchet (forward secrecy + post-compromise security) is NOT complete.**

Exact code evidence (`packages/messaging/src/chat-engine.ts` & `scripts/routes/chat.routes.ts`):
1. **Cipher & Key Agreement (REAL):** `DoubleRatchetChatEngine` (`packages/messaging/src/chat-engine.ts:102-275`) uses **X25519 ECDH** (`establishX25519Session`, L130-143) -> HKDF -> **`ChaCha20-Poly1305` AEAD** (`encryptChaCha20Poly1305` / `decryptChaCha20Poly1305`). Refuses deterministic DID-based key derivation (`VULN-P0-07`, L154-158).
2. **NO Diffie-Hellman Ratchet Step (`HIGH` Crypto Gap):** `diffieHellmanX25519` appears **ONLY ONCE** in `chat-engine.ts` (line 135, initial session setup). It implements a **symmetric-key hash-chain ratchet only** — there is **no per-turn ephemeral X25519 DH exchange**. Consequences:
   - Provides **forward secrecy** for *past* messages if current chain key is wiped (assuming old message keys deleted).
   - **Lacks post-compromise security (PCS / break-in recovery):** if an attacker compromises a device's chain key once, they can derive **every future message key** in that conversation forever!
3. **Server Zero-Plaintext Behavior (GOOD on strict route; MIXED on legacy route):**
   - `POST /api/chat/e2ee/send` (and `/api/chat/send` when `isE2EE: true` or `x-require-client-e2ee: true`) **rejects plaintext with HTTP `422`** (`ERR_CLIENT_E2EE_REQUIRED`, `chat.routes.ts:527-535`). Server **never** performs fallback server-side encryption!
   - **HOWEVER**, `POST /api/chat/send` without strict flags falls through to **legacy plaintext transport** (`chat.routes.ts:536-541`), storing readable `parsed.text` with `isE2EE: false` — readable by the server and database operators!
4. **MITM / Key Directory Trust (`HIGH` Gap):** Safety number generation/verification endpoints exist (`/api/chat/safety-number/{generate,verify,status}`, `chat.routes.ts:752-838`), **but** there is no audited Key Transparency log (CONIKS/KT) or hardware-pinned identity directory — a compromised server could substitute a peer's X25519 public key for users who do not manually verify 60-digit safety numbers out-of-band.
5. **Group E2EE (`MLS`):** `chat-engine.ts:565` comments reference `"Tree-KEM (RFC 9420 MLS) binary ratchet tree"`, **and** `enterprise-protocol.routes.ts:1500` handles group epochs using **sync `sovraDb.load()/save(true)`** — NOT yet independently audited against RFC 9420 test vectors or formally verified for malicious insider key-schedule attacks.
6. **Client Key Storage Risk:** Web client (`scripts/views/scripts.view.ts`) contains `370` `localStorage` references; `apps/sovra-mobile/src/services/secure-keystore.ts` includes a `localStorage` fallback branch (lines 112-149) for browser/RN runtimes. Any XSS in the web client exposes keys stored in JS-accessible storage.
7. **Metadata Leakage:** Even on strict E2EE messages, the centralized server sees `senderDid`, `recipientDid`, timestamps, message sizes, IP addresses, typing events, read receipts, and `replyTo` previews unless `isSealedSender` + anonymous relay routing (mixnet/Tor) are genuinely enforced end-to-end.

### Threat Model Matrix

| Adversary | Strict E2EE Route (`/api/chat/e2ee/send`) | Legacy Route (`/api/chat/send`) | Attachments / Metadata |
|---|---|---|---|
| **Passive Server / DB Operator** | Cannot read message body (ChaCha20-Poly1305) | **CAN read plaintext body** | **CAN read sender/recipient/timing/size** |
| **Active Malicious Server (MITM)** | **CAN swap pubkeys** if safety number unverified | **CAN read & tamper** | **CAN tamper/drop** |
| **Past Device Compromise (Current Key Stolen)** | **No PCS:** attacker derives future symmetric chain keys! | Total compromise | Total compromise |
| **Lost Device** | Session persists until revoked | Total compromise | Depends on device lock |

---

## 2. Complete Messaging Feature Matrix

| Feature | Classification | Exact File & Line | Evidence / Gap |
|---|---|---|---|
| **1:1 Messaging & Replay Guard** | **End-to-End Real (Centralized)** | `scripts/routes/chat.routes.ts:239, 360-585` | Send/history/edit/delete/react/pin/forward/reply + duplicate ID `409` replay rejection (`L476-488`). |
| **Group Messaging** | **Partial** | `chat.routes.ts:316-360`; `chat-engine.ts:565` | Channel/group creation & messages work centrally; MLS epoch route uses sync `save(true)`. |
| **Persistence** | **End-to-End Real (Centralized)** | `database-sqlite.ts`, `database-engine.ts` | Persisted in local SQLite/JSON (not on L1; not federated). |
| **Delivery Status, Read Receipts, Typing** | **End-to-End Real** | `chat.routes.ts:166, 980, 1032` | `sent`/`delivered`/`read` transitions + typing indicators via SSE. |
| **Disappearing & View-Once** | **Partial** | `chat.routes.ts:698, 724, 849` | Server-side sweep timers (`disappearing/sweep`); cannot prevent client screenshots or malicious recipient retention. |
| **Attachments (Files / Voice Notes)** | **Partial** | `chat.routes.ts:1226, 1294` | Upload/download endpoints with auth & magic-byte checks; stored on central disk (verify client-side blob encryption prior to upload — legacy path stores plaintext). |
| **Voice & Video Calls (1:1 WebRTC)** | **End-to-End Real (Signaling Local / TURN Pending)** | `scripts/routes/call.routes.ts:117-955`; `scripts/webrtc-config.ts:34-76` | Full offer/answer/ICE/restart-ICE/heartbeat/switch-mode/SSE signaling. DTLS-SRTP via browser WebRTC. **STUN/TURN defaults to Google/Cloudflare/placeholder `turn-*.sovra.network` (or public `openrelay.metered.ca` if enabled)!** Native iOS CallKit bridge (`SovraCallKitBridge.swift`) unverified on macOS/device. |
| **Group Voice/Video Calls** | **Missing / Mesh-Only** | `call.routes.ts` | No SFU (LiveKit/mediasoup); full-mesh degrades sharply past ~4–6 participants. |
| **Key Exchange & Device Management** | **Partial** | `chat-engine.ts:130`; `auth.routes.ts` | X25519 initial DH + device-link tickets (`stk_` 48-hex CSPRNG, Phase 8). Missing full X3DH signed prekey bundle rotation + multi-device history sync. |
| **Offline Delivery & Sealed Mailbox** | **Partial (Centralized)** | `chat.routes.ts:1506, 1553`; `push.routes.ts` | `/api/mailbox/deposit` & `/pull` store encrypted payloads centrally; relies on server uptime & VAPID/FCM/APNs push. |
| **Spam Prevention** | **Partial** | `chat.routes.ts:192, 217` | Request accept/decline + rate limits; no stake/PoW anti-spam for open DMs. |

**Key Remediations:** (1) Implement true X3DH + full DH-ratcheted Double Ratchet (or audited `libsignal`/OpenMLS); (2) disable legacy plaintext `/api/chat/send` for DMs; (3) enforce client-side encryption for all attachments; (4) deploy self-hosted Coturn cluster + SFU; (5) remove `localStorage` key storage fallbacks on web.
