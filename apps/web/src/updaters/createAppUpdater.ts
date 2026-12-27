import {
  APP_VERSION,
  compareSemver,
  type AppUpdater,
  type Unsubscribe,
  type UpdateStatus,
  type WebBundleManifest,
} from '@rogue-network/shared';

const LATEST_WEB_MANIFEST_URL =
  'https://github.com/gabrieljamesbenedict/rogue-network/releases/latest/download/latest-web.json';
const LATEST_RELEASE_PAGE_URL =
  'https://github.com/gabrieljamesbenedict/rogue-network/releases/latest';

export interface DesktopUpdaterBridge {
  checkForUpdates(): Promise<UpdateStatus>;
  applyUpdate(): Promise<void>;
  onStatus(listener: (status: UpdateStatus) => void): () => void;
}

interface RogueDesktopBridge {
  platform?: string;
  version?: string;
  updater?: DesktopUpdaterBridge;
}

interface CapacitorBundleInfo {
  id: string;
  version?: string;
}

interface CapacitorUpdaterPlugin {
  notifyAppReady(): Promise<unknown>;
  current?(): Promise<{ native?: string; bundle?: CapacitorBundleInfo }>;
  download(options: {
    url: string;
    version: string;
    checksum?: string;
  }): Promise<CapacitorBundleInfo>;
  set(bundle: { id: string }): Promise<unknown>;
  reload(): Promise<unknown>;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: {
    CapacitorUpdater?: CapacitorUpdaterPlugin;
    App?: {
      getInfo?: () => Promise<{ version?: string }>;
    };
  };
}

interface ExtendedWindow extends Window {
  rogueDesktop?: RogueDesktopBridge;
  Capacitor?: CapacitorGlobal;
}

function isWebBundleManifest(value: unknown): value is WebBundleManifest {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.version === 'string' &&
    typeof obj.nativeMinVersion === 'string' &&
    typeof obj.url === 'string' &&
    typeof obj.sha256 === 'string'
  );
}

function createDesktopUpdater(bridge: RogueDesktopBridge): AppUpdater {
  const updaterBridge = bridge.updater!;
  const currentVersion = bridge.version || APP_VERSION;

  return {
    getCurrentVersion() {
      return currentVersion;
    },
    checkForUpdates() {
      return updaterBridge.checkForUpdates();
    },
    applyUpdate() {
      return updaterBridge.applyUpdate();
    },
    subscribe(listener) {
      return updaterBridge.onStatus(listener);
    },
  };
}

function createCapacitorUpdater(capacitor: CapacitorGlobal): AppUpdater {
  const plugin = capacitor.Plugins?.CapacitorUpdater;

  // Immediately confirm this bundle booted cleanly so Capgo never rolls it back.
  if (plugin?.notifyAppReady) {
    try {
      void Promise.resolve(plugin.notifyAppReady()).catch(() => {
        // Ignore if plugin is unavailable in an older shell.
      });
    } catch {
      // Ignore synchronous bridge errors.
    }
  }

  let status: UpdateStatus = {
    state: 'idle',
    currentVersion: APP_VERSION,
  };
  let downloadedBundle: CapacitorBundleInfo | null = null;
  const listeners = new Set<(next: UpdateStatus) => void>();

  const emit = (next: UpdateStatus) => {
    status = next;
    for (const listener of listeners) {
      listener(next);
    }
  };

  const resolveNativeVersion = async (): Promise<string> => {
    try {
      const current = await plugin?.current?.();
      if (current?.native) return current.native;
    } catch {
      // Fall through to App plugin.
    }
    try {
      const info = await capacitor.Plugins?.App?.getInfo?.();
      if (info?.version) return info.version;
    } catch {
      // Fall through to APP_VERSION.
    }
    return APP_VERSION;
  };

  return {
    getCurrentVersion() {
      return APP_VERSION;
    },

    async checkForUpdates(): Promise<UpdateStatus> {
      emit({
        state: 'checking',
        currentVersion: APP_VERSION,
      });

      try {
        const response = await fetch(LATEST_WEB_MANIFEST_URL, {
          cache: 'no-store',
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const raw: unknown = await response.json();
        if (!isWebBundleManifest(raw)) {
          throw new Error('Invalid latest-web.json manifest format.');
        }

        if (compareSemver(raw.version, APP_VERSION) <= 0) {
          const upToDate: UpdateStatus = {
            state: 'up-to-date',
            currentVersion: APP_VERSION,
            latestVersion: raw.version,
          };
          emit(upToDate);
          return upToDate;
        }

        const nativeVersion = await resolveNativeVersion();
        const needsNativeInstall =
          !plugin || compareSemver(raw.nativeMinVersion, nativeVersion) > 0;

        if (needsNativeInstall) {
          const nativeRequired: UpdateStatus = {
            state: 'available',
            currentVersion: APP_VERSION,
            latestVersion: raw.version,
            requiresNativeInstall: true,
            releaseUrl: LATEST_RELEASE_PAGE_URL,
          };
          emit(nativeRequired);
          return nativeRequired;
        }

        emit({
          state: 'downloading',
          currentVersion: APP_VERSION,
          latestVersion: raw.version,
        });

        const bundle = await plugin.download({
          url: raw.url,
          version: raw.version,
          checksum: raw.sha256,
        });
        downloadedBundle = bundle;

        const ready: UpdateStatus = {
          state: 'ready',
          currentVersion: APP_VERSION,
          latestVersion: raw.version,
        };
        emit(ready);
        return ready;
      } catch (err) {
        const errorStatus: UpdateStatus = {
          state: 'error',
          currentVersion: APP_VERSION,
          error: err instanceof Error ? err.message : String(err),
        };
        emit(errorStatus);
        return errorStatus;
      }
    },

    async applyUpdate(): Promise<void> {
      if (status.requiresNativeInstall && status.releaseUrl) {
        window.open(status.releaseUrl, '_blank', 'noopener,noreferrer');
        return;
      }
      if (!plugin || !downloadedBundle) {
        return;
      }
      await plugin.set({ id: downloadedBundle.id });
      await plugin.reload();
    },

    subscribe(listener): Unsubscribe {
      listeners.add(listener);
      listener(status);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function createAppUpdater(): AppUpdater | undefined {
  if (typeof window === 'undefined') return undefined;
  const win = window as ExtendedWindow;

  if (win.rogueDesktop?.updater) {
    return createDesktopUpdater(win.rogueDesktop);
  }

  if (win.Capacitor?.isNativePlatform?.()) {
    return createCapacitorUpdater(win.Capacitor);
  }

  return undefined;
}
