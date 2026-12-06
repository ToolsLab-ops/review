/* ネットワーク診断「順番に調べる」の案内バー（2026-12-07）
   /tools/network/ から ?q=<値>&seq=<ドメインまたはIP>[&flow=ip] 付きで開いたときだけ表示する。各ツールは単独のまま動く。 */
(function () {
  if (document.documentElement.classList.contains('tp-embed')) return;
  var all = window.NET_STEPS || {};
  var id = document.body.dataset.tool;
  var d = null, flow = 'domain';
  try { var sp = new URLSearchParams(location.search); d = sp.get('seq'); if (sp.get('flow') === 'ip') flow = 'ip'; } catch (e) { }
  var steps = all[flow] || [];
  var bar = document.getElementById('nsBar');
  var idx = -1;
  for (var i = 0; i < steps.length; i++) if (steps[i].id === id) idx = i;
  if (!d || !bar || idx < 0) return;
  d = d.slice(0, 253);
  try { sessionStorage.setItem(flow === 'ip' ? 'nsIp' : 'nsDomain', d); } catch (e) { }
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var host = d.indexOf(':') >= 0 ? '[' + d + ']' : d;
  var val = function (s) { return s.input === 'http' ? 'http://' + host + '/' : s.input === 'https' ? 'https://' + host + '/' : d; };
  var url = function (s) { return '/tools/' + s.id + '/?q=' + encodeURIComponent(val(s)) + '&seq=' + encodeURIComponent(d) + (flow === 'ip' ? '&flow=ip' : ''); };
  var prev = steps[idx - 1], next = steps[idx + 1];
  var chips = steps.map(function (s, i) {
    var cls = i === idx ? ' is-current' : i < idx ? ' is-done' : '';
    return '<a class="ns-chip' + cls + '" href="' + esc(url(s)) + '"' + (i === idx ? ' aria-current="step"' : '') + '><span>' + (i + 1) + '</span>' + esc(s.label) + '</a>';
  }).join('');
  var done = flow === 'ip'
    ? '<a class="ns-next" href="/tools/network/#ns-domain">ドメイン名が分かったら、ドメインの8項目へ →</a>'
    : '<a class="ns-next" href="/tools/network/">8項目の確認が終わりました（一覧へ）</a>';
  bar.innerHTML =
    '<div class="ns-bar-head"><span class="ns-bar-title">' + (flow === 'ip' ? 'IPアドレスから' : '') + '順番に調べています（' + (idx + 1) + '/' + steps.length + '）</span><span class="ns-bar-domain">' + esc(d) + '</span></div>' +
    '<nav class="ns-chips" aria-label="診断の手順">' + chips + '</nav>' +
    '<div class="ns-bar-nav">' +
      (prev ? '<a class="ns-prev" href="' + esc(url(prev)) + '">← ' + esc(prev.label) + '</a>' : '<a class="ns-prev" href="/tools/network/">← 一覧に戻る</a>') +
      (next ? '<a class="ns-next" href="' + esc(url(next)) + '">次へ：' + esc(next.label) + ' →</a>' : done) +
    '</div>';
  bar.hidden = false;
})();
