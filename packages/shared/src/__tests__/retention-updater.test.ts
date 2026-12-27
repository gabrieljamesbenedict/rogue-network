import { describe, expect, it } from 'vitest';
import {
  APP_VERSION,
  MAX_FUTURE_CLOCK_SKEW_MS,
  MESSAGE_RETENTION_MS,
  clampMessageTimestamp,
  compareMessages,
  isMessageExpired,
} from '../retention.js';
import { compareSemver } from '../updater.js';

describe('retention helpers', () => {
  it('exports expected v0.2.1 constants', () => {
    expect(APP_VERSION).toBe('0.2.1');
    expect(MESSAGE_RETENTION_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(MAX_FUTURE_CLOCK_SKEW_MS).toBe(5 * 60 * 1000);
  });

  it('detects expired messages relative to retentionMs', () => {
    const now = 1_750_000_000_000;
    expect(isMessageExpired(now, now)).toBe(false);
    expect(isMessageExpired(now - MESSAGE_RETENTION_MS, now)).toBe(false);
    expect(isMessageExpired(now - MESSAGE_RETENTION_MS - 1, now)).toBe(true);
    expect(isMessageExpired(Number.NaN, now)).toBe(true);

    // Custom retention window.
    expect(isMessageExpired(now - 5_000, now, 10_000)).toBe(false);
    expect(isMessageExpired(now - 10_001, now, 10_000)).toBe(true);
  });

  it('clamps excessive future timestamps while preserving acceptable skew', () => {
    const now = 1_750_000_000_000;
    expect(clampMessageTimestamp(now - 10_000, now)).toBe(now - 10_000);
    expect(clampMessageTimestamp(now + MAX_FUTURE_CLOCK_SKEW_MS, now)).toBe(
      now + MAX_FUTURE_CLOCK_SKEW_MS,
    );
    expect(clampMessageTimestamp(now + MAX_FUTURE_CLOCK_SKEW_MS + 1, now)).toBe(
      now,
    );
    expect(clampMessageTimestamp(now + 24 * 60 * 60 * 1000, now)).toBe(now);
    expect(clampMessageTimestamp(Number.POSITIVE_INFINITY, now)).toBe(now);
  });

  it('orders messages deterministically by (timestamp, id)', () => {
    const messages = [
      { id: 'b', timestamp: 2000 },
      { id: 'c', timestamp: 1000 },
      { id: 'a', timestamp: 1000 },
      { id: 'a', timestamp: 2000 },
    ];
    messages.sort(compareMessages);
    expect(messages).toEqual([
      { id: 'a', timestamp: 1000 },
      { id: 'c', timestamp: 1000 },
      { id: 'a', timestamp: 2000 },
      { id: 'b', timestamp: 2000 },
    ]);
  });
});

describe('compareSemver', () => {
  it('compares standard major.minor.patch versions and optional v prefix', () => {
    expect(compareSemver('0.1.0', '0.2.0')).toBe(-1);
    expect(compareSemver('0.2.0', '0.1.0')).toBe(1);
    expect(compareSemver('v0.2.0', '0.2.0')).toBe(0);
    expect(compareSemver('1.0.0', '0.9.9')).toBe(1);
    expect(compareSemver('0.2.10', '0.2.2')).toBe(1);
  });

  it('handles prerelease and build metadata per SemVer 2.0.0', () => {
    expect(compareSemver('0.2.0-alpha.1', '0.2.0')).toBe(-1);
    expect(compareSemver('0.2.0', '0.2.0-beta.1')).toBe(1);
    expect(compareSemver('0.2.0-alpha.1', '0.2.0-alpha.2')).toBe(-1);
    expect(compareSemver('0.2.0-alpha.2', '0.2.0-alpha.10')).toBe(-1);
    expect(compareSemver('0.2.0+build.1', '0.2.0+build.2')).toBe(0);
  });
});
