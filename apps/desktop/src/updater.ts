import { app, type BrowserWindow, shell } from 'electron';
import { autoUpdater } from 'electron-updater';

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
  progress?: number;
  releaseUrl?: string;
  requiresNativeInstall?: boolean;
  error?: string;
}

const LATEST_RELEASE_API_URL =
  'https://api.github.com/repos/gabrieljamesbenedict/rogue-network/releases/latest';
const LATEST_RELEASE_PAGE_URL =
  'https://github.com/gabrieljamesbenedict/rogue-network/releases/latest';

function isSafeHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function parseSemver(raw: string): { major: number; minor: number; patch: number; pre: string[] } {
  const cleaned = raw.trim().replace(/^v/i, '').split('+')[0] ?? '';
  const dashIdx = cleaned.indexOf('-');
  const core = dashIdx === -1 ? cleaned : cleaned.slice(0, dashIdx);
  const prePart = dashIdx === -1 ? '' : cleaned.slice(dashIdx + 1);
  const parts = core.split('.');
  const major = Number.parseInt(parts[0] ?? '0', 10) || 0;
  const minor = Number.parseInt(parts[1] ?? '0', 10) || 0;
  const patch = Number.parseInt(parts[2] ?? '0', 10) || 0;
  const pre = prePart ? prePart.split('.').filter(Boolean) : [];
  return { major, minor, patch, pre };
}

function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i += 1) {
    const ai = pa.pre[i];
    const bi = pb.pre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) {
      return Number.parseInt(ai, 10) < Number.parseInt(bi, 10) ? -1 : 1;
    }
    if (aNum) return -1;
    if (bNum) return 1;
    return ai < bi ? -1 : 1;
  }
  return 0;
}

export interface DesktopUpdaterController {
  getStatus(): UpdateStatus;
  checkForUpdates(): Promise<UpdateStatus>;
  applyUpdate(): Promise<void>;
}

export function createDesktopUpdater(
  getWindow: () => BrowserWindow | null,
): DesktopUpdaterController {
  const currentVersion = app.getVersion();
  const isMac = process.platform === 'darwin';

  let status: UpdateStatus = {
    state: 'idle',
    currentVersion,
  };

  function emit(next: UpdateStatus): UpdateStatus {
    status = next;
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('rogue:updater:status', next);
    }
    return next;
  }

  if (!isMac) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('checking-for-update', () => {
      emit({
        state: 'checking',
        currentVersion,
      });
    });

    autoUpdater.on('update-available', (info) => {
      emit({
        state: 'available',
        currentVersion,
        latestVersion: info.version,
        releaseUrl: LATEST_RELEASE_PAGE_URL,
      });
    });

    autoUpdater.on('update-not-available', (info) => {
      emit({
        state: 'up-to-date',
        currentVersion,
        latestVersion: info?.version ?? currentVersion,
      });
    });

    autoUpdater.on('download-progress', (progressObj) => {
      const percent = Number.isFinite(progressObj.percent)
        ? Math.max(0, Math.min(100, Math.round(progressObj.percent)))
        : undefined;
      emit({
        state: 'downloading',
        currentVersion,
        latestVersion: status.latestVersion,
        progress: percent,
        releaseUrl: LATEST_RELEASE_PAGE_URL,
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      emit({
        state: 'ready',
        currentVersion,
        latestVersion: info.version,
        progress: 100,
        releaseUrl: LATEST_RELEASE_PAGE_URL,
      });
    });

    autoUpdater.on('error', (err) => {
      emit({
        state: 'error',
        currentVersion,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }

  async function checkMacGitHubRelease(): Promise<UpdateStatus> {
    emit({ state: 'checking', currentVersion });
    try {
      const response = await fetch(LATEST_RELEASE_API_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Rogue-Network-Desktop/${currentVersion}`,
        },
      });
      if (!response.ok) {
        return emit({
          state: 'error',
          currentVersion,
          error: `GitHub release check failed (HTTP ${response.status})`,
        });
      }
      const data = (await response.json()) as {
        tag_name?: string;
        html_url?: string;
      };
      const rawTag = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
      const latestVersion = rawTag.replace(/^v/i, '');
      const releaseUrl =
        typeof data.html_url === 'string' && isSafeHttpsUrl(data.html_url)
          ? data.html_url
          : LATEST_RELEASE_PAGE_URL;

      if (!latestVersion) {
        return emit({
          state: 'up-to-date',
          currentVersion,
        });
      }

      if (compareSemver(latestVersion, currentVersion) > 0) {
        return emit({
          state: 'available',
          currentVersion,
          latestVersion,
          requiresNativeInstall: true,
          releaseUrl,
        });
      }

      return emit({
        state: 'up-to-date',
        currentVersion,
        latestVersion,
      });
    } catch (err) {
      return emit({
        state: 'error',
        currentVersion,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function checkForUpdates(): Promise<UpdateStatus> {
    if (isMac) {
      return checkMacGitHubRelease();
    }

    if (!app.isPackaged) {
      return emit({
        state: 'up-to-date',
        currentVersion,
      });
    }

    try {
      await autoUpdater.checkForUpdates();
      return status;
    } catch (err) {
      return emit({
        state: 'error',
        currentVersion,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function applyUpdate(): Promise<void> {
    if (status.requiresNativeInstall) {
      const targetUrl =
        status.releaseUrl && isSafeHttpsUrl(status.releaseUrl)
          ? status.releaseUrl
          : LATEST_RELEASE_PAGE_URL;
      await shell.openExternal(targetUrl);
      return;
    }

    if (!isMac && status.state === 'ready') {
      autoUpdater.quitAndInstall(false, true);
    }
  }

  return {
    getStatus: () => status,
    checkForUpdates,
    applyUpdate,
  };
}
