const { app, BrowserWindow, ipcMain, dialog, Menu, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const renamer = require('./rename');

const DEFAULTS = {
  mode: 'simple', // simple | folder | custom
  customName: '',
  separator: '_',
  start: 1,
  digits: 3,
  quitAfter: false,
  image: '', // userData内のファイル名
  bounds: null, // { x, y, width, height, maximized }
  lastBatch: [], // 「元に戻す」用。再起動後も使えるよう保存する
};
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
const configPath = () => path.join(app.getPath('userData'), 'settings.json');

let win;
let config;

function clampInt(v, min, max, fallback) {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function loadConfig() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(configPath(), 'utf8')) || {}; } catch { /* 初回・破損時は初期値 */ }
  config = { ...DEFAULTS };
  applySettings(c);
  if (typeof c.image === 'string') config.image = path.basename(c.image);
  if (c.bounds && Number.isFinite(c.bounds.width) && Number.isFinite(c.bounds.height)) config.bounds = c.bounds;
  if (Array.isArray(c.lastBatch)) config.lastBatch = c.lastBatch;
}

function applySettings(c) {
  if (['simple', 'folder', 'custom'].includes(c.mode)) config.mode = c.mode;
  if (typeof c.customName === 'string') config.customName = c.customName;
  if (typeof c.separator === 'string') config.separator = c.separator;
  if ('start' in c) config.start = clampInt(c.start, 0, 999999, 1);
  if ('digits' in c) config.digits = clampInt(c.digits, 1, 8, 3);
  if (typeof c.quitAfter === 'boolean') config.quitAfter = c.quitAfter;
}

function saveConfig() {
  const tmp = configPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
  fs.renameSync(tmp, configPath());
}

function publicState() {
  const { mode, customName, separator, start, digits, quitAfter } = config;
  let imageUrl = '';
  if (config.image) {
    const p = path.join(app.getPath('userData'), config.image);
    if (fs.existsSync(p)) imageUrl = pathToFileURL(p).href;
  }
  return { mode, customName, separator, start, digits, quitAfter, imageUrl, canUndo: config.lastBatch.length > 0,
    version: app.getVersion().split('.').slice(0, 2).join('.') };
}

// 失敗は例外ではなく { error } で返す（IPC越しだとメッセージに余計な文字が付くため）
function handle(name, fn) {
  ipcMain.handle(name, async (_e, ...args) => {
    try { return await fn(...args); } catch (e) { return { error: e.message }; }
  });
}

function setImage(src) {
  const old = config.image;
  if (src) {
    const ext = path.extname(src).slice(1).toLowerCase();
    if (!IMAGE_EXT.includes(ext)) throw new Error('対応していない画像形式です');
    const name = `drop-image-${Date.now()}.${ext}`;
    fs.copyFileSync(src, path.join(app.getPath('userData'), name));
    config.image = name;
  } else {
    config.image = '';
  }
  saveConfig();
  if (old && old !== config.image) fs.rmSync(path.join(app.getPath('userData'), old), { force: true });
  return publicState();
}

// exeのアイコンにファイルをドロップして起動した場合
const launchFiles = process.argv.slice(app.isPackaged ? 1 : 2)
  .filter((a) => !a.startsWith('-') && path.isAbsolute(a) && fs.existsSync(a));

handle('get-state', () => publicState());
handle('take-launch-files', () => launchFiles.splice(0));
handle('save-settings', (s) => { applySettings(s); saveConfig(); return publicState(); });

handle('rename', (files) => {
  const { items, skipped } = renamer.plan(files, config);
  const done = renamer.execute(items);
  if (done.length) {
    config.lastBatch = done;
    // 設定の保存に失敗しても、名前の変更自体は成功している
    try { saveConfig(); } catch (e) { console.error(e); }
  }
  return {
    count: items.length,
    skipped,
    first: path.basename(items[0].to),
    last: path.basename(items[items.length - 1].to),
    canUndo: config.lastBatch.length > 0,
  };
});

handle('undo', () => {
  const done = renamer.undo(config.lastBatch);
  config.lastBatch = [];
  try { saveConfig(); } catch (e) { console.error(e); }
  return { count: done.length };
});

handle('pick-files', async () => {
  const r = await dialog.showOpenDialog(win, { title: '連番にするファイルを選択', properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});

handle('pick-image', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'ドロップエリアの画像を選択',
    properties: ['openFile'],
    filters: [{ name: '画像', extensions: IMAGE_EXT }],
  });
  return r.canceled ? publicState() : setImage(r.filePaths[0]);
});
handle('reset-image', () => setImage(null));
handle('quit', () => app.quit());

// 前回の位置が今の画面に収まらない場合（モニターを外した等）は、大きさだけ使う
function savedBounds() {
  const b = config.bounds;
  if (!b) return { width: 440, height: 580 };
  const size = { width: b.width, height: b.height };
  if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) return size;
  const visible = screen.getAllDisplays().some(({ workArea: a }) =>
    b.x + 80 < a.x + a.width && b.x + b.width - 80 > a.x && b.y >= a.y - 10 && b.y + 40 < a.y + a.height);
  return visible ? { ...size, x: b.x, y: b.y } : size;
}

let boundsTimer;
function saveBounds() {
  clearTimeout(boundsTimer);
  boundsTimer = null;
  config.bounds = { ...win.getNormalBounds(), maximized: win.isMaximized() };
  try { saveConfig(); } catch (e) { console.error(e); }
}

// 設定を共有しているので同時に動かすのは1つだけ（2つ開くと古い設定で上書きし合う）。
// 2つ目の起動は、渡されたファイルごと開いているウィンドウに引き継ぐ。
if (!app.requestSingleInstanceLock({ files: launchFiles })) app.exit(0);
app.on('second-instance', (_e, _argv, _cwd, data) => {
  launchFiles.push(...(data?.files || []));
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  win.webContents.send('launch-files');
});

app.whenReady().then(() => {
  loadConfig();
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    ...savedBounds(),
    minWidth: 120,
    minHeight: 150,
    title: 'ドロップ連番',
    backgroundColor: '#f4f6f8',
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (config.bounds?.maximized) win.maximize();
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) {
    win.on(ev, () => { clearTimeout(boundsTimer); boundsTimer = setTimeout(saveBounds, 300); });
  }
  win.on('close', () => { if (boundsTimer) saveBounds(); });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
});
app.on('window-all-closed', () => app.quit());
