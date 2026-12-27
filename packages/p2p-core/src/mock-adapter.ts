import {
  MESSAGE_RETENTION_MS,
  base64UrlToBytes,
  bytesToBase64Url,
  clampMessageTimestamp,
  compareMessages,
  decodeRoomInvite,
  derivePeerId,
  encodeRoomInvite,
  exportPrivateKeyJwk,
  exportPublicKeyJwk,
  formatFingerprint,
  generateIdentityKeyPair,
  generateRoomSecret,
  hashRoomTopic,
  importPrivateKeyJwk,
  isMessageExpired,
  signData,
  type ChatMessage,
  type CreateRoomOptions,
  type ListMessagesOptions,
  type ManualSignalPayload,
  type PeerIdentity,
  type PeerInfo,
  type Room,
  type TransportAdapter,
  type TransportEvent,
  type TransportEventListener,
  type Unsubscribe,
} from '@rogue-network/shared';
import {
  MemoryStore,
  type StorageStore,
  type StoredIdentity,
} from './storage.js';

type MockBusPacket =
  | {
      type: 'join';
      roomId: string;
      topicHash: string;
      peer: PeerIdentity;
    }
  | {
      type: 'leave';
      roomId: string;
      peerId: string;
    }
  | {
      type: 'profile';
      roomId: string;
      peer: PeerIdentity;
    }
  | {
      type: 'message';
      roomId: string;
      message: ChatMessage;
    }
  | {
      type: 'ack';
      roomId: string;
      messageId: string;
      receiverId: string;
    }
  | {
      type: 'sync:manifest';
      roomId: string;
      senderId: string;
      messageIds: string[];
    }
  | {
      type: 'sync:batch';
      roomId: string;
      senderId: string;
      messages: ChatMessage[];
    };

type MockBusListener = (packet: MockBusPacket) => void;

/**
 * Shared in-memory pub/sub bus allowing multiple MockTransportAdapter instances
 * to communicate directly in tests or single-tab demos.
 */
export class MockTransportBus {
  private listeners = new Set<MockBusListener>();

  subscribe(listener: MockBusListener): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(packet: MockBusPacket): void {
    const snapshot = Array.from(this.listeners);
    for (const listener of snapshot) {
      listener(packet);
    }
  }
}

export interface MockTransportAdapterOptions {
  storage?: StorageStore;
  bus?: MockTransportBus;
  /** Enable cross-tab communication via BroadcastChannel when available. */
  useBroadcastChannel?: boolean;
  /** BroadcastChannel name (default: "rogue-network-mock-v1"). */
  channelName?: string;
  /** Initial display name for a newly generated identity. */
  defaultDisplayName?: string;
  /** Rolling message retention window in ms (default: 7 days / MESSAGE_RETENTION_MS). */
  retentionMs?: number;
  /** Periodic pruning interval in ms (default: 15 minutes; set 0 to disable periodic timer). */
  pruneIntervalMs?: number;
  /** Optional clock provider (defaults to Date.now, primarily for deterministic tests). */
  nowFn?: () => number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeManualToken(payload: Omit<ManualSignalPayload, 'encoded'>): ManualSignalPayload {
  const json = JSON.stringify({ v: 1, ...payload });
  const encoded = bytesToBase64Url(textEncoder.encode(json));
  return { ...payload, encoded };
}

function decodeManualToken(signal: string): Omit<ManualSignalPayload, 'encoded'> {
  const trimmed = signal.trim();
  let raw: unknown;
  try {
    if (trimmed.startsWith('{')) {
      raw = JSON.parse(trimmed);
    } else {
      raw = JSON.parse(textDecoder.decode(base64UrlToBytes(trimmed)));
    }
  } catch (error) {
    throw new Error(
      `Invalid manual signal payload: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!raw || typeof raw !== 'object') {
    throw new Error('Manual signal must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.type !== 'offer' && obj.type !== 'answer') {
    throw new Error('Manual signal type must be "offer" or "answer".');
  }
  if (
    typeof obj.roomId !== 'string' ||
    typeof obj.peerId !== 'string' ||
    typeof obj.sdp !== 'string' ||
    typeof obj.createdAt !== 'number'
  ) {
    throw new Error('Manual signal is missing required fields.');
  }

  return {
    type: obj.type,
    roomId: obj.roomId,
    peerId: obj.peerId,
    sdp: obj.sdp,
    createdAt: obj.createdAt,
  };
}

function toPublicIdentity(stored: StoredIdentity): PeerIdentity {
  return {
    peerId: stored.peerId,
    fingerprint: stored.fingerprint,
    displayName: stored.displayName,
    publicKeyJwk: stored.publicKeyJwk,
    createdAt: stored.createdAt,
  };
}

function createMessagePreview(content: string): string {
  const trimmed = content.trim();
  return trimmed.length > 80 ? `${trimmed.slice(0, 77)}...` : trimmed;
}

/**
 * In-memory + optional BroadcastChannel TransportAdapter for UI development
 * and deterministic multi-peer testing.
 */
export class MockTransportAdapter implements TransportAdapter {
  private readonly storage: StorageStore;
  private readonly bus?: MockTransportBus;
  private readonly useBroadcastChannel: boolean;
  private readonly channelName: string;
  private readonly defaultDisplayName: string;
  private readonly retentionMs: number;
  private readonly pruneIntervalMs: number;
  private readonly nowFn: () => number;

  private identity: StoredIdentity | null = null;
  private privateKey: CryptoKey | null = null;
  private initialized = false;
  private destroyed = false;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;

  private listeners = new Set<TransportEventListener>();
  private activeRooms = new Set<string>();
  private peersByRoom = new Map<string, Map<string, PeerInfo>>();
  private busUnsubscribe: Unsubscribe | null = null;
  private broadcastChannel: BroadcastChannel | null = null;

  constructor(options: MockTransportAdapterOptions = {}) {
    this.storage = options.storage ?? new MemoryStore();
    this.bus = options.bus;
    this.useBroadcastChannel = options.useBroadcastChannel ?? false;
    this.channelName = options.channelName ?? 'rogue-network-mock-v1';
    this.defaultDisplayName = options.defaultDisplayName ?? 'Mock Peer';
    this.retentionMs = options.retentionMs ?? MESSAGE_RETENTION_MS;
    this.pruneIntervalMs = options.pruneIntervalMs ?? 15 * 60 * 1000;
    this.nowFn = options.nowFn ?? Date.now;
  }

  async init(): Promise<PeerIdentity> {
    if (this.initialized && this.identity) {
      return toPublicIdentity(this.identity);
    }

    this.destroyed = false;
    await this.storage.init();

    let stored = await this.storage.getIdentity();
    if (!stored) {
      const keyPair = await generateIdentityKeyPair();
      const publicKeyJwk = await exportPublicKeyJwk(keyPair.publicKey);
      const privateKeyJwk = await exportPrivateKeyJwk(keyPair.privateKey);
      const peerId = await derivePeerId(publicKeyJwk);
      const fingerprint = formatFingerprint(peerId);

      stored = {
        peerId,
        fingerprint,
        displayName: this.defaultDisplayName,
        publicKeyJwk,
        privateKeyJwk,
        createdAt: Date.now(),
      };
      await this.storage.saveIdentity(stored);
    }

    this.identity = stored;
    this.privateKey = await importPrivateKeyJwk(stored.privateKeyJwk);

    if (this.bus) {
      this.busUnsubscribe = this.bus.subscribe((packet) => {
        void this.handlePacket(packet);
      });
    }

    if (
      this.useBroadcastChannel &&
      typeof globalThis.BroadcastChannel !== 'undefined'
    ) {
      this.broadcastChannel = new globalThis.BroadcastChannel(this.channelName);
      this.broadcastChannel.onmessage = (event: MessageEvent<MockBusPacket>) => {
        if (event.data) {
          void this.handlePacket(event.data);
        }
      };
    }

    this.initialized = true;
    const publicIdentity = toPublicIdentity(stored);
    this.emit({ type: 'identity:updated', identity: publicIdentity });

    await this.pruneExpired();
    this.startPruneTimer();

    const existingRooms = await this.storage.listRooms();
    for (const room of existingRooms) {
      await this.activateRoom(room);
    }

    return publicIdentity;
  }

  async getIdentity(): Promise<PeerIdentity> {
    const stored = await this.requireIdentity();
    return toPublicIdentity(stored);
  }

  async updateDisplayName(displayName: string): Promise<PeerIdentity> {
    const trimmed = displayName.trim();
    if (!trimmed) {
      throw new Error('Display name cannot be empty.');
    }
    const stored = await this.requireIdentity();
    const updated: StoredIdentity = { ...stored, displayName: trimmed };
    await this.storage.saveIdentity(updated);
    this.identity = updated;

    const publicIdentity = toPublicIdentity(updated);
    this.emit({ type: 'identity:updated', identity: publicIdentity });

    for (const roomId of this.activeRooms) {
      this.publish({
        type: 'profile',
        roomId,
        peer: publicIdentity,
      });
    }

    return publicIdentity;
  }

  async listRooms(): Promise<Room[]> {
    await this.requireIdentity();
    return this.storage.listRooms();
  }

  async createRoom(
    name: string,
    options: CreateRoomOptions = {},
  ): Promise<{ room: Room; inviteCode: string }> {
    const stored = await this.requireIdentity();
    const trimmedName = name.trim();
    if (!trimmedName) {
      throw new Error('Room name cannot be empty.');
    }

    const roomId = options.roomId?.trim() || globalThis.crypto.randomUUID();
    const secret = options.secret?.trim() || generateRoomSecret();
    const topicHash = await hashRoomTopic(roomId, secret);
    const now = Date.now();
    const inviteCode = encodeRoomInvite({
      version: 1,
      roomId,
      roomName: trimmedName,
      secret,
      createdBy: stored.displayName,
      createdAt: now,
    });

    const room: Room = {
      id: roomId,
      name: trimmedName,
      topicHash,
      secret,
      createdAt: now,
      updatedAt: now,
      unreadCount: 0,
      connectionState: 'signaling',
      peerCount: 0,
      inviteCode,
    };

    await this.storage.saveRoom(room);
    this.emit({ type: 'room:created', room });
    await this.activateRoom(room);

    const latest = (await this.storage.getRoom(roomId)) ?? room;
    return { room: latest, inviteCode };
  }

  async joinRoom(inviteCodeOrUrl: string): Promise<Room> {
    await this.requireIdentity();
    const invite = decodeRoomInvite(inviteCodeOrUrl);
    const existing = await this.storage.getRoom(invite.roomId);

    if (existing) {
      await this.activateRoom(existing);
      return (await this.storage.getRoom(existing.id)) ?? existing;
    }

    const topicHash = await hashRoomTopic(invite.roomId, invite.secret);
    const now = Date.now();
    const inviteCode = encodeRoomInvite(invite);

    const room: Room = {
      id: invite.roomId,
      name: invite.roomName,
      topicHash,
      secret: invite.secret,
      createdAt: now,
      updatedAt: now,
      unreadCount: 0,
      connectionState: 'signaling',
      peerCount: 0,
      inviteCode,
    };

    await this.storage.saveRoom(room);
    this.emit({ type: 'room:created', room });
    await this.activateRoom(room);

    return (await this.storage.getRoom(room.id)) ?? room;
  }

  async leaveRoom(roomId: string): Promise<void> {
    const stored = await this.requireIdentity();
    const room = await this.storage.getRoom(roomId);
    if (!room) {
      return;
    }

    if (this.activeRooms.has(roomId)) {
      this.publish({
        type: 'leave',
        roomId,
        peerId: stored.peerId,
      });
      this.activeRooms.delete(roomId);
    }

    const peers = this.peersByRoom.get(roomId);
    if (peers) {
      for (const peerId of peers.keys()) {
        this.emit({ type: 'peer:left', roomId, peerId });
      }
      this.peersByRoom.delete(roomId);
    }

    const updated: Room = {
      ...room,
      connectionState: 'offline',
      peerCount: 0,
      updatedAt: Date.now(),
    };
    await this.storage.saveRoom(updated);
    this.emit({ type: 'room:connection', roomId, state: 'offline' });
    this.emit({ type: 'room:updated', room: updated });
  }

  async deleteRoom(roomId: string): Promise<void> {
    await this.leaveRoom(roomId);
    await this.storage.deleteRoom(roomId);
    this.emit({ type: 'room:deleted', roomId });
  }

  async listMessages(
    roomId: string,
    options?: ListMessagesOptions,
  ): Promise<ChatMessage[]> {
    await this.requireIdentity();
    const now = this.nowFn();
    const messages = await this.storage.listMessages(roomId, options);
    return messages
      .filter((m) => !isMessageExpired(m.timestamp, now, this.retentionMs))
      .sort(compareMessages);
  }

  async sendMessage(roomId: string, content: string): Promise<ChatMessage> {
    const stored = await this.requireIdentity();
    const room = await this.storage.getRoom(roomId);
    if (!room) {
      throw new Error(`Room not found: ${roomId}`);
    }

    const id = globalThis.crypto.randomUUID();
    const timestamp = this.nowFn();
    const canonical = JSON.stringify({
      id,
      roomId,
      senderId: stored.peerId,
      content,
      timestamp,
    });
    const signature = this.privateKey
      ? await signData(this.privateKey, canonical)
      : undefined;

    const peerCount = this.peersByRoom.get(roomId)?.size ?? 0;
    const message: ChatMessage = {
      id,
      roomId,
      senderId: stored.peerId,
      senderName: stored.displayName,
      senderFingerprint: stored.fingerprint,
      content,
      timestamp,
      status: peerCount > 0 ? 'sent' : 'pending',
      encrypted: true,
      signature,
    };

    await this.storage.saveMessage(message);

    const updatedRoom: Room = {
      ...room,
      lastMessageAt: timestamp,
      lastMessagePreview: createMessagePreview(content),
      updatedAt: timestamp,
    };
    await this.storage.saveRoom(updatedRoom);

    this.emit({ type: 'message:received', roomId, message });
    this.emit({ type: 'room:updated', room: updatedRoom });

    if (peerCount > 0 && this.activeRooms.has(roomId)) {
      this.publish({
        type: 'message',
        roomId,
        message,
      });
    }

    return message;
  }

  async getPeers(roomId: string): Promise<PeerInfo[]> {
    await this.requireIdentity();
    const peers = this.peersByRoom.get(roomId);
    return peers ? Array.from(peers.values()) : [];
  }

  async createManualOffer(roomId: string): Promise<ManualSignalPayload> {
    const stored = await this.requireIdentity();
    const room = await this.storage.getRoom(roomId);
    if (!room) {
      throw new Error(`Room not found: ${roomId}`);
    }
    return encodeManualToken({
      type: 'offer',
      roomId,
      peerId: stored.peerId,
      sdp: `v=0\r\no=mock-offer ${Date.now()} 1 IN IP4 127.0.0.1\r\ns=${roomId}\r\n`,
      createdAt: Date.now(),
    });
  }

  async acceptManualOffer(
    roomId: string,
    offerSignal: string,
  ): Promise<ManualSignalPayload> {
    const stored = await this.requireIdentity();
    const room = await this.storage.getRoom(roomId);
    if (!room) {
      throw new Error(`Room not found: ${roomId}`);
    }

    const decoded = decodeManualToken(offerSignal);
    if (decoded.type !== 'offer' || decoded.roomId !== roomId) {
      throw new Error('Manual offer does not match room or type.');
    }

    await this.registerManualPeer(roomId, decoded.peerId);

    return encodeManualToken({
      type: 'answer',
      roomId,
      peerId: stored.peerId,
      sdp: `v=0\r\no=mock-answer ${Date.now()} 1 IN IP4 127.0.0.1\r\ns=${roomId}\r\n`,
      createdAt: Date.now(),
    });
  }

  async acceptManualAnswer(
    roomId: string,
    answerSignal: string,
  ): Promise<void> {
    await this.requireIdentity();
    const room = await this.storage.getRoom(roomId);
    if (!room) {
      throw new Error(`Room not found: ${roomId}`);
    }

    const decoded = decodeManualToken(answerSignal);
    if (decoded.type !== 'answer' || decoded.roomId !== roomId) {
      throw new Error('Manual answer does not match room or type.');
    }

    await this.registerManualPeer(roomId, decoded.peerId);
  }

  subscribe(listener: TransportEventListener): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async destroy(): Promise<void> {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.stopPruneTimer();

    const roomIds = Array.from(this.activeRooms);
    for (const roomId of roomIds) {
      if (this.identity) {
        this.publish({
          type: 'leave',
          roomId,
          peerId: this.identity.peerId,
        });
      }
    }

    this.activeRooms.clear();
    this.peersByRoom.clear();

    if (this.busUnsubscribe) {
      this.busUnsubscribe();
      this.busUnsubscribe = null;
    }

    if (this.broadcastChannel) {
      this.broadcastChannel.close();
      this.broadcastChannel = null;
    }

    this.listeners.clear();
    this.initialized = false;
    await this.storage.close();
  }

  // -------------------------------------------------------------------------
  // Internal helpers
  // -------------------------------------------------------------------------

  private async requireIdentity(): Promise<StoredIdentity> {
    if (!this.initialized || !this.identity) {
      await this.init();
    }
    if (!this.identity) {
      throw new Error('MockTransportAdapter identity is not initialized.');
    }
    return this.identity;
  }

  private startPruneTimer(): void {
    this.stopPruneTimer();
    if (this.pruneIntervalMs <= 0) {
      return;
    }
    this.pruneTimer = setInterval(() => {
      void this.pruneExpired();
    }, this.pruneIntervalMs);
    if (
      this.pruneTimer &&
      typeof this.pruneTimer === 'object' &&
      'unref' in this.pruneTimer &&
      typeof this.pruneTimer.unref === 'function'
    ) {
      this.pruneTimer.unref();
    }
  }

  private stopPruneTimer(): void {
    if (this.pruneTimer !== null) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
  }

  private async pruneExpired(): Promise<number> {
    if (this.destroyed) {
      return 0;
    }
    const cutoff = this.nowFn() - this.retentionMs;
    const prunedCount = await this.storage.pruneExpiredMessages(cutoff);
    if (prunedCount > 0) {
      this.emit({ type: 'messages:pruned', prunedCount });
    }
    return prunedCount;
  }

  private emit(event: TransportEvent): void {
    if (this.destroyed) {
      return;
    }
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber exceptions.
      }
    }
  }

  private publish(packet: MockBusPacket): void {
    if (this.destroyed) {
      return;
    }
    this.bus?.publish(packet);
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage(packet);
      } catch {
        // Ignore closed channel errors.
      }
    }
  }

  private async activateRoom(room: Room): Promise<void> {
    const stored = await this.requireIdentity();
    this.activeRooms.add(room.id);
    if (!this.peersByRoom.has(room.id)) {
      this.peersByRoom.set(room.id, new Map());
    }

    const peerCount = this.peersByRoom.get(room.id)?.size ?? 0;
    const state = peerCount > 0 ? 'connected' : 'signaling';
    const updated: Room = {
      ...room,
      connectionState: state,
      peerCount,
      updatedAt: Date.now(),
    };
    await this.storage.saveRoom(updated);
    this.emit({ type: 'room:connection', roomId: room.id, state });
    this.emit({ type: 'room:updated', room: updated });

    this.publish({
      type: 'join',
      roomId: room.id,
      topicHash: room.topicHash,
      peer: toPublicIdentity(stored),
    });

    await this.pruneExpired();
    const now = this.nowFn();
    const localMessages = (await this.storage.listMessages(room.id))
      .filter((m) => !isMessageExpired(m.timestamp, now, this.retentionMs))
      .sort(compareMessages);
    this.publish({
      type: 'sync:manifest',
      roomId: room.id,
      senderId: stored.peerId,
      messageIds: localMessages.map((m) => m.id),
    });
  }

  private async registerManualPeer(
    roomId: string,
    peerId: string,
  ): Promise<void> {
    let peers = this.peersByRoom.get(roomId);
    if (!peers) {
      peers = new Map();
      this.peersByRoom.set(roomId, peers);
    }

    const now = Date.now();
    const peerInfo: PeerInfo = {
      peerId,
      displayName: `Peer ${peerId.slice(0, 6)}`,
      fingerprint: peerId.length >= 16 ? formatFingerprint(peerId) : peerId,
      connectionState: 'connected',
      transport: 'manual',
      joinedAt: now,
      lastSeenAt: now,
    };

    const isNew = !peers.has(peerId);
    peers.set(peerId, peerInfo);
    this.emit({
      type: isNew ? 'peer:joined' : 'peer:updated',
      roomId,
      peer: peerInfo,
    });

    await this.updateRoomConnectionMeta(roomId);
  }

  private async updateRoomConnectionMeta(roomId: string): Promise<void> {
    const room = await this.storage.getRoom(roomId);
    if (!room) {
      return;
    }
    const peerCount = this.peersByRoom.get(roomId)?.size ?? 0;
    const state = !this.activeRooms.has(roomId)
      ? 'offline'
      : peerCount > 0
        ? 'connected'
        : 'signaling';

    const updated: Room = {
      ...room,
      peerCount,
      connectionState: state,
      updatedAt: Date.now(),
    };
    await this.storage.saveRoom(updated);
    this.emit({ type: 'room:connection', roomId, state });
    this.emit({ type: 'room:updated', room: updated });
  }

  private async handlePacket(packet: MockBusPacket): Promise<void> {
    if (this.destroyed || !this.identity) {
      return;
    }
    if (!this.activeRooms.has(packet.roomId)) {
      return;
    }

    const selfId = this.identity.peerId;

    switch (packet.type) {
      case 'join': {
        if (packet.peer.peerId === selfId) {
          return;
        }
        const room = await this.storage.getRoom(packet.roomId);
        if (!room || room.topicHash !== packet.topicHash) {
          return;
        }
        let peers = this.peersByRoom.get(packet.roomId);
        if (!peers) {
          peers = new Map();
          this.peersByRoom.set(packet.roomId, peers);
        }
        const isNew = !peers.has(packet.peer.peerId);
        const now = Date.now();
        const peerInfo: PeerInfo = {
          peerId: packet.peer.peerId,
          displayName: packet.peer.displayName,
          fingerprint: packet.peer.fingerprint,
          publicKeyJwk: packet.peer.publicKeyJwk,
          connectionState: 'connected',
          transport: 'trystero',
          joinedAt: peers.get(packet.peer.peerId)?.joinedAt ?? now,
          lastSeenAt: now,
        };
        peers.set(packet.peer.peerId, peerInfo);

        this.emit({
          type: isNew ? 'peer:joined' : 'peer:updated',
          roomId: packet.roomId,
          peer: peerInfo,
        });
        await this.updateRoomConnectionMeta(packet.roomId);

        if (isNew) {
          // Introduce ourselves back and exchange sync manifest.
          this.publish({
            type: 'join',
            roomId: packet.roomId,
            topicHash: room.topicHash,
            peer: toPublicIdentity(this.identity),
          });
          await this.pruneExpired();
          const now = this.nowFn();
          const localMessages = (await this.storage.listMessages(packet.roomId))
            .filter((m) => !isMessageExpired(m.timestamp, now, this.retentionMs))
            .sort(compareMessages);
          this.publish({
            type: 'sync:manifest',
            roomId: packet.roomId,
            senderId: selfId,
            messageIds: localMessages.map((m) => m.id),
          });
        }
        break;
      }

      case 'leave': {
        if (packet.peerId === selfId) {
          return;
        }
        const peers = this.peersByRoom.get(packet.roomId);
        if (peers?.delete(packet.peerId)) {
          this.emit({
            type: 'peer:left',
            roomId: packet.roomId,
            peerId: packet.peerId,
          });
          await this.updateRoomConnectionMeta(packet.roomId);
        }
        break;
      }

      case 'profile': {
        if (packet.peer.peerId === selfId) {
          return;
        }
        const peers = this.peersByRoom.get(packet.roomId);
        const existing = peers?.get(packet.peer.peerId);
        if (peers && existing) {
          const updatedPeer: PeerInfo = {
            ...existing,
            displayName: packet.peer.displayName,
            lastSeenAt: Date.now(),
          };
          peers.set(packet.peer.peerId, updatedPeer);
          this.emit({
            type: 'peer:updated',
            roomId: packet.roomId,
            peer: updatedPeer,
          });
        }
        break;
      }

      case 'message': {
        if (packet.message.senderId === selfId) {
          return;
        }
        const now = this.nowFn();
        if (isMessageExpired(packet.message.timestamp, now, this.retentionMs)) {
          return;
        }
        const incoming: ChatMessage = {
          ...packet.message,
          timestamp: clampMessageTimestamp(packet.message.timestamp, now),
          status: 'delivered',
        };
        const result = await this.storage.saveMessage(incoming);
        if (result.saved) {
          const room = await this.storage.getRoom(packet.roomId);
          if (room) {
            const updatedRoom: Room = {
              ...room,
              lastMessageAt: Math.max(
                room.lastMessageAt ?? 0,
                incoming.timestamp,
              ),
              lastMessagePreview: createMessagePreview(incoming.content),
              unreadCount: room.unreadCount + 1,
              updatedAt: Date.now(),
            };
            await this.storage.saveRoom(updatedRoom);
            this.emit({ type: 'room:updated', room: updatedRoom });
          }
          this.emit({
            type: 'message:received',
            roomId: packet.roomId,
            message: result.message,
          });
        }

        this.publish({
          type: 'ack',
          roomId: packet.roomId,
          messageId: incoming.id,
          receiverId: selfId,
        });
        break;
      }

      case 'ack': {
        if (packet.receiverId === selfId) {
          return;
        }
        const existing = await this.storage.getMessage(
          packet.roomId,
          packet.messageId,
        );
        if (
          existing &&
          existing.senderId === selfId &&
          existing.status !== 'delivered'
        ) {
          const updated: ChatMessage = { ...existing, status: 'delivered' };
          await this.storage.updateMessage(updated);
          this.emit({
            type: 'message:updated',
            roomId: packet.roomId,
            message: updated,
          });
        }
        break;
      }

      case 'sync:manifest': {
        if (packet.senderId === selfId) {
          return;
        }
        await this.pruneExpired();
        const now = this.nowFn();
        const known = new Set(packet.messageIds);
        const localMessages = (await this.storage.listMessages(packet.roomId))
          .filter((m) => !isMessageExpired(m.timestamp, now, this.retentionMs))
          .sort(compareMessages);
        const missing = localMessages.filter((m) => !known.has(m.id));
        if (missing.length === 0) {
          return;
        }

        // Transition locally queued messages to 'sent' as we sync them.
        for (const msg of missing) {
          if (msg.senderId === selfId && msg.status === 'pending') {
            const sentMsg: ChatMessage = { ...msg, status: 'sent' };
            await this.storage.updateMessage(sentMsg);
            this.emit({
              type: 'message:updated',
              roomId: packet.roomId,
              message: sentMsg,
            });
          }
        }

        this.publish({
          type: 'sync:batch',
          roomId: packet.roomId,
          senderId: selfId,
          messages: missing,
        });
        break;
      }

      case 'sync:batch': {
        if (packet.senderId === selfId) {
          return;
        }
        let syncedCount = 0;
        let latestMsg: ChatMessage | null = null;
        const now = this.nowFn();
        const sortedBatch = [...packet.messages].sort(compareMessages);
        for (const msg of sortedBatch) {
          if (isMessageExpired(msg.timestamp, now, this.retentionMs)) {
            continue;
          }
          const incoming: ChatMessage = {
            ...msg,
            timestamp: clampMessageTimestamp(msg.timestamp, now),
            status: 'delivered',
          };
          const result = await this.storage.saveMessage(incoming);
          if (result.saved) {
            syncedCount += 1;
            latestMsg = result.message;
            this.emit({
              type: 'message:received',
              roomId: packet.roomId,
              message: result.message,
            });
            this.publish({
              type: 'ack',
              roomId: packet.roomId,
              messageId: incoming.id,
              receiverId: selfId,
            });
          }
        }

        if (syncedCount > 0) {
          const room = await this.storage.getRoom(packet.roomId);
          if (room && latestMsg) {
            const updatedRoom: Room = {
              ...room,
              lastMessageAt: Math.max(
                room.lastMessageAt ?? 0,
                latestMsg.timestamp,
              ),
              lastMessagePreview: createMessagePreview(latestMsg.content),
              unreadCount: room.unreadCount + syncedCount,
              updatedAt: Date.now(),
            };
            await this.storage.saveRoom(updatedRoom);
            this.emit({ type: 'room:updated', room: updatedRoom });
          }
          this.emit({
            type: 'sync:completed',
            roomId: packet.roomId,
            syncedCount,
          });
        }
        break;
      }
    }
  }
}
