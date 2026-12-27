import {
  MESSAGE_RETENTION_MS,
  base64UrlToBytes,
  bytesToBase64Url,
  clampMessageTimestamp,
  compareMessages,
  decodeRoomInvite,
  decryptJson,
  derivePeerId,
  deriveRoomKey,
  encodeRoomInvite,
  encryptJson,
  exportPrivateKeyJwk,
  exportPublicKeyJwk,
  formatFingerprint,
  generateIdentityKeyPair,
  generateRoomSecret,
  hashRoomTopic,
  importPrivateKeyJwk,
  importPublicKeyJwk,
  isMessageExpired,
  signData,
  verifySignature,
  type AppError,
  type AppErrorCode,
  type ChatMessage,
  type ConnectionState,
  type CreateRoomOptions,
  type EncryptedPayload,
  type ListMessagesOptions,
  type ManualSignalPayload,
  type PeerIdentity,
  type PeerInfo,
  type PeerTransportKind,
  type Room,
  type TransportAdapter,
  type TransportEvent,
  type TransportEventListener,
  type Unsubscribe,
} from '@rogue-network/shared';
import {
  joinRoom as trysteroJoinRoom,
  type JoinRoomConfig,
  type MessageAction,
  type Room as TrysteroRoom,
} from 'trystero';
import {
  createDefaultStorage,
  type StorageStore,
  type StoredIdentity,
} from './storage.js';

export const DEFAULT_NOSTR_RELAYS: readonly string[] = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.snort.social',
  'wss://relay.primal.net',
];

export const DEFAULT_ICE_SERVERS: readonly RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const DEFAULT_APP_ID = 'rogue-network-v1';
const DEFAULT_DISPLAY_NAME = 'Rogue Peer';
const DEFAULT_ICE_GATHERING_TIMEOUT_MS = 4_000;
const MANUAL_DATA_CHANNEL_LABEL = 'rogue-network';
const TRYSTERO_ACTION_NAMESPACE = 'rn-pkt';

/** Default periodic pruning interval (15 minutes). */
export const DEFAULT_PRUNE_INTERVAL_MS = 15 * 60 * 1000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Minimal subset of Trystero's Room API used by WebRtcTransportAdapter,
 * enabling clean dependency injection for deterministic testing.
 */
export interface SignalingRoomLike {
  makeAction<T>(namespace: string): Pick<MessageAction<T>, 'send' | 'onMessage'>;
  onPeerJoin(handler: (context: { peerId: string; userId?: string }) => unknown): Unsubscribe;
  onPeerLeave(handler: (context: { peerId: string; userId?: string }) => unknown): Unsubscribe;
  onError?(handler: (error: { code: string; message: string; peerId?: string }) => unknown): Unsubscribe;
  leave(): Promise<void>;
}

export type TrysteroJoinRoomFn = (
  config: JoinRoomConfig,
  topicHash: string,
) => SignalingRoomLike;

export interface WebRtcTransportAdapterOptions {
  /** Persistence store (defaults to IndexedDbStore with MemoryStore fallback). */
  storage?: StorageStore;
  /** Application namespace passed to Trystero signaling. */
  appId?: string;
  /** Public Nostr relay URLs for serverless WebRTC signaling. */
  relayUrls?: string[];
  /** STUN/TURN ICE servers for WebRTC NAT traversal. */
  iceServers?: RTCIceServer[];
  /** Default display name for newly generated identities. */
  defaultDisplayName?: string;
  /** Override Trystero joinRoom implementation (primarily for testing). */
  joinRoomFn?: TrysteroJoinRoomFn;
  /** Override RTCPeerConnection constructor (primarily for testing manual SDP). */
  rtcPeerConnectionFactory?: (config: RTCConfiguration) => RTCPeerConnection;
  /** Max time to wait for ICE gathering when generating manual SDP offers/answers. */
  iceGatheringTimeoutMs?: number;
  /** Enable automatic Trystero Nostr signaling (default: true). */
  enableTrystero?: boolean;
  /** Rolling message retention window in ms (default: 7 days / MESSAGE_RETENTION_MS). */
  retentionMs?: number;
  /** Periodic pruning interval in ms (default: 15 minutes; set 0 to disable periodic timer). */
  pruneIntervalMs?: number;
  /** Optional clock provider (defaults to Date.now, primarily for deterministic tests). */
  nowFn?: () => number;
}

type EncryptedPacket = {
  v: 1;
  iv: string;
  ct: string;
};

interface WireChatMessage {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderFingerprint: string;
  content: string;
  timestamp: number;
  signature: string;
  senderPublicKeyJwk?: JsonWebKey;
}

type WirePacket =
  | {
      kind: 'hello';
      peerId: string;
      displayName: string;
      fingerprint: string;
      publicKeyJwk: JsonWebKey;
    }
  | {
      kind: 'chat';
      message: WireChatMessage;
    }
  | {
      kind: 'ack';
      messageId: string;
      receiverId: string;
    }
  | {
      kind: 'sync:manifest';
      senderId: string;
      sinceTimestamp: number;
      messageIds: string[];
    }
  | {
      kind: 'sync:batch';
      senderId: string;
      messages: WireChatMessage[];
    };

interface ManualPeerLink {
  linkId: string;
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  remotePeerId?: string;
  open: boolean;
}

interface ActiveRoomState {
  room: Room;
  roomKey: CryptoKey;
  trysteroRoom: SignalingRoomLike | null;
  sendTrysteroPacket:
    | ((packet: EncryptedPacket, targetPeerId?: string) => Promise<void>)
    | null;
  unsubscribers: Unsubscribe[];
  /** Transport-level Trystero peerId -> app-level PeerInfo (or temporary entry before hello). */
  trysteroPeerToAppPeer: Map<string, string>;
  /** App-level peerId -> PeerInfo. */
  peers: Map<string, PeerInfo>;
  /** App-level peerId -> Trystero transport peerId (if connected via Trystero). */
  appPeerToTrysteroPeer: Map<string, string>;
  /** Active manual WebRTC peer links by linkId. */
  manualLinks: Map<string, ManualPeerLink>;
  /** Pending outbound manual offer link waiting for acceptManualAnswer(). */
  pendingManualOffer: ManualPeerLink | null;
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

function canonicalMessagePayload(msg: {
  id: string;
  roomId: string;
  senderId: string;
  content: string;
  timestamp: number;
}): string {
  return JSON.stringify({
    id: msg.id,
    roomId: msg.roomId,
    senderId: msg.senderId,
    content: msg.content,
    timestamp: msg.timestamp,
  });
}

function createMessagePreview(content: string): string {
  const trimmed = content.trim();
  return trimmed.length > 80 ? `${trimmed.slice(0, 77)}...` : trimmed;
}

function encodeManualSignal(
  payload: Omit<ManualSignalPayload, 'encoded'>,
): ManualSignalPayload {
  const json = JSON.stringify({
    v: 1,
    type: payload.type,
    roomId: payload.roomId,
    peerId: payload.peerId,
    sdp: payload.sdp,
    createdAt: payload.createdAt,
  });
  return {
    ...payload,
    encoded: bytesToBase64Url(textEncoder.encode(json)),
  };
}

function decodeManualSignal(
  signal: string,
): Omit<ManualSignalPayload, 'encoded'> {
  const trimmed = signal.trim();
  if (!trimmed) {
    throw new Error('Manual signal cannot be empty.');
  }

  let parsed: unknown;
  try {
    if (trimmed.startsWith('{')) {
      parsed = JSON.parse(trimmed);
    } else {
      parsed = JSON.parse(textDecoder.decode(base64UrlToBytes(trimmed)));
    }
  } catch (error) {
    throw new Error(
      `Failed to decode manual SDP signal: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Manual SDP signal must be an object.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.type !== 'offer' && obj.type !== 'answer') {
    throw new Error('Manual SDP signal type must be "offer" or "answer".');
  }
  if (
    typeof obj.roomId !== 'string' ||
    !obj.roomId.trim() ||
    typeof obj.peerId !== 'string' ||
    !obj.peerId.trim() ||
    typeof obj.sdp !== 'string' ||
    !obj.sdp.trim() ||
    typeof obj.createdAt !== 'number'
  ) {
    throw new Error('Manual SDP signal is missing required fields.');
  }

  return {
    type: obj.type,
    roomId: obj.roomId,
    peerId: obj.peerId,
    sdp: obj.sdp,
    createdAt: obj.createdAt,
  };
}

function waitForIceGathering(
  pc: RTCPeerConnection,
  timeoutMs: number,
): Promise<void> {
  if (pc.iceGatheringState === 'complete') {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      pc.removeEventListener?.('icegatheringstatechange', onStateChange);
      pc.removeEventListener?.('icecandidate', onCandidate);
      resolve();
    };

    const onStateChange = () => {
      if (pc.iceGatheringState === 'complete') {
        finish();
      }
    };

    const onCandidate = (event: RTCPeerConnectionIceEvent) => {
      if (event.candidate === null) {
        finish();
      }
    };

    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener?.('icegatheringstatechange', onStateChange);
    pc.addEventListener?.('icecandidate', onCandidate);
  });
}

function isEncryptedPacket(value: unknown): value is EncryptedPacket {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    obj.v === 1 &&
    typeof obj.iv === 'string' &&
    typeof obj.ct === 'string'
  );
}

/**
 * Production serverless P2P WebRTC transport adapter:
 * - Trystero (Nostr relays) signaling with hashed topic IDs
 * - App-layer AES-256-GCM E2E encryption on every packet
 * - ECDSA P-256 message signing and sender verification
 * - Manual SDP direct-pair fallback with zero signaling relays
 * - Offline store-and-sync queue on reconnect
 */
export class WebRtcTransportAdapter implements TransportAdapter {
  private readonly storage: StorageStore;
  private readonly appId: string;
  private readonly relayUrls: string[];
  private readonly iceServers: RTCIceServer[];
  private readonly defaultDisplayName: string;
  private readonly joinRoomFn: TrysteroJoinRoomFn;
  private readonly rtcPeerConnectionFactory: (
    config: RTCConfiguration,
  ) => RTCPeerConnection;
  private readonly iceGatheringTimeoutMs: number;
  private readonly enableTrystero: boolean;
  private readonly retentionMs: number;
  private readonly pruneIntervalMs: number;
  private readonly nowFn: () => number;

  private identity: StoredIdentity | null = null;
  private privateKey: CryptoKey | null = null;
  private initialized = false;
  private destroyed = false;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;

  private listeners = new Set<TransportEventListener>();
  private rooms = new Map<string, ActiveRoomState>();
  private knownPublicKeys = new Map<string, JsonWebKey>();
  private importedPublicKeys = new Map<string, CryptoKey>();

  constructor(options: WebRtcTransportAdapterOptions = {}) {
    this.storage = options.storage ?? createDefaultStorage();
    this.appId = options.appId ?? DEFAULT_APP_ID;
    this.relayUrls = options.relayUrls ?? [...DEFAULT_NOSTR_RELAYS];
    this.iceServers = options.iceServers ?? [...DEFAULT_ICE_SERVERS];
    this.defaultDisplayName = options.defaultDisplayName ?? DEFAULT_DISPLAY_NAME;
    this.joinRoomFn =
      options.joinRoomFn ??
      ((config, topicHash) =>
        trysteroJoinRoom(config, topicHash) as unknown as SignalingRoomLike);
    this.rtcPeerConnectionFactory =
      options.rtcPeerConnectionFactory ??
      ((config) => {
        if (typeof globalThis.RTCPeerConnection === 'undefined') {
          throw new Error(
            'RTCPeerConnection is unavailable in this environment.',
          );
        }
        return new globalThis.RTCPeerConnection(config);
      });
    this.iceGatheringTimeoutMs =
      options.iceGatheringTimeoutMs ?? DEFAULT_ICE_GATHERING_TIMEOUT_MS;
    this.enableTrystero = options.enableTrystero ?? true;
    this.retentionMs = options.retentionMs ?? MESSAGE_RETENTION_MS;
    this.pruneIntervalMs = options.pruneIntervalMs ?? DEFAULT_PRUNE_INTERVAL_MS;
    this.nowFn = options.nowFn ?? Date.now;
  }

  async init(): Promise<PeerIdentity> {
    if (this.initialized && this.identity) {
      return toPublicIdentity(this.identity);
    }

    this.destroyed = false;

    try {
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
      this.knownPublicKeys.set(stored.peerId, stored.publicKeyJwk);
      this.initialized = true;

      const publicIdentity = toPublicIdentity(stored);
      this.emit({ type: 'identity:updated', identity: publicIdentity });

      await this.pruneExpired();
      this.startPruneTimer();

      const persistedRooms = await this.storage.listRooms();
      for (const room of persistedRooms) {
        await this.connectRoom(room);
      }

      return publicIdentity;
    } catch (error) {
      this.emitError('INIT_FAILED', 'Failed to initialize P2P transport.', {
        cause: error,
      });
      throw error;
    }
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

    const helloPacket: WirePacket = {
      kind: 'hello',
      peerId: updated.peerId,
      displayName: updated.displayName,
      fingerprint: updated.fingerprint,
      publicKeyJwk: updated.publicKeyJwk,
    };

    for (const active of this.rooms.values()) {
      await this.broadcastPacket(active, helloPacket);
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
      connectionState: 'connecting',
      peerCount: 0,
      inviteCode,
    };

    await this.storage.saveRoom(room);
    this.emit({ type: 'room:created', room });
    await this.connectRoom(room);

    const latest = (await this.storage.getRoom(roomId)) ?? room;
    return { room: latest, inviteCode };
  }

  async joinRoom(inviteCodeOrUrl: string): Promise<Room> {
    await this.requireIdentity();

    let invite;
    try {
      invite = decodeRoomInvite(inviteCodeOrUrl);
    } catch (error) {
      this.emitError('INVALID_INVITE', 'Invalid room invite code or URL.', {
        cause: error,
      });
      throw error;
    }

    const existing = await this.storage.getRoom(invite.roomId);
    if (existing) {
      await this.connectRoom(existing);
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
      connectionState: 'connecting',
      peerCount: 0,
      inviteCode,
    };

    await this.storage.saveRoom(room);
    this.emit({ type: 'room:created', room });
    await this.connectRoom(room);

    return (await this.storage.getRoom(room.id)) ?? room;
  }

  async leaveRoom(roomId: string): Promise<void> {
    await this.requireIdentity();
    const active = this.rooms.get(roomId);
    if (active) {
      await this.teardownActiveRoom(active);
      this.rooms.delete(roomId);
    }

    const room = await this.storage.getRoom(roomId);
    if (room) {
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
    if (!this.privateKey) {
      throw new Error('Identity signing key is unavailable.');
    }

    const room = await this.storage.getRoom(roomId);
    if (!room) {
      this.emitError('ROOM_NOT_FOUND', `Room not found: ${roomId}`, { roomId });
      throw new Error(`Room not found: ${roomId}`);
    }

    let active = this.rooms.get(roomId);
    if (!active) {
      active = await this.connectRoom(room);
    }

    const id = globalThis.crypto.randomUUID();
    const timestamp = this.nowFn();
    const signature = await signData(
      this.privateKey,
      canonicalMessagePayload({
        id,
        roomId,
        senderId: stored.peerId,
        content,
        timestamp,
      }),
    );

    const hasConnectedPeers = this.countOpenChannels(active) > 0;
    const message: ChatMessage = {
      id,
      roomId,
      senderId: stored.peerId,
      senderName: stored.displayName,
      senderFingerprint: stored.fingerprint,
      content,
      timestamp,
      // 'pending' represents offline-queued messages awaiting peer sync.
      status: hasConnectedPeers ? 'sending' : 'pending',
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
    active.room = updatedRoom;
    await this.storage.saveRoom(updatedRoom);

    this.emit({ type: 'message:received', roomId, message });
    this.emit({ type: 'room:updated', room: updatedRoom });

    if (!hasConnectedPeers) {
      return message;
    }

    const wireMessage: WireChatMessage = {
      id,
      roomId,
      senderId: stored.peerId,
      senderName: stored.displayName,
      senderFingerprint: stored.fingerprint,
      content,
      timestamp,
      signature,
      senderPublicKeyJwk: stored.publicKeyJwk,
    };

    try {
      await this.broadcastPacket(active, {
        kind: 'chat',
        message: wireMessage,
      });

      const current = await this.storage.getMessage(roomId, id);
      if (current && current.status === 'sending') {
        const sentMessage: ChatMessage = { ...current, status: 'sent' };
        await this.storage.updateMessage(sentMessage);
        this.emit({ type: 'message:updated', roomId, message: sentMessage });
        return sentMessage;
      }

      return current ?? { ...message, status: 'sent' };
    } catch (error) {
      const queuedMessage: ChatMessage = { ...message, status: 'pending' };
      await this.storage.updateMessage(queuedMessage);
      this.emit({ type: 'message:updated', roomId, message: queuedMessage });
      this.emitError('SEND_FAILED', 'Failed to send message; queued for sync.', {
        roomId,
        cause: error,
      });
      return queuedMessage;
    }
  }

  async getPeers(roomId: string): Promise<PeerInfo[]> {
    await this.requireIdentity();
    const active = this.rooms.get(roomId);
    if (!active) {
      return [];
    }
    return Array.from(active.peers.values());
  }

  // -------------------------------------------------------------------------
  // Manual SDP Direct-Pair Fallback (Zero Signaling Relays)
  // -------------------------------------------------------------------------

  async createManualOffer(roomId: string): Promise<ManualSignalPayload> {
    const stored = await this.requireIdentity();
    const active = await this.requireActiveRoom(roomId);

    try {
      // Close any stale unaccepted outbound offer.
      if (active.pendingManualOffer && !active.pendingManualOffer.open) {
        this.closeManualLink(active, active.pendingManualOffer.linkId);
      }

      const pc = this.rtcPeerConnectionFactory({ iceServers: this.iceServers });
      const channel = pc.createDataChannel(MANUAL_DATA_CHANNEL_LABEL, {
        ordered: true,
      });

      const link: ManualPeerLink = {
        linkId: globalThis.crypto.randomUUID(),
        pc,
        channel,
        open: false,
      };
      active.manualLinks.set(link.linkId, link);
      active.pendingManualOffer = link;

      this.attachManualPeerConnectionHandlers(active, link);
      this.attachManualDataChannelHandlers(active, link, channel);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceGathering(pc, this.iceGatheringTimeoutMs);

      const sdp = pc.localDescription?.sdp ?? offer.sdp;
      if (!sdp) {
        throw new Error('Local SDP offer is empty.');
      }

      return encodeManualSignal({
        type: 'offer',
        roomId,
        peerId: stored.peerId,
        sdp,
        createdAt: Date.now(),
      });
    } catch (error) {
      this.emitError('MANUAL_SDP_ERROR', 'Failed to create manual SDP offer.', {
        roomId,
        cause: error,
      });
      throw error;
    }
  }

  async acceptManualOffer(
    roomId: string,
    offerSignal: string,
  ): Promise<ManualSignalPayload> {
    const stored = await this.requireIdentity();
    const active = await this.requireActiveRoom(roomId);

    try {
      const decoded = decodeManualSignal(offerSignal);
      if (decoded.type !== 'offer') {
        throw new Error('Expected a manual SDP offer signal.');
      }
      if (decoded.roomId !== roomId) {
        throw new Error('Manual SDP offer belongs to a different room.');
      }

      const pc = this.rtcPeerConnectionFactory({ iceServers: this.iceServers });
      const link: ManualPeerLink = {
        linkId: globalThis.crypto.randomUUID(),
        pc,
        channel: null,
        remotePeerId: decoded.peerId,
        open: false,
      };
      active.manualLinks.set(link.linkId, link);

      this.attachManualPeerConnectionHandlers(active, link);
      pc.ondatachannel = (event: RTCDataChannelEvent) => {
        link.channel = event.channel;
        this.attachManualDataChannelHandlers(active, link, event.channel);
      };

      await pc.setRemoteDescription({ type: 'offer', sdp: decoded.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceGathering(pc, this.iceGatheringTimeoutMs);

      const sdp = pc.localDescription?.sdp ?? answer.sdp;
      if (!sdp) {
        throw new Error('Local SDP answer is empty.');
      }

      return encodeManualSignal({
        type: 'answer',
        roomId,
        peerId: stored.peerId,
        sdp,
        createdAt: Date.now(),
      });
    } catch (error) {
      this.emitError('MANUAL_SDP_ERROR', 'Failed to accept manual SDP offer.', {
        roomId,
        cause: error,
      });
      throw error;
    }
  }

  async acceptManualAnswer(
    roomId: string,
    answerSignal: string,
  ): Promise<void> {
    await this.requireIdentity();
    const active = await this.requireActiveRoom(roomId);

    try {
      const decoded = decodeManualSignal(answerSignal);
      if (decoded.type !== 'answer') {
        throw new Error('Expected a manual SDP answer signal.');
      }
      if (decoded.roomId !== roomId) {
        throw new Error('Manual SDP answer belongs to a different room.');
      }

      const pending = active.pendingManualOffer;
      if (!pending) {
        throw new Error('No pending manual SDP offer exists for this room.');
      }

      pending.remotePeerId = decoded.peerId;
      await pending.pc.setRemoteDescription({
        type: 'answer',
        sdp: decoded.sdp,
      });
      active.pendingManualOffer = null;
    } catch (error) {
      this.emitError('MANUAL_SDP_ERROR', 'Failed to accept manual SDP answer.', {
        roomId,
        cause: error,
      });
      throw error;
    }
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

    const activeRooms = Array.from(this.rooms.values());
    this.rooms.clear();

    for (const active of activeRooms) {
      await this.teardownActiveRoom(active);
    }

    this.listeners.clear();
    this.importedPublicKeys.clear();
    this.initialized = false;
    await this.storage.close();
  }

  // -------------------------------------------------------------------------
  // Room Connection & Signaling
  // -------------------------------------------------------------------------

  private async requireIdentity(): Promise<StoredIdentity> {
    if (!this.initialized || !this.identity) {
      await this.init();
    }
    if (!this.identity) {
      throw new Error('WebRtcTransportAdapter identity is not initialized.');
    }
    return this.identity;
  }

  private async requireActiveRoom(roomId: string): Promise<ActiveRoomState> {
    const existing = this.rooms.get(roomId);
    if (existing) {
      return existing;
    }
    const room = await this.storage.getRoom(roomId);
    if (!room) {
      this.emitError('ROOM_NOT_FOUND', `Room not found: ${roomId}`, { roomId });
      throw new Error(`Room not found: ${roomId}`);
    }
    return this.connectRoom(room);
  }

  private async connectRoom(room: Room): Promise<ActiveRoomState> {
    const existing = this.rooms.get(room.id);
    if (existing) {
      return existing;
    }

    const roomKey = await deriveRoomKey(room.secret, room.id);
    const active: ActiveRoomState = {
      room,
      roomKey,
      trysteroRoom: null,
      sendTrysteroPacket: null,
      unsubscribers: [],
      trysteroPeerToAppPeer: new Map(),
      peers: new Map(),
      appPeerToTrysteroPeer: new Map(),
      manualLinks: new Map(),
      pendingManualOffer: null,
    };

    this.rooms.set(room.id, active);

    if (this.enableTrystero) {
      try {
        const config: JoinRoomConfig = {
          appId: this.appId,
          relayConfig: {
            urls: this.relayUrls,
            warnOnRelayFailure: false,
          },
          rtcConfig: {
            iceServers: this.iceServers,
          },
        };

        // Join strictly by hashed topic so Nostr relays never see room names or secrets.
        const trysteroRoom = this.joinRoomFn(config, room.topicHash);
        const packetAction = trysteroRoom.makeAction<EncryptedPacket>(
          TRYSTERO_ACTION_NAMESPACE,
        );

        active.trysteroRoom = trysteroRoom;
        active.sendTrysteroPacket = async (packet, targetPeerId) => {
          await packetAction.send(
            packet,
            targetPeerId ? { target: targetPeerId } : undefined,
          );
        };

        active.unsubscribers.push(
          packetAction.onMessage((encrypted, context) => {
            void this.handleEncryptedPacket(
              active,
              encrypted,
              'trystero',
              context.peerId,
            );
          }),
        );

        active.unsubscribers.push(
          trysteroRoom.onPeerJoin(({ peerId: transportPeerId }) => {
            void this.handleTrysteroPeerJoin(active, transportPeerId);
          }),
        );

        active.unsubscribers.push(
          trysteroRoom.onPeerLeave(({ peerId: transportPeerId }) => {
            void this.handleTrysteroPeerLeave(active, transportPeerId);
          }),
        );

        if (trysteroRoom.onError) {
          active.unsubscribers.push(
            trysteroRoom.onError((err) => {
              this.emitError('PEER_CONNECTION_FAILED', err.message, {
                roomId: room.id,
                peerId: err.peerId,
                cause: err.code,
              });
            }),
          );
        }
      } catch (error) {
        this.emitError(
          'PEER_CONNECTION_FAILED',
          'Failed to join Trystero signaling room; manual SDP remains available.',
          { roomId: room.id, cause: error },
        );
      }
    }

    await this.updateRoomConnectionState(active);
    return active;
  }

  private async teardownActiveRoom(active: ActiveRoomState): Promise<void> {
    for (const unsub of active.unsubscribers) {
      try {
        unsub();
      } catch {
        // Ignore cleanup errors.
      }
    }
    active.unsubscribers = [];

    if (active.trysteroRoom) {
      try {
        await active.trysteroRoom.leave();
      } catch {
        // Ignore teardown errors.
      }
      active.trysteroRoom = null;
      active.sendTrysteroPacket = null;
    }

    for (const linkId of Array.from(active.manualLinks.keys())) {
      this.closeManualLink(active, linkId, false);
    }
    active.pendingManualOffer = null;

    for (const peerId of Array.from(active.peers.keys())) {
      this.emit({ type: 'peer:left', roomId: active.room.id, peerId });
    }
    active.peers.clear();
    active.trysteroPeerToAppPeer.clear();
    active.appPeerToTrysteroPeer.clear();
  }

  private async handleTrysteroPeerJoin(
    active: ActiveRoomState,
    transportPeerId: string,
  ): Promise<void> {
    if (this.destroyed || !this.identity) {
      return;
    }

    // Track transport peer immediately so peerCount reflects connectivity even before hello.
    if (!active.trysteroPeerToAppPeer.has(transportPeerId)) {
      active.trysteroPeerToAppPeer.set(transportPeerId, transportPeerId);
      const now = Date.now();
      const placeholder: PeerInfo = {
        peerId: transportPeerId,
        displayName: `Peer ${transportPeerId.slice(0, 6)}`,
        fingerprint:
          transportPeerId.length >= 16
            ? formatFingerprint(transportPeerId)
            : transportPeerId,
        connectionState: 'connected',
        transport: 'trystero',
        joinedAt: now,
        lastSeenAt: now,
      };
      active.peers.set(transportPeerId, placeholder);
      active.appPeerToTrysteroPeer.set(transportPeerId, transportPeerId);
      this.emit({
        type: 'peer:joined',
        roomId: active.room.id,
        peer: placeholder,
      });
      await this.updateRoomConnectionState(active);
    }

    // Send encrypted identity hello + sync manifest directly to the newly joined peer.
    await this.sendHelloAndSyncManifest(active, {
      transport: 'trystero',
      transportPeerId,
    });
  }

  private async handleTrysteroPeerLeave(
    active: ActiveRoomState,
    transportPeerId: string,
  ): Promise<void> {
    if (this.destroyed) {
      return;
    }
    const appPeerId =
      active.trysteroPeerToAppPeer.get(transportPeerId) ?? transportPeerId;
    active.trysteroPeerToAppPeer.delete(transportPeerId);
    active.appPeerToTrysteroPeer.delete(appPeerId);

    if (active.peers.delete(appPeerId)) {
      this.emit({
        type: 'peer:left',
        roomId: active.room.id,
        peerId: appPeerId,
      });
      await this.updateRoomConnectionState(active);
    }
  }

  // -------------------------------------------------------------------------
  // Manual WebRTC PeerConnection & DataChannel Handlers
  // -------------------------------------------------------------------------

  private attachManualPeerConnectionHandlers(
    active: ActiveRoomState,
    link: ManualPeerLink,
  ): void {
    link.pc.onconnectionstatechange = () => {
      const state = link.pc.connectionState;
      if (state === 'disconnected' || state === 'failed' || state === 'closed') {
        this.closeManualLink(active, link.linkId);
      }
    };
  }

  private attachManualDataChannelHandlers(
    active: ActiveRoomState,
    link: ManualPeerLink,
    channel: RTCDataChannel,
  ): void {
    const onOpen = () => {
      if (this.destroyed) {
        return;
      }
      link.open = true;
      const peerKey = link.remotePeerId ?? link.linkId;
      if (!active.peers.has(peerKey)) {
        const now = Date.now();
        const peer: PeerInfo = {
          peerId: peerKey,
          displayName: `Peer ${peerKey.slice(0, 6)}`,
          fingerprint:
            peerKey.length >= 16 ? formatFingerprint(peerKey) : peerKey,
          connectionState: 'connected',
          transport: 'manual',
          joinedAt: now,
          lastSeenAt: now,
        };
        active.peers.set(peerKey, peer);
        this.emit({ type: 'peer:joined', roomId: active.room.id, peer });
      }
      void this.updateRoomConnectionState(active);
      void this.sendHelloAndSyncManifest(active, {
        transport: 'manual',
        link,
      });
    };

    channel.onopen = onOpen;

    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (this.destroyed) {
        return;
      }
      try {
        const raw =
          typeof event.data === 'string'
            ? JSON.parse(event.data)
            : event.data;
        if (!isEncryptedPacket(raw)) {
          throw new Error('Malformed encrypted manual DataChannel payload.');
        }
        void this.handleEncryptedPacket(active, raw, 'manual', link.linkId);
      } catch (error) {
        this.emitError('CRYPTO_ERROR', 'Invalid payload received on manual channel.', {
          roomId: active.room.id,
          peerId: link.remotePeerId,
          cause: error,
        });
      }
    };

    channel.onclose = () => {
      this.closeManualLink(active, link.linkId);
    };

    channel.onerror = () => {
      this.emitError('PEER_CONNECTION_FAILED', 'Manual DataChannel error.', {
        roomId: active.room.id,
        peerId: link.remotePeerId,
      });
    };

    if (channel.readyState === 'open') {
      onOpen();
    }
  }

  private closeManualLink(
    active: ActiveRoomState,
    linkId: string,
    emitUpdates = true,
  ): void {
    const link = active.manualLinks.get(linkId);
    if (!link) {
      return;
    }
    active.manualLinks.delete(linkId);
    if (active.pendingManualOffer?.linkId === linkId) {
      active.pendingManualOffer = null;
    }
    link.open = false;

    try {
      link.channel?.close();
    } catch {
      // Ignore close errors.
    }
    try {
      link.pc.close();
    } catch {
      // Ignore close errors.
    }

    const peerKey = link.remotePeerId ?? link.linkId;
    if (emitUpdates && active.peers.delete(peerKey)) {
      this.emit({
        type: 'peer:left',
        roomId: active.room.id,
        peerId: peerKey,
      });
      void this.updateRoomConnectionState(active);
    }
  }

  // -------------------------------------------------------------------------
  // Encrypted Packet Sending & Receiving
  // -------------------------------------------------------------------------

  private countOpenChannels(active: ActiveRoomState): number {
    let count = active.trysteroPeerToAppPeer.size;
    for (const link of active.manualLinks.values()) {
      if (link.open && link.channel?.readyState === 'open') {
        count += 1;
      }
    }
    return count;
  }

  private async encryptWirePacket(
    active: ActiveRoomState,
    packet: WirePacket,
  ): Promise<EncryptedPacket> {
    const encrypted: EncryptedPayload = await encryptJson(
      active.roomKey,
      packet,
      active.room.id,
    );
    return { v: encrypted.v, iv: encrypted.iv, ct: encrypted.ct };
  }

  private async sendPacketToTarget(
    active: ActiveRoomState,
    packet: WirePacket,
    target:
      | { transport: 'trystero'; transportPeerId: string }
      | { transport: 'manual'; link: ManualPeerLink },
  ): Promise<void> {
    const encrypted = await this.encryptWirePacket(active, packet);

    if (target.transport === 'trystero') {
      if (active.sendTrysteroPacket) {
        await active.sendTrysteroPacket(encrypted, target.transportPeerId);
      }
      return;
    }

    if (target.link.open && target.link.channel?.readyState === 'open') {
      target.link.channel.send(JSON.stringify(encrypted));
    }
  }

  private async broadcastPacket(
    active: ActiveRoomState,
    packet: WirePacket,
  ): Promise<void> {
    const encrypted = await this.encryptWirePacket(active, packet);

    const promises: Promise<void>[] = [];

    if (active.sendTrysteroPacket && active.trysteroPeerToAppPeer.size > 0) {
      promises.push(active.sendTrysteroPacket(encrypted));
    }

    const serialized = JSON.stringify(encrypted);
    for (const link of active.manualLinks.values()) {
      if (link.open && link.channel?.readyState === 'open') {
        link.channel.send(serialized);
      }
    }

    await Promise.all(promises);
  }

  private async sendHelloAndSyncManifest(
    active: ActiveRoomState,
    target:
      | { transport: 'trystero'; transportPeerId: string }
      | { transport: 'manual'; link: ManualPeerLink },
  ): Promise<void> {
    if (!this.identity) {
      return;
    }

    const helloPacket: WirePacket = {
      kind: 'hello',
      peerId: this.identity.peerId,
      displayName: this.identity.displayName,
      fingerprint: this.identity.fingerprint,
      publicKeyJwk: this.identity.publicKeyJwk,
    };

    await this.pruneExpired();
    const now = this.nowFn();
    const localMessages = (await this.storage.listMessages(active.room.id))
      .filter((m) => !isMessageExpired(m.timestamp, now, this.retentionMs))
      .sort(compareMessages);
    const sinceTimestamp =
      localMessages.length > 0 ? (localMessages[0]?.timestamp ?? 0) : 0;

    const manifestPacket: WirePacket = {
      kind: 'sync:manifest',
      senderId: this.identity.peerId,
      sinceTimestamp,
      messageIds: localMessages.map((m) => m.id),
    };

    try {
      await this.sendPacketToTarget(active, helloPacket, target);
      await this.sendPacketToTarget(active, manifestPacket, target);
    } catch (error) {
      this.emitError('PEER_CONNECTION_FAILED', 'Failed to send peer handshake.', {
        roomId: active.room.id,
        cause: error,
      });
    }
  }

  private async handleEncryptedPacket(
    active: ActiveRoomState,
    encrypted: EncryptedPacket,
    transport: PeerTransportKind,
    sourceId: string,
  ): Promise<void> {
    if (this.destroyed || !this.identity) {
      return;
    }

    let packet: WirePacket;
    try {
      packet = await decryptJson<WirePacket>(
        active.roomKey,
        encrypted,
        active.room.id,
      );
    } catch (error) {
      this.emitError(
        'CRYPTO_ERROR',
        'Failed to decrypt incoming room packet (key mismatch or tampering).',
        { roomId: active.room.id, cause: error },
      );
      return;
    }

    const replyTarget =
      transport === 'trystero'
        ? ({ transport: 'trystero', transportPeerId: sourceId } as const)
        : (() => {
            const link = active.manualLinks.get(sourceId);
            return link ? ({ transport: 'manual', link } as const) : null;
          })();

    switch (packet.kind) {
      case 'hello':
        await this.handleHelloPacket(active, packet, transport, sourceId);
        break;
      case 'chat':
        await this.handleChatPacket(active, packet.message, replyTarget);
        break;
      case 'ack':
        await this.handleAckPacket(active, packet.messageId, packet.receiverId);
        break;
      case 'sync:manifest':
        await this.handleSyncManifest(active, packet, replyTarget);
        break;
      case 'sync:batch':
        await this.handleSyncBatch(active, packet, replyTarget);
        break;
    }
  }

  private async handleHelloPacket(
    active: ActiveRoomState,
    packet: Extract<WirePacket, { kind: 'hello' }>,
    transport: PeerTransportKind,
    sourceId: string,
  ): Promise<void> {
    if (!this.identity || packet.peerId === this.identity.peerId) {
      return;
    }

    // Verify peerId genuinely matches the supplied public key.
    try {
      const derivedId = await derivePeerId(packet.publicKeyJwk);
      if (derivedId !== packet.peerId) {
        throw new Error('Peer ID does not match public key digest.');
      }
      this.knownPublicKeys.set(packet.peerId, packet.publicKeyJwk);
    } catch (error) {
      this.emitError('CRYPTO_ERROR', 'Rejected peer hello with invalid identity key.', {
        roomId: active.room.id,
        peerId: packet.peerId,
        cause: error,
      });
      return;
    }

    const now = Date.now();
    let previousPeerKey: string | undefined;

    if (transport === 'trystero') {
      previousPeerKey = active.trysteroPeerToAppPeer.get(sourceId);
      active.trysteroPeerToAppPeer.set(sourceId, packet.peerId);
      active.appPeerToTrysteroPeer.set(packet.peerId, sourceId);
    } else if (transport === 'manual') {
      const link = active.manualLinks.get(sourceId);
      if (link) {
        previousPeerKey = link.remotePeerId ?? link.linkId;
        link.remotePeerId = packet.peerId;
      }
    }

    let joinedAt = now;
    if (previousPeerKey && previousPeerKey !== packet.peerId) {
      const placeholder = active.peers.get(previousPeerKey);
      if (placeholder) {
        joinedAt = placeholder.joinedAt;
        active.peers.delete(previousPeerKey);
        this.emit({
          type: 'peer:left',
          roomId: active.room.id,
          peerId: previousPeerKey,
        });
      }
    }

    const existing = active.peers.get(packet.peerId);
    const peerInfo: PeerInfo = {
      peerId: packet.peerId,
      displayName: packet.displayName,
      fingerprint: formatFingerprint(packet.peerId),
      publicKeyJwk: packet.publicKeyJwk,
      connectionState: 'connected',
      transport,
      joinedAt: existing?.joinedAt ?? joinedAt,
      lastSeenAt: now,
    };

    active.peers.set(packet.peerId, peerInfo);
    this.emit({
      type: existing ? 'peer:updated' : 'peer:joined',
      roomId: active.room.id,
      peer: peerInfo,
    });
    await this.updateRoomConnectionState(active);
  }

  private async verifyWireChatMessage(
    msg: WireChatMessage,
  ): Promise<boolean> {
    if (!msg.signature) {
      return false;
    }

    let jwk = msg.senderPublicKeyJwk ?? this.knownPublicKeys.get(msg.senderId);
    if (!jwk) {
      return false;
    }

    try {
      const derivedId = await derivePeerId(jwk);
      if (derivedId !== msg.senderId) {
        return false;
      }
      this.knownPublicKeys.set(msg.senderId, jwk);

      let cryptoKey = this.importedPublicKeys.get(msg.senderId);
      if (!cryptoKey) {
        cryptoKey = await importPublicKeyJwk(jwk);
        this.importedPublicKeys.set(msg.senderId, cryptoKey);
      }

      const canonical = canonicalMessagePayload(msg);
      return await verifySignature(cryptoKey, canonical, msg.signature);
    } catch {
      return false;
    }
  }

  private async handleChatPacket(
    active: ActiveRoomState,
    wireMsg: WireChatMessage,
    replyTarget:
      | { transport: 'trystero'; transportPeerId: string }
      | { transport: 'manual'; link: ManualPeerLink }
      | null,
  ): Promise<void> {
    if (!this.identity || wireMsg.roomId !== active.room.id) {
      return;
    }
    if (wireMsg.senderId === this.identity.peerId) {
      return;
    }

    const now = this.nowFn();
    if (isMessageExpired(wireMsg.timestamp, now, this.retentionMs)) {
      // Source of Truth contract: never accept or resurrect messages outside retention window.
      return;
    }

    const valid = await this.verifyWireChatMessage(wireMsg);
    if (!valid) {
      this.emitError('CRYPTO_ERROR', 'Rejected message with invalid ECDSA signature.', {
        roomId: active.room.id,
        peerId: wireMsg.senderId,
      });
      return;
    }

    const safeTimestamp = clampMessageTimestamp(wireMsg.timestamp, now);
    const chatMessage: ChatMessage = {
      id: wireMsg.id,
      roomId: wireMsg.roomId,
      senderId: wireMsg.senderId,
      senderName: wireMsg.senderName,
      senderFingerprint: formatFingerprint(wireMsg.senderId),
      content: wireMsg.content,
      timestamp: safeTimestamp,
      status: 'delivered',
      encrypted: true,
      signature: wireMsg.signature,
    };

    const result = await this.storage.saveMessage(chatMessage);
    if (result.saved) {
      const latestRoom = (await this.storage.getRoom(active.room.id)) ?? active.room;
      const updatedRoom: Room = {
        ...latestRoom,
        lastMessageAt: Math.max(latestRoom.lastMessageAt ?? 0, chatMessage.timestamp),
        lastMessagePreview: createMessagePreview(chatMessage.content),
        unreadCount: latestRoom.unreadCount + 1,
        updatedAt: Date.now(),
      };
      active.room = updatedRoom;
      await this.storage.saveRoom(updatedRoom);
      this.emit({
        type: 'message:received',
        roomId: active.room.id,
        message: result.message,
      });
      this.emit({ type: 'room:updated', room: updatedRoom });
    }

    if (replyTarget) {
      await this.sendPacketToTarget(
        active,
        {
          kind: 'ack',
          messageId: chatMessage.id,
          receiverId: this.identity.peerId,
        },
        replyTarget,
      );
    }
  }

  private async handleAckPacket(
    active: ActiveRoomState,
    messageId: string,
    receiverId: string,
  ): Promise<void> {
    if (!this.identity || receiverId === this.identity.peerId) {
      return;
    }

    const existing = await this.storage.getMessage(active.room.id, messageId);
    if (
      existing &&
      existing.senderId === this.identity.peerId &&
      existing.status !== 'delivered'
    ) {
      const updated: ChatMessage = { ...existing, status: 'delivered' };
      await this.storage.updateMessage(updated);
      this.emit({
        type: 'message:updated',
        roomId: active.room.id,
        message: updated,
      });
    }
  }

  private async handleSyncManifest(
    active: ActiveRoomState,
    manifest: Extract<WirePacket, { kind: 'sync:manifest' }>,
    replyTarget:
      | { transport: 'trystero'; transportPeerId: string }
      | { transport: 'manual'; link: ManualPeerLink }
      | null,
  ): Promise<void> {
    if (!this.identity || manifest.senderId === this.identity.peerId || !replyTarget) {
      return;
    }

    await this.pruneExpired();
    const now = this.nowFn();
    const knownIds = new Set(manifest.messageIds);
    const localMessages = (await this.storage.listMessages(active.room.id))
      .filter((msg) => !isMessageExpired(msg.timestamp, now, this.retentionMs))
      .sort(compareMessages);
    const missing = localMessages.filter(
      (msg) => !knownIds.has(msg.id) && Boolean(msg.signature),
    );

    if (missing.length === 0) {
      return;
    }

    const wireBatch: WireChatMessage[] = [];
    for (const msg of missing) {
      if (!msg.signature) {
        continue;
      }
      wireBatch.push({
        id: msg.id,
        roomId: msg.roomId,
        senderId: msg.senderId,
        senderName: msg.senderName,
        senderFingerprint: msg.senderFingerprint,
        content: msg.content,
        timestamp: msg.timestamp,
        signature: msg.signature,
        senderPublicKeyJwk: this.knownPublicKeys.get(msg.senderId),
      });

      if (msg.senderId === this.identity.peerId && msg.status === 'pending') {
        const sentMsg: ChatMessage = { ...msg, status: 'sent' };
        await this.storage.updateMessage(sentMsg);
        this.emit({
          type: 'message:updated',
          roomId: active.room.id,
          message: sentMsg,
        });
      }
    }

    if (wireBatch.length > 0) {
      await this.sendPacketToTarget(
        active,
        {
          kind: 'sync:batch',
          senderId: this.identity.peerId,
          messages: wireBatch,
        },
        replyTarget,
      );
    }
  }

  private async handleSyncBatch(
    active: ActiveRoomState,
    batch: Extract<WirePacket, { kind: 'sync:batch' }>,
    replyTarget:
      | { transport: 'trystero'; transportPeerId: string }
      | { transport: 'manual'; link: ManualPeerLink }
      | null,
  ): Promise<void> {
    if (!this.identity || batch.senderId === this.identity.peerId) {
      return;
    }

    let syncedCount = 0;
    let latestMsg: ChatMessage | null = null;
    const now = this.nowFn();
    const sortedBatch = [...batch.messages].sort(compareMessages);

    for (const wireMsg of sortedBatch) {
      if (wireMsg.roomId !== active.room.id) {
        continue;
      }

      if (isMessageExpired(wireMsg.timestamp, now, this.retentionMs)) {
        // Source of Truth contract: drop expired messages so offline peers cannot resurrect history.
        continue;
      }

      const valid = await this.verifyWireChatMessage(wireMsg);
      if (!valid) {
        this.emitError(
          'CRYPTO_ERROR',
          'Rejected synced message with invalid ECDSA signature.',
          { roomId: active.room.id, peerId: wireMsg.senderId },
        );
        continue;
      }

      const safeTimestamp = clampMessageTimestamp(wireMsg.timestamp, now);
      const chatMessage: ChatMessage = {
        id: wireMsg.id,
        roomId: wireMsg.roomId,
        senderId: wireMsg.senderId,
        senderName: wireMsg.senderName,
        senderFingerprint: formatFingerprint(wireMsg.senderId),
        content: wireMsg.content,
        timestamp: safeTimestamp,
        status: 'delivered',
        encrypted: true,
        signature: wireMsg.signature,
      };

      const result = await this.storage.saveMessage(chatMessage);
      if (result.saved) {
        syncedCount += 1;
        if (!latestMsg || result.message.timestamp >= latestMsg.timestamp) {
          latestMsg = result.message;
        }
        this.emit({
          type: 'message:received',
          roomId: active.room.id,
          message: result.message,
        });

        if (replyTarget) {
          await this.sendPacketToTarget(
            active,
            {
              kind: 'ack',
              messageId: chatMessage.id,
              receiverId: this.identity.peerId,
            },
            replyTarget,
          );
        }
      }
    }

    if (syncedCount > 0) {
      const latestRoom = (await this.storage.getRoom(active.room.id)) ?? active.room;
      const updatedRoom: Room = {
        ...latestRoom,
        lastMessageAt: latestMsg
          ? Math.max(latestRoom.lastMessageAt ?? 0, latestMsg.timestamp)
          : latestRoom.lastMessageAt,
        lastMessagePreview: latestMsg
          ? createMessagePreview(latestMsg.content)
          : latestRoom.lastMessagePreview,
        unreadCount: latestRoom.unreadCount + syncedCount,
        updatedAt: Date.now(),
      };
      active.room = updatedRoom;
      await this.storage.saveRoom(updatedRoom);
      this.emit({ type: 'room:updated', room: updatedRoom });
      this.emit({
        type: 'sync:completed',
        roomId: active.room.id,
        syncedCount,
      });
    }
  }

  private async updateRoomConnectionState(
    active: ActiveRoomState,
  ): Promise<void> {
    if (this.destroyed) {
      return;
    }

    const peerCount = active.peers.size;
    let state: ConnectionState;
    if (peerCount > 0) {
      state = 'connected';
    } else if (active.trysteroRoom) {
      state = 'signaling';
    } else {
      state = 'offline';
    }

    const persisted = (await this.storage.getRoom(active.room.id)) ?? active.room;
    const updated: Room = {
      ...persisted,
      peerCount,
      connectionState: state,
      updatedAt: Date.now(),
    };
    active.room = updated;
    await this.storage.saveRoom(updated);
    this.emit({ type: 'room:connection', roomId: active.room.id, state });
    this.emit({ type: 'room:updated', room: updated });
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

  private emitError(
    code: AppErrorCode,
    message: string,
    extra: { roomId?: string; peerId?: string; cause?: unknown } = {},
  ): void {
    const error: AppError = {
      code,
      message,
      roomId: extra.roomId,
      peerId: extra.peerId,
      cause:
        extra.cause instanceof Error
          ? extra.cause.message
          : extra.cause !== undefined
            ? String(extra.cause)
            : undefined,
      timestamp: Date.now(),
    };
    this.emit({ type: 'error', error });
  }
}

export type { TrysteroRoom };
