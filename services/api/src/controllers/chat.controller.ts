/**
 * 👑 SOVRA PROTOCOL - MODULAR CHAT & E2EE MESSAGING CONTROLLER
 * File: services/api/src/controllers/chat.controller.ts
 *
 * Implements:
 * 1. Peer-to-Peer Encrypted Direct Messaging Channels
 * 2. Delivery & Read Receipts
 * 3. Media Attachments with UnixFS CIDs
 * 4. Disappearing Messages & Thread Timers
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { apiDurableStore } from '../storage/api-durable-store.js';

export interface ChatMessage {
  id: string;
  threadId: string;
  senderDid: string;
  recipientDid: string;
  content: string;
  attachmentCid?: string | undefined;
  attachmentType?: string | undefined;
  isDelivered: boolean;
  isRead: boolean;
  disappearingSeconds?: number | undefined;
  expiresAt?: number | undefined;
  timestamp: number;
}

export interface ChatThread {
  threadId: string;
  participants: string[];
  lastMessageSnippet: string;
  lastMessageTimestamp: number;
  unreadCount: number;
}

export class ChatController {
  private messages: ChatMessage[] = [];

  constructor() {
    this.seedDefaultChat();
  }

  private seedDefaultChat(): void {
    const genesisTime = Date.now() - 1800000;
    this.messages.push({
      id: 'msg_genesis_001',
      threadId: 'thread_support_genesis',
      senderDid: 'did:sovra:mesh_support',
      recipientDid: 'default_user',
      content: 'Welcome to your private encrypted chat. Messages between nodes are end-to-end encrypted with Noise_XX protocol.',
      isDelivered: true,
      isRead: true,
      timestamp: genesisTime,
    });
  }

  private sendJson(res: ServerResponse, statusCode: number, data: any): void {
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    });
    res.end(JSON.stringify(data));
  }

  private async parseJsonBody<T = any>(req: IncomingMessage): Promise<T> {
    if ((req as any).rawBody !== undefined) {
      const data = (req as any).rawBody;
      return data ? JSON.parse(data) : ({} as T);
    }
    return new Promise((resolve, reject) => {
      let data = '';
      req.on('data', chunk => {
        data += chunk;
      });
      req.on('end', () => {
        (req as any).rawBody = data;
        try {
          resolve(data ? JSON.parse(data) : ({} as T));
        } catch (e) {
          reject(e);
        }
      });
      req.on('error', reject);
    });
  }

  /**
   * GET /api/chat/threads: Returns all active threads for user.
   */
  public handleGetThreads(req: IncomingMessage, res: ServerResponse): void {
    const principal = (req as any).principal;
    if (!principal?.did) {
      return this.sendJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required' });
    }
    const userDid = principal.did;

    const storedMsgs = apiDurableStore.listMessagesForUser(userDid);
    const sourceMsgs = storedMsgs.length > 0 ? storedMsgs : this.messages;
    const threadMap = new Map<string, ChatThread>();
    for (const msg of sourceMsgs) {
      if (msg.senderDid === userDid || msg.recipientDid === userDid) {
        const otherDid = msg.senderDid === userDid ? msg.recipientDid : msg.senderDid;
        const threadId = msg.threadId;

        const existing = threadMap.get(threadId);
        if (!existing || msg.timestamp > existing.lastMessageTimestamp) {
          threadMap.set(threadId, {
            threadId,
            participants: [userDid, otherDid],
            lastMessageSnippet: msg.content.substring(0, 60),
            lastMessageTimestamp: msg.timestamp,
            unreadCount: !msg.isRead && msg.recipientDid === userDid ? 1 : 0,
          });
        }
      }
    }

    this.sendJson(res, 200, {
      ok: true,
      threads: Array.from(threadMap.values()).sort((a, b) => b.lastMessageTimestamp - a.lastMessageTimestamp),
    });
  }

  /**
   * GET /api/chat/messages/:threadId: Returns messages in thread.
   */
  public handleGetMessages(req: IncomingMessage, res: ServerResponse, threadId: string): void {
    const principal = (req as any).principal;
    if (!principal?.did) {
      return this.sendJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required' });
    }
    const cleanThreadId = String(threadId || '').trim();
    if (!cleanThreadId || /%25/i.test(cleanThreadId)) {
      return this.sendJson(res, 400, { ok: false, error: 'Invalid threadId parameter' });
    }
    const dbMsgs = apiDurableStore.listThreadMessages(cleanThreadId);
    const threadMessages = dbMsgs.length > 0 ? dbMsgs : this.messages.filter(m => m.threadId === cleanThreadId);
    if (threadMessages.length > 0) {
      if (!threadMessages.some(m => m.senderDid === principal.did || m.recipientDid === principal.did)) {
        return this.sendJson(res, 403, { ok: false, error: 'Forbidden: You are not a participant of this thread' });
      }
    } else {
      const secondDidIdx = cleanThreadId.indexOf('_did:');
      const isPairwiseParticipant =
        secondDidIdx > 0 &&
        (cleanThreadId.slice(0, secondDidIdx) === principal.did || cleanThreadId.slice(secondDidIdx + 1) === principal.did);
      if (!isPairwiseParticipant) {
        return this.sendJson(res, 403, { ok: false, error: 'Forbidden: You are not a participant of this thread' });
      }
    }
    this.sendJson(res, 200, {
      ok: true,
      threadId: cleanThreadId,
      messages: threadMessages,
    });
  }

  /**
   * POST /api/chat/messages: Send direct message.
   */
  public async handleSendMessage(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const principal = (req as any).principal;
      if (!principal?.did) {
        return this.sendJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required' });
      }

      const body = await this.parseJsonBody(req);
      const { recipientDid, content, attachmentCid, attachmentType, disappearingSeconds } = body;

      if (!recipientDid || !content || content.trim().length === 0) {
        return this.sendJson(res, 400, {
          ok: false,
          error: 'Recipient DID and non-empty content required.',
        });
      }

      const senderDid = principal.did;
      if (body.senderDid && body.senderDid !== senderDid) {
        return this.sendJson(res, 403, { ok: false, error: 'Forbidden: Sender DID mismatch' });
      }

      // Deterministic pairwise thread ID
      const threadId = [senderDid, recipientDid].sort().join('_');

      const msg: ChatMessage = {
        id: `msg_${crypto.randomBytes(12).toString('hex')}`,
        threadId,
        senderDid,
        recipientDid,
        content: content.trim(),
        attachmentCid,
        attachmentType,
        isDelivered: true,
        isRead: false,
        disappearingSeconds: disappearingSeconds || undefined,
        expiresAt: disappearingSeconds ? Date.now() + disappearingSeconds * 1000 : undefined,
        timestamp: Date.now(),
      };

      this.messages.push(msg);
      apiDurableStore.insertMessage(msg);

      this.sendJson(res, 201, {
        ok: true,
        message: msg,
      });
    } catch (err: any) {
      this.sendJson(res, 500, { ok: false, error: err.message || 'Send message failed.' });
    }
  }

  /**
   * POST /api/chat/messages/:id/read: Mark message as read.
   */
  public handleMarkRead(req: IncomingMessage, res: ServerResponse, messageId: string): void {
    const principal = (req as any).principal;
    if (!principal?.did) {
      return this.sendJson(res, 401, { ok: false, error: 'Unauthorized: Authentication required' });
    }
    const msg = this.messages.find(m => m.id === messageId) || apiDurableStore.getMessageById(messageId);
    if (!msg) {
      return this.sendJson(res, 404, { ok: false, error: 'Message not found.' });
    }
    if (msg.recipientDid !== principal.did && msg.senderDid !== principal.did) {
      return this.sendJson(res, 403, { ok: false, error: 'Forbidden: Cannot modify read status for another user message' });
    }

    msg.isRead = true;
    apiDurableStore.markMessageRead(messageId);
    this.sendJson(res, 200, { ok: true, messageId, isRead: true });
  }
}

export const chatController = new ChatController();
