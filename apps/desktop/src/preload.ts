import { contextBridge, ipcRenderer } from 'electron';

export interface RogueDesktopBridge {
  readonly platform: NodeJS.Platform;
  readonly version: string;
  onDeepLink(callback: (url: string) => void): () => void;
}

function readVersionFromArgs(): string {
  const prefix = '--rogue-app-version=';
  const arg = process.argv.find((entry) => entry.startsWith(prefix));
  return arg ? arg.slice(prefix.length) : '0.1.0';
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
};

contextBridge.exposeInMainWorld('rogueDesktop', bridge);
