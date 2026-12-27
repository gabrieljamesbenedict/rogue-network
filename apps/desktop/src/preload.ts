import { contextBridge, ipcRenderer } from 'electron';
import type { UpdateStatus } from './updater';

export interface RogueDesktopUpdaterBridge {
  checkForUpdates(): Promise<UpdateStatus>;
  applyUpdate(): Promise<void>;
  onStatus(listener: (status: UpdateStatus) => void): () => void;
}

export interface RogueDesktopBridge {
  readonly platform: NodeJS.Platform;
  readonly version: string;
  onDeepLink(callback: (url: string) => void): () => void;
  readonly updater: RogueDesktopUpdaterBridge;
}

function readVersionFromArgs(): string {
  const prefix = '--rogue-app-version=';
  const arg = process.argv.find((entry) => entry.startsWith(prefix));
  return arg ? arg.slice(prefix.length) : '0.2.0';
}

const bridge: RogueDesktopBridge = {
  platform: process.platform,
  version: readVersionFromArgs(),
  onDeepLink(callback: (url: string) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, url: string) => {
      if (typeof url === 'string') {
        callback(url);
      }
    };
    ipcRenderer.on('rogue:deep-link', listener);
    return () => {
      ipcRenderer.removeListener('rogue:deep-link', listener);
    };
  },
  updater: {
    checkForUpdates(): Promise<UpdateStatus> {
      return ipcRenderer.invoke('rogue:updater:check') as Promise<UpdateStatus>;
    },
    applyUpdate(): Promise<void> {
      return ipcRenderer.invoke('rogue:updater:apply') as Promise<void>;
    },
    onStatus(listener: (status: UpdateStatus) => void): () => void {
      const handler = (_event: Electron.IpcRendererEvent, status: UpdateStatus) => {
        if (status && typeof status === 'object') {
          listener(status);
        }
      };
      ipcRenderer.on('rogue:updater:status', handler);
      return () => {
        ipcRenderer.removeListener('rogue:updater:status', handler);
      };
    },
  },
};

contextBridge.exposeInMainWorld('rogueDesktop', bridge);
