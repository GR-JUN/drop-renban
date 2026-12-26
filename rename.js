// 連番リネームの本体（Electronに依存しない。test/rename.test.js で単体テスト）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f]/;
const key = (p) => path.resolve(p).toLowerCase(); // Windowsは大文字小文字を区別しない

function exists(p) {
  try { fs.lstatSync(p); return true; } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}

function sortFiles(files) {
  return [...files].sort((a, b) =>
    collator.compare(path.basename(a), path.basename(b)) || collator.compare(a, b));
}

// 変更前→変更後の一覧を作る。ここではファイルに触らない。
function plan(inputs, s) {
  const seen = new Set();
  const files = [];
  let skipped = 0;
  for (const p of inputs) {
    if (seen.has(key(p))) continue;
    seen.add(key(p));
    if (fs.statSync(p).isFile()) files.push(p);
    else skipped++;
  }
  if (!files.length) throw new Error('ファイルをドロップしてください（フォルダは対象外です）');

  if (FORBIDDEN.test(s.separator)) throw new Error('区切り文字に使えない文字が入っています');
  const custom = s.customName.trim();
  if (s.mode === 'custom') {
    if (!custom) throw new Error('ファイル名を入力してください');
    if (FORBIDDEN.test(custom)) throw new Error('ファイル名に \\ / : * ? " < > | は使えません');
  }

  // フォルダ名モードはフォルダごとに番号を振り直す。それ以外は全体で通し番号。
  const groups = new Map();
  for (const f of sortFiles(files)) {
    const g = s.mode === 'folder' ? key(path.dirname(f)) : '';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(f);
  }

  const items = [];
  for (const group of groups.values()) {
    const width = Math.max(s.digits, String(s.start + group.length - 1).length);
    group.forEach((from, i) => {
      const dir = path.dirname(from);
      let prefix = '';
      if (s.mode === 'custom') prefix = custom + s.separator;
      if (s.mode === 'folder') {
        const name = path.basename(dir);
        if (!name) throw new Error('ドライブ直下のファイルにはフォルダ名を付けられません');
        prefix = name + s.separator;
      }
      const num = String(s.start + i).padStart(width, '0');
      items.push({ from, to: path.join(dir, prefix + num + path.extname(from)) });
    });
  }
  return { items, skipped };
}

// fs.rename は既存ファイルを黙って上書きするため、必ず事前に確認する。
// 途中の名前の重なり（1.jpg→2.jpg など）を避けるため仮の名前を経由し、失敗したら全部元に戻す。
function execute(items) {
  const sources = new Set(items.map((i) => key(i.from)));
  for (const i of items) {
    if (!exists(i.from)) throw new Error(`「${path.basename(i.from)}」が見つかりません`);
    if (!sources.has(key(i.to)) && exists(i.to)) {
      throw new Error(`「${path.basename(i.to)}」が既にあるため中止しました（何も変更していません）`);
    }
  }
  const id = crypto.randomBytes(4).toString('hex');
  const work = items.filter((i) => i.from !== i.to)
    .map((i, n) => ({ ...i, tmp: path.join(path.dirname(i.from), `~renban_${id}_${n}.tmp`), at: i.from }));
  const move = (w, dest) => {
    if (exists(dest)) throw new Error(`「${path.basename(dest)}」が既にあります`);
    fs.renameSync(w.at, dest);
    w.at = dest;
  };
  try {
    for (const w of work) move(w, w.tmp);
    for (const w of work) move(w, w.to);
  } catch (e) {
    const left = [];
    for (const step of ['tmp', 'from']) {
      for (const w of work) {
        if (w.at === w.from || w.at === w[step]) continue;
        try { move(w, w[step]); } catch { if (step === 'from') left.push(w); }
      }
    }
    if (left.length) {
      throw new Error('途中で失敗し、次のファイルを元に戻せませんでした: ' +
        left.map((w) => `${path.basename(w.at)}（元: ${path.basename(w.from)}）`).join('、'));
    }
    const why = ['EBUSY', 'EPERM', 'EACCES'].includes(e.code)
      ? 'ファイルが他のアプリで開かれているか、変更する権限がありません' : e.message;
    throw new Error(`${why}。すべて元の名前に戻しました`);
  }
  return work.map(({ from, to }) => ({ from, to }));
}

const undo = (done) => execute(done.map(({ from, to }) => ({ from: to, to: from })));

module.exports = { plan, execute, undo, sortFiles };
