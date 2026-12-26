const $ = (id) => document.getElementById(id);
const api = window.renban;
const QUIT_DELAY = 1500; // 結果を読めるよう少し待ってから終了する
let state;
let busy = false;
let quitTimer;
let statusTimer;

function showStatus(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind;
  // 小さい表示では結果がドロップエリアに重なるので、成功の表示は少しで消す（エラーは残す）
  clearTimeout(statusTimer);
  if (kind === 'ok') statusTimer = setTimeout(() => $('status').classList.add('old'), 4000);
}

function updateExample() {
  const prefix = { simple: '', folder: `フォルダ名${state.separator}`, custom: `${state.customName.trim() || '○○'}${state.separator}` }[state.mode];
  const num = (n) => String(n).padStart(state.digits, '0');
  $('example').textContent = `例: ${prefix}${num(state.start)}.jpg、${prefix}${num(state.start + 1)}.jpg …`;
  $('customName').hidden = state.mode !== 'custom';
  $('modeName').textContent = { simple: '単純連番', folder: 'フォルダ名＋連番', custom: '指定名＋連番' }[state.mode];
  $('drop').title = `${$('modeName').textContent}　${$('example').textContent}`;
}

function updateImage() {
  const has = !!state.imageUrl;
  $('dropImage').hidden = !has;
  if (has) $('dropImage').src = state.imageUrl; else $('dropImage').removeAttribute('src');
  $('dropText').hidden = has; // 画像を隠さないよう、文字は画像がないときだけ出す
  $('resetImage').disabled = !has;
}

async function save(patch) {
  const r = await api.saveSettings(patch);
  if (r.error) return showStatus(`設定を保存できませんでした: ${r.error}`, 'error');
  state = r;
  updateExample();
}

async function run(files) {
  if (busy || !files.length) return;
  busy = true;
  clearTimeout(quitTimer);
  showStatus('処理中…');
  const r = await api.rename(files);
  busy = false;
  if (r.error) return showStatus(r.error, 'error');
  $('undo').hidden = !r.canUndo;
  const range = r.count === 1 ? r.first : `${r.first} 〜 ${r.last}`;
  const skip = r.skipped ? `（フォルダ${r.skipped}件は対象外）` : '';
  showStatus(`${r.count}件を変更しました: ${range}${skip}`, 'ok');
  if (state.quitAfter) quitTimer = setTimeout(() => api.quit(), QUIT_DELAY);
}

// ウィンドウのどこに落としても受け付ける
let depth = 0;
const setOver = (on) => $('drop').classList.toggle('over', on);
document.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; setOver(true); });
document.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) setOver(false); });
document.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = $('settings').open ? 'none' : 'copy'; });
document.addEventListener('drop', (e) => {
  e.preventDefault();
  depth = 0;
  setOver(false);
  if ($('settings').open) return;
  run([...e.dataTransfer.files].map(api.pathOf).filter(Boolean));
});

$('drop').addEventListener('click', async () => {
  const files = await api.pickFiles();
  if (files.error) showStatus(files.error, 'error'); else run(files);
});
$('undo').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  clearTimeout(quitTimer);
  const r = await api.undo();
  busy = false;
  if (r.error) return showStatus(r.error, 'error');
  $('undo').hidden = true;
  showStatus(`${r.count}件を元の名前に戻しました`, 'ok');
});

document.querySelectorAll('[name=mode]').forEach((el) => el.addEventListener('change', async () => {
  await save({ mode: el.value });
  if (el.value === 'custom') $('customName').focus();
}));
document.querySelectorAll('[name=quitAfter]').forEach((el) =>
  el.addEventListener('change', () => save({ quitAfter: el.value === 'quit' })));
for (const id of ['customName', 'separator']) $(id).addEventListener('input', () => save({ [id]: $(id).value }));
for (const id of ['start', 'digits']) {
  $(id).addEventListener('input', () => { if ($(id).value !== '') save({ [id]: $(id).value }); });
  $(id).addEventListener('change', () => { $(id).value = state[id]; }); // 範囲外・空欄は有効な値に直す
}

$('openSettings').addEventListener('click', () => { clearTimeout(quitTimer); $('settings').showModal(); });
$('closeSettings').addEventListener('click', () => $('settings').close());
async function changeImage(fn) {
  const r = await fn();
  $('imageError').textContent = r.error || '';
  if (r.error) return;
  state = r;
  updateImage();
}
$('pickImage').addEventListener('click', () => changeImage(api.pickImage));
$('resetImage').addEventListener('click', () => changeImage(api.resetImage));
$('dropImage').addEventListener('error', () => {
  if (!state.imageUrl) return;
  $('imageError').textContent = 'この画像は表示できません。別の画像を選んでください';
  $('dropImage').hidden = true;
  $('dropText').hidden = false;
});

(async () => {
  state = await api.getState();
  document.querySelector(`[name=mode][value=${state.mode}]`).checked = true;
  document.querySelector(`[name=quitAfter][value=${state.quitAfter ? 'quit' : 'stay'}]`).checked = true;
  for (const id of ['customName', 'separator', 'start', 'digits']) $(id).value = state[id];
  $('version').textContent = `バージョン ${state.version}`;
  $('undo').hidden = !state.canUndo;
  updateExample();
  updateImage();
  document.body.dataset.ready = '1';
  const takeFiles = async () => run(await api.takeLaunchFiles());
  api.onLaunchFiles(takeFiles);
  takeFiles();
})();
