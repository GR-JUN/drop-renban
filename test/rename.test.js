const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { plan, execute, undo } = require('../rename');

const S = { mode: 'simple', customName: '', separator: '_', start: 1, digits: 3 };
function setup(names, folder = '旅行') {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rb-')), folder);
  fs.mkdirSync(dir);
  for (const n of names) fs.writeFileSync(path.join(dir, n), n);
  return { dir, paths: names.map((n) => path.join(dir, n)),
    ls: () => Object.fromEntries(fs.readdirSync(dir).sort().map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')])) };
}
const go = (paths, s) => execute(plan(paths, { ...S, ...s }).items);

test('ファイル名順（数字は数値順）で連番、拡張子は維持', () => {
  const t = setup(['img10.jpg', 'img2.PNG', 'img1.jpg']);
  go(t.paths);
  assert.deepEqual(t.ls(), { '001.jpg': 'img1.jpg', '002.PNG': 'img2.PNG', '003.jpg': 'img10.jpg' });
});
test('フォルダ名＋連番、フォルダごとに振り直し', () => {
  const a = setup(['b.jpg', 'a.jpg'], 'A'); const b = setup(['c.jpg'], 'B');
  go([...a.paths, ...b.paths], { mode: 'folder' });
  assert.deepEqual(a.ls(), { 'A_001.jpg': 'a.jpg', 'A_002.jpg': 'b.jpg' });
  assert.deepEqual(b.ls(), { 'B_001.jpg': 'c.jpg' });
});
test('指定名＋連番、開始番号・区切り・桁は自動で揃う', () => {
  const t = setup(['a.jpg', 'b.jpg']);
  go(t.paths, { mode: 'custom', customName: '商品', separator: '-', start: 99, digits: 1 });
  assert.deepEqual(Object.keys(t.ls()), ['商品-100.jpg', '商品-099.jpg'].sort());
});
test('番号がずれて重なっても中身が失われない・元に戻せる', () => {
  const t = setup(['001.jpg', '002.jpg', '003.jpg']);
  const before = t.ls();
  const done = go(t.paths, { start: 2 });
  assert.deepEqual(t.ls(), { '002.jpg': '001.jpg', '003.jpg': '002.jpg', '004.jpg': '003.jpg' });
  undo(done);
  assert.deepEqual(t.ls(), before);
});
test('ドロップしていない既存ファイルは上書きしない', () => {
  const t = setup(['a.jpg', 'b.jpg', '002.jpg']);
  const before = t.ls();
  assert.throws(() => go(t.paths.slice(0, 2)), /既にある/);
  assert.deepEqual(t.ls(), before);
});
test('途中で失敗したら全部元に戻す', () => {
  const t = setup(['a.jpg', 'b.jpg', 'c.jpg']);
  const before = t.ls();
  const real = fs.renameSync;
  for (const failAt of [1, 2, 3, 4, 5, 6]) {
    let n = 0;
    fs.renameSync = (a, b) => { if (++n === failAt) throw Object.assign(new Error('x'), { code: 'EBUSY' }); return real(a, b); };
    try { assert.throws(() => go(t.paths), /元の名前に戻しました/); } finally { fs.renameSync = real; }
    assert.deepEqual(t.ls(), before);
  }
});
test('入力チェック: 空の名前・使えない文字・フォルダのみ', () => {
  const t = setup(['a.jpg']);
  assert.throws(() => go(t.paths, { mode: 'custom', customName: ' ' }), /入力/);
  assert.throws(() => go(t.paths, { mode: 'custom', customName: 'a/b' }), /使えません/);
  assert.throws(() => go(t.paths, { separator: '/' }), /区切り/);
  assert.throws(() => go([t.dir]), /フォルダは対象外/);
});
