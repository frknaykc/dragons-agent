import { app, BrowserWindow } from 'electron';
import { isAbsolute, join } from 'node:path';

// Renderer-only Electron fixture: no production host, preload, credentials or tools.
const root = process.env.DRAGONS_APPROVAL_FIXTURE;
if (!root || !isAbsolute(root) || process.env.HOME !== root) throw new Error('An isolated fixture home is required.');
app.setPath('userData', join(root, 'electron'));
app.setPath('logs', join(root, 'logs'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
let win;
app.whenReady().then(async () => {
  win = new BrowserWindow({ show: false, width: 1100, height: 720, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false } });
  win.webContents.session.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !url.startsWith('file:') && url !== 'about:blank' && !url.startsWith('data:') }));
  await win.loadURL('about:blank');
});
app.on('window-all-closed', () => app.quit());
