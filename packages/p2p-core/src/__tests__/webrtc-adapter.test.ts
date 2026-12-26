import { describe, expect, it } from 'vitest';
import type { TransportEvent } from '@rogue-network/shared';
import { MemoryStore } from '../storage.js';
import {
  WebRtcTransportAdapter,
  type SignalingRoomLike,
  type TrysteroJoinRoomFn,
} from '../webrtc-adapter.js';

// ---------------------------------------------------------------------------
// Deterministic In-Memory Trystero Signaling Hub for Testing
// ---------------------------------------------------------------------------

interface CapturedPacket {
  topicHash: string;
  from: string;
  to?: string;
  payload: unknown;
}

class FakeSignalingHub {
  readonly joinedTopics: string[] = [];
  readonly capturedPackets: CapturedPacket[] = [];

  private rooms = new Map<
    string,
    Map<
      string,
      {
        peerId: string;
        joinHandlers: Set<(ctx: { peerId: string }) => unknown>;
        leaveHandlers: Set<(ctx: { peerId: string }) => unknown>;
        actionHandlers: Map<
          string,
          Set<(data: unknown, ctx: { peerId: string }) => unknown>
        >;
      }
    >
  >();

  private counter = 0;

  createJoinRoomFn(): TrysteroJoinRoomFn {
    return (_config, topicHash): SignalingRoomLike => {
      this.joinedTopics.push(topicHash);
      const localTransportId = `trystero-peer-${++this.counter}`;

      let topicMap = this.rooms.get(topicHash);
      if (!topicMap) {
        topicMap = new Map();
        this.rooms.set(topicHash, topicMap);
      }

      const member = {
        peerId: localTransportId,
        joinHandlers: new Set<(ctx: { peerId: string }) => unknown>(),
        leaveHandlers: new Set<(ctx: { peerId: string }) => unknown>(),
        actionHandlers: new Map<
          string,
          Set<(data: unknown, ctx: { peerId: string }) => unknown>
        >(),
      };

      const existingPeers = Array.from(topicMap.values());
      topicMap.set(localTransportId, member);

      // Notify existing peers & self asynchronously after handlers are registered.
      queueMicrotask(() => {
        for (const other of existingPeers) {
          if (!topicMap?.has(localTransportId) || !topicMap.has(other.peerId)) {
            continue;
          }
          for (const h of other.joinHandlers) {
            h({ peerId: localTransportId });
          }
          for (const h of member.joinHandlers) {
            h({ peerId: other.peerId });
          }
        }
      });

      return {
        makeAction: <T,>(namespace: string) => ({
          send: async (data: T, options?: { target?: string | string[] | null }) => {
            const currentTopic = this.rooms.get(topicHash);
            if (!currentTopic) {
              return;
            }
            const target = options?.target;
            const targets =
              typeof target === 'string'
                ? [target]
                : Array.isArray(target)
                  ? target
                  : Array.from(currentTopic.keys()).filter(
                      (id) => id !== localTransportId,
                    );

            for (const targetId of targets) {
              this.capturedPackets.push({
                topicHash,
                from: localTransportId,
                to: targetId,
                payload: data,
              });
              const peer = currentTopic.get(targetId);
              const handlers = peer?.actionHandlers.get(namespace);
              if (handlers) {
                for (const handler of handlers) {
                  queueMicrotask(() => handler(data, { peerId: localTransportId }));
                }
              }
            }
          },
          onMessage: (handler) => {
            let set = member.actionHandlers.get(namespace);
            if (!set) {
              set = new Set();
              member.actionHandlers.set(namespace, set);
            }
            const wrapped = handler as (
              data: unknown,
              ctx: { peerId: string },
            ) => unknown;
            set.add(wrapped);
            return () => {
              set?.delete(wrapped);
            };
          },
        }),
        onPeerJoin: (handler) => {
          member.joinHandlers.add(handler);
          return () => {
            member.joinHandlers.delete(handler);
          };
        },
        onPeerLeave: (handler) => {
          member.leaveHandlers.add(handler);
          return () => {
            member.leaveHandlers.delete(handler);
          };
        },
        leave: async () => {
          const currentTopic = this.rooms.get(topicHash);
          if (!currentTopic) {
            return;
          }
          currentTopic.delete(localTransportId);
          for (const other of currentTopic.values()) {
            for (const h of other.leaveHandlers) {
              h({ peerId: localTransportId });
            }
          }
        },
      };
    };
  }

  injectPacket(topicHash: string, namespace: string, payload: unknown, fromPeerId = 'attacker'): void {
    const topicMap = this.rooms.get(topicHash);
    if (!topicMap) {
      return;
    }
    for (const member of topicMap.values()) {
      const handlers = member.actionHandlers.get(namespace);
      if (handlers) {
        for (const handler of handlers) {
          handler(payload, { peerId: fromPeerId });
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// In-Memory Mock RTCPeerConnection + RTCDataChannel Harness for Manual SDP
// ---------------------------------------------------------------------------

class MockDataChannel {
  label: string;
  readyState: RTCDataChannelState = 'connecting';
  onopen: ((ev: Event) => unknown) | null = null;
  onmessage: ((ev: MessageEvent) => unknown) | null = null;
  onclose: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  remote: MockDataChannel | null = null;

  constructor(label: string) {
    this.label = label;
  }

  send(data: string): void {
    if (this.readyState !== 'open') {
      throw new Error('DataChannel is not open.');
    }
    const target = this.remote;
    if (target && target.readyState === 'open') {
      queueMicrotask(() => {
        target.onmessage?.({ data } as MessageEvent);
      });
    }
  }

  open(): void {
    if (this.readyState === 'open') {
      return;
    }
    this.readyState = 'open';
    this.onopen?.({} as Event);
  }

  close(): void {
    if (this.readyState === 'closed') {
      return;
    }
    this.readyState = 'closed';
    this.onclose?.({} as Event);
    if (this.remote && this.remote.readyState !== 'closed') {
      this.remote.readyState = 'closed';
      this.remote.onclose?.({} as Event);
    }
  }
}

class MockRtcNetwork {
  private pcsById = new Map<string, MockPeerConnection>();
  private counter = 0;

  createFactory(): (config: RTCConfiguration) => RTCPeerConnection {
    return () => {
      const id = `mock-pc-${++this.counter}`;
      const pc = new MockPeerConnection(id, this);
      this.pcsById.set(id, pc);
      return pc as unknown as RTCPeerConnection;
    };
  }

  link(offerPcId: string, answerPc: MockPeerConnection): void {
    const offerPc = this.pcsById.get(offerPcId);
    if (!offerPc || !offerPc.localChannel) {
      return;
    }
    const answerChannel = new MockDataChannel(offerPc.localChannel.label);
    offerPc.localChannel.remote = answerChannel;
    answerChannel.remote = offerPc.localChannel;
    answerPc.remoteChannel = answerChannel;
    offerPc.linkedPeer = answerPc;
    answerPc.linkedPeer = offerPc;
  }
}

class MockPeerConnection {
  readonly id: string;
  private readonly network: MockRtcNetwork;
  iceGatheringState: RTCIceGatheringState = 'complete';
  connectionState: RTCPeerConnectionState = 'new';
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  ondatachannel: ((ev: RTCDataChannelEvent) => unknown) | null = null;
  onconnectionstatechange: ((ev: Event) => unknown) | null = null;
  localChannel: MockDataChannel | null = null;
  remoteChannel: MockDataChannel | null = null;
  linkedPeer: MockPeerConnection | null = null;

  constructor(id: string, network: MockRtcNetwork) {
    this.id = id;
    this.network = network;
  }

  createDataChannel(label: string): MockDataChannel {
    this.localChannel = new MockDataChannel(label);
    return this.localChannel;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return {
      type: 'offer',
      sdp: `v=0\r\na=mock-pc:${this.id}\r\n`,
    };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return {
      type: 'answer',
      sdp: `v=0\r\na=mock-pc:${this.id}\r\n`,
    };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc;
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
    const match = desc.sdp?.match(/a=mock-pc:([^\r\n]+)/);
    const remoteId = match?.[1];

    if (desc.type === 'offer' && remoteId) {
      this.network.link(remoteId, this);
    }

    if (desc.type === 'answer' && this.localChannel && this.linkedPeer?.remoteChannel) {
      this.connectionState = 'connected';
      this.linkedPeer.connectionState = 'connected';
      const remoteChan = this.linkedPeer.remoteChannel;
      const answerPc = this.linkedPeer;
      queueMicrotask(() => {
        answerPc.ondatachannel?.({
          channel: remoteChan as unknown as RTCDataChannel,
        } as RTCDataChannelEvent);
        this.localChannel?.open();
        remoteChan.open();
      });
    }
  }

  addEventListener(): void {
    // iceGatheringState is immediately 'complete'.
  }

  removeEventListener(): void {
    // No-op.
  }

  close(): void {
    this.connectionState = 'closed';
    this.localChannel?.close();
    this.remoteChannel?.close();
  }
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition.');
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('WebRtcTransportAdapter', () => {
  it('encrypts wire packets, hashes signaling topics, verifies ECDSA signatures, and syncs offline queued messages', async () => {
    const hub = new FakeSignalingHub();

    const alice = new WebRtcTransportAdapter({
      storage: new MemoryStore(),
      defaultDisplayName: 'Alice',
      joinRoomFn: hub.createJoinRoomFn(),
    });
    const bob = new WebRtcTransportAdapter({
      storage: new MemoryStore(),
      defaultDisplayName: 'Bob',
      joinRoomFn: hub.createJoinRoomFn(),
    });

    const aliceIdentity = await alice.init();
    const bobIdentity = await bob.init();
    expect(aliceIdentity.peerId).not.toBe(bobIdentity.peerId);

    const { room: aliceRoom, inviteCode } = await alice.createRoom('Secret Ops');

    // Signaling relays must ONLY receive the hashed topic, never plaintext name or secret.
    expect(hub.joinedTopics).toContain(aliceRoom.topicHash);
    expect(hub.joinedTopics.join(' ')).not.toContain('Secret Ops');
    expect(hub.joinedTopics.join(' ')).not.toContain(aliceRoom.secret);

    // Send a message while 0 peers are connected -> queued locally with status 'pending'.
    const queuedMsg = await alice.sendMessage(
      aliceRoom.id,
      'Offline briefing alpha',
    );
    expect(queuedMsg.status).toBe('pending');
    expect(queuedMsg.encrypted).toBe(true);
    expect(queuedMsg.signature).toBeTruthy();

    // Track Bob's events to confirm sync completion.
    const bobEvents: TransportEvent[] = [];
    bob.subscribe((event) => bobEvents.push(event));

    // Bob joins via invite code -> peers connect & offline message syncs automatically!
    const bobRoom = await bob.joinRoom(inviteCode);
    expect(bobRoom.id).toBe(aliceRoom.id);

    await waitFor(async () => {
      const bobMessages = await bob.listMessages(bobRoom.id);
      return bobMessages.some((m) => m.id === queuedMsg.id);
    });

    // Alice's queued message should transition to 'delivered' once Bob ACKs it.
    await waitFor(async () => {
      const aliceMessages = await alice.listMessages(aliceRoom.id);
      return aliceMessages.find((m) => m.id === queuedMsg.id)?.status === 'delivered';
    });

    expect(
      bobEvents.some(
        (e) => e.type === 'sync:completed' && e.roomId === bobRoom.id && e.syncedCount === 1,
      ),
    ).toBe(true);

    // Live bidirectional messaging over E2E encrypted channel.
    const bobReply = await bob.sendMessage(bobRoom.id, 'Copy that, Alice');
    await waitFor(async () => {
      const aliceMessages = await alice.listMessages(aliceRoom.id);
      return aliceMessages.some((m) => m.id === bobReply.id);
    });

    // Verify wire packets never leak plaintext message content.
    const serializedWire = JSON.stringify(hub.capturedPackets);
    expect(serializedWire).not.toContain('Offline briefing alpha');
    expect(serializedWire).not.toContain('Copy that, Alice');

    // Inject a tampered ciphertext -> must emit CRYPTO_ERROR and not crash.
    const aliceErrors: TransportEvent[] = [];
    alice.subscribe((e) => {
      if (e.type === 'error') {
        aliceErrors.push(e);
      }
    });

    hub.injectPacket(aliceRoom.topicHash, 'rn-pkt', {
      v: 1,
      iv: 'AAAAAAAAAAAAAAAA',
      ct: 'tampered-ciphertext',
    });

    await waitFor(() => aliceErrors.length > 0);
    expect(aliceErrors[0]?.type).toBe('error');
    if (aliceErrors[0]?.type === 'error') {
      expect(aliceErrors[0].error.code).toBe('CRYPTO_ERROR');
    }

    // Display name update propagates to peer list.
    await alice.updateDisplayName('Alice Prime');
    await waitFor(async () => {
      const peers = await bob.getPeers(bobRoom.id);
      return peers.some((p) => p.displayName === 'Alice Prime');
    });

    await alice.destroy();
    await bob.destroy();
  });

  it('supports zero-relay Manual SDP Direct-Pair handshake with E2E encryption and offline sync', async () => {
    const rtcNetwork = new MockRtcNetwork();

    const alice = new WebRtcTransportAdapter({
      storage: new MemoryStore(),
      defaultDisplayName: 'Alice Direct',
      enableTrystero: false,
      rtcPeerConnectionFactory: rtcNetwork.createFactory(),
    });
    const bob = new WebRtcTransportAdapter({
      storage: new MemoryStore(),
      defaultDisplayName: 'Bob Direct',
      enableTrystero: false,
      rtcPeerConnectionFactory: rtcNetwork.createFactory(),
    });

    await alice.init();
    await bob.init();

    const { room: aliceRoom, inviteCode } = await alice.createRoom('Direct Link');
    const bobRoom = await bob.joinRoom(inviteCode);

    // Queue a message before pairing.
    const offlineMsg = await alice.sendMessage(aliceRoom.id, 'Queued for manual pair');
    expect(offlineMsg.status).toBe('pending');

    // Out-of-band manual SDP handshake.
    const offer = await alice.createManualOffer(aliceRoom.id);
    expect(offer.type).toBe('offer');
    expect(offer.encoded.length).toBeGreaterThan(20);

    const answer = await bob.acceptManualOffer(bobRoom.id, offer.encoded);
    expect(answer.type).toBe('answer');

    await alice.acceptManualAnswer(aliceRoom.id, answer.encoded);

    // Both peers should see each other with transport === 'manual' and sync queued message.
    await waitFor(async () => {
      const bobPeers = await bob.getPeers(bobRoom.id);
      const bobMsgs = await bob.listMessages(bobRoom.id);
      return (
        bobPeers.some((p) => p.transport === 'manual' && p.displayName === 'Alice Direct') &&
        bobMsgs.some((m) => m.id === offlineMsg.id)
      );
    });

    // Live message over manual DataChannel.
    const liveReply = await bob.sendMessage(bobRoom.id, 'Direct channel loud and clear');
    await waitFor(async () => {
      const aliceMsgs = await alice.listMessages(aliceRoom.id);
      return aliceMsgs.some((m) => m.id === liveReply.id);
    });

    // Leaving room cleans up manual peer connections.
    await alice.leaveRoom(aliceRoom.id);
    await waitFor(async () => (await bob.getPeers(bobRoom.id)).length === 0);

    await alice.destroy();
    await bob.destroy();
  });
});
