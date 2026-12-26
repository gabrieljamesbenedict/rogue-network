import type {
  ChatMessage,
  PeerIdentity,
  PeerInfo,
  Room,
  TransportEvent,
} from './types.js';

export interface CreateRoomOptions {
  /** Optional deterministic room ID (random UUID generated if omitted). */
  roomId?: string;
  /** Optional custom room secret (random 256-bit secret generated if omitted). */
  secret?: string;
}

export interface ListMessagesOptions {
  /** Maximum number of messages to return. */
  limit?: number;
  /** Return messages strictly before this Unix epoch timestamp (ms). */
  beforeTimestamp?: number;
  /** Return messages strictly after this Unix epoch timestamp (ms). */
  afterTimestamp?: number;
}

export interface ManualSignalPayload {
  /** Whether this signal is an SDP offer or answer. */
  type: 'offer' | 'answer';
  /** Room this manual WebRTC connection belongs to. */
  roomId: string;
  /** Peer ID of the signal author. */
  peerId: string;
  /** Raw SDP description string. */
  sdp: string;
  /** Compact copy-pasteable encoded token (base64url JSON). */
  encoded: string;
  /** Unix epoch timestamp (ms) when the signal was created. */
  createdAt: number;
}

export type TransportEventListener = (event: TransportEvent) => void;
export type Unsubscribe = () => void;

/**
 * Strict contract implemented by the P2P core layer and consumed by the UI.
 */
export interface TransportAdapter {
  /** Initialize storage, identity keys, and reconnect persisted rooms. */
  init(): Promise<PeerIdentity>;

  /** Return the local peer's cryptographic identity. */
  getIdentity(): Promise<PeerIdentity>;

  /** Update the local peer's display name and broadcast to connected peers. */
  updateDisplayName(displayName: string): Promise<PeerIdentity>;

  /** List all locally persisted rooms. */
  listRooms(): Promise<Room[]>;

  /** Create a new encrypted room and return both the room record and shareable invite code. */
  createRoom(
    name: string,
    options?: CreateRoomOptions,
  ): Promise<{ room: Room; inviteCode: string }>;

  /** Join an existing room from a "rogue://v1/..." invite code or "#join=..." URL. */
  joinRoom(inviteCodeOrUrl: string): Promise<Room>;

  /** Disconnect from a room's active P2P mesh while keeping local history. */
  leaveRoom(roomId: string): Promise<void>;

  /** Disconnect from a room and permanently delete local room state and messages. */
  deleteRoom(roomId: string): Promise<void>;

  /** Retrieve locally stored messages for a room in chronological order. */
  listMessages(
    roomId: string,
    options?: ListMessagesOptions,
  ): Promise<ChatMessage[]>;

  /** Encrypt, persist locally, and broadcast a chat message to connected peers. */
  sendMessage(roomId: string, content: string): Promise<ChatMessage>;

  /** Return the current list of peers in a room. */
  getPeers(roomId: string): Promise<PeerInfo[]>;

  /** Create a manual WebRTC SDP offer for out-of-band serverless peering. */
  createManualOffer(roomId: string): Promise<ManualSignalPayload>;

  /** Accept a remote manual SDP offer and produce an SDP answer to send back. */
  acceptManualOffer(
    roomId: string,
    offerSignal: string,
  ): Promise<ManualSignalPayload>;

  /** Complete a manual WebRTC handshake by applying the remote peer's SDP answer. */
  acceptManualAnswer(roomId: string, answerSignal: string): Promise<void>;

  /** Subscribe to transport, room, message, peer, sync, and error events. */
  subscribe(listener: TransportEventListener): Unsubscribe;

  /** Tear down all active peer connections, signaling rooms, and listeners. */
  destroy(): Promise<void>;
}
