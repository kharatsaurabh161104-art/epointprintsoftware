import path from 'path';
import fs from 'fs';
import { app, BrowserWindow, Menu, shell } from 'electron';
import { closeDatabase, initDatabase } from './database/db';
import { registerIpcHandlers } from './ipc/handlers';
import { cleanupAllSessionTempDirs, cleanupStaleTempDirs } from './services/fileService';
import { LICENSING_ENABLED } from './services/licenseConfig';
import { printQueueManager } from './services/printQueueManager';
import { startTrialAuthService, stopTrialAuthService } from './services/trialAuthService';

let mainWindow: BrowserWindow | null = null;

function resolveIconPath(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'assets', 'icon.ico'),
    path.join(app.getAppPath(), 'assets', 'logo.png'),
    path.join(process.resourcesPath || '', 'assets', 'logo.png'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return undefined;
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    title: LICENSING_ENABLED
      ? 'ePoint Smart Print Portal'
      : 'ePoint Smart Print Portal — Testing Build',
    icon: resolveIconPath(),
    backgroundColor: '#f4f7fb',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  // Never allow dragged files or external links to hijack/navigate the desktop window
  win.webContents.on('will-navigate', (event, url) => {
    const current = win.webContents.getURL();
    if (url !== current) {
      event.preventDefault();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  const indexHtml = path.join(app.getAppPath(), 'dist', 'index.html');
  void win.loadFile(indexHtml);

  return win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    cleanupStaleTempDirs();
    await initDatabase();
    registerIpcHandlers();
    printQueueManager.start();
    startTrialAuthService();
    mainWindow = createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      }
    });
  }).catch((err) => {
    console.error('Fatal startup error:', err);
    app.quit();
  });

  app.on('before-quit', () => {
    stopTrialAuthService();
    printQueueManager.stop();
    cleanupAllSessionTempDirs();
    closeDatabase();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
