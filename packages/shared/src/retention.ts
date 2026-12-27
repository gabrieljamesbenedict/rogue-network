import type { ChatMessage } from './types.js';

export const APP_VERSION = '0.2.1';

/** Rolling 7-day retention window for local-first message storage & sync. */
export const MESSAGE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** Maximum tolerated future clock skew on incoming message timestamps (5 minutes). */
export const MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60 * 1000;

/**
 * Returns true when a message timestamp falls strictly outside the rolling
 * retention window (older than `now - retentionMs`).
 */
export function isMessageExpired(
  timestamp: number,
  now: number = Date.now(),
  retentionMs: number = MESSAGE_RETENTION_MS,
): boolean {
  if (!Number.isFinite(timestamp)) {
    return true;
  }
  return now - timestamp > retentionMs;
}

/**
 * Clamps timestamps that exceed `now + MAX_FUTURE_CLOCK_SKEW_MS` back to `now`
 * so a misconfigured or adversarial peer clock cannot pin messages at the top
 * of the timeline or bypass retention.
 */
export function clampMessageTimestamp(
  timestamp: number,
  now: number = Date.now(),
): number {
  if (!Number.isFinite(timestamp)) {
    return now;
  }
  if (timestamp > now + MAX_FUTURE_CLOCK_SKEW_MS) {
    return now;
  }
  return timestamp;
}

/**
 * Deterministic total order for chat messages across devices:
 * ascending by `timestamp`, breaking ties lexicographically by `id`.
 */
export function compareMessages(
  a: Pick<ChatMessage, 'timestamp' | 'id'>,
  b: Pick<ChatMessage, 'timestamp' | 'id'>,
): number {
  if (a.timestamp !== b.timestamp) {
    return a.timestamp - b.timestamp;
  }
  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
}
