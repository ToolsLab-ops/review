/* コード推定の計算用 Web Worker。曲を区画に分けて並列に計算する（結果は一括計算と同じ）。
   音声はこのブラウザの中だけで処理し、どこにも送らない。 */
importScripts('chord-engine.js' + self.location.search);
var model = null;
self.onmessage = function (e) {
  var m = e.data;
  if (m.type === 'model') { model = { cfg: m.cfg, data: new Float32Array(m.bin) }; return; }
  if (m.type === 'chunk') {
    var last = 0;
    var lp = ChordEngine.runChunk(model, m.y, m.c, function (stage, r) {
      var v = stage === 'features' ? r * 0.15 : 0.15 + r * 0.85, now = Date.now();
      if (now - last > 250) { last = now; self.postMessage({ type: 'progress', id: m.id, r: v }); }
    });
    self.postMessage({ type: 'done', id: m.id, lp: lp }, [lp.buffer]);
  }
};
