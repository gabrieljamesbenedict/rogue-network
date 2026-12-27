import {
  MESSAGE_RETENTION_MS,
  compareMessages,
  isMessageExpired,
  type ChatMessage,
  type ListMessagesOptions,
  type PeerIdentity,
  type Room,
} from '@rogue-network/shared';

/**
 * Local identity record persisted in storage, including the private key JWK
 * used to sign outbound messages. Never exposed directly over the wire.
 */
export interface StoredIdentity extends PeerIdentity {
  privateKeyJwk: JsonWebKey;
}

export interface SaveMessageResult {
  /** True if the message was newly inserted; false if a message with the same ID already existed. */
  saved: boolean;
  /** The persisted message record (existing record when deduplicated). */
  message: ChatMessage;
}

/**
 * Local-first persistence contract for identities, rooms, and messages.
 */
export interface StorageStore {
  init(): Promise<void>;
  getIdentity(): Promise<StoredIdentity | null>;
  saveIdentity(identity: StoredIdentity): Promise<void>;
  listRooms(): Promise<Room[]>;
  getRoom(roomId: string): Promise<Room | null>;
  saveRoom(room: Room): Promise<void>;
  deleteRoom(roomId: string): Promise<void>;
  listMessages(
    roomId: string,
    options?: ListMessagesOptions,
  ): Promise<ChatMessage[]>;
  getMessage(roomId: string, messageId: string): Promise<ChatMessage | null>;
  saveMessage(message: ChatMessage): Promise<SaveMessageResult>;
  updateMessage(message: ChatMessage): Promise<void>;
  /** Permanently delete all messages strictly older than `cutoffTimestamp`. Returns count deleted. */
  pruneExpiredMessages(cutoffTimestamp: number): Promise<number>;
  close(): Promise<void>;
}

function cloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function applyMessageOptions(
  messages: ChatMessage[],
  options?: ListMessagesOptions,
  retentionMs: number = MESSAGE_RETENTION_MS,
  now: number = Date.now(),
): ChatMessage[] {
  let filtered = messages.filter(
    (m) => !isMessageExpired(m.timestamp, now, retentionMs),
  );

  if (options?.beforeTimestamp !== undefined) {
    const before = options.beforeTimestamp;
    filtered = filtered.filter((m) => m.timestamp < before);
  }

  if (options?.afterTimestamp !== undefined) {
    const after = options.afterTimestamp;
    filtered = filtered.filter((m) => m.timestamp > after);
  }

  filtered.sort(compareMessages);

  if (options?.limit !== undefined && options.limit >= 0) {
    if (
      options.afterTimestamp !== undefined &&
      options.beforeTimestamp === undefined
    ) {
      filtered = filtered.slice(0, options.limit);
    } else if (options.limit === 0) {
      filtered = [];
    } else {
      filtered = filtered.slice(-options.limit);
    }
  }

  return filtered;
}

export interface MemoryStoreOptions {
  retentionMs?: number;
  nowFn?: () => number;
}

// ---------------------------------------------------------------------------
// In-Memory Fallback Store
// ---------------------------------------------------------------------------

export class MemoryStore implements StorageStore {
  private readonly retentionMs: number;
  private readonly nowFn: () => number;
  private identity: StoredIdentity | null = null;
  private rooms = new Map<string, Room>();
  private messagesByRoom = new Map<string, Map<string, ChatMessage>>();

  constructor(options: MemoryStoreOptions = {}) {
    this.retentionMs = options.retentionMs ?? MESSAGE_RETENTION_MS;
    this.nowFn = options.nowFn ?? Date.now;
  }

  async init(): Promise<void> {
    // No-op for in-memory store.
  }

  async getIdentity(): Promise<StoredIdentity | null> {
    return this.identity ? cloneValue(this.identity) : null;
  }

  async saveIdentity(identity: StoredIdentity): Promise<void> {
    this.identity = cloneValue(identity);
  }

  async listRooms(): Promise<Room[]> {
    return Array.from(this.rooms.values())
      .map((room) => cloneValue(room))
      .sort((a, b) => (b.lastMessageAt ?? b.updatedAt) - (a.lastMessageAt ?? a.updatedAt));
  }

  async getRoom(roomId: string): Promise<Room | null> {
    const room = this.rooms.get(roomId);
    return room ? cloneValue(room) : null;
  }

  async saveRoom(room: Room): Promise<void> {
    this.rooms.set(room.id, cloneValue(room));
  }

  async deleteRoom(roomId: string): Promise<void> {
    this.rooms.delete(roomId);
    this.messagesByRoom.delete(roomId);
  }

  async listMessages(
    roomId: string,
    options?: ListMessagesOptions,
  ): Promise<ChatMessage[]> {
    const roomMessages = this.messagesByRoom.get(roomId);
    if (!roomMessages) {
      return [];
    }
    const all = Array.from(roomMessages.values()).map((msg) => cloneValue(msg));
    return applyMessageOptions(all, options, this.retentionMs, this.nowFn());
  }

  async getMessage(
    roomId: string,
    messageId: string,
  ): Promise<ChatMessage | null> {
    const msg = this.messagesByRoom.get(roomId)?.get(messageId);
    return msg ? cloneValue(msg) : null;
  }

  async saveMessage(message: ChatMessage): Promise<SaveMessageResult> {
    let roomMessages = this.messagesByRoom.get(message.roomId);
    if (!roomMessages) {
      roomMessages = new Map<string, ChatMessage>();
      this.messagesByRoom.set(message.roomId, roomMessages);
    }

    const existing = roomMessages.get(message.id);
    if (existing) {
      return { saved: false, message: cloneValue(existing) };
    }

    const copy = cloneValue(message);
    roomMessages.set(copy.id, copy);
    return { saved: true, message: cloneValue(copy) };
  }

  async updateMessage(message: ChatMessage): Promise<void> {
    let roomMessages = this.messagesByRoom.get(message.roomId);
    if (!roomMessages) {
      roomMessages = new Map<string, ChatMessage>();
      this.messagesByRoom.set(message.roomId, roomMessages);
    }
    roomMessages.set(message.id, cloneValue(message));
  }

  async pruneExpiredMessages(cutoffTimestamp: number): Promise<number> {
    let prunedCount = 0;
    for (const roomMessages of this.messagesByRoom.values()) {
      for (const [id, msg] of roomMessages.entries()) {
        if (!Number.isFinite(msg.timestamp) || msg.timestamp < cutoffTimestamp) {
          roomMessages.delete(id);
          prunedCount += 1;
        }
      }
    }
    return prunedCount;
  }

  async close(): Promise<void> {
    // Keep memory state intact unless explicitly discarded by GC.
  }
}

// ---------------------------------------------------------------------------
// IndexedDB Store
// ---------------------------------------------------------------------------

const DEFAULT_DB_NAME = 'rogue-network-db';
const DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_ROOMS = 'rooms';
const STORE_MESSAGES = 'messages';
const IDENTITY_META_KEY = 'identity';

export interface IndexedDbStoreOptions {
  dbName?: string;
  indexedDB?: IDBFactory;
  retentionMs?: number;
  nowFn?: () => number;
}

interface MetaRecord<T = unknown> {
  key: string;
  value: T;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function transactionToPromise(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () =>
      reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

export class IndexedDbStore implements StorageStore {
  private readonly dbName: string;
  private readonly idbFactory: IDBFactory;
  private readonly retentionMs: number;
  private readonly nowFn: () => number;
  private db: IDBDatabase | null = null;

  constructor(options: IndexedDbStoreOptions = {}) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) {
      throw new Error('IndexedDB is not available in this environment.');
    }
    this.dbName = options.dbName ?? DEFAULT_DB_NAME;
    this.idbFactory = factory;
    this.retentionMs = options.retentionMs ?? MESSAGE_RETENTION_MS;
    this.nowFn = options.nowFn ?? Date.now;
  }

  async init(): Promise<void> {
    if (this.db) {
      return;
    }

    this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      const openReq = this.idbFactory.open(this.dbName, DB_VERSION);

      openReq.onupgradeneeded = () => {
        const db = openReq.result;

        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }

        if (!db.objectStoreNames.contains(STORE_ROOMS)) {
          db.createObjectStore(STORE_ROOMS, { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
          const msgStore = db.createObjectStore(STORE_MESSAGES, {
            keyPath: 'id',
          });
          msgStore.createIndex('by_room', 'roomId', { unique: false });
          msgStore.createIndex('by_room_timestamp', ['roomId', 'timestamp'], {
            unique: false,
          });
        }
      };

      openReq.onsuccess = () => resolve(openReq.result);
      openReq.onerror = () =>
        reject(openReq.error ?? new Error('Failed to open IndexedDB.'));
    });
  }

  private async ensureDb(): Promise<IDBDatabase> {
    if (!this.db) {
      await this.init();
    }
    if (!this.db) {
      throw new Error('IndexedDB failed to initialize.');
    }
    return this.db;
  }

  async getIdentity(): Promise<StoredIdentity | null> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_META, 'readonly');
    const store = tx.objectStore(STORE_META);
    const record = (await requestToPromise(
      store.get(IDENTITY_META_KEY),
    )) as MetaRecord<StoredIdentity> | undefined;
    await transactionToPromise(tx);
    return record ? cloneValue(record.value) : null;
  }

  async saveIdentity(identity: StoredIdentity): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    store.put({
      key: IDENTITY_META_KEY,
      value: cloneValue(identity),
    } satisfies MetaRecord<StoredIdentity>);
    await transactionToPromise(tx);
  }

  async listRooms(): Promise<Room[]> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_ROOMS, 'readonly');
    const store = tx.objectStore(STORE_ROOMS);
    const rooms = (await requestToPromise(store.getAll())) as Room[];
    await transactionToPromise(tx);
    return rooms
      .map((room) => cloneValue(room))
      .sort((a, b) => (b.lastMessageAt ?? b.updatedAt) - (a.lastMessageAt ?? a.updatedAt));
  }

  async getRoom(roomId: string): Promise<Room | null> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_ROOMS, 'readonly');
    const store = tx.objectStore(STORE_ROOMS);
    const room = (await requestToPromise(store.get(roomId))) as
      | Room
      | undefined;
    await transactionToPromise(tx);
    return room ? cloneValue(room) : null;
  }

  async saveRoom(room: Room): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_ROOMS, 'readwrite');
    const store = tx.objectStore(STORE_ROOMS);
    store.put(cloneValue(room));
    await transactionToPromise(tx);
  }

  async deleteRoom(roomId: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([STORE_ROOMS, STORE_MESSAGES], 'readwrite');
    tx.objectStore(STORE_ROOMS).delete(roomId);

    const msgStore = tx.objectStore(STORE_MESSAGES);
    const byRoom = msgStore.index('by_room');
    const cursorReq = byRoom.openCursor(roomId);

    await new Promise<void>((resolve, reject) => {
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        } else {
          resolve();
        }
      };
      cursorReq.onerror = () =>
        reject(cursorReq.error ?? new Error('Failed to delete room messages.'));
    });

    await transactionToPromise(tx);
  }

  async listMessages(
    roomId: string,
    options?: ListMessagesOptions,
  ): Promise<ChatMessage[]> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_MESSAGES, 'readonly');
    const byRoom = tx.objectStore(STORE_MESSAGES).index('by_room');
    const messages = (await requestToPromise(
      byRoom.getAll(roomId),
    )) as ChatMessage[];
    await transactionToPromise(tx);
    return applyMessageOptions(
      messages.map((msg) => cloneValue(msg)),
      options,
      this.retentionMs,
      this.nowFn(),
    );
  }

  async getMessage(
    roomId: string,
    messageId: string,
  ): Promise<ChatMessage | null> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_MESSAGES, 'readonly');
    const store = tx.objectStore(STORE_MESSAGES);
    const msg = (await requestToPromise(store.get(messageId))) as
      | ChatMessage
      | undefined;
    await transactionToPromise(tx);
    if (!msg || msg.roomId !== roomId) {
      return null;
    }
    return cloneValue(msg);
  }

  async saveMessage(message: ChatMessage): Promise<SaveMessageResult> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_MESSAGES, 'readwrite');
    const store = tx.objectStore(STORE_MESSAGES);

    const existing = (await requestToPromise(store.get(message.id))) as
      | ChatMessage
      | undefined;

    if (existing) {
      await transactionToPromise(tx);
      return { saved: false, message: cloneValue(existing) };
    }

    const copy = cloneValue(message);
    store.put(copy);
    await transactionToPromise(tx);
    return { saved: true, message: cloneValue(copy) };
  }

  async updateMessage(message: ChatMessage): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_MESSAGES, 'readwrite');
    tx.objectStore(STORE_MESSAGES).put(cloneValue(message));
    await transactionToPromise(tx);
  }

  async pruneExpiredMessages(cutoffTimestamp: number): Promise<number> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE_MESSAGES, 'readwrite');
    const store = tx.objectStore(STORE_MESSAGES);
    const cursorReq = store.openCursor();
    let prunedCount = 0;

    await new Promise<void>((resolve, reject) => {
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          const msg = cursor.value as ChatMessage;
          if (!Number.isFinite(msg.timestamp) || msg.timestamp < cutoffTimestamp) {
            cursor.delete();
            prunedCount += 1;
          }
          cursor.continue();
        } else {
          resolve();
        }
      };
      cursorReq.onerror = () =>
        reject(cursorReq.error ?? new Error('Failed to prune expired messages.'));
    });

    await transactionToPromise(tx);
    return prunedCount;
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

export function createDefaultStorage(
  options: IndexedDbStoreOptions = {},
): StorageStore {
  const factory = options.indexedDB ?? globalThis.indexedDB;
  if (factory) {
    return new IndexedDbStore({ ...options, indexedDB: factory });
  }
  return new MemoryStore({
    retentionMs: options.retentionMs,
    nowFn: options.nowFn,
  });
}
