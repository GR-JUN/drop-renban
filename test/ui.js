// 実際のElectronを仮想画面(Xvfb)で起動する通しテスト。本物のドラッグ&ドロップ入力をCDPで送る。
const { _electron } = require('playwright-core');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-'));
const data = path.join(tmp, 'userData');
let n = 0;
function folder(names) {
  const dir = path.join(tmp, `写真${++n}`);
  fs.mkdirSync(dir);
  for (const f of names) fs.writeFileSync(path.join(dir, f), f);
  return { dir, files: names.map((f) => path.join(dir, f)), ls: () => fs.readdirSync(dir).sort() };
}
async function launch(...args) {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', `--user-data-dir=${data}`, root, ...args] });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  return { app, page };
}
async function drop(page, files) {
  const c = await page.context().newCDPSession(page);
  const b = await page.locator('#drop').boundingBox();
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await c.send('Input.dispatchDragEvent', { type, x: b.x + b.width / 2, y: b.y + b.height / 2,
      data: { items: [], files, dragOperationsMask: 1 } });
  }
}
const status = (page, re) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById('status').textContent), re.source, { timeout: 8000 });
const noOverflow = async (page, label) => assert.deepEqual(await page.evaluate(() => {
  const bad = [...document.querySelectorAll('button,label,input,#dropText')].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width && (r.left < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || e.scrollWidth > e.clientWidth + 2);
  }).map((e) => e.id || e.textContent.trim());
  return bad;
}), [], label);

(async () => {
  let { app, page } = await launch();
  await page.waitForSelector('body[data-ready]');
  await noOverflow(page, '初期サイズ');

  let f = folder(['p10.jpg', 'p9.jpg', 'p1.jpg']);
  await drop(page, f.files); await status(page, /3件を変更/);
  assert.deepEqual(f.ls(), ['001.jpg', '002.jpg', '003.jpg']);
  assert.equal(fs.readFileSync(path.join(f.dir, '003.jpg'), 'utf8'), 'p10.jpg');
  await page.click('#undo'); await status(page, /元の名前/);
  assert.deepEqual(f.ls(), ['p1.jpg', 'p10.jpg', 'p9.jpg']);
  console.log('ok 単純連番・元に戻す');

  await page.click('text=フォルダ名＋連番');
  await drop(page, f.files); await status(page, /3件を変更/);
  assert.deepEqual(f.ls(), [1, 2, 3].map((i) => `写真1_00${i}.jpg`));
  console.log('ok フォルダ名＋連番');

  await page.click('text=指定名＋連番');
  f = folder(['a.jpg', 'b.png']);
  await drop(page, f.files); await status(page, /入力してください/);
  await page.fill('#customName', 'ナイフ');
  await noOverflow(page, '指定名');
  await drop(page, f.files); await status(page, /2件を変更/);
  assert.deepEqual(f.ls(), ['ナイフ_001.jpg', 'ナイフ_002.png']);
  console.log('ok 指定名＋連番');

  await page.click('#openSettings');
  assert.match(await page.textContent('#version'), /^バージョン \d+\.\d$/);
  await page.fill('#start', '5'); await page.fill('#digits', '2'); await page.fill('#separator', '-');
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(root, 'build', 'icon.png'));
  await page.click('#pickImage');
  await page.waitForFunction(() => document.getElementById('dropImage').naturalWidth > 0);
  assert.equal(await page.isVisible('#dropText'), false, '画像があるとき文字は出さない');
  await noOverflow(page, '設定');
  await page.click('#closeSettings');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(360, 460));
  await page.waitForTimeout(300);
  await noOverflow(page, '360x460');
  assert.equal(await page.isVisible('#modes'), true);
  for (const [w, h] of [[240, 260], [120, 150]]) {
    await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setSize(...s), [w, h]);
    await page.waitForFunction((x) => innerWidth === x, w);
    await noOverflow(page, `${w}x${h}`);
    const b = await page.locator('#drop').boundingBox();
    assert.ok(b.width >= w - 16 && b.height >= h * 0.7, `ドロップエリア ${JSON.stringify(b)}`);
    assert.equal(await page.isVisible('#openSettings'), w === 240);
    await page.evaluate(() => { document.getElementById('dropText').hidden = false; });
    await noOverflow(page, `${w}x${h} 画像なし`);
    await page.evaluate(() => { document.getElementById('dropText').hidden = true; });
  }
  const small = folder(['a.jpg']);
  await drop(page, small.files); await status(page, /1件を変更/);
  assert.deepEqual(small.ls(), ['ナイフ-05.jpg']);
  assert.equal(await page.isVisible('#status'), true);
  console.log('ok 小さい表示でもドロップできる');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 60, y: 50, width: 700, height: 650 }));
  await page.click('#openSettings');
  await page.click('text=アプリを終了する');
  await page.click('#closeSettings');
  await page.waitForTimeout(800);
  const saved = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')).bounds;
  assert.deepEqual([saved.width, saved.height], [700, 650], '閉じる前に保存される');
  await app.close();

  ({ app, page } = await launch());
  await page.waitForSelector('body[data-ready]');
  await page.waitForFunction(() => document.getElementById('dropImage').naturalWidth > 0);
  assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()), [700, 650]);
  assert.equal(await page.isVisible('#dropText'), false);
  console.log('ok ウィンドウの大きさが残る');
  assert.equal(await page.inputValue('#customName'), 'ナイフ');
  assert.equal(await page.isChecked('[value=quit]'), true);
  assert.match(await page.textContent('#example'), /ナイフ-05\.jpg/);
  console.log('ok 設定・画像が再起動後も残る');

  f = folder(['a.jpg', 'b.jpg']);
  fs.writeFileSync(path.join(f.dir, 'ナイフ-06.jpg'), 'keep');
  await drop(page, f.files); await status(page, /既にある/);
  await page.waitForTimeout(2000);
  assert.equal(app.process().exitCode, null, 'エラー時は終了しない');
  assert.equal(f.ls().length, 3);
  fs.rmSync(path.join(f.dir, 'ナイフ-06.jpg'));
  const second = spawn(require('electron'), ['--no-sandbox', `--user-data-dir=${data}`, root, path.join(f.dir, 'なし.jpg')]);
  assert.equal(await new Promise((r) => second.on('exit', r)), 0);
  assert.equal(app.windows().length, 1);
  console.log('ok 二重起動しない');
  const closed = app.waitForEvent('close', { timeout: 8000 });
  spawn(require('electron'), ['--no-sandbox', `--user-data-dir=${data}`, root, ...f.files]); // 起動中にアイコンへドロップ
  await closed;
  assert.deepEqual(f.ls(), ['ナイフ-05.jpg', 'ナイフ-06.jpg']);
  console.log('ok 上書き防止・終了後にアプリ終了');

  f = folder(['x.jpg', 'y.jpg']);
  ({ app } = await launch(...f.files));
  await app.waitForEvent('close', { timeout: 8000 }).catch((e) => { if (app.process().exitCode === null) throw e; });
  assert.deepEqual(f.ls(), ['ナイフ-05.jpg', 'ナイフ-06.jpg']);
  console.log('ok アイコンへのドロップで起動');
})().then(() => { console.log('ALL OK'); process.exit(process.exitCode || 0); }, (e) => { console.error(e); process.exit(1); });
