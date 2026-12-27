import path from 'node:path';
import { app, BrowserWindow, ipcMain, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import { createDesktopUpdater } from './updater';

const PROTOCOL_SCHEME = 'rogue';
const DEFAULT_BG_COLOR = '#F6F5F1';

let mainWindow: BrowserWindow | null = null;
let pendingDeepLink: string | null = null;

function extractDeepLink(argv: readonly string[]): string | null {
  for (const arg of argv) {
    if (arg.startsWith(`${PROTOCOL_SCHEME}://`)) {
      return arg;
    }
  }
  return null;
}

function isExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function openExternalSafely(rawUrl: string): void {
  if (!isExternalHttpUrl(rawUrl)) {
    return;
  }
  void shell.openExternal(rawUrl);
}

function dispatchDeepLink(rawUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return;
  }

  if (parsed.protocol !== `${PROTOCOL_SCHEME}:`) {
    return;
  }

  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) {
    pendingDeepLink = rawUrl;
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
  mainWindow.webContents.send('rogue:deep-link', rawUrl);
}

function registerProtocolClient(): void {
  if (process.defaultApp) {
    if (process.argv.length >= 2 && process.argv[1]) {
      app.setAsDefaultProtocolClient(PROTOCOL_SCHEME, process.execPath, [
        path.resolve(process.argv[1]),
      ]);
    }
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);
  }
}

function buildAppMenu(): Menu {
  const isMac = process.platform === 'darwin';

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [isMac ? { role: 'close' } : { role: 'quit' }],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: isMac
        ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
        : [{ role: 'minimize' }, { role: 'close' }],
    },
  ];

  return Menu.buildFromTemplate(template);
}

function createMainWindow(): BrowserWindow {
  const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
  const preloadPath = path.join(__dirname, 'preload.js');
  const rendererIndexPath = path.join(__dirname, '..', 'renderer-dist', 'index.html');

  const win = new BrowserWindow({
    title: 'Rogue Network',
    width: 1120,
    height: 740,
    minWidth: 360,
    minHeight: 540,
    backgroundColor: DEFAULT_BG_COLOR,
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      additionalArguments: [`--rogue-app-version=${app.getVersion()}`],
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('file://')) {
      return;
    }
    event.preventDefault();
    openExternalSafely(url);
  });

  win.webContents.on('did-finish-load', () => {
    if (pendingDeepLink) {
      const urlToDispatch = pendingDeepLink;
      pendingDeepLink = null;
      dispatchDeepLink(urlToDispatch);
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  const devUrl = process.env.ROGUE_RENDERER_URL;
  if (devUrl && isExternalHttpUrl(devUrl)) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(rendererIndexPath);
  }

  return win;
}

const initialDeepLink = extractDeepLink(process.argv);
if (initialDeepLink) {
  pendingDeepLink = initialDeepLink;
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const deepLink = extractDeepLink(commandLine);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
    if (deepLink) {
      dispatchDeepLink(deepLink);
    }
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    dispatchDeepLink(url);
  });

  void app.whenReady().then(() => {
    registerProtocolClient();
    Menu.setApplicationMenu(buildAppMenu());

    const updater = createDesktopUpdater(() => mainWindow);
    ipcMain.handle('rogue:updater:check', () => updater.checkForUpdates());
    ipcMain.handle('rogue:updater:apply', () => updater.applyUpdate());

    mainWindow = createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
