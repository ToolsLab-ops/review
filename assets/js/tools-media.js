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
