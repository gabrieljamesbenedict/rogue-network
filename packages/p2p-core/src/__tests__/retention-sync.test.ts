import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  MAX_FUTURE_CLOCK_SKEW_MS,
  MESSAGE_RETENTION_MS,
  compareMessages,
  type ChatMessage,
  type Room,
  type TransportEvent,
} from '@rogue-network/shared';
import { IndexedDbStore, MemoryStore, type StorageStore } from '../storage.js';
import {
  WebRtcTransportAdapter,
  type SignalingRoomLike,
  type TrysteroJoinRoomFn,
} from '../webrtc-adapter.js';
import { MockTransportAdapter, MockTransportBus } from '../mock-adapter.js';

function makeRoom(id = 'room-ret'): Room {
  return {
    id,
    name: 'Retention Room',
    topicHash: 'c'.repeat(64),
    secret: 'retention-secret-abc',
    createdAt: 1_750_000_000_000,
    updatedAt: 1_750_000_000_000,
    unreadCount: 0,
    connectionState: 'offline',
    peerCount: 0,
  };
}

function makeMsg(
  id: string,
  roomId: string,
  timestamp: number,
  content: string,
): ChatMessage {
  return {
    id,
    roomId,
    senderId: 'd'.repeat(64),
    senderName: 'Peer',
    senderFingerprint: 'DDDD-DDDD-DDDD-DDDD',
    content,
    timestamp,
    status: 'delivered',
    encrypted: true,
    signature: 'sig-' + id,
  };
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

class InMemoryHub {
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
      const localId = `peer-${++this.counter}`;
      let topicMap = this.rooms.get(topicHash);
      if (!topicMap) {
        topicMap = new Map();
        this.rooms.set(topicHash, topicMap);
      }

      const member = {
        peerId: localId,
        joinHandlers: new Set<(ctx: { peerId: string }) => unknown>(),
        leaveHandlers: new Set<(ctx: { peerId: string }) => unknown>(),
        actionHandlers: new Map<
          string,
          Set<(data: unknown, ctx: { peerId: string }) => unknown>
        >(),
      };

      const existing = Array.from(topicMap.values());
      topicMap.set(localId, member);

      queueMicrotask(() => {
        for (const other of existing) {
          if (!topicMap?.has(localId) || !topicMap.has(other.peerId)) continue;
          for (const h of other.joinHandlers) h({ peerId: localId });
          for (const h of member.joinHandlers) h({ peerId: other.peerId });
        }
      });

      return {
        makeAction: <T,>(namespace: string) => ({
          send: async (data: T, options?: { target?: string | string[] | null }) => {
            const currentTopic = this.rooms.get(topicHash);
            if (!currentTopic) return;
            const target = options?.target;
            const targets =
              typeof target === 'string'
                ? [target]
                : Array.isArray(target)
                  ? target
                  : Array.from(currentTopic.keys()).filter((id) => id !== localId);
            for (const targetId of targets) {
              const peer = currentTopic.get(targetId);
              const handlers = peer?.actionHandlers.get(namespace);
              if (handlers) {
                for (const h of handlers) {
                  queueMicrotask(() => h(data, { peerId: localId }));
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
            const wrapped = handler as (data: unknown, ctx: { peerId: string }) => unknown;
            set.add(wrapped);
            return () => {
              set?.delete(wrapped);
            };
          },
        }),
        onPeerJoin: (handler) => {
          member.joinHandlers.add(handler);
          return () => member.joinHandlers.delete(handler);
        },
        onPeerLeave: (handler) => {
          member.leaveHandlers.add(handler);
          return () => member.leaveHandlers.delete(handler);
        },
        leave: async () => {
          const currentTopic = this.rooms.get(topicHash);
          if (!currentTopic) return;
          currentTopic.delete(localId);
          for (const other of currentTopic.values()) {
            for (const h of other.leaveHandlers) h({ peerId: localId });
          }
        },
      };
    };
  }
}

describe('7-day retention pruning in StorageStore', () => {
  const cases: Array<{ label: string; create: (now: () => number) => StorageStore }> = [
    {
      label: 'MemoryStore',
      create: (now) => new MemoryStore({ retentionMs: MESSAGE_RETENTION_MS, nowFn: now }),
    },
    {
      label: 'IndexedDbStore',
      create: (now) =>
        new IndexedDbStore({
          dbName: `ret-test-${Math.random().toString(36).slice(2)}`,
          indexedDB: new IDBFactory(),
          retentionMs: MESSAGE_RETENTION_MS,
          nowFn: now,
        }),
    },
  ];

  for (const { label, create } of cases) {
    it(`${label}: prunes messages older than 7 days and keeps fresh messages`, async () => {
      const now = 1_750_000_000_000;
      const store = create(() => now);
      await store.init();
      await store.saveRoom(makeRoom('room-1'));

      const old1 = makeMsg('old-1', 'room-1', now - MESSAGE_RETENTION_MS - 60_000, 'Expired 1');
      const old2 = makeMsg('old-2', 'room-1', now - MESSAGE_RETENTION_MS - 1, 'Expired 2');
      const fresh1 = makeMsg('fresh-1', 'room-1', now - MESSAGE_RETENTION_MS, 'Boundary fresh');
      const fresh2 = makeMsg('fresh-2', 'room-1', now - 10_000, 'Recent');

      await store.saveMessage(old1);
      await store.saveMessage(old2);
      await store.saveMessage(fresh1);
      await store.saveMessage(fresh2);

      // listMessages already excludes expired messages even before explicit prune.
      const listedBefore = await store.listMessages('room-1');
      expect(listedBefore.map((m) => m.id)).toEqual(['fresh-1', 'fresh-2']);

      // Explicit prune permanently removes expired records from storage.
      const pruned = await store.pruneExpiredMessages(now - MESSAGE_RETENTION_MS);
      expect(pruned).toBe(2);
      expect(await store.getMessage('room-1', 'old-1')).toBeNull();
      expect(await store.getMessage('room-1', 'old-2')).toBeNull();
      expect(await store.getMessage('room-1', 'fresh-1')).not.toBeNull();
      expect(await store.getMessage('room-1', 'fresh-2')).not.toBeNull();

      await store.close();
    });
  }
});

describe('Source of Truth Sync Contract (WebRtcTransportAdapter)', () => {
  it('prevents offline devices from resurrecting >7-day messages while syncing <7-day offline messages in deterministic (timestamp, id) order', async () => {
    const hub = new InMemoryHub();
    const baseNow = 1_750_000_000_000;

    // Alice starts 8 days earlier (offline), writes an old message, then clock advances to baseNow.
    let aliceClock = baseNow - MESSAGE_RETENTION_MS - 24 * 60 * 60 * 1000;
    const aliceStore = new MemoryStore({
      retentionMs: MESSAGE_RETENTION_MS * 10, // Keep in raw store so we test adapter-level filtering & pruning
      nowFn: () => aliceClock,
    });
    const alice = new WebRtcTransportAdapter({
      storage: aliceStore,
      defaultDisplayName: 'Alice',
      joinRoomFn: hub.createJoinRoomFn(),
      pruneIntervalMs: 0,
      nowFn: () => aliceClock,
    });

    await alice.init();
    const { room: aliceRoom, inviteCode } = await alice.createRoom('Sync Truth');

    // Alice sends a message 8 days ago (will be expired by baseNow).
    const expiredMsg = await alice.sendMessage(aliceRoom.id, 'Ancient 8-day-old message');

    // Advance Alice's clock to 2 hours before baseNow and write two messages with the same timestamp.
    aliceClock = baseNow - 2 * 60 * 60 * 1000;
    const recentA = await alice.sendMessage(aliceRoom.id, 'Recent offline A');
    const recentB = await alice.sendMessage(aliceRoom.id, 'Recent offline B');

    // Advance Alice's clock to baseNow (now expiredMsg is >7 days old).
    aliceClock = baseNow;

    // Bob comes online at baseNow and also writes an offline message before joining Alice's mesh.
    const bobClock = baseNow;
    const bob = new WebRtcTransportAdapter({
      storage: new MemoryStore({ nowFn: () => bobClock }),
      defaultDisplayName: 'Bob',
      joinRoomFn: hub.createJoinRoomFn(),
      pruneIntervalMs: 0,
      nowFn: () => bobClock,
    });
    await bob.init();
    const bobRoom = await bob.joinRoom(inviteCode);

    // Wait for both recent messages from Alice to sync to Bob.
    await waitFor(async () => {
      const bobMsgs = await bob.listMessages(bobRoom.id);
      return (
        bobMsgs.some((m) => m.id === recentA.id) &&
        bobMsgs.some((m) => m.id === recentB.id)
      );
    });

    const bobMsgs = await bob.listMessages(bobRoom.id);
    // Expired message MUST NOT be resurrected on Bob.
    expect(bobMsgs.some((m) => m.id === expiredMsg.id)).toBe(false);
    // Alice's expired message should also have been pruned during sync.
    expect(await aliceStore.getMessage(aliceRoom.id, expiredMsg.id)).toBeNull();

    // Verify deterministic (timestamp, id) ordering matches on both devices.
    const aliceMsgs = await alice.listMessages(aliceRoom.id);
    const expectedOrder = [...aliceMsgs].sort(compareMessages).map((m) => m.id);
    expect(aliceMsgs.map((m) => m.id)).toEqual(expectedOrder);
    expect(bobMsgs.map((m) => m.id)).toEqual(expectedOrder);

    await alice.destroy();
    await bob.destroy();
  });

  it('clamps excessive future clock-skew timestamps on incoming messages', async () => {
    const hub = new InMemoryHub();
    const realNow = 1_750_000_000_000;
    const skewedFutureNow = realNow + MAX_FUTURE_CLOCK_SKEW_MS + 60 * 60 * 1000; // +1h5m in the future

    const skewedPeer = new WebRtcTransportAdapter({
      storage: new MemoryStore({ nowFn: () => skewedFutureNow }),
      defaultDisplayName: 'Skewed',
      joinRoomFn: hub.createJoinRoomFn(),
      pruneIntervalMs: 0,
      nowFn: () => skewedFutureNow,
    });
    const honestPeer = new WebRtcTransportAdapter({
      storage: new MemoryStore({ nowFn: () => realNow }),
      defaultDisplayName: 'Honest',
      joinRoomFn: hub.createJoinRoomFn(),
      pruneIntervalMs: 0,
      nowFn: () => realNow,
    });

    await skewedPeer.init();
    await honestPeer.init();

    const { room, inviteCode } = await skewedPeer.createRoom('Clock Skew');
    await honestPeer.joinRoom(inviteCode);

    await waitFor(async () => (await honestPeer.getPeers(room.id)).length === 1);

    const futureMsg = await skewedPeer.sendMessage(room.id, 'From the future');
    expect(futureMsg.timestamp).toBe(skewedFutureNow);

    await waitFor(async () => {
      const msgs = await honestPeer.listMessages(room.id);
      return msgs.some((m) => m.id === futureMsg.id);
    });

    const received = (await honestPeer.listMessages(room.id)).find(
      (m) => m.id === futureMsg.id,
    );
    expect(received).toBeDefined();
    // Must be clamped to honestPeer's current clock (`realNow`).
    expect(received?.timestamp).toBe(realNow);

    await skewedPeer.destroy();
    await honestPeer.destroy();
  });

  it('prunes expired messages on init() and emits messages:pruned', async () => {
    const now = 1_750_000_000_000;
    const store = new MemoryStore({ nowFn: () => now });
    await store.init();
    await store.saveRoom(makeRoom('room-init'));
    await store.saveMessage(
      makeMsg('stale', 'room-init', now - MESSAGE_RETENTION_MS - 5000, 'Stale'),
    );

    const bus = new MockTransportBus();
    const adapter = new MockTransportAdapter({
      storage: store,
      bus,
      pruneIntervalMs: 0,
      nowFn: () => now,
    });

    const events: TransportEvent[] = [];
    adapter.subscribe((e) => events.push(e));

    await adapter.init();

    expect(await store.getMessage('room-init', 'stale')).toBeNull();
    expect(
      events.some((e) => e.type === 'messages:pruned' && e.prunedCount === 1),
    ).toBe(true);

    await adapter.destroy();
  });
});
