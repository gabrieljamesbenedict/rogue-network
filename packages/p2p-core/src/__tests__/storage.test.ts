import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { ChatMessage, Room } from '@rogue-network/shared';
import {
  IndexedDbStore,
  MemoryStore,
  createDefaultStorage,
  type StorageStore,
  type StoredIdentity,
} from '../storage.js';

function makeIdentity(): StoredIdentity {
  return {
    peerId: 'a'.repeat(64),
    fingerprint: 'AAAA-AAAA-AAAA-AAAA',
    displayName: 'Operator One',
    publicKeyJwk: {
      kty: 'EC',
      crv: 'P-256',
      x: 'public-x',
      y: 'public-y',
    },
    privateKeyJwk: {
      kty: 'EC',
      crv: 'P-256',
      x: 'public-x',
      y: 'public-y',
      d: 'private-d',
    },
    createdAt: 1_700_000_000_000,
  };
}

function makeRoom(id = 'room-1', name = 'Ops Channel'): Room {
  return {
    id,
    name,
    topicHash: 'b'.repeat(64),
    secret: 'secret-value-123',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_100,
    unreadCount: 0,
    connectionState: 'offline',
    peerCount: 0,
  };
}

function makeMessage(
  id: string,
  roomId: string,
  timestamp: number,
  content: string,
): ChatMessage {
  return {
    id,
    roomId,
    senderId: 'a'.repeat(64),
    senderName: 'Operator One',
    senderFingerprint: 'AAAA-AAAA-AAAA-AAAA',
    content,
    timestamp,
    status: 'pending',
    encrypted: true,
    signature: 'sig-' + id,
  };
}

function runStorageSuite(name: string, createStore: () => StorageStore) {
  describe(name, () => {
    it('persists and loads StoredIdentity including privateKeyJwk', async () => {
      const store = createStore();
      await store.init();

      expect(await store.getIdentity()).toBeNull();

      const identity = makeIdentity();
      await store.saveIdentity(identity);

      const loaded = await store.getIdentity();
      expect(loaded).toEqual(identity);
      expect(loaded?.privateKeyJwk.d).toBe('private-d');

      await store.close();
    });

    it('creates, updates, lists, and deletes rooms along with their messages', async () => {
      const store = createStore();
      await store.init();

      const r1 = makeRoom('room-1', 'Alpha');
      const r2 = makeRoom('room-2', 'Bravo');
      r2.updatedAt = r1.updatedAt + 500;

      await store.saveRoom(r1);
      await store.saveRoom(r2);

      const rooms = await store.listRooms();
      expect(rooms.map((r) => r.id)).toEqual(['room-2', 'room-1']);

      const now = Date.now();
      await store.saveMessage(makeMessage('m1', 'room-1', now - 2000, 'Hello Alpha'));
      await store.saveMessage(makeMessage('m2', 'room-2', now - 1000, 'Hello Bravo'));

      await store.deleteRoom('room-1');
      expect(await store.getRoom('room-1')).toBeNull();
      expect(await store.listMessages('room-1')).toEqual([]);
      expect(await store.listMessages('room-2')).toHaveLength(1);

      await store.close();
    });

    it('deduplicates messages by ID and supports chronological pagination & status updates', async () => {
      const store = createStore();
      await store.init();

      await store.saveRoom(makeRoom('room-1'));

      const now = Date.now();
      const t1 = now - 3000;
      const t2 = now - 2000;
      const t3 = now - 1000;
      const m1 = makeMessage('msg-1', 'room-1', t1, 'First');
      const m2 = makeMessage('msg-2', 'room-1', t2, 'Second');
      const m3 = makeMessage('msg-3', 'room-1', t3, 'Third');

      const firstSave = await store.saveMessage(m2);
      expect(firstSave.saved).toBe(true);

      // Duplicate ID must not overwrite original content.
      const dupSave = await store.saveMessage({
        ...m2,
        content: 'Tampered duplicate',
      });
      expect(dupSave.saved).toBe(false);
      expect(dupSave.message.content).toBe('Second');

      await store.saveMessage(m3);
      await store.saveMessage(m1);

      const all = await store.listMessages('room-1');
      expect(all.map((m) => m.id)).toEqual(['msg-1', 'msg-2', 'msg-3']);

      const latestTwo = await store.listMessages('room-1', { limit: 2 });
      expect(latestTwo.map((m) => m.id)).toEqual(['msg-2', 'msg-3']);

      const beforeThree = await store.listMessages('room-1', {
        beforeTimestamp: t3,
      });
      expect(beforeThree.map((m) => m.id)).toEqual(['msg-1', 'msg-2']);

      const afterOne = await store.listMessages('room-1', {
        afterTimestamp: t1,
        limit: 1,
      });
      expect(afterOne.map((m) => m.id)).toEqual(['msg-2']);

      await store.updateMessage({ ...m1, status: 'delivered' });
      const updated = await store.getMessage('room-1', 'msg-1');
      expect(updated?.status).toBe('delivered');

      await store.close();
    });
  });
}

runStorageSuite('MemoryStore', () => new MemoryStore());

runStorageSuite('IndexedDbStore (fake-indexeddb)', () => {
  const idb = new IDBFactory();
  return new IndexedDbStore({
    dbName: `rogue-test-${Math.random().toString(36).slice(2)}`,
    indexedDB: idb,
  });
});

describe('createDefaultStorage', () => {
  it('returns MemoryStore when indexedDB is unavailable', () => {
    const store = createDefaultStorage({ indexedDB: undefined });
    if (typeof globalThis.indexedDB === 'undefined') {
      expect(store).toBeInstanceOf(MemoryStore);
    } else {
      expect(store).toBeInstanceOf(IndexedDbStore);
    }
  });

  it('returns IndexedDbStore when an IDBFactory is provided', () => {
    const store = createDefaultStorage({ indexedDB: new IDBFactory() });
    expect(store).toBeInstanceOf(IndexedDbStore);
  });
});
