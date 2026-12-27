import type { Unsubscribe } from './transport.js';

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'up-to-date'
  | 'error';

export interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  latestVersion?: string;
  /** Download progress percentage in the range 0..100. */
  progress?: number;
  releaseUrl?: string;
  /** True when a native installer/APK update is required instead of an OTA web bundle. */
  requiresNativeInstall?: boolean;
  error?: string;
}

export interface AppUpdater {
  getCurrentVersion(): string;
  checkForUpdates(): Promise<UpdateStatus>;
  applyUpdate(): Promise<void>;
  subscribe(listener: (status: UpdateStatus) => void): Unsubscribe;
}

export interface WebBundleManifest {
  version: string;
  nativeMinVersion: string;
  url: string;
  sha256: string;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemver(raw: string): ParsedSemver {
  const trimmed = raw.trim().replace(/^v/i, '');
  const withoutBuild = trimmed.split('+')[0] ?? '';
  const dashIdx = withoutBuild.indexOf('-');
  const corePart =
    dashIdx === -1 ? withoutBuild : withoutBuild.slice(0, dashIdx);
  const prePart = dashIdx === -1 ? '' : withoutBuild.slice(dashIdx + 1);

  const segments = corePart.split('.');
  const major = Number.parseInt(segments[0] ?? '0', 10);
  const minor = Number.parseInt(segments[1] ?? '0', 10);
  const patch = Number.parseInt(segments[2] ?? '0', 10);

  if (
    !Number.isFinite(major) ||
    !Number.isFinite(minor) ||
    !Number.isFinite(patch) ||
    major < 0 ||
    minor < 0 ||
    patch < 0
  ) {
    throw new Error(`Invalid semver string: "${raw}"`);
  }

  const prerelease = prePart ? prePart.split('.').filter(Boolean) : [];
  return { major, minor, patch, prerelease };
}

/**
 * Pure SemVer 2.0.0 comparison helper.
 * Returns -1 if a < b, 0 if a === b, and 1 if a > b.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i += 1) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;

    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) {
      const diff = Number.parseInt(ai, 10) - Number.parseInt(bi, 10);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (aNum) {
      return -1;
    } else if (bNum) {
      return 1;
    } else {
      return ai < bi ? -1 : 1;
    }
  }

  return 0;
}
