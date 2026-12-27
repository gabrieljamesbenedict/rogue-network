/**
 * Core domain types shared across P2P transport, storage, and UI layers.
 */

export type ConnectionState =
  | 'offline'
  | 'connecting'
  | 'signaling'
  | 'connected'
  | 'degraded'
  | 'error';

export type MessageStatus =
  | 'pending'
  | 'sending'
  | 'sent'
  | 'delivered'
  | 'failed';

export type PeerTransportKind = 'trystero' | 'manual' | 'unknown';

export interface PeerIdentity {
  /** Lowercase 64-char hex SHA-256 hash of the canonical public key. */
  peerId: string;
  /** Human-readable uppercase fingerprint, e.g. "A4F2-9C18-3E0B-7D41". */
  fingerprint: string;
  /** User-chosen display name shown to peers. */
  displayName: string;
  /** Exported ECDSA P-256 public key in JWK format. */
  publicKeyJwk: JsonWebKey;
  /** Unix epoch timestamp (ms) when this identity was created. */
  createdAt: number;
}

export interface Room {
  /** Unique room identifier. */
  id: string;
  /** Human-readable room name. */
  name: string;
  /** Domain-separated SHA-256 topic hash used for signaling rendezvous. */
  topicHash: string;
  /** Base64url-encoded shared secret used to derive the AES-256-GCM room key. */
  secret: string;
  /** Unix epoch timestamp (ms) when the room was created or joined locally. */
  createdAt: number;
  /** Unix epoch timestamp (ms) of the latest local metadata update. */
  updatedAt: number;
  /** Unix epoch timestamp (ms) of the latest message in this room. */
  lastMessageAt?: number;
  /** Short preview of the latest message content. */
  lastMessagePreview?: string;
  /** Count of unread messages in this room. */
  unreadCount: number;
  /** Current P2P connection status for this room. */
  connectionState: ConnectionState;
  /** Number of currently connected peers in this room. */
  peerCount: number;
  /** Encoded invite code ("rogue://v1/...") for sharing this room. */
  inviteCode?: string;
}

export interface RoomInvite {
  version: 1;
  roomId: string;
  roomName: string;
  secret: string;
  createdBy?: string;
  createdAt?: number;
}

export interface ChatMessage {
  /** Unique message identifier (e.g. UUIDv4). */
  id: string;
  /** Identifier of the room this message belongs to. */
  roomId: string;
  /** Sender's peerId. */
  senderId: string;
  /** Sender's display name at the time of sending. */
  senderName: string;
  /** Sender's formatted fingerprint at the time of sending. */
  senderFingerprint: string;
  /** Plaintext message body (decrypted in memory/local store). */
  content: string;
  /** Unix epoch timestamp (ms) when the message was authored. */
  timestamp: number;
  /** Local delivery lifecycle status. */
  status: MessageStatus;
  /** Whether the message was transmitted with E2E encryption. */
  encrypted?: boolean;
  /** Optional base64url-encoded ECDSA P-256 signature over the message payload. */
  signature?: string;
  /** Optional Unix epoch timestamp (ms) if the message was edited. */
  editedAt?: number;
}

export interface PeerInfo {
  peerId: string;
  displayName: string;
  fingerprint: string;
  publicKeyJwk?: JsonWebKey;
  connectionState: ConnectionState;
  transport: PeerTransportKind;
  joinedAt: number;
  lastSeenAt: number;
  latencyMs?: number;
}

export interface SyncPayload {
  roomId: string;
  senderId: string;
  /** Lower-bound timestamp (ms) for delta synchronization. */
  sinceTimestamp: number;
  /** Known message IDs for set-reconciliation / deduplication. */
  messageIds: string[];
  /** Messages transferred in response to a sync request. */
  messages?: ChatMessage[];
}

export type AppErrorCode =
  | 'INIT_FAILED'
  | 'CRYPTO_ERROR'
  | 'STORAGE_ERROR'
  | 'INVALID_INVITE'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_ALREADY_EXISTS'
  | 'PEER_CONNECTION_FAILED'
  | 'MANUAL_SDP_ERROR'
  | 'SEND_FAILED'
  | 'UNKNOWN';

export interface AppError {
  code: AppErrorCode;
  message: string;
  roomId?: string;
  peerId?: string;
  cause?: string;
  timestamp: number;
}

export type TransportEvent =
  | { type: 'identity:updated'; identity: PeerIdentity }
  | { type: 'room:created'; room: Room }
  | { type: 'room:updated'; room: Room }
  | { type: 'room:deleted'; roomId: string }
  | { type: 'room:connection'; roomId: string; state: ConnectionState }
  | { type: 'message:received'; roomId: string; message: ChatMessage }
  | { type: 'message:updated'; roomId: string; message: ChatMessage }
  | { type: 'peer:joined'; roomId: string; peer: PeerInfo }
  | { type: 'peer:updated'; roomId: string; peer: PeerInfo }
  | { type: 'peer:left'; roomId: string; peerId: string }
  | { type: 'sync:completed'; roomId: string; syncedCount: number }
  | { type: 'messages:pruned'; roomId?: string; prunedCount: number }
  | { type: 'error'; error: AppError };
