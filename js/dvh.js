/*!
 * dvh.js – DVH einlesen, in EQD2 umrechnen, Kennwerte; TCP/NTCP-Modelle.
 * Reine Funktionen (Browser: window.DVH, Node: module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DVH = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Einlesen ---------- */

  function splitLine(line) {
    let parts;
    if (line.includes(';')) parts = line.split(';').map(s => s.replace(',', '.'));
    else if (line.includes('\t')) parts = line.split('\t').map(s => s.replace(',', '.'));
    else if (/^\s*-?[\d.]+\s*,\s*-?[\d.]/.test(line) && !/\d\s+\d/.test(line)) parts = line.split(',');
    else parts = line.trim().split(/\s+/);
    return parts.map(s => s.trim()).filter(s => s !== '');
  }

  /**
   * Parst Text mit einem oder mehreren DVHs (z. B. Eclipse-Export mit „Structure: …“-Blöcken
   * oder einfache CSV/TSV mit zwei oder mehr Zahlenspalten).
   * Ergebnis: [{ name, rows: number[][], cGy: boolean|null, volumePercent: boolean|null, totalVolume: number|null }]
   */
  function parse(text) {
    const lines = String(text).split(/\r?\n/);
    const structs = [];
    let cur = null;
    const start = (name) => { cur = { name, rows: [], cGy: null, volumePercent: null, totalVolume: null }; structs.push(cur); };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const m = line.match(/^(?:Structure|Struktur|ROI)\s*:\s*(.+)$/i);
      if (m) { start(m[1].trim()); continue; }
      if (!cur) start('DVH');
      const vol = line.match(/^Volume\s*\[cm³\]\s*:\s*([\d.,]+)/i) || line.match(/^Volume\s*\[cm3\]\s*:\s*([\d.,]+)/i);
      if (vol) { cur.totalVolume = parseFloat(vol[1].replace(',', '.')); continue; }
      const nums = splitLine(line);
      if (nums.length >= 2 && nums.every(s => /^-?\d*\.?\d+(e-?\d+)?$/i.test(s))) {
        cur.rows.push(nums.map(Number));
      } else {
        // Kopfzeile: Einheiten erkennen
        if (/cGy/i.test(line)) cur.cGy = true;
        else if (/\bGy\b/i.test(line) && cur.cGy == null) cur.cGy = false;
        if (/volume/i.test(line) || /volumen/i.test(line)) {
          if (/%/.test(line)) cur.volumePercent = true;
          else if (/cm³|cm3|cc/i.test(line)) cur.volumePercent = false;
        }
      }
    }
    return structs.filter(s => s.rows.length >= 2);
  }

  /**
   * Erzeugt aus Dosis- und Volumenspalte ein normiertes DVH.
   * opts: { doseCol, volCol, cGy, type: 'auto'|'cum'|'diff' }
   * Ergebnis: { cum: [{d, v}] (aufsteigend, V(≥d)), bins: [{lo, hi, v}] (differentiell), total }
   */
  function build(rows, opts) {
    const dc = opts.doseCol || 0, vc = opts.volCol != null ? opts.volCol : rows[0].length - 1;
    const f = opts.cGy ? 0.01 : 1;
    let pts = rows.map(r => ({ d: r[dc] * f, v: r[vc] })).filter(p => isFinite(p.d) && isFinite(p.v));
    pts.sort((a, b) => a.d - b.d);
    let type = opts.type || 'auto';
    if (type === 'auto') {
      let nonInc = true;
      for (let i = 1; i < pts.length; i++) if (pts[i].v > pts[i - 1].v + 1e-9) { nonInc = false; break; }
      type = nonInc && pts[0].v > 0 ? 'cum' : 'diff';
    }
    let cum, bins;
    if (type === 'cum') {
      cum = pts;
      if (cum[0].d > 0) cum.unshift({ d: 0, v: cum[0].v });
      bins = [];
      for (let i = 0; i < cum.length - 1; i++) {
        const dv = cum[i].v - cum[i + 1].v;
        if (dv > 0) bins.push({ lo: cum[i].d, hi: cum[i + 1].d, v: dv });
      }
      const last = cum[cum.length - 1];
      if (last.v > 0) bins.push({ lo: last.d, hi: last.d, v: last.v });
    } else {
      // differentiell: Dosis = Bin-Mitte bzw. -Untergrenze; Bins aus Abständen bilden
      bins = pts.map((p, i) => {
        const w = i < pts.length - 1 ? pts[i + 1].d - p.d : (i > 0 ? p.d - pts[i - 1].d : 0);
        return { lo: p.d - w / 2 < 0 ? 0 : p.d - w / 2, hi: p.d + w / 2, v: p.v };
      }).filter(b => b.v > 0);
      cum = [];
      let acc = bins.reduce((a, b) => a + b.v, 0);
      cum.push({ d: 0, v: acc });
      bins.forEach(b => { cum.push({ d: b.lo, v: acc }); acc -= b.v; cum.push({ d: b.hi, v: Math.max(0, acc) }); });
      cum.sort((a, b) => a.d - b.d || b.v - a.v);
    }
    const total = bins.reduce((a, b) => a + b.v, 0);
    return { cum, bins, total };
  }

  /* ---------- Umrechnung ---------- */

  /** Physikalische Gesamtdosis D in n Fraktionen → EQD2 (optional LQ-L). */
  function toEqd2(D, n, ab, opts) {
    const d = D / n;
    let bpf;
    if (opts && opts.lql && opts.dT > 0 && d > opts.dT) {
      bpf = opts.dT * (1 + opts.dT / ab) + (1 + 2 * opts.dT / ab) * (d - opts.dT);
    } else bpf = d * (1 + d / ab);
    return n * bpf / (1 + 2 / ab);
  }

  /** Wandelt ein DVH (build-Ergebnis) dosisweise in EQD2 um. Volumenanteile bleiben erhalten. */
  function convert(dvh, n, ab, opts) {
    const t = D => toEqd2(D, n, ab, opts);
    return {
      cum: dvh.cum.map(p => ({ d: t(p.d), v: p.v })),
      bins: dvh.bins.map(b => ({ lo: t(b.lo), hi: t(b.hi), v: b.v, mid: t((b.lo + b.hi) / 2) })),
      total: dvh.total
    };
  }

  /* ---------- Kennwerte ---------- */

  function binDose(b) { return b.mid != null ? b.mid : (b.lo + b.hi) / 2; }

  function dmean(dvh) {
    if (!dvh.total) return NaN;
    return dvh.bins.reduce((a, b) => a + binDose(b) * b.v, 0) / dvh.total;
  }

  function dmax(dvh) {
    let m = 0;
    dvh.bins.forEach(b => { if (b.v > 0) m = Math.max(m, b.hi); });
    return m;
  }

  /** Volumen, das mindestens Dosis x erhält (gleiche Einheit wie das DVH-Volumen). */
  function vAt(dvh, x) {
    const c = dvh.cum;
    if (x <= c[0].d) return c[0].v;
    for (let i = 1; i < c.length; i++) {
      if (x <= c[i].d) {
        const f = (x - c[i - 1].d) / (c[i].d - c[i - 1].d || 1);
        return c[i - 1].v + f * (c[i].v - c[i - 1].v);
      }
    }
    return 0;
  }

  /** Dosis, die das „heißeste“ Volumen vol erhält (D_vol). */
  function dAt(dvh, vol) {
    const c = dvh.cum;
    if (vol <= 0) return dmax(dvh);
    if (vol >= c[0].v) return c[0].d;
    for (let i = c.length - 1; i > 0; i--) {
      if (c[i - 1].v >= vol && c[i].v < vol) {
        const f = (vol - c[i - 1].v) / (c[i].v - c[i - 1].v || 1);
        return c[i - 1].d + f * (c[i].d - c[i - 1].d);
      }
      if (c[i].v >= vol) return c[i].d;
    }
    return c[0].d;
  }

  /** Generalisierte äquivalente Uniformdosis (Niemierko), a = 1/n. */
  function geud(dvh, a) {
    if (!dvh.total) return NaN;
    if (Math.abs(a) < 1e-9) return NaN;
    let s = 0;
    dvh.bins.forEach(b => { s += (b.v / dvh.total) * Math.pow(Math.max(binDose(b), 1e-9), a); });
    return Math.pow(s, 1 / a);
  }

  /* ---------- TCP / NTCP ---------- */

  function erf(x) {
    // Abramowitz & Stegun 7.1.26 (|Fehler| < 1,5e-7)
    const s = x < 0 ? -1 : 1;
    x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }

  function normCdf(z) { return 0.5 * (1 + erf(z / Math.SQRT2)); }

  /** Lyman-Kutcher-Burman: NTCP = Φ((gEUD − TD50)/(m·TD50)). */
  function ntcpLKB(geudVal, td50, m) {
    return normCdf((geudVal - td50) / (m * td50));
  }

  /** Logistisches Poisson-Modell mit D50 und γ50 (dosisbezogen auf EQD2). */
  function tcpGamma(D, d50, g50) {
    const e = Math.E;
    return Math.exp(-Math.exp(e * g50 - (D / d50) * (e * g50 - Math.log(Math.log(2)))));
  }

  /**
   * Poisson-LQ-TCP mit interindividueller α-Streuung (Normalverteilung, Webb & Nahum):
   * TCP = ⟨exp(−N0·exp(−α·BED/(1)))⟩_α, BED bezogen auf das α/β des Tumors.
   */
  function tcpPoissonLQ(bed, alpha, sigma, log10N0) {
    const N0 = Math.pow(10, log10N0);
    const one = a => Math.exp(-N0 * Math.exp(-a * bed));
    if (!(sigma > 0)) return one(alpha);
    const steps = 400, lo = alpha - 5 * sigma, hi = alpha + 5 * sigma;
    let num = 0, den = 0;
    for (let i = 0; i <= steps; i++) {
      const a = lo + (hi - lo) * i / steps;
      const w = Math.exp(-0.5 * Math.pow((a - alpha) / sigma, 2)) * (i === 0 || i === steps ? 0.5 : 1);
      den += w;
      num += w * (a > 0 ? one(a) : 0);
    }
    return num / den;
  }

  return { parse, build, toEqd2, convert, dmean, dmax, vAt, dAt, geud, erf, normCdf, ntcpLKB, tcpGamma, tcpPoissonLQ };
});
