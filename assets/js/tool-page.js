// アクセシビリティ（2026-12-19）: 名前のない入力欄に、同じ行の見出し（label）を結び付ける。
// 読み上げソフトで「編集」「選択」としか読まれない状態をなくす。後から描き直される欄にも効くよう、変化を監視して付け直す。
function tlA11yText(el) { return (el && el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40); }
function tlA11yHasName(el) {
  if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.title || el.closest('label')) return true;
  return !!(el.id && el.labels && el.labels.length);
}
function tlA11yLabelFor(el) {
  var node = el.parentElement;
  for (var depth = 0; node && depth < 5; depth++, node = node.parentElement) {
    var labels = node.querySelectorAll('label'), best = null;
    for (var i = 0; i < labels.length; i++) {
      var lb = labels[i];
      if (lb.querySelector('input,select,textarea')) continue;
      if (lb.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) best = lb;
    }
    if (best) return best;
    if (node.classList && node.classList.contains('tool-input-row')) break;
  }
  return null;
}
function tlA11yNames(root) {
  var ctrls = (root || document).querySelectorAll('input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=file]),select,textarea');
  for (var i = 0; i < ctrls.length; i++) {
    var el = ctrls[i];
    if (tlA11yHasName(el)) continue;
    var lb = tlA11yLabelFor(el), name = '';
    if (lb) {
      name = tlA11yText(lb);
      if (el.id && !lb.htmlFor && !lb.dataset.a11yUsed) { lb.htmlFor = el.id; lb.dataset.a11yUsed = '1'; continue; }
      if (lb.dataset.a11yUsed) name += el.tagName === 'SELECT' ? '（単位・種類）' : '（' + (el.placeholder || '入力') + '）';
    }
    if (!name) name = el.placeholder || '';
    if (!name) {
      var prev = el.previousElementSibling;
      if (prev && !prev.matches('input,select,textarea,button')) name = tlA11yText(prev);
    }
    if (!name && el.tagName === 'SELECT' && el.options.length) name = tlA11yText(el.options[0]) + 'などから選ぶ';
    if (name) el.setAttribute('aria-label', name);
  }
}
document.addEventListener('DOMContentLoaded', function () {
  var id = document.body.dataset.tool;
  var tool = TOOLS.find(function (t) { return t.id === id; });
  if (!tool) return;
  var render = RENDERERS[id] || function () { return RENDERERS.default(tool); };
  document.getElementById('toolBody').innerHTML = render(tool);
  var embed = document.documentElement.classList.contains('tp-embed');
  var ads = embed ? '' : renderAds(id);
  if (ads) {
    var adsEl = document.getElementById('toolAds');
    adsEl.innerHTML = ads;
    adsEl.style.display = 'block';
  }
  activeToolId = id;
  initTool(id);
  var body = document.getElementById('toolBody');
  tlA11yNames(document);
  if (window.MutationObserver) {
    var queued = false;
    new MutationObserver(function () {
      if (queued) return; queued = true;
      requestAnimationFrame(function () { queued = false; tlA11yNames(body); });
    }).observe(body, { childList: true, subtree: true });
  }
  if (embed && window.parent !== window) {
    var wrap = document.querySelector('.tp-wrap');
    var post = function () { window.parent.postMessage({ toolslabHeight: Math.ceil(wrap.getBoundingClientRect().height) + 2 }, '*'); };
    if (window.ResizeObserver) new ResizeObserver(post).observe(wrap);
    window.addEventListener('load', post);
    post();
  }
  var copyBtn = document.getElementById('embedCopy');
  if (copyBtn) copyBtn.addEventListener('click', function () {
    var ta = document.getElementById('embedCode');
    var done = function () { var m = document.getElementById('embedCopied'); m.hidden = false; setTimeout(function () { m.hidden = true; }, 2000); };
    ta.select();
    if (navigator.clipboard) navigator.clipboard.writeText(ta.value).then(done, function () { document.execCommand('copy'); done(); });
    else { document.execCommand('copy'); done(); }
  });
});
