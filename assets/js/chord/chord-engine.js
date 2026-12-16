/* コード推定エンジン（ブラウザ・Node 共通）
 * 22050Hz モノラル波形 → 特徴量（STFT＋四分音の三角フィルタ, log1p(100x)）→ CNN → HMM(Viterbi) → コード区間
 * 学習側（Python）の common.features / train.Net.forward_full と同じ計算をする。
 */
(function (root) {
  'use strict';

  // ---------- 特徴量 ----------
  function makeFilterbank(cfg) {
    const { sr, nfft, bpo, fmin, nbin } = cfg;
    const nf = nfft / 2 + 1, bins = [];
    const cent = (k) => fmin * Math.pow(2, k / bpo);
    for (let k = 0; k < nbin; k++) {
      const lo = cent(k - 1), c = cent(k), hi = cent(k + 1);
      let start = -1, w = [];
      for (let i = 0; i < nf; i++) {
        const f = i * sr / nfft;
        const v = Math.max(0, Math.min((f - lo) / (c - lo), (hi - f) / (hi - c)));
        if (v > 0) { if (start < 0) start = i; w[i - start] = v; }
        else if (start >= 0) break;
      }
      if (start < 0) {                       // 低域で FFT の分解能より狭い帯域は最寄りの1本
        let best = 0, bd = Infinity;
        for (let i = 0; i < nf; i++) { const d = Math.abs(i * sr / nfft - c); if (d < bd) { bd = d; best = i; } }
        start = best; w = [1];
      }
      for (let j = 0; j < w.length; j++) if (w[j] === undefined) w[j] = 0;
      const s = w.reduce((a, b) => a + b, 0);
      bins.push({ start, w: Float64Array.from(w, (x) => x / s) });
    }
    return bins;
  }

  function makeFFT(n) {
    const lev = Math.log2(n) | 0, rev = new Uint32Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < lev; b++) r |= ((i >> b) & 1) << (lev - 1 - b); rev[i] = r; }
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
    return function (re, im) {
      for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      for (let size = 2; size <= n; size <<= 1) {
        const half = size >> 1, step = n / size;
        for (let s = 0; s < n; s += size) {
          for (let j = 0, k = 0; j < half; j++, k += step) {
            const a = s + j, b = a + half;
            const tr = re[b] * cos[k] - im[b] * sin[k], ti = re[b] * sin[k] + im[b] * cos[k];
            re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          }
        }
      }
    };
  }

  // 全体のフレーム数（Python の common.features と同じ数え方）
  function frameCount(nSamples, cfg) { return 1 + Math.floor((nSamples + cfg.nfft - cfg.nfft) / cfg.hop); }

  // range を渡すと、元の波形の一部 y（元の位置 offset から）で、フレーム t0〜t1-1 だけを計算する（並列処理用）
  function features(y, cfg, onProgress, range) {
    const { nfft, hop, nbin } = cfg, pad = nfft / 2;
    const off = range ? range.offset : 0, t0 = range ? range.t0 : 0;
    const T = range ? range.t1 - range.t0 : frameCount(y.length, cfg);
    const win = new Float64Array(nfft);
    for (let i = 0; i < nfft; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (nfft - 1));   // numpy.hanning と同じ
    const fb = cfg._fb || (cfg._fb = makeFilterbank(cfg)), fft = cfg._fft || (cfg._fft = makeFFT(nfft));
    const out = new Float32Array(T * nbin), re = new Float64Array(nfft), im = new Float64Array(nfft), mag = new Float64Array(nfft / 2 + 1);
    for (let t = 0; t < T; t++) {
      const o = (t + t0) * hop - pad - off;
      for (let i = 0; i < nfft; i++) { const j = o + i; re[i] = (j >= 0 && j < y.length ? y[j] : 0) * win[i]; im[i] = 0; }
      fft(re, im);
      for (let i = 0; i <= nfft / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
      for (let k = 0; k < nbin; k++) {
        const { start, w } = fb[k]; let s = 0;
        for (let j = 0; j < w.length; j++) s += mag[start + j] * w[j];
        out[t * nbin + k] = Math.log1p(s * 100);
      }
      if (onProgress && t % 200 === 0) onProgress(t / T);
    }
    return { F: out, T };
  }

  // ---------- CNN（BatchNorm は畳み込みに畳み込み済み） ----------
  function param(model, name) {
    const p = model.cfg.params[name];
    return model.data.subarray(p.offset, p.offset + p.length);
  }

  // x: [Cin][T][F] → [Cout][T][F]、3x3・パディング1・ReLU
  function conv3(x, Cin, T, F, w, b, Cout) {
    const y = new Float32Array(Cout * T * F), TF = T * F;
    for (let co = 0; co < Cout; co++) {
      const yo = co * TF;
      y.fill(b[co], yo, yo + TF);
      for (let ci = 0; ci < Cin; ci++) {
        const xi = ci * TF, wb = (co * Cin + ci) * 9;
        for (let dt = -1; dt <= 1; dt++) {
          for (let df = -1; df <= 1; df++) {
            const wv = w[wb + (dt + 1) * 3 + (df + 1)];
            if (wv === 0) continue;
            const t0 = Math.max(0, -dt), t1 = Math.min(T, T - dt), f0 = Math.max(0, -df), f1 = Math.min(F, F - df);
            for (let t = t0; t < t1; t++) {
              const yr = yo + t * F, xr = xi + (t + dt) * F + df;
              for (let f = f0; f < f1; f++) y[yr + f] += wv * x[xr + f];
            }
          }
        }
      }
    }
    for (let i = 0; i < y.length; i++) if (y[i] < 0) y[i] = 0;
    return y;
  }

  function poolF(x, C, T, F) {                  // 周波数方向に2つずつ最大値
    const F2 = F >> 1, y = new Float32Array(C * T * F2);
    for (let r = 0; r < C * T; r++) for (let f = 0; f < F2; f++) {
      const a = x[r * F + 2 * f], b = x[r * F + 2 * f + 1]; y[r * F2 + f] = a > b ? a : b;
    }
    return y;
  }

  // 時間方向 ctx フレームの畳み込み → ReLU → 全結合 → log_softmax
  // （(入力ch, ずれ) ごとに全フレーム分を一度に足し込む。内側のループが長く連続するので速い）
  function head(model, x, C, T, F, onProgress) {
    const ctx = model.cfg.ctx, half = ctx >> 1, cw = param(model, 'cfw'), cb = param(model, 'cfb');
    const Co = cb.length, ow = param(model, 'fcw'), ob = param(model, 'fcb'), K = ob.length, TF = T * F;
    const h = new Float32Array(Co * TF);
    for (let co = 0; co < Co; co++) {
      const yo = co * TF; h.fill(cb[co], yo, yo + TF);
      for (let ci = 0; ci < C; ci++) {
        const xb = ci * TF, wb = (co * C + ci) * ctx;
        for (let k = 0; k < ctx; k++) {
          const wv = cw[wb + k], sh = k - half;
          const t0 = Math.max(0, -sh), t1 = Math.min(T, T - sh);
          if (t1 <= t0) continue;
          const d0 = yo + t0 * F, s0 = xb + (t0 + sh) * F, n = (t1 - t0) * F;
          for (let i = 0; i < n; i++) h[d0 + i] += wv * x[s0 + i];
        }
      }
      if (onProgress && co % 8 === 0) onProgress(co / Co * 0.9);
    }
    for (let i = 0; i < h.length; i++) if (h[i] < 0) h[i] = 0;
    const out = new Float32Array(T * K), v = new Float32Array(Co * F), z = new Float64Array(K);
    for (let t = 0; t < T; t++) {
      for (let co = 0; co < Co; co++) for (let f = 0; f < F; f++) v[co * F + f] = h[co * TF + t * F + f];
      let mx = -Infinity;
      for (let k = 0; k < K; k++) {
        let s = ob[k]; const wr = k * Co * F;
        for (let i = 0; i < Co * F; i++) s += ow[wr + i] * v[i];
        z[k] = s; if (s > mx) mx = s;
      }
      let se = 0; for (let k = 0; k < K; k++) se += Math.exp(z[k] - mx);
      const lse = mx + Math.log(se);
      for (let k = 0; k < K; k++) out[t * K + k] = z[k] - lse;
    }
    return out;
  }

  function predict(model, F, T, opt) {
    opt = opt || {};
    const nb = model.cfg.nbin, p = opt.onProgress || (() => {});
    let x = conv3(F, 1, T, nb, param(model, 'c1w'), param(model, 'c1b'), 16); p('cnn', 0.1);
    x = conv3(x, 16, T, nb, param(model, 'c2w'), param(model, 'c2b'), 16); p('cnn', 0.3);
    x = poolF(x, 16, T, nb);
    x = conv3(x, 16, T, nb / 2, param(model, 'c3w'), param(model, 'c3b'), 32); p('cnn', 0.45);
    x = conv3(x, 32, T, nb / 2, param(model, 'c4w'), param(model, 'c4b'), 32); p('cnn', 0.7);
    x = poolF(x, 32, T, nb / 2);
    return head(model, x, 32, T, nb / 4, (r) => p('cnn', 0.7 + 0.3 * r));
  }

  // ---------- HMM 平滑化 ----------
  function viterbi(logp, T, K, stay) {
    const ls = Math.log(stay), lm = Math.log((1 - stay) / (K - 1));
    let d = Float64Array.from(logp.subarray(0, K));
    const bp = new Uint8Array(T * K), nd = new Float64Array(K);
    for (let t = 1; t < T; t++) {
      let best = 0; for (let k = 1; k < K; k++) if (d[k] > d[best]) best = k;
      for (let k = 0; k < K; k++) {
        const a = d[k] + ls, b = d[best] + lm;
        if (a >= b) { nd[k] = a; bp[t * K + k] = k; } else { nd[k] = b; bp[t * K + k] = best; }
        nd[k] += logp[t * K + k];
      }
      d.set(nd);
    }
    const path = new Uint8Array(T);
    let k = 0; for (let j = 1; j < K; j++) if (d[j] > d[k]) k = j;
    path[T - 1] = k;
    for (let t = T - 1; t > 0; t--) { k = bp[t * K + k]; path[t - 1] = k; }
    return path;
  }

  function segments(path, cfg, minDur) {
    const dt = cfg.hop / cfg.sr, segs = [];
    for (let t = 0; t < path.length; t++) {
      const lab = cfg.labels[path[t]];
      if (segs.length && segs[segs.length - 1].label === lab) segs[segs.length - 1].end = (t + 1) * dt;
      else segs.push({ label: lab, start: t * dt, end: (t + 1) * dt });
    }
    if (minDur) {                            // 短すぎる区間は前の区間に吸収
      const out = [];
      for (const s of segs) {
        if (out.length && s.end - s.start < minDur) out[out.length - 1].end = s.end;
        else if (out.length && out[out.length - 1].label === s.label) out[out.length - 1].end = s.end;
        else out.push({ ...s });
      }
      return out;
    }
    return segs;
  }

  function analyze(model, y, opt) {
    opt = opt || {};
    const p = opt.onProgress || (() => {});
    const { F, T } = features(y, model.cfg, (r) => p('features', r));
    const logp = predict(model, F, T, { onProgress: p });
    const path = viterbi(logp, T, model.cfg.labels.length, opt.stay || 0.98);
    return { T, logp, path, segments: segments(path, model.cfg, opt.minDur || 0) };
  }

  // 並列処理の1区画: 出力フレーム [t0, t1) を、前後 HALO フレームを足して計算し、中央だけ返す（全体一括と同じ値になる）
  const HALO = 25;                         // 3x3畳み込み4層（前後4）＋時間方向の畳み込み（前後21）
  function chunkPlan(nSamples, cfg, parts) {
    const T = frameCount(nSamples, cfg), n = Math.max(1, Math.min(parts, Math.ceil(T / 400))), out = [];
    for (let i = 0; i < n; i++) {
      const t0 = Math.floor(T * i / n), t1 = Math.floor(T * (i + 1) / n);
      const e0 = Math.max(0, t0 - HALO), e1 = Math.min(T, t1 + HALO);
      const s0 = Math.max(0, e0 * cfg.hop - cfg.nfft / 2), s1 = Math.min(nSamples, (e1 - 1) * cfg.hop + cfg.nfft / 2);
      out.push({ t0, t1, e0, e1, s0, s1 });
    }
    return { T, chunks: out };
  }
  function runChunk(model, ySlice, c, onProgress) {
    const p = onProgress || (() => {});
    const { F } = features(ySlice, model.cfg, (r) => p('features', r), { offset: c.s0, t0: c.e0, t1: c.e1 });
    const lp = predict(model, F, c.e1 - c.e0, { onProgress: p }), K = model.cfg.labels.length;
    return lp.slice((c.t0 - c.e0) * K, (c.t1 - c.e0) * K);
  }

  const api = { makeFilterbank, frameCount, features, predict, viterbi, segments, analyze, chunkPlan, runChunk, HALO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ChordEngine = api;
})(typeof self !== 'undefined' ? self : this);
