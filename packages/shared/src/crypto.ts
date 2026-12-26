import type { RoomInvite } from './types.js';

export const INVITE_PREFIX = 'rogue://v1/';
export const INVITE_HASH_PARAM = 'join';

const ROOM_TOPIC_DOMAIN = 'rogue-network:topic:v1';
const ROOM_KEY_HKDF_INFO = 'rogue-network:room-key:v1';
const AES_GCM_IV_BYTES = 12;
const DEFAULT_PBKDF2_ITERATIONS = 100_000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface EncryptedPayload {
  /** Payload schema version. */
  v: 1;
  /** Base64url-encoded 12-byte AES-GCM initialization vector. */
  iv: string;
  /** Base64url-encoded AES-256-GCM ciphertext (includes 128-bit auth tag). */
  ct: string;
}

function getCrypto(): Crypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API (globalThis.crypto.subtle) is unavailable in this environment.');
  }
  return globalThis.crypto;
}

function toStrictUint8Array(input: string | Uint8Array): Uint8Array<ArrayBuffer> {
  if (typeof input === 'string') {
    const encoded = textEncoder.encode(input);
    return new Uint8Array(encoded);
  }
  return new Uint8Array(input);
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const normalized = hex.trim().replace(/^0x/i, '');
  if (normalized.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(normalized)) {
    throw new Error('Invalid hexadecimal string.');
  }
  const bytes = new Uint8Array(normalized.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const trimmed = input.trim();
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(trimmed)) {
    throw new Error('Invalid base64url string.');
  }
  const base64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (base64.length % 4)) % 4;
  const padded = base64 + '='.repeat(padLength);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateRandomBytes(length: number): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(length) || length <= 0) {
    throw new Error('Random byte length must be a positive integer.');
  }
  const bytes = new Uint8Array(length);
  getCrypto().getRandomValues(bytes);
  return bytes;
}

export function generateRoomSecret(byteLength = 32): string {
  return bytesToBase64Url(generateRandomBytes(byteLength));
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = toStrictUint8Array(input);
  const digest = await getCrypto().subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

// ---------------------------------------------------------------------------
// Identity Keys (ECDSA P-256) & Peer Fingerprints
// ---------------------------------------------------------------------------

export async function generateIdentityKeyPair(): Promise<CryptoKeyPair> {
  return getCrypto().subtle.generateKey(
    {
      name: 'ECDSA',
      namedCurve: 'P-256',
    },
    true,
    ['sign', 'verify'],
  );
}

export async function exportPublicKeyJwk(publicKey: CryptoKey): Promise<JsonWebKey> {
  const jwk = await getCrypto().subtle.exportKey('jwk', publicKey);
  return {
    kty: jwk.kty,
    crv: jwk.crv,
    x: jwk.x,
    y: jwk.y,
    ext: true,
    key_ops: ['verify'],
  };
}

export async function exportPrivateKeyJwk(privateKey: CryptoKey): Promise<JsonWebKey> {
  return getCrypto().subtle.exportKey('jwk', privateKey);
}

export async function importPublicKeyJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  return getCrypto().subtle.importKey(
    'jwk',
    {
      kty: jwk.kty,
      crv: jwk.crv,
      x: jwk.x,
      y: jwk.y,
      ext: true,
      key_ops: ['verify'],
    },
    {
      name: 'ECDSA',
      namedCurve: 'P-256',
    },
    true,
    ['verify'],
  );
}

export async function importPrivateKeyJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  return getCrypto().subtle.importKey(
    'jwk',
    jwk,
    {
      name: 'ECDSA',
      namedCurve: 'P-256',
    },
    true,
    ['sign'],
  );
}

export async function signData(
  privateKey: CryptoKey,
  data: string | Uint8Array,
): Promise<string> {
  const signature = await getCrypto().subtle.sign(
    {
      name: 'ECDSA',
      hash: { name: 'SHA-256' },
    },
    privateKey,
    toStrictUint8Array(data),
  );
  return bytesToBase64Url(new Uint8Array(signature));
}

export async function verifySignature(
  publicKey: CryptoKey,
  data: string | Uint8Array,
  signature: string,
): Promise<boolean> {
  try {
    const sigBytes = base64UrlToBytes(signature);
    return await getCrypto().subtle.verify(
      {
        name: 'ECDSA',
        hash: { name: 'SHA-256' },
      },
      publicKey,
      sigBytes,
      toStrictUint8Array(data),
    );
  } catch {
    return false;
  }
}

function canonicalPublicKeyString(publicKeyJwk: JsonWebKey): string {
  if (!publicKeyJwk.kty || !publicKeyJwk.crv || !publicKeyJwk.x || !publicKeyJwk.y) {
    throw new Error('Public key JWK must include kty, crv, x, and y fields.');
  }
  return JSON.stringify({
    crv: publicKeyJwk.crv,
    kty: publicKeyJwk.kty,
    x: publicKeyJwk.x,
    y: publicKeyJwk.y,
  });
}

export async function derivePeerId(publicKeyJwk: JsonWebKey): Promise<string> {
  return sha256Hex(canonicalPublicKeyString(publicKeyJwk));
}

/**
 * Formats a hex digest (such as a SHA-256 peerId) into a 16-char grouped
 * uppercase fingerprint like "A4F2-9C18-3E0B-7D41".
 */
export function formatFingerprint(hexDigest: string): string {
  const clean = hexDigest.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (clean.length < 16) {
    throw new Error('Hex digest must contain at least 16 hexadecimal characters.');
  }
  const head = clean.slice(0, 16);
  return `${head.slice(0, 4)}-${head.slice(4, 8)}-${head.slice(8, 12)}-${head.slice(12, 16)}`;
}

export async function derivePeerFingerprint(publicKeyJwk: JsonWebKey): Promise<string> {
  const peerId = await derivePeerId(publicKeyJwk);
  return formatFingerprint(peerId);
}

// ---------------------------------------------------------------------------
// Room Topic Hashing & Key Derivation (HKDF / PBKDF2)
// ---------------------------------------------------------------------------

export async function hashRoomTopic(roomId: string, secret = ''): Promise<string> {
  if (!roomId.trim()) {
    throw new Error('roomId must be a non-empty string.');
  }
  return sha256Hex(`${ROOM_TOPIC_DOMAIN}:${roomId}:${secret}`);
}

/**
 * Derives a 256-bit AES-GCM room key from a high-entropy room secret and roomId
 * using HKDF-SHA-256.
 */
export async function deriveRoomKey(
  secret: string,
  roomId: string,
): Promise<CryptoKey> {
  if (!secret.trim()) {
    throw new Error('Room secret must be non-empty.');
  }
  if (!roomId.trim()) {
    throw new Error('Room ID must be non-empty.');
  }

  const subtle = getCrypto().subtle;
  const keyMaterial = await subtle.importKey(
    'raw',
    toStrictUint8Array(secret),
    'HKDF',
    false,
    ['deriveKey'],
  );

  return subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toStrictUint8Array(roomId),
      info: toStrictUint8Array(ROOM_KEY_HKDF_INFO),
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Derives a 256-bit AES-GCM key from a human-entered passphrase using
 * PBKDF2-SHA-256.
 */
export async function deriveRoomKeyFromPassphrase(
  passphrase: string,
  salt: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  if (!passphrase) {
    throw new Error('Passphrase must be non-empty.');
  }
  if (!salt) {
    throw new Error('Salt must be non-empty.');
  }
  if (!Number.isInteger(iterations) || iterations < 10_000) {
    throw new Error('PBKDF2 iterations must be an integer >= 10000.');
  }

  const subtle = getCrypto().subtle;
  const keyMaterial = await subtle.importKey(
    'raw',
    toStrictUint8Array(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: toStrictUint8Array(salt),
      iterations,
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt'],
  );
}

// ---------------------------------------------------------------------------
// AES-256-GCM Payload Encryption / Decryption
// ---------------------------------------------------------------------------

export async function encryptPayload(
  key: CryptoKey,
  plaintext: string,
  additionalData?: string,
): Promise<EncryptedPayload> {
  const iv = generateRandomBytes(AES_GCM_IV_BYTES);
  const algorithm: AesGcmParams =
    additionalData !== undefined
      ? {
          name: 'AES-GCM',
          iv,
          additionalData: toStrictUint8Array(additionalData),
        }
      : {
          name: 'AES-GCM',
          iv,
        };

  const ciphertext = await getCrypto().subtle.encrypt(
    algorithm,
    key,
    toStrictUint8Array(plaintext),
  );

  return {
    v: 1,
    iv: bytesToBase64Url(iv),
    ct: bytesToBase64Url(new Uint8Array(ciphertext)),
  };
}

export async function decryptPayload(
  key: CryptoKey,
  payload: EncryptedPayload,
  additionalData?: string,
): Promise<string> {
  if (!payload || payload.v !== 1 || !payload.iv || !payload.ct) {
    throw new Error('Invalid encrypted payload format.');
  }

  const iv = base64UrlToBytes(payload.iv);
  if (iv.byteLength !== AES_GCM_IV_BYTES) {
    throw new Error('Invalid AES-GCM IV length.');
  }

  const ct = base64UrlToBytes(payload.ct);
  const algorithm: AesGcmParams =
    additionalData !== undefined
      ? {
          name: 'AES-GCM',
          iv,
          additionalData: toStrictUint8Array(additionalData),
        }
      : {
          name: 'AES-GCM',
          iv,
        };

  const plaintextBuffer = await getCrypto().subtle.decrypt(algorithm, key, ct);
  return textDecoder.decode(plaintextBuffer);
}

export async function encryptJson<T>(
  key: CryptoKey,
  value: T,
  additionalData?: string,
): Promise<EncryptedPayload> {
  return encryptPayload(key, JSON.stringify(value), additionalData);
}

export async function decryptJson<T>(
  key: CryptoKey,
  payload: EncryptedPayload,
  additionalData?: string,
): Promise<T> {
  const plaintext = await decryptPayload(key, payload, additionalData);
  return JSON.parse(plaintext) as T;
}

// ---------------------------------------------------------------------------
// Room Invite Encoding / Decoding ("rogue://v1/..." & "#join=...")
// ---------------------------------------------------------------------------

function validateRoomInvite(raw: unknown): RoomInvite {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invite payload must be an object.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error(`Unsupported invite version: ${String(obj.version)}`);
  }
  if (typeof obj.roomId !== 'string' || !obj.roomId.trim()) {
    throw new Error('Invite is missing a valid roomId.');
  }
  if (typeof obj.roomName !== 'string' || !obj.roomName.trim()) {
    throw new Error('Invite is missing a valid roomName.');
  }
  if (typeof obj.secret !== 'string' || !obj.secret.trim()) {
    throw new Error('Invite is missing a valid secret.');
  }

  const invite: RoomInvite = {
    version: 1,
    roomId: obj.roomId.trim(),
    roomName: obj.roomName.trim(),
    secret: obj.secret.trim(),
  };

  if (typeof obj.createdBy === 'string' && obj.createdBy.trim()) {
    invite.createdBy = obj.createdBy.trim();
  }
  if (typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)) {
    invite.createdAt = obj.createdAt;
  }

  return invite;
}

export function encodeRoomInvite(invite: RoomInvite): string {
  const validated = validateRoomInvite(invite);
  const jsonBytes = textEncoder.encode(JSON.stringify(validated));
  return `${INVITE_PREFIX}${bytesToBase64Url(jsonBytes)}`;
}

function extractJoinToken(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Invite code cannot be empty.');
  }

  // Case 1: Full URL or hash containing #join=...
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx !== -1) {
    const fragment = trimmed.slice(hashIdx + 1);
    const params = new URLSearchParams(fragment);
    const joinVal = params.get(INVITE_HASH_PARAM);
    if (joinVal) {
      const decoded = decodeURIComponent(joinVal).trim();
      return decoded.startsWith(INVITE_PREFIX)
        ? decoded.slice(INVITE_PREFIX.length)
        : decoded;
    }
  }

  // Case 2: Bare "join=..." fragment without leading '#'
  if (trimmed.startsWith(`${INVITE_HASH_PARAM}=`)) {
    const params = new URLSearchParams(trimmed);
    const joinVal = params.get(INVITE_HASH_PARAM);
    if (joinVal) {
      const decoded = decodeURIComponent(joinVal).trim();
      return decoded.startsWith(INVITE_PREFIX)
        ? decoded.slice(INVITE_PREFIX.length)
        : decoded;
    }
  }

  // Case 3: Standard "rogue://v1/<token>"
  if (trimmed.startsWith(INVITE_PREFIX)) {
    return trimmed.slice(INVITE_PREFIX.length);
  }

  // Case 4: Raw base64url token
  return trimmed;
}

export function decodeRoomInvite(input: string): RoomInvite {
  const token = extractJoinToken(input);
  if (!token) {
    throw new Error('Invite token is empty.');
  }

  let parsed: unknown;
  try {
    const jsonBytes = base64UrlToBytes(token);
    parsed = JSON.parse(textDecoder.decode(jsonBytes));
  } catch (error) {
    throw new Error(
      `Failed to decode room invite: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  return validateRoomInvite(parsed);
}

export function buildInviteShareUrl(invite: RoomInvite, baseUrl: string): string {
  const encoded = encodeRoomInvite(invite);
  const token = encoded.slice(INVITE_PREFIX.length);
  const cleanBase = baseUrl.split('#')[0] ?? baseUrl;
  return `${cleanBase}#${INVITE_HASH_PARAM}=${encodeURIComponent(token)}`;
}

export function extractInviteFromUrl(urlOrHash: string): RoomInvite | null {
  const hashIdx = urlOrHash.indexOf('#');
  if (hashIdx === -1) {
    return null;
  }
  const fragment = urlOrHash.slice(hashIdx + 1);
  const params = new URLSearchParams(fragment);
  if (!params.has(INVITE_HASH_PARAM)) {
    return null;
  }
  return decodeRoomInvite(urlOrHash);
}
