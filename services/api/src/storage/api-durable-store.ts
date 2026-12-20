/**
 * @file services/api/src/storage/api-durable-store.ts
 * Persistent relational backing store for modular @sovra/api controllers
 * (SQLite WAL when SOVRA_STORAGE_DIR/SOVRA_API_DB_PATH is configured or :memory: for isolated unit tests,
 * plus PostgreSQL pool pass-through when DATABASE_URL is configured).
 */

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { UserSession } from '../controllers/auth.controller.js';
import type { WalletTransaction } from '../controllers/wallet.controller.js';
import type { PostRecord, CommentRecord } from '../controllers/social.controller.js';
import type { ChatMessage } from '../controllers/chat.controller.js';

export interface StoredAuthUserRow {
  did: string;
  handle: string;
  displayName: string;
  avatar: string;
  role: 'citizen' | 'creator' | 'admin' | 'guest';
  pinHash?: string | undefined;
  publicKey?: string | undefined;
}

export class ApiDurableStore {
  private db: DatabaseSync | null = null;
  private pgPool: any | null = null;
  private sharedStore: any | null = null;
  private dbPath: string;

  constructor(dbPath?: string) {
    const envDir = process.env.SOVRA_STORAGE_DIR;
    const explicitPath = dbPath || process.env.SOVRA_API_DB_PATH || (envDir ? path.join(envDir, 'sovra-api.sqlite') : ':memory:');
    this.dbPath = explicitPath;
    this.initSqlite(explicitPath);
  }

  public configure(opts: { dbPath?: string; pgPool?: any; sharedStore?: any }): void {
    if (opts.pgPool) {
      this.pgPool = opts.pgPool;
    }
    if (opts.sharedStore) {
      this.sharedStore = opts.sharedStore;
    }
    if (opts.dbPath && opts.dbPath !== this.dbPath) {
      this.db?.close();
      this.dbPath = opts.dbPath;
      this.initSqlite(opts.dbPath);
    }
  }

  public hasDurableBacking(): boolean {
    return Boolean(this.pgPool) || this.dbPath !== ':memory:' || Boolean(this.sharedStore?.isRedisConfigured?.());
  }

  private getRedis(): any | null {
    try {
      return this.sharedStore?.getRedisClient?.() || null;
    } catch {
      return null;
    }
  }

  private initSqlite(targetPath: string): void {
    if (targetPath !== ':memory:') {
      const dir = path.dirname(targetPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(targetPath);
    try {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    } catch {}
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        did TEXT PRIMARY KEY,
        handle TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        avatar TEXT NOT NULL DEFAULT '👤',
        avatar_bg TEXT NOT NULL DEFAULT '#6366f1',
        bio TEXT NOT NULL DEFAULT '',
        balance_sov REAL NOT NULL DEFAULT 0.0,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        role TEXT NOT NULL DEFAULT 'citizen',
        pin_hash TEXT,
        public_key TEXT,
        device_type TEXT NOT NULL DEFAULT 'Desktop',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS api_sessions (
        token TEXT PRIMARY KEY,
        did TEXT NOT NULL,
        handle TEXT NOT NULL,
        display_name TEXT NOT NULL,
        avatar TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'citizen',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS token_transfers (
        id TEXT PRIMARY KEY,
        from_did TEXT NOT NULL,
        to_did TEXT NOT NULL,
        amount_sov REAL NOT NULL,
        fee_sov REAL NOT NULL DEFAULT 0.0,
        tx_type TEXT NOT NULL DEFAULT 'P2P_TRANSFER',
        created_at INTEGER NOT NULL,
        idempotency_key TEXT
      );
      CREATE TABLE IF NOT EXISTS posts (
        id TEXT PRIMARY KEY,
        author_did TEXT NOT NULL,
        author_handle TEXT NOT NULL,
        author_name TEXT NOT NULL DEFAULT '',
        author_avatar TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        media_cid TEXT,
        media_type TEXT,
        media_url TEXT,
        likes_count INTEGER NOT NULL DEFAULT 0,
        comments_count INTEGER NOT NULL DEFAULT 0,
        reactions_json TEXT NOT NULL DEFAULT '{}',
        user_reactions_json TEXT NOT NULL DEFAULT '{}',
        hlc_timestamp TEXT NOT NULL DEFAULT '',
        signature TEXT,
        is_deleted INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS post_comments (
        id TEXT PRIMARY KEY,
        post_id TEXT NOT NULL,
        author_did TEXT NOT NULL,
        author_handle TEXT NOT NULL,
        author_name TEXT NOT NULL DEFAULT '',
        author_avatar TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS direct_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        sender_did TEXT NOT NULL,
        recipient_did TEXT NOT NULL,
        content TEXT NOT NULL,
        attachment_cid TEXT,
        attachment_type TEXT,
        is_delivered INTEGER NOT NULL DEFAULT 1,
        is_read INTEGER NOT NULL DEFAULT 0,
        disappearing_seconds INTEGER,
        expires_at INTEGER,
        timestamp INTEGER NOT NULL
      );
    `);
    for (const colSql of [
      "ALTER TABLE users ADD COLUMN pin_hash TEXT;",
      "ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'citizen';",
      "ALTER TABLE users ADD COLUMN public_key TEXT;",
      "ALTER TABLE posts ADD COLUMN user_reactions_json TEXT NOT NULL DEFAULT '{}';",
      "ALTER TABLE posts ADD COLUMN hlc_timestamp TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE posts ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;",
    ]) {
      try { this.db.exec(colSql); } catch {}
    }
  }

  public getUserByHandle(cleanHandle: string): StoredAuthUserRow | undefined {
    if (!this.db) return undefined;
    const r = this.db.prepare('SELECT did, handle, display_name, avatar, role, pin_hash, public_key FROM users WHERE lower(ltrim(handle, \'@\')) = ?').get(cleanHandle) as any;
    if (!r) return undefined;
    return {
      did: r.did,
      handle: String(r.handle).replace(/^@/, ''),
      displayName: r.display_name,
      avatar: r.avatar,
      role: (r.role || 'citizen') as any,
      pinHash: r.pin_hash || undefined,
      publicKey: r.public_key || undefined,
    };
  }

  public saveUser(user: StoredAuthUserRow): void {
    const now = Date.now();
    if (this.db) {
      this.db.prepare(
        `INSERT INTO users (did, handle, display_name, avatar, avatar_bg, role, pin_hash, public_key, balance_sov, created_at, updated_at)
         VALUES (?, ?, ?, ?, '#6366f1', ?, ?, ?, 0.0, ?, ?)
         ON CONFLICT(did) DO UPDATE SET
           handle = excluded.handle,
           display_name = excluded.display_name,
           avatar = excluded.avatar,
           role = excluded.role,
           pin_hash = COALESCE(excluded.pin_hash, users.pin_hash),
           public_key = COALESCE(excluded.public_key, users.public_key),
           updated_at = excluded.updated_at`,
      ).run(user.did, user.handle, user.displayName, user.avatar, user.role, user.pinHash || null, user.publicKey || null, now, now);
    }
    if (this.pgPool) {
      this.pgPool.query(
        `INSERT INTO users (did, handle, display_name, balance_sov, status, created_at, updated_at)
         VALUES ($1, $2, $3, 0.0, 'ACTIVE', $4, $5)
         ON CONFLICT (did) DO UPDATE SET handle = EXCLUDED.handle, display_name = EXCLUDED.display_name, updated_at = EXCLUDED.updated_at`,
        [user.did, user.handle, user.displayName, now, now],
      ).catch(() => {});
    }
  }

  public saveSession(session: UserSession): void {
    if (this.db) {
      this.db.prepare(
        `INSERT OR REPLACE INTO api_sessions (token, did, handle, display_name, avatar, role, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        session.sessionToken,
        session.did,
        session.handle,
        session.displayName,
        session.avatar,
        session.role,
        session.createdAt,
        session.expiresAt || session.createdAt + 86_400_000,
      );
    }
    if (this.pgPool) {
      this.pgPool.query(
        `INSERT INTO user_sessions (token, did, handle, role, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (token) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
        [session.sessionToken, session.did, session.handle, session.role, session.createdAt, session.expiresAt || session.createdAt + 86_400_000],
      ).catch(() => {});
    }
  }

  public getSession(token: string): UserSession | undefined {
    if (!this.db) return undefined;
    const r = this.db.prepare('SELECT * FROM api_sessions WHERE token = ?').get(token) as any;
    if (!r) return undefined;
    return {
      did: r.did,
      handle: r.handle,
      displayName: r.display_name,
      avatar: r.avatar,
      sessionToken: r.token,
      role: r.role as any,
      createdAt: Number(r.created_at),
      expiresAt: Number(r.expires_at),
    };
  }

  public deleteSession(token: string): void {
    if (this.db) {
      this.db.prepare('DELETE FROM api_sessions WHERE token = ?').run(token);
    }
    if (this.pgPool) {
      this.pgPool.query('DELETE FROM user_sessions WHERE token = $1', [token]).catch(() => {});
    }
  }

  public getBalance(did: string): number {
    if (!this.db) return 0.0;
    const r = this.db.prepare('SELECT balance_sov FROM users WHERE did = ?').get(did) as any;
    return r ? Number(r.balance_sov || 0) : 0.0;
  }

  public creditBalance(did: string, amount: number): number {
    if (!this.db) return amount;
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT balance_sov FROM users WHERE did = ?').get(did) as any;
      if (!existing) {
        this.db.prepare(
          `INSERT INTO users (did, handle, display_name, avatar, avatar_bg, balance_sov, created_at, updated_at)
           VALUES (?, ?, ?, '👤', '#6366f1', ?, ?, ?)`,
        ).run(did, `u_${did.slice(-10)}`, did.slice(-10), amount, now, now);
        this.db.exec('COMMIT');
        return amount;
      }
      const next = Math.round((Number(existing.balance_sov || 0) + amount) * 10_000) / 10_000;
      this.db.prepare('UPDATE users SET balance_sov = ?, updated_at = ? WHERE did = ?').run(next, now, did);
      this.db.exec('COMMIT');
      return next;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  public transferAtomic(tx: WalletTransaction): { ok: boolean; fromBalance?: number; error?: string } {
    if (!this.db) return { ok: false, error: 'Database unavailable' };
    if (tx.senderDid === tx.recipientDid) {
      return { ok: false, error: 'Self-transfer is not allowed' };
    }
    const now = tx.timestamp || Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const sender = this.db.prepare('SELECT balance_sov FROM users WHERE did = ?').get(tx.senderDid) as any;
      const senderBal = sender ? Number(sender.balance_sov || 0) : 0.0;
      if (senderBal < tx.amount) {
        this.db.exec('ROLLBACK');
        return { ok: false, error: 'Insufficient SOV balance in sovereign vault.' };
      }
      const nextSender = Math.round((senderBal - tx.amount) * 10_000) / 10_000;
      this.db.prepare('UPDATE users SET balance_sov = ?, updated_at = ? WHERE did = ? AND balance_sov >= ?')
        .run(nextSender, now, tx.senderDid, tx.amount);

      const recip = this.db.prepare('SELECT balance_sov FROM users WHERE did = ?').get(tx.recipientDid) as any;
      if (!recip) {
        this.db.prepare(
          `INSERT INTO users (did, handle, display_name, avatar, avatar_bg, balance_sov, created_at, updated_at)
           VALUES (?, ?, ?, '👤', '#6366f1', ?, ?, ?)`,
        ).run(tx.recipientDid, `r_${tx.recipientDid.slice(-10)}`, 'Peer', tx.amount, now, now);
      } else {
        const nextRecip = Math.round((Number(recip.balance_sov || 0) + tx.amount) * 10_000) / 10_000;
        this.db.prepare('UPDATE users SET balance_sov = ?, updated_at = ? WHERE did = ?').run(nextRecip, now, tx.recipientDid);
      }

      this.db.prepare(
        `INSERT INTO token_transfers (id, from_did, to_did, amount_sov, fee_sov, tx_type, created_at)
         VALUES (?, ?, ?, ?, 0.0, ?, ?)`,
      ).run(tx.id, tx.senderDid, tx.recipientDid, tx.amount, tx.type || 'transfer', now);

      this.db.exec('COMMIT');
      return { ok: true, fromBalance: nextSender };
    } catch (e: any) {
      try { this.db.exec('ROLLBACK'); } catch {}
      return { ok: false, error: e?.message || 'Atomic transfer failed' };
    }
  }

  public getTransactions(did: string): WalletTransaction[] {
    if (!this.db) return [];
    return (this.db.prepare(
      `SELECT id, from_did, to_did, amount_sov, tx_type, created_at FROM token_transfers
       WHERE from_did = ? OR to_did = ? ORDER BY created_at ASC LIMIT 200`,
    ).all(did, did) as any[]).map((r) => ({
      id: r.id,
      senderDid: r.from_did,
      recipientDid: r.to_did,
      amount: Number(r.amount_sov),
      currency: 'SOV' as const,
      type: (r.tx_type || 'transfer') as any,
      timestamp: Number(r.created_at),
      status: 'confirmed' as const,
    }));
  }

  public listPosts(): PostRecord[] {
    if (!this.db) return [];
    return (this.db.prepare('SELECT * FROM posts ORDER BY created_at DESC').all() as any[]).map((r) => ({
      id: r.id,
      authorDid: r.author_did,
      authorHandle: r.author_handle,
      authorName: r.author_name,
      authorAvatar: r.author_avatar,
      content: r.content,
      mediaCid: r.media_cid || undefined,
      mediaType: (r.media_type || 'text') as any,
      mediaUrl: r.media_url || undefined,
      likesCount: Number(r.likes_count || 0),
      commentsCount: Number(r.comments_count || 0),
      reactions: JSON.parse(r.reactions_json || '{}'),
      userReactions: JSON.parse(r.user_reactions_json || '{}'),
      hlcTimestamp: r.hlc_timestamp || `${r.created_at}-0000`,
      signature: r.signature || undefined,
      isDeleted: Boolean(r.is_deleted),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }));
  }

  public upsertPost(post: PostRecord): void {
    if (!this.db) return;
    this.db.prepare(
      `INSERT OR REPLACE INTO posts (
         id, author_did, author_handle, author_name, author_avatar, content, media_cid, media_type, media_url,
         likes_count, comments_count, reactions_json, user_reactions_json, hlc_timestamp, signature, is_deleted, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      post.id,
      post.authorDid,
      post.authorHandle,
      post.authorName,
      post.authorAvatar,
      post.content,
      post.mediaCid || null,
      post.mediaType || 'text',
      post.mediaUrl || null,
      post.likesCount || 0,
      post.commentsCount || 0,
      JSON.stringify(post.reactions || {}),
      JSON.stringify(post.userReactions || {}),
      post.hlcTimestamp || '',
      post.signature || null,
      post.isDeleted ? 1 : 0,
      post.createdAt,
      post.updatedAt,
    );
  }

  public listComments(postId: string): CommentRecord[] {
    if (!this.db) return [];
    return (this.db.prepare('SELECT * FROM post_comments WHERE post_id = ? ORDER BY created_at ASC').all(postId) as any[]).map((r) => ({
      id: r.id,
      postId: r.post_id,
      authorDid: r.author_did,
      authorHandle: r.author_handle,
      authorName: r.author_name,
      authorAvatar: r.author_avatar,
      content: r.content,
      createdAt: Number(r.created_at),
    }));
  }

  public insertComment(c: CommentRecord): void {
    if (!this.db) return;
    this.db.prepare(
      `INSERT OR REPLACE INTO post_comments (id, post_id, author_did, author_handle, author_name, author_avatar, content, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(c.id, c.postId, c.authorDid, c.authorHandle, c.authorName, c.authorAvatar, c.content, c.createdAt);
  }

  public listMessagesForUser(userDid: string): ChatMessage[] {
    if (!this.db) return [];
    return (this.db.prepare('SELECT * FROM direct_messages WHERE sender_did = ? OR recipient_did = ? ORDER BY timestamp ASC').all(userDid, userDid) as any[]).map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      senderDid: r.sender_did,
      recipientDid: r.recipient_did,
      content: r.content,
      attachmentCid: r.attachment_cid || undefined,
      attachmentType: r.attachment_type || undefined,
      isDelivered: Boolean(r.is_delivered),
      isRead: Boolean(r.is_read),
      disappearingSeconds: r.disappearing_seconds ? Number(r.disappearing_seconds) : undefined,
      expiresAt: r.expires_at ? Number(r.expires_at) : undefined,
      timestamp: Number(r.timestamp),
    }));
  }

  public listThreadMessages(threadId: string): ChatMessage[] {
    if (!this.db) return [];
    return (this.db.prepare('SELECT * FROM direct_messages WHERE thread_id = ? ORDER BY timestamp ASC').all(threadId) as any[]).map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      senderDid: r.sender_did,
      recipientDid: r.recipient_did,
      content: r.content,
      attachmentCid: r.attachment_cid || undefined,
      attachmentType: r.attachment_type || undefined,
      isDelivered: Boolean(r.is_delivered),
      isRead: Boolean(r.is_read),
      disappearingSeconds: r.disappearing_seconds ? Number(r.disappearing_seconds) : undefined,
      expiresAt: r.expires_at ? Number(r.expires_at) : undefined,
      timestamp: Number(r.timestamp),
    }));
  }

  public insertMessage(m: ChatMessage): void {
    if (!this.db) return;
    this.db.prepare(
      `INSERT OR REPLACE INTO direct_messages (id, thread_id, sender_did, recipient_did, content, attachment_cid, attachment_type, is_delivered, is_read, disappearing_seconds, expires_at, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      m.id,
      m.threadId,
      m.senderDid,
      m.recipientDid,
      m.content,
      m.attachmentCid || null,
      m.attachmentType || null,
      m.isDelivered ? 1 : 0,
      m.isRead ? 1 : 0,
      m.disappearingSeconds ?? null,
      m.expiresAt ?? null,
      m.timestamp,
    );
  }

  public getMessageById(id: string): ChatMessage | undefined {
    if (!this.db) return undefined;
    const r = this.db.prepare('SELECT * FROM direct_messages WHERE id = ?').get(id) as any;
    if (!r) return undefined;
    return {
      id: r.id,
      threadId: r.thread_id,
      senderDid: r.sender_did,
      recipientDid: r.recipient_did,
      content: r.content,
      attachmentCid: r.attachment_cid || undefined,
      attachmentType: r.attachment_type || undefined,
      isDelivered: Boolean(r.is_delivered),
      isRead: Boolean(r.is_read),
      disappearingSeconds: r.disappearing_seconds ? Number(r.disappearing_seconds) : undefined,
      expiresAt: r.expires_at ? Number(r.expires_at) : undefined,
      timestamp: Number(r.timestamp),
    };
  }

  public markMessageRead(id: string): void {
    if (!this.db) return;
    this.db.prepare('UPDATE direct_messages SET is_read = 1 WHERE id = ?').run(id);
  }

  public async getUserByHandleAsync(cleanHandle: string): Promise<StoredAuthUserRow | undefined> {
    if (this.pgPool) {
      try {
        const res = await this.pgPool.query(
          "SELECT did, handle, display_name, avatar, role, pin_hash, public_key FROM users WHERE lower(ltrim(handle, '@')) = $1 LIMIT 1",
          [cleanHandle],
        );
        const r = res?.rows?.[0];
        if (r) {
          return {
            did: r.did,
            handle: String(r.handle).replace(/^@/, ''),
            displayName: r.display_name,
            avatar: r.avatar || '👤',
            role: (r.role || 'citizen') as any,
            pinHash: r.pin_hash || undefined,
            publicKey: r.public_key || undefined,
          };
        }
      } catch {}
    }
    return this.getUserByHandle(cleanHandle);
  }

  public async saveUserAsync(user: StoredAuthUserRow): Promise<void> {
    this.saveUser(user);
    if (this.pgPool) {
      const now = Date.now();
      try {
        await this.pgPool.query(
          `INSERT INTO users (did, handle, display_name, avatar, role, pin_hash, public_key, balance_sov, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 0.0, 'ACTIVE', $8, $9)
           ON CONFLICT (did) DO UPDATE SET
             handle = EXCLUDED.handle,
             display_name = EXCLUDED.display_name,
             avatar = EXCLUDED.avatar,
             pin_hash = COALESCE(EXCLUDED.pin_hash, users.pin_hash),
             updated_at = EXCLUDED.updated_at`,
          [user.did, user.handle, user.displayName, user.avatar, user.role, user.pinHash || null, user.publicKey || null, now, now],
        );
      } catch {}
    }
  }

  public async saveSessionAsync(session: UserSession): Promise<void> {
    this.saveSession(session);
    const ttlMs = Math.max(1000, (session.expiresAt || session.createdAt + 86_400_000) - Date.now());
    const redis = this.getRedis();
    if (redis) {
      try {
        await redis.set(`sovra:api:session:${session.sessionToken}`, JSON.stringify(session), 'PX', ttlMs);
      } catch {}
    }
  }

  public async getSessionAsync(token: string): Promise<UserSession | undefined> {
    const cleanToken = token.startsWith('Bearer ') ? token.slice(7).trim() : token.trim();
    if (!cleanToken) return undefined;
    const redis = this.getRedis();
    if (redis) {
      try {
        const raw = await redis.get(`sovra:api:session:${cleanToken}`);
        if (raw) {
          const parsed = JSON.parse(raw) as UserSession;
          if (!parsed.expiresAt || Date.now() <= parsed.expiresAt) {
            return parsed;
          }
          await redis.del(`sovra:api:session:${cleanToken}`);
          return undefined;
        }
      } catch {}
    }
    if (this.pgPool) {
      try {
        const res = await this.pgPool.query('SELECT * FROM user_sessions WHERE token = $1 LIMIT 1', [cleanToken]);
        const r = res?.rows?.[0];
        if (r) {
          return {
            did: r.did,
            handle: r.handle,
            displayName: r.display_name || r.handle,
            avatar: r.avatar || '👤',
            sessionToken: r.token,
            role: (r.role || 'citizen') as any,
            createdAt: Number(r.created_at),
            expiresAt: Number(r.expires_at),
          };
        }
      } catch {}
    }
    return this.getSession(cleanToken);
  }

  public async deleteSessionAsync(token: string): Promise<void> {
    this.deleteSession(token);
    const redis = this.getRedis();
    if (redis) {
      try {
        await redis.del(`sovra:api:session:${token}`);
      } catch {}
    }
  }

  public async getBalanceAsync(did: string): Promise<number> {
    if (this.pgPool) {
      try {
        const res = await this.pgPool.query('SELECT balance_sov FROM users WHERE did = $1 LIMIT 1', [did]);
        if (res?.rows?.[0]) return Number(res.rows[0].balance_sov || 0);
      } catch {}
    }
    return this.getBalance(did);
  }

  public async transferAtomicAsync(tx: WalletTransaction): Promise<{ ok: boolean; fromBalance?: number; error?: string }> {
    return this.transferAtomic(tx);
  }

  public async getTransactionsAsync(did: string): Promise<WalletTransaction[]> {
    if (this.pgPool) {
      try {
        const res = await this.pgPool.query(
          'SELECT id, from_did, to_did, amount_sov, tx_type, created_at FROM token_transfers WHERE from_did = $1 OR to_did = $1 ORDER BY created_at ASC LIMIT 200',
          [did],
        );
        if (Array.isArray(res?.rows)) {
          return res.rows.map((r: any) => ({
            id: r.id,
            senderDid: r.from_did,
            recipientDid: r.to_did,
            amount: Number(r.amount_sov),
            currency: 'SOV' as const,
            type: (r.tx_type || 'transfer') as any,
            timestamp: Number(r.created_at),
            status: 'confirmed' as const,
          }));
        }
      } catch {}
    }
    return this.getTransactions(did);
  }
}

export const apiDurableStore = new ApiDurableStore();
