import { describe, expect, it } from 'vitest';
import {
  INVITE_PREFIX,
  base64UrlToBytes,
  buildInviteShareUrl,
  bytesToBase64Url,
  bytesToHex,
  decodeRoomInvite,
  decryptJson,
  decryptPayload,
  derivePeerFingerprint,
  derivePeerId,
  deriveRoomKey,
  deriveRoomKeyFromPassphrase,
  encodeRoomInvite,
  encryptJson,
  encryptPayload,
  exportPrivateKeyJwk,
  exportPublicKeyJwk,
  extractInviteFromUrl,
  formatFingerprint,
  generateIdentityKeyPair,
  generateRoomSecret,
  hashRoomTopic,
  hexToBytes,
  importPrivateKeyJwk,
  importPublicKeyJwk,
  sha256Hex,
  signData,
  verifySignature,
  type RoomInvite,
} from '../index.js';

describe('@rogue-network/shared crypto primitives', () => {
  it('round-trips hex and base64url encodings', () => {
    const sample = new Uint8Array([0, 1, 15, 16, 127, 128, 254, 255]);
    const hex = bytesToHex(sample);
    expect(hex).toBe('00010f107f80feff');
    expect(hexToBytes(hex)).toEqual(sample);

    const b64 = bytesToBase64Url(sample);
    expect(b64).not.toMatch(/[+/=]/);
    expect(base64UrlToBytes(b64)).toEqual(sample);
  });

  it('generates ECDSA P-256 identity keypairs, exports/imports JWKs, signs and verifies', async () => {
    const keyPair = await generateIdentityKeyPair();
    const pubJwk = await exportPublicKeyJwk(keyPair.publicKey);
    const privJwk = await exportPrivateKeyJwk(keyPair.privateKey);

    expect(pubJwk.kty).toBe('EC');
    expect(pubJwk.crv).toBe('P-256');
    expect(pubJwk.x).toBeTruthy();
    expect(pubJwk.y).toBeTruthy();
    expect(privJwk.d).toBeTruthy();

    const importedPub = await importPublicKeyJwk(pubJwk);
    const importedPriv = await importPrivateKeyJwk(privJwk);

    const message = 'rogue-network-auth-challenge';
    const signature = await signData(importedPriv, message);
    expect(await verifySignature(importedPub, message, signature)).toBe(true);
    expect(await verifySignature(importedPub, `${message}!`, signature)).toBe(false);
  });

  it('derives deterministic SHA-256 peerId and formatted fingerprint', async () => {
    const keyPair = await generateIdentityKeyPair();
    const pubJwk = await exportPublicKeyJwk(keyPair.publicKey);

    const peerId = await derivePeerId(pubJwk);
    expect(peerId).toMatch(/^[0-9a-f]{64}$/);
    expect(await derivePeerId({ ...pubJwk })).toBe(peerId);

    const fingerprint = await derivePeerFingerprint(pubJwk);
    expect(fingerprint).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(formatFingerprint('a4f29c183e0b7d41deadbeef')).toBe('A4F2-9C18-3E0B-7D41');
  });

  it('hashes room topics deterministically with domain separation', async () => {
    const topicA = await hashRoomTopic('room-alpha', 'secret-1');
    const topicB = await hashRoomTopic('room-alpha', 'secret-1');
    const topicC = await hashRoomTopic('room-alpha', 'secret-2');
    const rawHash = await sha256Hex('room-alpha');

    expect(topicA).toBe(topicB);
    expect(topicA).not.toBe(topicC);
    expect(topicA).not.toBe(rawHash);
    expect(topicA).toMatch(/^[0-9a-f]{64}$/);
  });

  it('derives AES-256-GCM room keys via HKDF and encrypts/decrypts payloads', async () => {
    const secret = generateRoomSecret();
    const roomId = 'room-encrypted-01';
    const key1 = await deriveRoomKey(secret, roomId);
    const key2 = await deriveRoomKey(secret, roomId);
    const wrongKey = await deriveRoomKey(generateRoomSecret(), roomId);

    const plaintext = 'Hello from Rogue Network P2P mesh!';
    const encrypted = await encryptPayload(key1, plaintext, roomId);
    expect(encrypted.v).toBe(1);
    expect(encrypted.ct).not.toContain('Hello');

    const decrypted = await decryptPayload(key2, encrypted, roomId);
    expect(decrypted).toBe(plaintext);

    // Wrong key or wrong AAD must fail authentication
    await expect(decryptPayload(wrongKey, encrypted, roomId)).rejects.toThrow();
    await expect(decryptPayload(key2, encrypted, 'other-room')).rejects.toThrow();
  });

  it('derives AES-256-GCM keys via PBKDF2 and round-trips JSON payloads', async () => {
    const key = await deriveRoomKeyFromPassphrase('correct-horse-battery-staple', 'room-salt', 10_000);
    const data = { id: 'msg-1', content: 'Encrypted JSON payload', ts: 1700000000000 };
    const encrypted = await encryptJson(key, data);
    const decrypted = await decryptJson<typeof data>(key, encrypted);
    expect(decrypted).toEqual(data);
  });

  it('encodes and decodes rogue://v1/... invite codes and #join=... URLs', () => {
    const invite: RoomInvite = {
      version: 1,
      roomId: 'room-42',
      roomName: 'Ops Mesh',
      secret: generateRoomSecret(),
      createdBy: 'A4F2-9C18-3E0B-7D41',
      createdAt: 1735238400000,
    };

    const code = encodeRoomInvite(invite);
    expect(code.startsWith(INVITE_PREFIX)).toBe(true);
    expect(decodeRoomInvite(code)).toEqual(invite);

    const shareUrl = buildInviteShareUrl(invite, 'https://gabrieljamesbenedict.github.io/rogue-network/');
    expect(shareUrl).toContain('#join=');
    expect(decodeRoomInvite(shareUrl)).toEqual(invite);
    expect(extractInviteFromUrl(shareUrl)).toEqual(invite);
    expect(extractInviteFromUrl('https://gabrieljamesbenedict.github.io/rogue-network/')).toBeNull();
  });

  it('rejects malformed invite codes', () => {
    expect(() => decodeRoomInvite('')).toThrow();
    expect(() => decodeRoomInvite('rogue://v1/!!!not-base64!!!')).toThrow();
    expect(() => decodeRoomInvite(`rogue://v1/${bytesToBase64Url(new TextEncoder().encode('{"version":2}'))}`)).toThrow();
  });
});
