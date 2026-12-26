import { describe, expect, it } from 'vitest';
import type { TransportEvent } from '@rogue-network/shared';
import { MockTransportAdapter, MockTransportBus } from '../mock-adapter.js';

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 1500,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('Timed out waiting for condition.');
}

describe('MockTransportAdapter', () => {
  it('supports full lifecycle, multi-peer messaging, offline sync, manual SDP, and room deletion', async () => {
    const bus = new MockTransportBus();

    const alice = new MockTransportAdapter({
      bus,
      defaultDisplayName: 'Alice',
    });
    const bob = new MockTransportAdapter({
      bus,
      defaultDisplayName: 'Bob',
    });

    const aliceId = await alice.init();
    const bobId = await bob.init();
    expect(aliceId.displayName).toBe('Alice');
    expect(bobId.peerId).not.toBe(aliceId.peerId);

    // Create room and queue an offline message before Bob joins.
    const { room: aliceRoom, inviteCode } = await alice.createRoom('Mock Room');
    const queued = await alice.sendMessage(aliceRoom.id, 'Hello before join');
    expect(queued.status).toBe('pending');

    const bobEvents: TransportEvent[] = [];
    bob.subscribe((e) => bobEvents.push(e));

    // Bob joins via invite code.
    const bobRoom = await bob.joinRoom(inviteCode);
    expect(bobRoom.id).toBe(aliceRoom.id);

    await waitFor(async () => {
      const msgs = await bob.listMessages(bobRoom.id);
      return msgs.some((m) => m.id === queued.id);
    });

    // Live message exchange + ACK delivery update.
    const reply = await bob.sendMessage(bobRoom.id, 'Reply from Bob');
    await waitFor(async () => {
      const msgs = await alice.listMessages(aliceRoom.id);
      return msgs.some((m) => m.id === reply.id);
    });

    await waitFor(async () => {
      const msgs = await bob.listMessages(bobRoom.id);
      return msgs.find((m) => m.id === reply.id)?.status === 'delivered';
    });

    // Display name update.
    const updatedBob = await bob.updateDisplayName('Bob Renamed');
    expect(updatedBob.displayName).toBe('Bob Renamed');
    await waitFor(async () => {
      const peers = await alice.getPeers(aliceRoom.id);
      return peers.some((p) => p.displayName === 'Bob Renamed');
    });

    // Manual SDP token round-trip.
    const offer = await alice.createManualOffer(aliceRoom.id);
    const answer = await bob.acceptManualOffer(bobRoom.id, offer.encoded);
    await alice.acceptManualAnswer(aliceRoom.id, answer.encoded);

    // Leave & delete room.
    await alice.leaveRoom(aliceRoom.id);
    const aliceRoomsAfterLeave = await alice.listRooms();
    expect(aliceRoomsAfterLeave[0]?.connectionState).toBe('offline');

    await alice.deleteRoom(aliceRoom.id);
    expect(await alice.listRooms()).toHaveLength(0);
    expect(await alice.listMessages(aliceRoom.id)).toEqual([]);

    await alice.destroy();
    await bob.destroy();
  });

  it('communicates across instances via BroadcastChannel when enabled', async () => {
    const channels = new Map<string, Set<FakeBroadcastChannel>>();

    class FakeBroadcastChannel {
      readonly name: string;
      onmessage: ((ev: MessageEvent) => void) | null = null;

      constructor(name: string) {
        this.name = name;
        let set = channels.get(name);
        if (!set) {
          set = new Set();
          channels.set(name, set);
        }
        set.add(this);
      }

      postMessage(data: unknown): void {
        const set = channels.get(this.name);
        if (!set) {
          return;
        }
        for (const ch of set) {
          if (ch !== this) {
            queueMicrotask(() => {
              ch.onmessage?.({ data } as MessageEvent);
            });
          }
        }
      }

      close(): void {
        channels.get(this.name)?.delete(this);
      }
    }

    const originalBc = globalThis.BroadcastChannel;
    globalThis.BroadcastChannel =
      FakeBroadcastChannel as unknown as typeof BroadcastChannel;

    try {
      const tab1 = new MockTransportAdapter({
        useBroadcastChannel: true,
        channelName: 'test-bc-channel',
        defaultDisplayName: 'Tab 1',
      });
      const tab2 = new MockTransportAdapter({
        useBroadcastChannel: true,
        channelName: 'test-bc-channel',
        defaultDisplayName: 'Tab 2',
      });

      await tab1.init();
      await tab2.init();

      const { room, inviteCode } = await tab1.createRoom('Cross Tab');
      await tab2.joinRoom(inviteCode);

      await waitFor(async () => (await tab1.getPeers(room.id)).length === 1);

      const msg = await tab1.sendMessage(room.id, 'Cross-tab ping');
      await waitFor(async () => {
        const msgs = await tab2.listMessages(room.id);
        return msgs.some((m) => m.id === msg.id);
      });

      await tab1.destroy();
      await tab2.destroy();
    } finally {
      globalThis.BroadcastChannel = originalBc;
    }
  });
});
