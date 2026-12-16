/* ToolsLab. 画像・メディア系ツール（2026-12-15 追加）
   1. 画像の縮小・形式変換（image-resize）
      ブラウザの中で縮小し、JPEG・WebP・PNGに書き出す。目標の容量に収まるよう画質を自動で下げられる。
      ファイルはサーバーへ送らない。書き出し直すため、撮影日時・位置情報などのメタデータは残らない。
   tools-net.js の後に読み込むこと（NET_INIT・nt-* のスタイルを使う）。 */

TOOLS.push(
  { id:'image-resize', cat:'design', icon:'🖼️', name:'画像の縮小・形式変換', desc:'横幅と容量を指定してJPEG・WebPに一括変換' }
);

(function () {
  var s = document.createElement('style');
  s.textContent = [
    '.im-drop{border:2px dashed var(--border);border-radius:10px;padding:22px 12px;text-align:center;font-size:.85rem;color:var(--muted);background:var(--bg2)}',
    '.im-drop.on{border-color:var(--blue);background:var(--blue-lt)}',
    '.im-drop .nt-btn{display:inline-block;margin-top:8px}',
    '.im-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}',
    '.im-presets{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}',
    '.im-presets button{min-height:36px;padding:5px 12px;border:1.5px solid var(--border);border-radius:99px;background:var(--white);font-family:inherit;font-size:.74rem;cursor:pointer}',
    '.im-presets button.on{border-color:var(--blue);color:var(--blue);font-weight:700}',
    '.im-item{display:grid;grid-template-columns:84px minmax(0,1fr);gap:10px;align-items:center;border:1.5px solid var(--border);border-radius:10px;padding:8px;margin-bottom:8px;background:var(--white)}',
    '.im-item img{width:84px;height:62px;object-fit:cover;border-radius:6px;background:var(--bg2)}',
    '.im-item .im-name{font-weight:700;font-size:.8rem;overflow-wrap:anywhere}',
    '.im-item .im-meta{font-size:.74rem;color:var(--muted);line-height:1.6}',
    '.im-item .im-meta b{color:var(--text)}',
    '.im-item a{font-size:.78rem;font-weight:700}',
    '.im-sum{font-size:.82rem;margin:8px 0}'
  ].join('');
  document.head.appendChild(s);
})();

var IM = { files: [], out: [], w: 1200 };
var IM_PRESETS = [[1200, '記事の画像（1200px）'], [1920, 'フルHD（1920px）'], [1080, 'SNS（1080px）'], [800, '小さめ（800px）'], [0, '縮小しない']];

function imFmtKB(n) { return n >= 1048576 ? (n / 1048576).toFixed(2) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }
function imGcd(a, b) { return b ? imGcd(b, a % b) : a; }
function imRatio(w, h) {
  var known = [[16, 9], [9, 16], [4, 3], [3, 4], [3, 2], [2, 3], [1, 1], [21, 9], [1.91, 1], [4, 5]];
  for (var i = 0; i < known.length; i++) { if (Math.abs(w / h - known[i][0] / known[i][1]) < 0.012) return known[i][0] + ':' + known[i][1]; }
  var g = imGcd(w, h); return (w / g > 50 ? (w / h).toFixed(2) + ':1' : (w / g) + ':' + (h / g));
}

function imSetPreset(w) {
  IM.w = w;
  document.querySelectorAll('#imPresets button').forEach(function (b) { b.classList.toggle('on', +b.dataset.w === w); });
  var c = document.getElementById('imW'); if (c) c.value = w || '';
}

function imAdd(list) {
  var ok = [].slice.call(list).filter(function (f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name); });
  var skipped = list.length - ok.length;
  IM.files = IM.files.concat(ok).slice(0, 50);
  document.getElementById('imCount').textContent = IM.files.length ? IM.files.length + '枚を選択中' + (skipped ? '（画像以外の' + skipped + '件は除外）' : '') : '';
  document.getElementById('imGo').disabled = !IM.files.length;
}

function imClear() {
  IM.out.forEach(function (o) { URL.revokeObjectURL(o.url); });
  IM.files = []; IM.out = [];
  document.getElementById('imCount').textContent = '';
  document.getElementById('imOut').innerHTML = '';
  document.getElementById('imGo').disabled = true;
  var f = document.getElementById('imFile'); if (f) f.value = '';
}

function imBlob(canvas, type, q) {
  return new Promise(function (res) { canvas.toBlob(function (b) { res(b); }, type, q); });
}

async function imOne(file, opt) {
  var bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) {
    bmp = await new Promise(function (res, rej) { var i = new Image(); i.onload = function () { res(i); }; i.onerror = rej; i.src = URL.createObjectURL(file); });
  }
  var sw = bmp.width, sh = bmp.height;
  var w = sw, h = sh;
  if (opt.w && sw > opt.w) { w = opt.w; h = Math.round(sh * opt.w / sw); }
  var c = document.createElement('canvas'); c.width = w; c.height = h;
  var x = c.getContext('2d');
  if (opt.type === 'image/jpeg') { x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h); } // 透過部分は白に
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  // 大きく縮めるときは半分ずつ縮めてにじみを減らす
  var src = bmp, cw = sw, ch = sh;
  while (cw / 2 > w) {
    var t = document.createElement('canvas'); t.width = Math.round(cw / 2); t.height = Math.round(ch / 2);
    var tx = t.getContext('2d'); tx.imageSmoothingQuality = 'high'; tx.drawImage(src, 0, 0, t.width, t.height);
    src = t; cw = t.width; ch = t.height;
  }
  x.drawImage(src, 0, 0, w, h);
  var q = opt.q, blob = await imBlob(c, opt.type, q);
  if (opt.kb && opt.type !== 'image/png' && blob.size > opt.kb * 1024) {
    var lo = 0.3, hi = q, best = null;
    for (var i = 0; i < 7; i++) {
      var mid = (lo + hi) / 2, b = await imBlob(c, opt.type, mid);
      if (b.size <= opt.kb * 1024) { best = { b: b, q: mid }; lo = mid; } else hi = mid;
    }
    if (best) { blob = best.b; q = best.q; } else { blob = await imBlob(c, opt.type, 0.3); q = 0.3; }
  }
  var ext = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' }[opt.type];
  var name = file.name.replace(/\.[^.]+$/, '') + (w !== sw ? '-' + w : '') + '.' + ext;
  return { name: name, src: file.name, sw: sw, sh: sh, w: w, h: h, before: file.size, after: blob.size, q: q, blob: blob, url: URL.createObjectURL(blob), over: opt.kb && blob.size > opt.kb * 1024 };
}

async function imRun() {
  var btn = document.getElementById('imGo'), out = document.getElementById('imOut');
  var wv = parseInt(document.getElementById('imW').value, 10);
  var opt = {
    w: wv > 0 ? Math.min(wv, 10000) : 0,
    type: document.getElementById('imType').value,
    q: Math.min(1, Math.max(0.3, (parseInt(document.getElementById('imQ').value, 10) || 82) / 100)),
    kb: parseInt(document.getElementById('imKB').value, 10) || 0
  };
  if (opt.type === 'image/webp') {
    var t = document.createElement('canvas'); t.width = t.height = 1;
    if (!/^data:image\/webp/.test(t.toDataURL('image/webp'))) { out.innerHTML = '<div class="nt-card">このブラウザはWebPの書き出しに対応していません。JPEGを選んでください。</div>'; return; }
  }
  btn.disabled = true; btn.textContent = '変換中…';
  IM.out.forEach(function (o) { URL.revokeObjectURL(o.url); }); IM.out = [];
  var html = [], errs = [];
  for (var i = 0; i < IM.files.length; i++) {
    out.innerHTML = '<p class="im-sum">' + (i + 1) + ' / ' + IM.files.length + '枚目を変換中…</p>';
    try { IM.out.push(await imOne(IM.files[i], opt)); } catch (e) { errs.push(IM.files[i].name); }
  }
  var tb = 0, ta = 0;
  IM.out.forEach(function (o, k) {
    tb += o.before; ta += o.after;
    var pct = Math.round((1 - o.after / o.before) * 100);
    html.push('<div class="im-item"><img src="' + o.url + '" alt=""><div><div class="im-name">' + ntEsc(o.name) + '</div>' +
      '<div class="im-meta">' + o.sw + '×' + o.sh + '（' + imRatio(o.sw, o.sh) + '） → <b>' + o.w + '×' + o.h + '</b>／' + imFmtKB(o.before) + ' → <b>' + imFmtKB(o.after) + '</b>' +
      (pct > 0 ? '（' + pct + '%減）' : pct < 0 ? '（' + (-pct) + '%増。元の方が小さいので元のファイルを使ってください）' : '') +
      (opt.type !== 'image/png' ? '／画質 ' + Math.round(o.q * 100) : '') + (o.over ? '<br>⚠ 画質30でも目標の容量に収まりませんでした。横幅を小さくしてください' : '') + '</div>' +
      '<a href="' + o.url + '" download="' + ntEsc(o.name) + '">ダウンロード</a></div></div>');
  });
  out.innerHTML = '<p class="im-sum">' + IM.out.length + '枚を変換しました（合計 ' + imFmtKB(tb) + ' → <b>' + imFmtKB(ta) + '</b>）' +
    (IM.out.length > 1 ? '　<button class="nt-btn" style="padding:6px 12px;font-size:.78rem" onclick="imZip()">まとめてZIPで保存</button>' : '') + '</p>' +
    (errs.length ? '<div class="nt-card">読み込めなかったファイル: ' + errs.map(ntEsc).join('、') + '（HEICはSafari以外では読めません。写真アプリでJPEGに書き出してから選んでください）</div>' : '') +
    html.join('');
  btn.disabled = false; btn.textContent = '変換する';
}

/* ZIP（無圧縮）を作る。画像はすでに圧縮済みなので、まとめるだけで十分 */
var IM_CRC = (function () { var t = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function imCrc(u8) { var c = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) c = IM_CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
async function imZip() {
  var enc = new TextEncoder(), parts = [], central = [], off = 0, used = {};
  for (var i = 0; i < IM.out.length; i++) {
    var o = IM.out[i], nm = o.name;
    while (used[nm]) nm = nm.replace(/(\.[^.]+)$/, '_' + i + '$1');
    used[nm] = 1;
    var data = new Uint8Array(await o.blob.arrayBuffer()), name = enc.encode(nm), crc = imCrc(data);
    var lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
    parts.push(lh.buffer, name, data);
    var ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(ch.buffer, name);
    off += 30 + name.length + data.length;
  }
  var csize = central.reduce(function (s, p) { return s + (p.byteLength || p.length); }, 0);
  var end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, IM.out.length, true); end.setUint16(10, IM.out.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
  var url = URL.createObjectURL(new Blob(parts.concat(central, [end.buffer]), { type: 'application/zip' }));
  var a = document.createElement('a'); a.href = url; a.download = 'toolslab-images.zip'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
}

function imInit() {
  imSetPreset(1200);
  var d = document.getElementById('imDrop');
  if (!d) return;
  ['dragenter', 'dragover'].forEach(function (ev) { d.addEventListener(ev, function (e) { e.preventDefault(); d.classList.add('on'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { d.addEventListener(ev, function (e) { e.preventDefault(); d.classList.remove('on'); }); });
  d.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files) imAdd(e.dataTransfer.files); });
}

Object.assign(RENDERERS, {
  'image-resize': function () {
    return '<div id="imDrop" class="im-drop">画像（JPEG・PNG・WebP）をここにドロップ<br><span style="font-size:.74rem">最大50枚まで。画像はサーバーへ送らず、このブラウザの中で変換します</span><br>' +
      '<label class="nt-btn">画像を選ぶ<input type="file" id="imFile" multiple accept="image/*" style="display:none" onchange="imAdd(this.files)"></label></div>' +
      '<p id="imCount" class="im-sum"></p>' +
      '<div class="tool-input-row"><label>横幅の上限（これより大きい画像だけ縮小）</label>' +
      '<div class="im-presets" id="imPresets">' + IM_PRESETS.map(function (p) { return '<button type="button" data-w="' + p[0] + '" onclick="imSetPreset(' + p[0] + ')">' + p[1] + '</button>'; }).join('') + '</div>' +
      '<input id="imW" type="number" min="16" max="10000" inputmode="numeric" placeholder="横幅（px）を直接入力" style="margin-top:6px" oninput="document.querySelectorAll(\'#imPresets button\').forEach(function(b){b.classList.remove(\'on\')})"></div>' +
      '<div class="im-grid"><div class="tool-input-row"><label>形式</label><select id="imType"><option value="image/jpeg">JPEG（写真向き）</option><option value="image/webp">WebP（JPEGより小さい）</option><option value="image/png">PNG（図・文字向き・劣化なし）</option></select></div>' +
      '<div class="tool-input-row"><label>画質（30〜100）</label><input id="imQ" type="number" min="30" max="100" value="82" inputmode="numeric"></div>' +
      '<div class="tool-input-row"><label>目標の容量（KB・任意）</label><input id="imKB" type="number" min="10" placeholder="例 150" inputmode="numeric"></div></div>' +
      '<div class="nt-row" style="margin-top:6px"><button class="nt-btn" id="imGo" onclick="imRun()" disabled>変換する</button><button class="nt-btn" style="background:var(--bg2);color:var(--text)" onclick="imClear()">クリア</button></div>' +
      '<p class="nt-note">目標の容量を入れると、収まるまで画質を自動で下げます（PNGは対象外）。書き出し直すため、撮影日時・位置情報などの情報は消えます。</p>' +
      '<div id="imOut" class="nt-out"></div>';
  }
});
Object.assign(NET_INIT, { 'image-resize': imInit });

/* ════ 2. 音源からコード推定（chord-estimate）2026-12-16 追加 ════
   音声ファイルをブラウザの中で解析し、メジャー／マイナー（24種）と「コードなし」を時間順に推定する。
   特徴量（STFT＋四分音フィルタ）→ 小さなCNN → HMM で平滑化。計算は Web Worker で並列に行う。
   モデル: /assets/models/chord-v1.{json,bin}（GuitarSet〔CC BY 4.0〕と自作の合成音源で学習）。
   音声はサーバーへ送らない。 */
TOOLS.push(
  { id:'chord-estimate', cat:'fun', icon:'🎸', name:'コード推定（耳コピ補助）', desc:'音源からコード進行を自動で推定' }
);

(function () {
  var s = document.createElement('style');
  s.textContent = [
    '.ce-prog{height:8px;border-radius:99px;background:var(--bg2);overflow:hidden;margin:10px 0 4px}',
    '.ce-prog i{display:block;height:100%;width:0;background:var(--blue);transition:width .2s}',
    '.ce-now{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin:10px 0}',
    '.ce-now b{font-size:2.2rem;line-height:1.1;min-width:3.5em}',
    '.ce-now span{font-size:.8rem;color:var(--muted)}',
    '.ce-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0;font-size:.8rem}',
    '.ce-bar button:not(.nt-btn){min-width:40px;min-height:40px;border:1.5px solid var(--border);border-radius:8px;background:var(--white);font-family:inherit;font-size:.85rem;cursor:pointer}',
    '.ce-bar select{min-height:40px}',
    '.ce-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:6px;margin-top:8px}',
    '.ce-chip{border:1.5px solid var(--border);border-radius:8px;padding:6px 4px;text-align:center;background:var(--white);cursor:pointer;font-family:inherit;min-height:44px}',
    '.ce-chip b{display:block;font-size:1rem}',
    '.ce-chip small{display:block;font-size:.68rem;color:var(--muted)}',
    '.ce-chip.on{border-color:var(--blue);background:var(--blue-lt)}',
    '.ce-chip.nc b{color:var(--muted)}',
    '.ce-audio{width:100%;margin:6px 0}',
    '.ce-sum{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:.82rem;margin:6px 0}'
  ].join('');
  document.head.appendChild(s);
})();

var CE = { model: null, file: null, segs: [], shift: 0, flat: false, url: null, workers: [], key: null, busy: false };
var CE_SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
var CE_FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
var CE_V = (function () { var s = document.querySelector('script[src*="tools-media.js"]'); var m = s && s.src.match(/\?v=[^&]+/); return m ? m[0] : ''; })();

function ceEl(id) { return document.getElementById(id); }
function ceTime(t) { var m = Math.floor(t / 60), s = Math.floor(t % 60); return m + ':' + (s < 10 ? '0' : '') + s; }
function ceName(lab) {
  if (lab === 'N') return '—';
  var p = lab.split(':'), r = CE_SHARP.indexOf(p[0].replace('#', '♯'));
  r = (r + CE.shift + 120) % 12;
  return (CE.flat ? CE_FLAT : CE_SHARP)[r] + (p[1] === 'min' ? 'm' : '');
}
function ceRoot(lab) { return CE_SHARP.indexOf(lab.split(':')[0].replace('#', '♯')); }

/* キーの目安: 各メジャーキーについて、I・IV・V（メジャー）と ii・iii・vi（マイナー）の長さに重みを付けて合計 */
function ceKey(segs) {
  var best = -1, bs = -1;
  for (var k = 0; k < 12; k++) {
    var sc = 0;
    segs.forEach(function (s) {
      if (s.label === 'N') return;
      var rel = (ceRoot(s.label) - k + 12) % 12, min = /:min$/.test(s.label), d = s.end - s.start;
      var w = min ? { 9: 0.7, 2: 0.6, 4: 0.5 }[rel] : { 0: 1, 5: 0.8, 7: 0.8 }[rel];
      sc += (w || -0.3) * d;
    });
    if (sc > bs) { bs = sc; best = k; }
  }
  if (best < 0) return null;
  var durI = 0, durVi = 0, ch = segs.filter(function (s) { return s.label !== 'N'; });
  ch.forEach(function (s) {
    var rel = (ceRoot(s.label) - best + 12) % 12, min = /:min$/.test(s.label);
    if (!min && rel === 0) durI += s.end - s.start;
    if (min && rel === 9) durVi += s.end - s.start;
  });
  var last = ch.length ? ch[ch.length - 1] : null;
  if (last && /:min$/.test(last.label) && (ceRoot(last.label) - best + 12) % 12 === 9) durVi *= 1.3;
  var minor = durVi > durI;
  return { root: minor ? (best + 9) % 12 : best, minor: minor, major: best };
}

function ceSetFlat() {
  if (!CE.key) { CE.flat = false; return; }
  var m = (CE.key.major + CE.shift + 120) % 12;
  CE.flat = [5, 10, 3, 8, 1, 6].indexOf(m) >= 0;     // F・B♭・E♭・A♭・D♭・G♭ のキーは♭で書く
}

async function ceLoadModel() {
  if (CE.model) return CE.model;
  var base = '/assets/models/chord-v1';
  var r = await Promise.all([fetch(base + '.json' + CE_V), fetch(base + '.bin' + CE_V)]);
  if (!r[0].ok || !r[1].ok) throw new Error('model');
  CE.model = { cfg: await r[0].json(), bin: await r[1].arrayBuffer() };
  return CE.model;
}

async function ceDecode(file) {
  var AC = window.AudioContext || window.webkitAudioContext;
  var ac = new AC(), buf, ab = await file.arrayBuffer();
  try {   // 古いSafariはコールバック形式のみ
    buf = await new Promise(function (res, rej) { var p = ac.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); });
  } finally { if (ac.close) ac.close(); }
  if (buf.duration > 15 * 60) throw new Error('long');
  var sr = 22050, n = Math.ceil(buf.duration * sr);
  var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext, oc = new OAC(1, n, sr);
  var src = oc.createBufferSource(); src.buffer = buf; src.connect(oc.destination); src.start();
  var out = await oc.startRendering();
  return { y: out.getChannelData(0), duration: buf.duration };
}

function ceWorkers(n) {
  while (CE.workers.length < n) CE.workers.push(new Worker('/assets/js/chord/chord-worker.js' + CE_V));
  return CE.workers.slice(0, n);
}

async function ceRun() {
  if (CE.busy || !CE.file) return;
  CE.busy = true;
  var btn = ceEl('ceGo'), out = ceEl('ceOut'), msg = ceEl('ceMsg'), bar = ceEl('ceBar');
  btn.disabled = true; out.innerHTML = ''; ceEl('ceProg').hidden = false;
  var setP = function (r, t) { bar.style.width = Math.round(r * 100) + '%'; if (t) msg.textContent = t; };
  try {
    setP(0.02, '音声を読み込んでいます…');
    var dec = await ceDecode(CE.file);
    setP(0.06, '解析の準備をしています…');
    var model = await ceLoadModel();
    var cfg = model.cfg, nw = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
    var plan = ChordEngine.chunkPlan(dec.y.length, cfg, nw), K = cfg.labels.length;
    var ws = ceWorkers(Math.min(nw, plan.chunks.length)), prog = plan.chunks.map(function () { return 0; });
    var t0 = Date.now();
    var parts = await Promise.all(plan.chunks.map(function (c, i) {
      return new Promise(function (res, rej) {
        var w = ws[i % ws.length];
        var h = function (e) {
          var m = e.data; if (m.id !== i) return;
          if (m.type === 'progress') {
            prog[i] = m.r; var tot = prog.reduce(function (a, b) { return a + b; }, 0) / prog.length;
            var el = (Date.now() - t0) / 1000, rest = tot > 0.05 ? Math.round(el / tot - el) : null;
            setP(0.08 + 0.9 * tot, 'コードを推定しています… ' + Math.round(tot * 100) + '%' + (rest != null ? '（残り約' + Math.max(1, rest) + '秒）' : ''));
          } else if (m.type === 'done') { w.removeEventListener('message', h); res(m.lp); }
        };
        w.addEventListener('message', h);
        w.onerror = function (err) { rej(err); };
        w.postMessage({ type: 'model', cfg: cfg, bin: model.bin.slice(0) }, []);
        var ys = dec.y.slice(c.s0, c.s1);
        w.postMessage({ type: 'chunk', id: i, y: ys, c: c }, [ys.buffer]);
      });
    }));
    var lp = new Float32Array(plan.T * K), o = 0;
    parts.forEach(function (p) { lp.set(p, o); o += p.length; });
    var path = ChordEngine.viterbi(lp, plan.T, K, 0.98);
    CE.segs = ChordEngine.segments(path, cfg, 0.3);
    CE.key = ceKey(CE.segs); CE.shift = 0; ceSetFlat();
    setP(1, '');
    ceEl('ceProg').hidden = true;
    ceShow(dec.duration);
  } catch (e) {
    ceEl('ceProg').hidden = true;
    out.innerHTML = '<div class="nt-card">' + (e && e.message === 'long' ? '15分を超える音声は扱えません。曲を短く切ってからお試しください。'
      : e && e.message === 'model' ? '解析用のデータを読み込めませんでした。通信状態を確かめて、もう一度お試しください。'
      : 'この音声ファイルを読み込めませんでした。MP3・M4A（AAC）・WAV などの形式でお試しください。') + '</div>';
  }
  btn.disabled = false; CE.busy = false;
}

function ceShow(duration) {
  var out = ceEl('ceOut');
  if (CE.url) URL.revokeObjectURL(CE.url);
  CE.url = URL.createObjectURL(CE.file);
  var used = {}, nChord = 0;
  CE.segs.forEach(function (s) { if (s.label !== 'N') { used[s.label] = 1; nChord++; } });
  out.innerHTML =
    '<audio id="ceAudio" class="ce-audio" controls preload="metadata" src="' + CE.url + '"></audio>' +
    '<div class="ce-now"><b id="ceNow">—</b><span id="ceNext"></span></div>' +
    '<div class="ce-sum"><span>キーの目安: <b id="ceKey"></b></span><span>使われているコード: <b>' + Object.keys(used).length + '種類</b></span><span>長さ: ' + ceTime(duration) + '</span></div>' +
    '<div class="ce-bar"><span>表示を移調</span><button type="button" onclick="ceShift(-1)" aria-label="半音下げる">−</button><b id="ceShiftV" style="min-width:3em;text-align:center">0</b>' +
    '<button type="button" onclick="ceShift(1)" aria-label="半音上げる">＋</button>' +
    '<button type="button" onclick="ceShift(0)" style="padding:0 10px">元に戻す</button>' +
    '<button type="button" class="nt-btn" style="min-height:40px" onclick="ceCopy()">テキストでコピー</button><span id="ceCopied" class="nt-note" hidden>コピーしました</span></div>' +
    '<div id="ceGrid" class="ce-grid"></div>' +
    '<p class="nt-note">コードを押すと、その位置から再生します。表示は「メジャー」「マイナー」の24種類と「—（コードなし）」だけで、7th・sus・分数コードなどは近いメジャー／マイナーとして表示します。</p>';
  ceRender();
  var a = ceEl('ceAudio'), raf = 0;
  var tick = function () { ceMark(a.currentTime); if (!a.paused) raf = requestAnimationFrame(tick); };
  a.addEventListener('play', function () { cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); });
  a.addEventListener('seeked', function () { ceMark(a.currentTime); });
  out.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function ceRender() {
  var g = ceEl('ceGrid'); if (!g) return;
  g.innerHTML = CE.segs.map(function (s, i) {
    return '<button type="button" class="ce-chip' + (s.label === 'N' ? ' nc' : '') + '" data-i="' + i + '" onclick="ceSeek(' + i + ')"><b>' + ntEsc(ceName(s.label)) + '</b><small>' + ceTime(s.start) + '</small></button>';
  }).join('');
  ceEl('ceShiftV').textContent = (CE.shift > 0 ? '+' : '') + CE.shift;
  var k = CE.key;
  ceEl('ceKey').textContent = k ? ceName(CE_SHARP[k.root].replace('♯', '#') + (k.minor ? ':min' : ':maj')) + (k.minor ? '（マイナー）' : '（メジャー）') : '—';
  CE.cur = -1;
  var a = ceEl('ceAudio'); if (a) ceMark(a.currentTime);
}

function ceMark(t) {
  var i = 0, s = CE.segs;
  while (i < s.length - 1 && s[i].end <= t) i++;
  if (i === CE.cur) return;
  CE.cur = i;
  var g = ceEl('ceGrid'), prev = g.querySelector('.ce-chip.on'); if (prev) prev.classList.remove('on');
  var el = g.querySelector('[data-i="' + i + '"]'); if (el) el.classList.add('on');
  ceEl('ceNow').textContent = s[i] ? ceName(s[i].label) : '—';
  var nx = s[i + 1]; ceEl('ceNext').textContent = nx ? '次: ' + ceName(nx.label) + '（' + ceTime(nx.start) + '）' : '';
}

function ceSeek(i) {
  var a = ceEl('ceAudio'); if (!a) return;
  a.currentTime = CE.segs[i].start + 0.01; ceMark(a.currentTime);
  var p = a.play(); if (p && p.catch) p.catch(function () { });
}

function ceShift(d) {
  CE.shift = d === 0 ? 0 : Math.max(-11, Math.min(11, CE.shift + d));
  ceSetFlat(); ceRender();
}

function ceCopy() {
  var lines = CE.segs.map(function (s) { return ceTime(s.start) + '  ' + ceName(s.label); });
  var txt = (CE.file ? CE.file.name + '\n' : '') + (CE.shift ? '（' + (CE.shift > 0 ? '+' : '') + CE.shift + '半音移調して表示）\n' : '') + lines.join('\n');
  var done = function () { var c = ceEl('ceCopied'); c.hidden = false; setTimeout(function () { c.hidden = true; }, 1800); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, function () { });
}

function cePick(files) {
  var f = files && files[0]; if (!f) return;
  CE.file = f;
  ceEl('ceFileName').textContent = f.name + '（' + (f.size / 1048576).toFixed(1) + 'MB）';
  ceEl('ceGo').disabled = false;
  ceEl('ceOut').innerHTML = '';
}

function ceInit() {
  var d = ceEl('ceDrop'); if (!d) return;
  ['dragenter', 'dragover'].forEach(function (ev) { d.addEventListener(ev, function (e) { e.preventDefault(); d.classList.add('on'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { d.addEventListener(ev, function (e) { e.preventDefault(); d.classList.remove('on'); }); });
  d.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files) cePick(e.dataTransfer.files); });
  if (!window.ChordEngine) {
    var s = document.createElement('script'); s.src = '/assets/js/chord/chord-engine.js' + CE_V; document.head.appendChild(s);
  }
}

Object.assign(RENDERERS, {
  'chord-estimate': function () {
    return '<div id="ceDrop" class="im-drop">音声ファイル（MP3・M4A・WAV など）をここにドロップ<br><span style="font-size:.74rem">音声はサーバーへ送らず、このブラウザの中で解析します（15分まで）</span><br>' +
      '<label class="nt-btn">音声ファイルを選ぶ<input type="file" id="ceFile" accept="audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg" style="display:none" onchange="cePick(this.files)"></label></div>' +
      '<p id="ceFileName" class="im-sum"></p>' +
      '<div class="nt-row"><button class="nt-btn" id="ceGo" onclick="ceRun()" disabled>コードを推定する</button></div>' +
      '<div id="ceProg" hidden><div class="ce-prog"><i id="ceBar"></i></div><p id="ceMsg" class="nt-note" style="margin-top:2px"></p></div>' +
      '<div id="ceOut" class="nt-out"></div>';
  }
});
Object.assign(NET_INIT, { 'chord-estimate': ceInit });
