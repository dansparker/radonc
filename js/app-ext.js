/* Zusatzmodule: Brachytherapie, Re-Bestrahlung, DVH → EQD2, TCP/NTCP, Kalenderplanung, Toleranzen.
 * Nutzt window.RO (app.js), window.LQ, window.DVH, window.CAL und window.RADONC_DATA. */
(function () {
  'use strict';

  const RO = window.RO, LQ = window.LQ, DVH = window.DVH, CAL = window.CAL, DATA = window.RADONC_DATA;
  const { $, parse, val, req, fmt, fmtInput, signed, esc, metric, linePlot } = RO;
  const tx = window.I18N.tx;

  function onInput(panelId, fn) {
    const p = $(panelId);
    p.addEventListener('input', () => { fn(); RO.save(); });
    p.addEventListener('change', () => { fn(); RO.save(); });
  }

  /* ======================================================================
   * Brachytherapie
   * ==================================================================== */

  function brachySpec() {
    const mode = $('b-mode').value;
    const spec = { mode, apps: req('b-apps', { min: 1 }), appGapDays: req('b-gap', { min: 0 }) };
    if (mode === 'ldr') {
      spec.rate = req('b-rate', { min: 0, allowZero: false });
      spec.hours = req('b-hours', { min: 0, allowZero: false });
    } else if (mode === 'pdr') {
      spec.pulseDose = req('b-pdose', { min: 0, allowZero: false });
      spec.pulses = Math.round(req('b-pulses', { min: 1 }));
      spec.period = req('b-period', { min: 0, allowZero: false });
      spec.pulseMin = req('b-pmin', { min: 0, allowZero: false });
    } else {
      spec.d = req('b-hd', { min: 0, allowZero: false });
      spec.fxPerApp = +$('b-hfx').value;
      spec.interval = req('b-hint', { min: 0, allowZero: false });
    }
    const ok = Object.values(spec).every(v => typeof v === 'string' || isFinite(v));
    if (ok && mode === 'pdr' && spec.pulseMin / 60 >= spec.period) return null;
    return ok ? spec : null;
  }

  function brachyDesc(spec) {
    const apps = spec.apps > 1 ? ', ' + tx('{0} Appl. im Abstand {1} d', spec.apps, fmtInput(spec.appGapDays)) : '';
    const sc = spec.scale != null && spec.scale !== 1 ? ' · ' + fmtInput(spec.scale * 100) + ' %' : '';
    if (spec.mode === 'ldr') return 'LDR ' + fmtInput(spec.rate) + ' Gy/h × ' + fmtInput(spec.hours) + ' h' + apps + sc;
    if (spec.mode === 'pdr') return 'PDR ' + spec.pulses + ' × ' + fmtInput(spec.pulseDose) + ' Gy, ' + tx('alle {0} h', fmtInput(spec.period)) + ' (' + fmtInput(spec.pulseMin) + ' min)' + apps + sc;
    return 'HDR ' + fmtInput(spec.d) + ' Gy' + (spec.fxPerApp === 2 ? ' 2× (Δt ' + fmtInput(spec.interval) + ' h)' : '') + apps + sc;
  }

  const brachy = {
    name: 'brachy',
    setup() {
      onInput('panel-brachy', brachy.render);
      $('b-toSumT').addEventListener('click', () => brachy.toSum(false));
      $('b-toSumL').addEventListener('click', () => brachy.toSum(true));
    },
    toSum(oar) {
      const spec = brachySpec();
      if (!spec) { RO.toast(tx('Bitte zuerst gültige Werte eingeben')); return; }
      if (oar) spec.scale = req('b-oar', { min: 0 }) / 100;
      RO.addSeries({ type: 'brachy', label: 'Brachy ' + spec.mode.toUpperCase() + (oar ? ' (OAR)' : ''), spec, desc: brachyDesc(spec), rec: '' });
      RO.toast(tx('In Summation übernommen'));
    },
    render() {
      const mode = $('b-mode').value;
      document.querySelectorAll('#panel-brachy [data-mode]').forEach(b => { b.hidden = b.dataset.mode !== mode; });
      const spec = brachySpec();
      const abT = req('b-abT', { min: 0, allowZero: false }), thT = req('b-thT', { min: 0, allowZero: false });
      const abL = req('b-abL', { min: 0, allowZero: false }), thL = req('b-thL', { min: 0, allowZero: false });
      const oar = req('b-oar', { min: 0 });
      const out = $('b-out');
      if (!spec || ![abT, thT, abL, thL, oar].every(isFinite)) {
        out.innerHTML = '<p class="note">' + tx('Bitte gültige Werte eingeben') + (mode === 'pdr' ? ' (' + tx('Pulsdauer kürzer als Pulsintervall') + ')' : '') + '.</p>';
        $('b-plot').innerHTML = ''; return;
      }
      const T = LQ.evaluateBrachy(spec, abT, thT);
      const L = LQ.evaluateBrachy(Object.assign({}, spec, { scale: oar / 100 }), abL, thL);
      const nfx = spec.mode === 'hdr' ? spec.apps * spec.fxPerApp : 0;
      const hdrRef = spec.mode === 'hdr' ? tx('LQ ohne Reparaturkorrektur') + ': ' + fmt(nfx * spec.d * (1 + spec.d / abT)) : '';
      out.innerHTML = '<div class="results">' +
        metric(tx('EQD2 Ziel'), fmt(T.eqd2), 'Gy', { main: true, sub: 'α/β ' + fmtInput(abT) + ', T½ ' + fmtInput(thT) + ' h' }) +
        metric(tx('BED Ziel'), fmt(T.bed), 'Gy', { sub: hdrRef }) +
        metric(tx('Dosis Ziel'), fmt(T.D), 'Gy', { sub: brachyDesc(spec) }) +
        metric(tx('EQD2 Risikoorgan'), fmt(L.eqd2), 'Gy', { sub: 'D = ' + fmt(L.D) + ' Gy, α/β ' + fmtInput(abL) }) +
        metric(tx('BED Risikoorgan'), fmt(L.bed), 'Gy') +
        (spec.mode === 'hdr' ? '' : metric(tx('Mittlere Dosisleistung'), fmt(spec.mode === 'ldr' ? spec.rate : spec.pulseDose / spec.period, 2), 'Gy/h', { sub: tx('am Zielpunkt') })) +
        '</div>';

      // Dosisleistungskurve bei gleicher Gesamtdosis (kontinuierlich)
      const D = T.D, rates = [];
      for (let i = 0; i <= 80; i++) rates.push(0.02 * Math.pow(10, i / 80 * Math.log10(3 / 0.02)));
      const curve = (ab, th, scale) => rates.map(r => {
        const Dp = D * scale;
        const b = LQ.bedFromSegments([{ start: 0, duration: Dp / (r * scale), rate: r * scale }], ab, th).bed;
        return [r, b / (1 + 2 / ab)];
      });
      const cT = curve(abT, thT, 1), cL = curve(abL, thL, oar / 100);
      const acuteT = D * (1 + D / abT) / (1 + 2 / abT);
      const yMax = Math.max(...cT.map(p => p[1]), ...cL.map(p => p[1])) * 1.1;
      const markers = [];
      const avgRate = spec.mode === 'ldr' ? spec.rate : spec.mode === 'pdr' ? spec.pulseDose / spec.period : null;
      if (avgRate && spec.apps === 1) {
        markers.push({ x: avgRate, y: T.eqd2, color: 'var(--curve-1)' });
        markers.push({ x: avgRate, y: L.eqd2, color: 'var(--curve-2)' });
      }
      linePlot($('b-plot'), {
        W: 560, H: 280, xMin: 0, xMax: 3, yMin: 0, yMax: Math.min(yMax, acuteT * 1.2 + 10) || 10,
        xLabel: tx('Dosisleistung [Gy/h]'), yLabel: 'EQD2 [Gy]',
        series: [{ pts: cT, color: 'var(--curve-1)' }, { pts: cL, color: 'var(--curve-2)' }],
        markers
      });
      $('b-legend').innerHTML = '<span><i style="background:var(--curve-1)"></i>' + tx('Ziel') + ' (' + fmt(D) + ' Gy)</span><span><i style="background:var(--curve-2)"></i>' + tx('Risikoorgan') + ' (' + fmt(D * oar / 100) + ' Gy)</span>';
    }
  };

  /* ======================================================================
   * Re-Bestrahlung
   * ==================================================================== */

  function parseCurve(text) {
    const pts = String(text).split(';').map(s => s.split(':').map(parse)).filter(p => p.length === 2 && p.every(isFinite));
    return pts.length ? pts : null;
  }

  const reirr = {
    name: 'reirr',
    priors: [{ label: 'Serie 1', d: '2', n: '20', months: '12' }],
    setup() {
      $('r-model').innerHTML = DATA.recovery.map((r, i) => '<option value="' + i + '">' + esc(tx(r.name)) + '</option>').join('');
      onInput('panel-reirr', reirr.render);
      $('r-add').addEventListener('click', () => {
        reirr.priors.push({ label: tx('Serie') + ' ' + (reirr.priors.length + 1), d: '2', n: '10', months: '24' });
        reirr.renderTable(); reirr.render(); RO.save();
      });
      $('r-priors').addEventListener('input', e => {
        const i = e.target.dataset.pi;
        if (i == null) return;
        reirr.priors[+i][e.target.dataset.k] = e.target.value;
      });
      $('r-priors').addEventListener('click', e => {
        const b = e.target.closest('[data-pdel]');
        if (!b || reirr.priors.length <= 1) return;
        reirr.priors.splice(+b.dataset.pdel, 1);
        reirr.renderTable(); reirr.render(); RO.save();
      });
    },
    relabel() {
      const prev = $('r-model').value;
      $('r-model').innerHTML = DATA.recovery.map((r, i) => '<option value="' + i + '">' + esc(tx(r.name)) + '</option>').join('');
      $('r-model').value = prev;
      reirr.priors.forEach(p => { p.label = window.I18N.retranslate(p.label); });
      reirr.renderTable();
    },
    getState() { return reirr.priors; },
    setState(st) {
      if (Array.isArray(st) && st.length) reirr.priors = st;
      reirr.priors.forEach(p => { p.label = window.I18N.retranslate(p.label); });
    },
    renderTable() {
      $('r-priors').querySelector('tbody').innerHTML = reirr.priors.map((p, i) =>
        '<tr><td class="edit"><input type="text" data-pi="' + i + '" data-k="label" value="' + esc(p.label) + '" style="min-width:100px"></td>' +
        '<td class="edit"><input type="text" inputmode="decimal" data-pi="' + i + '" data-k="d" value="' + esc(p.d) + '" style="width:70px"></td>' +
        '<td class="edit"><input type="text" inputmode="decimal" data-pi="' + i + '" data-k="n" value="' + esc(p.n) + '" style="width:60px"></td>' +
        '<td class="edit"><input type="text" inputmode="decimal" data-pi="' + i + '" data-k="months" value="' + esc(p.months) + '" style="width:70px"></td>' +
        '<td data-pe="' + i + '"></td><td data-pr="' + i + '"></td>' +
        '<td>' + (reirr.priors.length > 1 ? '<button class="icon" data-pdel="' + i + '" title="' + tx('Entfernen') + '" aria-label="' + tx('Entfernen') + '">×</button>' : '') + '</td></tr>').join('');
    },
    render() {
      if (!$('r-priors').querySelector('tbody tr')) reirr.renderTable();
      const model = DATA.recovery[+$('r-model').value] || DATA.recovery[0];
      $('r-custom-wrap').hidden = model.points != null;
      document.querySelectorAll('#panel-reirr .r-unc-f').forEach(f => { f.hidden = !$('r-unc').checked; });
      const pts = model.points || parseCurve($('r-custom').value);
      $('r-custom').classList.toggle('invalid', !model.points && !pts);
      const ab = req('r-ab', { min: 0, allowZero: false }), limit = req('r-limit', { min: 0, allowZero: false });
      const d2 = req('r-d2', { min: 0, allowZero: false }), n2 = req('r-n2', { min: 0, allowZero: false });
      const rows = $('r-priors').querySelectorAll('tbody tr');
      const priors = reirr.priors.map((p, i) => {
        const d = parse(p.d), n = parse(p.n), mo = parse(p.months);
        const row = rows[i];
        if (row) {
          row.querySelector('[data-k="d"]').classList.toggle('invalid', !(d > 0));
          row.querySelector('[data-k="n"]').classList.toggle('invalid', !(n > 0));
          row.querySelector('[data-k="months"]').classList.toggle('invalid', !(mo >= 0));
        }
        return d > 0 && n > 0 && mo >= 0 ? { label: p.label, d, n, months: mo } : null;
      });
      const out = $('r-out');
      if (!pts || priors.some(p => !p) || ![ab, limit, d2, n2].every(isFinite)) {
        out.innerHTML = '<p class="note">' + tx('Bitte gültige Werte eingeben.') + '</p>'; return;
      }
      const recOf = mo => Math.min(1, Math.max(0, LQ.recoveryFromCurve(mo, pts)));
      const calc = (abv, recShift) => LQ.reirradiation({
        priors: priors.map(p => ({ d: p.d, n: p.n, recovery: Math.min(1, Math.max(0, recOf(p.months) + recShift)) })),
        ab: abv, limitEqd2: limit, next: { d: d2, n: n2 }
      });
      const r = calc(ab, 0);
      r.courses.forEach((c, i) => {
        const row = rows[i];
        if (!row) return;
        row.querySelector('[data-pe]').textContent = fmt(c.eqd2);
        row.querySelector('[data-pr]').textContent = fmt(c.recovery * 100, 0) + ' %';
      });
      const use = r.cumEffEqd2 / limit * 100;
      const cls = use > 100 ? 'bad' : use > 90 ? 'warn' : 'good';
      let unc = '';
      if ($('r-unc').checked) {
        const pa = req('r-unc-ab', { min: 0 }) / 100, pr = req('r-unc-rec', { min: 0 }) / 100;
        if (isFinite(pa) && isFinite(pr)) {
          const rg = LQ.rangeEval(q => calc(q.ab, q.rec).cumEffEqd2, { ab, rec: 0 }, { ab: [ab * (1 - Math.min(pa, 0.95)), ab * (1 + pa)], rec: [-pr, pr] });
          unc = metric(tx('Bereich kumulativ'), fmt(rg.min) + '–' + fmt(rg.max), 'Gy EQD2',
            { sub: fmt(rg.min / limit * 100, 0) + '–' + fmt(rg.max / limit * 100, 0) + ' % ' + tx('der Toleranz') });
        }
      }
      const maxN = Math.max(0, Math.floor(r.maxN + 1e-9));
      out.innerHTML = '<div class="results">' +
        metric(tx('Kumulativ (effektiv)'), fmt(r.cumEffEqd2), 'Gy EQD2', { main: true, sub: '<span class="tag ' + cls + '">' + fmt(use, 0) + ' % ' + tx('der Toleranz') + '</span>' }) +
        unc +
        metric(tx('Kumulativ (nominal)'), fmt(r.cumEqd2), 'Gy EQD2', { sub: tx('ohne Erholung') + ' · BED ' + fmt(r.cumBed) }) +
        metric(tx('Vorbestrahlungen'), fmt(r.priorEqd2), 'Gy EQD2', { sub: tx('nach Erholung') + ': ' + fmt(r.effPriorEqd2) }) +
        metric(tx('Re-Bestrahlung'), fmt(r.nextEqd2), 'Gy EQD2', { sub: fmtInput(n2) + ' × ' + fmtInput(d2) + ' Gy' }) +
        metric(tx('Restbudget'), fmt(Math.max(0, r.budget)), 'Gy EQD2', { sub: tx('vor der Re-Bestrahlung') }) +
        '</div>' +
        '<div class="callout info">' + tx('Maximal zulässig innerhalb der Toleranz: <strong>{0} Fx</strong> à {1} Gy ({2} Gy) oder bei {3} Fx höchstens <strong>{4} Gy</strong> pro Fraktion am Risikoorgan.',
          maxN, fmtInput(d2), fmt(maxN * d2), fmtInput(n2), fmt(Math.max(0, r.maxD))) + '</div>';

      // Nieder-Kriterien (α/β = 2), Serien chronologisch
      const chron = priors.slice().sort((a, b) => b.months - a.months);
      const beds = chron.map(p => p.n * p.d * (1 + p.d / 2)).concat([n2 * d2 * (1 + d2 / 2)]);
      const gaps = chron.map((p, i) => i < chron.length - 1 ? p.months - chron[i + 1].months : p.months);
      const nc = LQ.niederCheckMulti(beds, gaps);
      const row = (ok, txt) => '<li><span class="tag ' + (ok ? 'good' : 'bad') + '">' + (ok ? '✓' : '✗') + '</span> ' + txt + '</li>';
      $('r-nieder').innerHTML = '<ul style="list-style:none;padding:0;margin:0;font-size:14px;display:grid;gap:6px">' +
        row(nc.cumulative, tx('Kumulative BED {0} Gy₂ ≤ 135,5 Gy₂', fmt(beds.reduce((a, b) => a + b, 0), 1))) +
        row(nc.course, tx('Größte Einzelserie {0} Gy₂ ≤ 98 Gy₂', fmt(Math.max(...beds), 1))) +
        row(nc.interval, tx('Kürzestes Intervall {0} Monate ≥ 6 Monate', fmtInput(Math.min(...gaps)))) + '</ul>';

      // Erholungskurve mit allen Vorbestrahlungen
      const maxMo = Math.max(...priors.map(p => p.months));
      const xMax = Math.max(36, Math.ceil(maxMo / 6) * 6 + 6);
      const curve = [];
      for (let i = 0; i <= 200; i++) { const m = xMax * i / 200; curve.push([m, LQ.recoveryFromCurve(m, pts) * 100]); }
      linePlot($('r-plot'), {
        W: 560, H: 200, xMin: 0, xMax, yMin: 0, yMax: 100, yStep: 25, xStep: niceStepMonths(xMax),
        xLabel: tx('Intervall [Monate]'), yLabel: tx('Erholung [%]'),
        series: [{ pts: curve, color: 'var(--curve-1)' }],
        markers: priors.map(p => ({ x: Math.min(p.months, xMax), y: recOf(p.months) * 100, label: esc(p.label || '') }))
      });
    }
  };

  function niceStepMonths(x) { return x <= 48 ? 6 : x <= 96 ? 12 : 24; }

  /* ======================================================================
   * DVH → EQD2
   * ==================================================================== */

  let dvhStructs = [];
  window.RO_DVH = null;

  function sampleDvh() {
    // synthetisches kumulatives Rektum-DVH (cGy, cm³), 35 Fx
    let s = 'Patient: Beispiel\nStructure: Rektum (Beispiel)\nVolume [cm³]: 80.0\n\nDose [cGy]\tRatio of Total Structure Volume [%]\n';
    for (let D = 0; D <= 7800; D += 100) {
      const v = 100 / (1 + Math.exp((D - 4200) / 900)) / (1 / (1 + Math.exp(-4200 / 900)));
      s += D + '\t' + Math.max(0, Math.min(100, D >= 7700 ? 0 : v)).toFixed(3) + '\n';
    }
    s += '\nStructure: Blase (Beispiel)\nVolume [cm³]: 250.0\n\nDose [cGy]\tRatio of Total Structure Volume [%]\n';
    for (let D = 0; D <= 7800; D += 100) {
      const v = 100 / (1 + Math.exp((D - 3000) / 1200)) / (1 / (1 + Math.exp(-3000 / 1200)));
      s += D + '\t' + Math.max(0, Math.min(100, D >= 7700 ? 0 : v)).toFixed(3) + '\n';
    }
    return s;
  }

  const dvh = {
    name: 'dvh',
    setup() {
      $('v-file').addEventListener('change', e => {
        const f = e.target.files[0];
        if (!f) return;
        const rd = new FileReader();
        rd.onload = () => { $('v-text').value = rd.result; dvh.reparse(); dvh.render(); RO.save(); };
        rd.readAsText(f);
      });
      $('v-sample').addEventListener('click', () => { $('v-text').value = sampleDvh(); $('v-n').value = '35'; dvh.reparse(); dvh.render(); RO.save(); });
      let t;
      $('v-text').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { dvh.reparse(); dvh.render(); RO.save(); }, 250); });
      $('v-struct').addEventListener('change', () => { dvh.fillColumns(); dvh.render(); });
      onInput('panel-dvh', dvh.render);
    },
    getState(forShare) { const t = $('v-text').value; return forShare || t.length > 200000 ? '' : t; },
    setState(t) { $('v-text').value = t || ''; },
    reparse() {
      dvhStructs = DVH.parse($('v-text').value);
      const prev = $('v-struct').value;
      $('v-struct').innerHTML = dvhStructs.map((s, i) => '<option value="' + i + '">' + esc(s.name) + '</option>').join('');
      if (prev && +prev < dvhStructs.length) $('v-struct').value = prev;
      dvh.fillColumns(true);
    },
    fillColumns(keep) {
      const s = dvhStructs[+$('v-struct').value];
      if (!s) { $('v-dcol').innerHTML = ''; $('v-vcol').innerHTML = ''; return; }
      const k = Math.max(...s.rows.map(r => r.length));
      const opts = Array.from({ length: k }, (_, i) => '<option value="' + i + '">' + tx('Spalte') + ' ' + (i + 1) + '</option>').join('');
      const pd = $('v-dcol').value, pv = $('v-vcol').value;
      $('v-dcol').innerHTML = opts; $('v-vcol').innerHTML = opts;
      $('v-dcol').value = keep && pd !== '' && +pd < k ? pd : '0';
      $('v-vcol').value = keep && pv !== '' && +pv < k ? pv : String(k - 1);
    },
    render() {
      const tbl = $('v-table'), msg = $('v-msg');
      window.RO_DVH = null;
      if (!dvh.parsedOnce) { dvh.parsedOnce = true; dvh.reparse(); }
      const s = dvhStructs[+$('v-struct').value];
      if (!s) {
        tbl.innerHTML = '<tbody><tr><td class="txt">' + tx('Noch kein DVH geladen – Datei wählen, einfügen oder „Beispiel laden“.') + '</td></tr></tbody>';
        $('v-plot').innerHTML = ''; $('v-legend').innerHTML = ''; msg.innerHTML = '';
        document.dispatchEvent(new Event('dvh-updated'));
        return;
      }
      const n = req('v-n', { min: 0, allowZero: false }), ab = req('v-ab', { min: 0, allowZero: false });
      const vx = req('v-vx', { min: 0 }), gn = req('v-gn', { min: 0, allowZero: false });
      const lql = $('v-lql').checked, dT = lql ? req('v-dT', { min: 0, allowZero: false }) : NaN;
      if (![n, ab, vx, gn].every(isFinite) || (lql && !isFinite(dT))) { tbl.innerHTML = '<tbody><tr><td class="txt">' + tx('Bitte gültige Werte eingeben.') + '</td></tr></tbody>'; return; }

      const dc = +$('v-dcol').value, vc = +$('v-vcol').value;
      let cGy = $('v-dunit').value === 'cGy' ? true : $('v-dunit').value === 'Gy' ? false : s.cGy;
      if (cGy == null) cGy = Math.max(...s.rows.map(r => r[dc])) > 250;
      let pct = $('v-vunit').value === 'pct' ? true : $('v-vunit').value === 'cc' ? false : s.volumePercent;
      if (pct == null) pct = Math.abs(Math.max(...s.rows.map(r => r[vc])) - 100) < 0.5;
      let totVol = val('v-tvol');
      if (!isFinite(totVol)) totVol = s.totalVolume;
      $('v-tvol').placeholder = s.totalVolume ? tx('aus Datei') + ': ' + fmtInput(s.totalVolume) : tx('bei %');

      let phys;
      try { phys = DVH.build(s.rows, { doseCol: dc, volCol: vc, cGy, type: $('v-type').value }); } catch (e) { phys = null; }
      if (!phys || !phys.total) { tbl.innerHTML = '<tbody><tr><td class="txt">' + tx('DVH konnte nicht ausgewertet werden – Spalten/Typ prüfen.') + '</td></tr></tbody>'; return; }

      // Volumen in cm³ umrechnen, wenn möglich
      let unitCc = !pct;
      if (pct && totVol > 0) {
        const f = totVol / 100;
        phys.cum.forEach(p => { p.v *= f; }); phys.bins.forEach(b => { b.v *= f; }); phys.total *= f;
        unitCc = true;
      }
      const opts = { lql, dT };
      const eq = DVH.convert(phys, n, ab, opts);
      const tot = phys.total;
      const rel = v => v / tot * 100;
      const volCc = x => unitCc ? x : NaN;
      const rows = [
        ['D<sub>max</sub>', DVH.dmax(phys), DVH.dmax(eq), 'Gy'],
        ['D<sub>mean</sub>', DVH.dmean(phys), DVH.dmean(eq), 'Gy'],
        ['D<sub>0,03cc</sub>', unitCc ? DVH.dAt(phys, 0.03) : NaN, unitCc ? DVH.dAt(eq, 0.03) : NaN, 'Gy'],
        ['D<sub>1cc</sub>', unitCc ? DVH.dAt(phys, 1) : NaN, unitCc ? DVH.dAt(eq, 1) : NaN, 'Gy'],
        ['D<sub>2cc</sub>', unitCc ? DVH.dAt(phys, 2) : NaN, unitCc ? DVH.dAt(eq, 2) : NaN, 'Gy'],
        ['D<sub>2%</sub>', DVH.dAt(phys, tot * 0.02), DVH.dAt(eq, tot * 0.02), 'Gy'],
        ['D<sub>50%</sub>', DVH.dAt(phys, tot * 0.5), DVH.dAt(eq, tot * 0.5), 'Gy'],
        ['D<sub>98%</sub>', DVH.dAt(phys, tot * 0.98), DVH.dAt(eq, tot * 0.98), 'Gy'],
        ['V<sub>' + fmtInput(vx) + ' Gy</sub> [%]', rel(DVH.vAt(phys, vx)), rel(DVH.vAt(eq, vx)), '%'],
        ['V<sub>' + fmtInput(vx) + ' Gy</sub> [cm³]', volCc(DVH.vAt(phys, vx)), volCc(DVH.vAt(eq, vx)), 'cm³'],
        ['gEUD (n = ' + fmtInput(gn) + ')', DVH.geud(phys, 1 / gn), DVH.geud(eq, 1 / gn), 'Gy']
      ];
      tbl.innerHTML = '<thead><tr><th>' + tx('Kennwert') + '</th><th>' + tx('physikalisch') + '</th><th>EQD2 (α/β ' + fmtInput(ab) + ')</th></tr></thead><tbody>' +
        rows.map(r => '<tr><td class="txt">' + r[0] + '</td><td>' + fmt(r[1]) + '</td><td>' + fmt(r[2]) + '</td></tr>').join('') + '</tbody>';
      msg.innerHTML = '<p class="note">' + tx('Gesamtvolumen') + ': ' + (unitCc ? fmt(tot, 1) + ' cm³' : tx('100 % (absolutes Volumen unbekannt – Gesamtvolumen angeben für cm³-Werte)')) +
        ' · ' + tx('Dosis in {0} gelesen', cGy ? 'cGy' : 'Gy') + ' · ' + n + ' Fx (' + tx('d = D/n je Dosisbin') + ').</p>';

      // Plot (relatives Volumen)
      const toPts = c => c.map(p => [p.d, rel(p.v)]);
      const xMax = Math.ceil(Math.max(DVH.dmax(phys), DVH.dmax(eq)) / 10) * 10 || 10;
      linePlot($('v-plot'), {
        xMin: 0, xMax, yMin: 0, yMax: 100, yStep: 20,
        xLabel: tx('Dosis [Gy]'), yLabel: tx('Volumen [%]'),
        series: [{ pts: toPts(phys.cum), color: 'var(--muted)', dash: '5 4' }, { pts: toPts(eq.cum), color: 'var(--curve-1)' }]
      });
      $('v-legend').innerHTML = '<span><i style="background:var(--muted)"></i>' + tx('physikalisch') + '</span><span><i style="background:var(--curve-1)"></i>EQD2 (α/β ' + fmtInput(ab) + ')</span>';

      window.RO_DVH = { name: s.name, eq, ab, n };
      document.dispatchEvent(new Event('dvh-updated'));
    }
  };

  /* ======================================================================
   * TCP / NTCP
   * ==================================================================== */

  const tcp = {
    name: 'tcp',
    setup() {
      tcp.relabel();
      $('t-npreset').value = '2';
      $('t-npreset').addEventListener('change', () => {
        const p = DATA.ntcp[+$('t-npreset').value];
        if ($('t-npreset').value !== '' && p) { $('t-td50').value = fmtInput(p.td50); $('t-m').value = fmtInput(p.m); $('t-nn').value = fmtInput(p.n); }
      });
      ['t-td50', 't-m', 't-nn'].forEach(id => $(id).addEventListener('input', e => { if (e.isTrusted) $('t-npreset').value = ''; }));
      onInput('panel-tcp', tcp.render);
      document.addEventListener('dvh-updated', () => { if ($('t-src').value === 'dvh') tcp.render(); });
    },
    relabel() {
      const prev = $('t-npreset').value;
      $('t-npreset').innerHTML = '<option value="">' + tx('– Benutzerdefiniert –') + '</option>' +
        DATA.ntcp.map((p, i) => '<option value="' + i + '">' + esc(tx(p.name)) + '</option>').join('');
      $('t-npreset').value = prev;
    },
    render() {
      const model = $('t-model').value;
      document.querySelectorAll('#panel-tcp [data-tmodel]').forEach(b => { b.hidden = b.dataset.tmodel !== model; });
      $('t-time-box').hidden = !$('t-time').checked;
      const d = req('t-d', { min: 0, allowZero: false }), n = req('t-n', { min: 0, allowZero: false }), ab = req('t-ab', { min: 0, allowZero: false });
      const timeOn = $('t-time').checked;
      const time = { enabled: timeOn, T: LQ.overallTime(Math.ceil(n), 5, 1), Tk: req('t-tk', { min: 0 }), dprolif: req('t-dp', { min: 0 }) };
      const td50 = req('t-td50', { min: 0, allowZero: false }), m = req('t-m', { min: 0, allowZero: false }), nn = req('t-nn', { min: 0, allowZero: false });
      const out = $('t-out'), msg = $('t-msg');
      const notes = [];
      let tcpVal = NaN, tcpCurve = [], eqd2 = NaN;

      if ([d, n, ab].every(isFinite) && (!timeOn || (isFinite(time.Tk) && isFinite(time.dprolif)))) {
        const r = LQ.evaluate({ d, n, ab, time });
        eqd2 = r.eqd2;
        const lossBed = r.loss;
        if (model === 'lq') {
          const a = req('t-alpha', { min: 0, allowZero: false }), sg = req('t-sigma', { min: 0 }), n0 = req('t-n0', { min: 0 });
          if ([a, sg, n0].every(isFinite)) {
            tcpVal = DVH.tcpPoissonLQ(r.bed, a, sg, n0);
            for (let x = 0; x <= 120; x += 1) tcpCurve.push([x, DVH.tcpPoissonLQ(x * (1 + 2 / ab) - lossBed, a, sg, n0) * 100]);
          }
        } else {
          const d50 = req('t-d50', { min: 0, allowZero: false }), g50 = req('t-g50', { min: 0, allowZero: false });
          if ([d50, g50].every(isFinite)) {
            tcpVal = DVH.tcpGamma(r.eqd2, d50, g50);
            for (let x = 0; x <= 120; x += 1) tcpCurve.push([x, DVH.tcpGamma(x, d50, g50) * 100]);
          }
        }
      }

      let geudVal = NaN;
      const src = $('t-src').value;
      $('t-geud').disabled = src === 'dvh';
      if (src === 'dvh') {
        const D = window.RO_DVH;
        if (D && isFinite(nn)) {
          geudVal = DVH.geud(D.eq, 1 / nn);
          $('t-geud').value = fmtInput(Math.round(geudVal * 100) / 100);
          notes.push(tx('gEUD aus DVH „{0}“ (EQD2 mit α/β {1}, {2} Fx), n = {3}.', esc(D.name), fmtInput(D.ab), D.n, fmtInput(nn)));
        } else notes.push(tx('Im Tab „DVH → EQD2“ ist noch kein DVH geladen.'));
      } else geudVal = req('t-geud', { min: 0 });

      let ntcpVal = NaN, ntcpCurve = [];
      if ([td50, m, geudVal].every(isFinite)) {
        ntcpVal = DVH.ntcpLKB(geudVal, td50, m);
        for (let x = 0; x <= 120; x += 1) ntcpCurve.push([x, DVH.ntcpLKB(x, td50, m) * 100]);
      }

      out.innerHTML =
        metric('TCP', isFinite(tcpVal) ? fmt(tcpVal * 100, 1) : '–', '%', { main: true, sub: tx('Tumor-EQD2') + ' ' + fmt(eqd2) + ' Gy' + (timeOn ? ' (' + tx('zeitkorr.') + ')' : '') }) +
        metric('NTCP', isFinite(ntcpVal) ? fmt(ntcpVal * 100, 1) : '–', '%', { sub: 'gEUD ' + fmt(geudVal) + ' Gy, TD50 ' + fmtInput(td50) }) +
        metric(tx('P+ (unabhängig)'), isFinite(tcpVal) && isFinite(ntcpVal) ? fmt(tcpVal * (1 - ntcpVal) * 100, 1) : '–', '%', { sub: 'TCP · (1 − NTCP)' });
      msg.innerHTML = notes.map(t => '<p class="note">' + t + '</p>').join('');

      linePlot($('t-plot'), {
        xMin: 0, xMax: 120, yMin: 0, yMax: 100, yStep: 20, xStep: 20,
        xLabel: tx('Dosis EQD2 [Gy]'), yLabel: tx('Wahrscheinlichkeit [%]'),
        series: [{ pts: tcpCurve, color: 'var(--curve-1)' }, { pts: ntcpCurve, color: 'var(--curve-2)' }],
        markers: [
          isFinite(tcpVal) ? { x: eqd2, y: tcpVal * 100, color: 'var(--curve-1)' } : null,
          isFinite(ntcpVal) ? { x: geudVal, y: ntcpVal * 100, color: 'var(--curve-2)' } : null
        ].filter(Boolean)
      });
      $('t-legend').innerHTML = '<span><i style="background:var(--curve-1)"></i>TCP</span><span><i style="background:var(--curve-2)"></i>NTCP (LKB)</span>';
    }
  };

  /* ======================================================================
   * Pausen – Kalenderplanung
   * ==================================================================== */

  const WD_DE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const WD = new Proxy(WD_DE, { get: (a, k) => (typeof a[k] === 'string' ? tx(a[k]) : a[k]) });
  const fmtDate = n => window.I18N.lang === 'en' ? new Date(n * CAL.DAY).toLocaleDateString('en-GB', { timeZone: 'UTC' }) : CAL.fmtDe(n);
  let missed = new Set(); // Tagesnummern
  let lastPlan = null;

  function nextMonday() {
    const now = new Date();
    let n = CAL.dayNum(now.getFullYear(), now.getMonth() + 1, now.getDate());
    while (CAL.weekday(n) !== 0) n++;
    return n;
  }

  const cal = {
    name: 'cal',
    setup() {
      $('k-weekdays').innerHTML = WD_DE.map((w, i) =>
        '<label class="check"><input type="checkbox" id="k-wd' + i + '"' + (i < 5 ? ' checked' : '') + '> ' + w + '</label>').join('');
      $('k-start').value = CAL.toIso(nextMonday());
      onInput('panel-gap', cal.render);
      $('k-cal').addEventListener('click', e => {
        const c = e.target.closest('[data-day]');
        if (!c) return;
        const dn = +c.dataset.day;
        if (missed.has(dn)) missed.delete(dn); else missed.add(dn);
        cal.render(); RO.save();
      });
      $('k-clear').addEventListener('click', () => { missed.clear(); cal.render(); RO.save(); });
      $('k-print').addEventListener('click', () => window.print());
      $('k-csv').addEventListener('click', cal.csv);
    },
    getState() { return Array.from(missed).map(CAL.toIso); },
    setState(arr) { missed = new Set((arr || []).map(CAL.fromIso).filter(isFinite)); },
    bio(p, T, pairs) {
      const thT = LQ.repairTheta(p.dt, p.thT), thL = LQ.repairTheta(p.dt, p.thL);
      const K = LQ.kFromDprolif(p.dp, p.abT);
      const bedT = p.n * p.d * (1 + p.d / p.abT) + LQ.incompleteRepairExcess(p.d, pairs, p.abT, thT) - K * Math.max(0, T - p.Tk);
      const bedL = p.n * p.d * (1 + p.d / p.abL) + LQ.incompleteRepairExcess(p.d, pairs, p.abL, thL);
      return { T, pairs, eqd2T: bedT / (1 + 2 / p.abT), eqd2L: bedL / (1 + 2 / p.abL), bedT, bedL };
    },
    render() {
      const out = $('k-out'), calEl = $('k-cal');
      const p = {
        d: val('g-d'), n: Math.round(val('g-n')), abT: val('g-abT'), abL: val('g-abL'), Tk: val('g-tk'), dp: val('g-dp'),
        dt: val('g-dt'), thT: val('g-thT'), thL: val('g-thL')
      };
      const start = CAL.fromIso($('k-start').value);
      const weekdays = new Set(WD_DE.map((_, i) => i).filter(i => $('k-wd' + i).checked));
      if (!Object.values(p).every(v => isFinite(v)) || !(p.n > 0) || !isFinite(start) || !weekdays.size) {
        out.innerHTML = '<p class="note">' + tx('Bitte gültiges Schema (oben), Startdatum und mindestens einen Behandlungstag angeben.') + '</p>';
        calEl.innerHTML = ''; return;
      }
      const extra = $('k-extra').value.split(/[;\s]+/).filter(Boolean).map(CAL.parseDate);
      $('k-extra').classList.toggle('invalid', extra.some(x => !isFinite(x)));
      const hol = CAL.holidayMap(start - 7, start + Math.ceil(p.n / Math.max(1, weekdays.size)) * 7 + 120, $('k-country').value, extra.filter(isFinite));
      const planDays = CAL.plan(start, p.n, weekdays, hol);
      const planSet = new Set(planDays);
      missed.forEach(dn => { if (!planSet.has(dn)) missed.delete(dn); });
      const base = { planDays, missed, weekdays, hol };
      const comp = CAL.compensate(Object.assign({}, base, {
        allowSat: $('k-sat').checked, allowSun: $('k-sun').checked, allowHoliday: $('k-hol').checked, allowBid: $('k-bid').checked
      }));
      const none = CAL.appendOnly(base);
      const T0 = planDays[planDays.length - 1] - planDays[0];
      const P = cal.bio(p, T0, 0), N = cal.bio(p, none.T, 0), C = cal.bio(p, comp.T, comp.pairs);
      lastPlan = { comp, p };

      // Kalender
      const evMap = new Map(comp.events.map(e => [e.day, e]));
      const first = planDays[0], last = Math.max(comp.lastDay, planDays[planDays.length - 1]);
      let html = '';
      let { y, m } = CAL.ymd(first);
      const end = CAL.ymd(last);
      let guard = 0;
      while ((y < end.y || (y === end.y && m <= end.m)) && guard++ < 24) {
        const d1 = CAL.dayNum(y, m, 1);
        const dim = CAL.dayNum(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - d1;
        html += '<div class="cal-month"><div class="cal-title">' + new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(window.I18N.locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }) + '</div><div class="cal-grid">' +
          WD_DE.map(w => '<div class="cal-h">' + tx(w) + '</div>').join('');
        for (let i = 0; i < CAL.weekday(d1); i++) html += '<div></div>';
        for (let k = 0; k < dim; k++) {
          const dn = d1 + k;
          const ev = evMap.get(dn);
          const cls = ['cal-d'];
          let badge = '';
          if (hol.has(dn)) cls.push('hol');
          if (CAL.weekday(dn) >= 5) cls.push('we');
          if (ev) {
            if (ev.kinds.includes('missed')) { cls.push('missed'); badge = '✕'; }
            else if (ev.kinds.includes('bid')) { cls.push('bid'); badge = '2×'; }
            else if (ev.kinds.includes('weekend') || ev.kinds.includes('holiday')) { cls.push('weekend'); badge = '+1'; }
            else if (ev.kinds.includes('append')) { cls.push('append'); badge = '+'; }
            else cls.push('plan');
          }
          const clickable = planSet.has(dn);
          const title = (hol.get(dn) ? tx(hol.get(dn)) + ' · ' : '') + fmtDate(dn) + (clickable ? ' – ' + tx('klicken: ausgefallen ein/aus') : '');
          html += '<div class="' + cls.join(' ') + (clickable ? ' click' : '') + '"' + (clickable ? ' data-day="' + dn + '" role="button" tabindex="0"' : '') +
            ' title="' + esc(title) + '"><span>' + (k + 1) + '</span>' + (badge ? '<b>' + badge + '</b>' : '') + '</div>';
        }
        html += '</div></div>';
        m++; if (m > 12) { m = 1; y++; }
      }
      calEl.innerHTML = html;

      // Ergebnis
      const row = (name, o, endDay, extra) => '<tr><td class="txt">' + name + '</td><td>' + fmtDate(endDay) + '</td><td>' + o.T + ' d</td>' +
        '<td>' + fmt(o.eqd2T) + ' <span class="' + (o.eqd2T < P.eqd2T - 0.05 ? 'pos' : '') + '">(' + signed(o.eqd2T - P.eqd2T) + ')</span></td>' +
        '<td>' + fmt(o.eqd2L) + ' <span class="' + (o.eqd2L > P.eqd2L + 0.05 ? 'pos' : '') + '">(' + signed(o.eqd2L - P.eqd2L) + ')</span></td><td class="txt">' + (extra || '') + '</td></tr>';
      const label = $('k-label').value.trim();
      let h = '<div class="print-only" style="margin-bottom:8px"><strong>' + tx('Protokoll Pausenkompensation') + '</strong>' + (label ? ' – ' + esc(label) : '') +
        ' · ' + tx('erstellt') + ' ' + new Date().toLocaleDateString(window.I18N.locale) + ' · ' + p.n + ' × ' + fmtInput(p.d) + ' Gy, α/β ' + fmtInput(p.abT) + '/' + fmtInput(p.abL) +
        ', T<sub>k</sub> ' + fmtInput(p.Tk) + ' d, D<sub>prolif</sub> ' + fmtInput(p.dp) + ' Gy/d</div>';
      h += '<div class="table-scroll"><table class="data"><thead><tr><th>' + tx('Variante') + '</th><th>' + tx('Ende') + '</th><th>T</th><th>' + tx('EQD2 Tumor') + '</th><th>' + tx('EQD2 spät') + '</th><th>' + tx('Details') + '</th></tr></thead><tbody>' +
        row(tx('Plan'), P, planDays[planDays.length - 1], '') +
        (missed.size ? row(tx('Ohne Kompensation'), N, none.lastDay, tx('{0} Fx angehängt', missed.size)) : '') +
        (missed.size ? row(tx('Mit Kompensation'), C, comp.lastDay,
          [comp.compensated - comp.pairs ? tx('{0}× Wochenende/Feiertag', comp.compensated - comp.pairs) : '', comp.pairs ? tx('{0}× 2 tgl.', comp.pairs) : '', comp.appended ? tx('{0} angehängt', comp.appended) : ''].filter(Boolean).join(', ')) : '') +
        '</tbody></table></div>';
      if (!missed.size) h += '<p class="note">' + tx('Noch keine Ausfälle markiert.') + '</p>';
      if (missed.size && C.eqd2T < P.eqd2T - 0.05) {
        // Restdefizit: Einzeldosis der Fraktionen ab dem ersten Ausfall erhöhen
        const firstMiss = Math.min(...missed);
        const r = comp.events.filter(e => e.day > firstMiss).reduce((a, e) => a + e.count, 0);
        const K = LQ.kFromDprolif(p.dp, p.abT);
        const target = P.bedT + K * Math.max(0, comp.T - p.Tk) - (p.n - r) * p.d * (1 + p.d / p.abT) -
          LQ.incompleteRepairExcess(p.d, comp.pairs, p.abT, LQ.repairTheta(p.dt, p.thT));
        const dNew = r > 0 ? LQ.dForBed(target, r, p.abT) : NaN;
        if (isFinite(dNew)) {
          const lateNew = ((p.n - r) * p.d * (1 + p.d / p.abL) + r * dNew * (1 + dNew / p.abL) +
            LQ.incompleteRepairExcess((p.d + dNew) / 2, comp.pairs, p.abL, LQ.repairTheta(p.dt, p.thL))) / (1 + 2 / p.abL);
          h += '<div class="callout">' + tx('Restdefizit Tumor {0} Gy EQD2 (Ende {1} d später). Ausgleich möglich mit <strong>{2} Gy</strong> statt {3} Gy für die {4} Fx nach dem ersten Ausfall – spät-EQD2 dann ≈ {5} Gy ({6}).',
            fmt(P.eqd2T - C.eqd2T), comp.T - T0, fmt(dNew), fmtInput(p.d), r, fmt(lateNew), signed(lateNew - P.eqd2L)) + '</div>';
        }
      }
      if (comp.pairs && p.dt < 6) h += '<div class="callout">' + tx('Intervall bei 2× täglich unter 6 h – nicht empfohlen.') + '</div>';

      // Terminliste
      let nr = 0;
      const lines = comp.events.filter(e => e.count > 0 || e.kinds.includes('missed')).map(e => {
        const k = e.kinds;
        const note = tx(k.includes('missed') ? 'ausgefallen' : k.includes('bid') ? '2× täglich (Kompensation)' : k.includes('weekend') ? 'Kompensation Wochenende' :
          k.includes('holiday') ? 'Kompensation Feiertag' : k.includes('append') ? 'angehängt' : '');
        const isMissed = k.includes('missed');
        const nums = [];
        for (let i = 0; i < e.count; i++) nums.push(++nr);
        return { day: e.day, nums, note, isMissed };
      });
      cal.lines = lines;
      h += '<h3>' + tx('Termine') + '</h3><div class="table-scroll" style="max-height:340px;overflow-y:auto"><table class="data"><thead><tr><th>Fx</th><th>' + tx('Datum') + '</th><th>' + tx('Tag') + '</th><th>' + tx('Bemerkung') + '</th></tr></thead><tbody>' +
        lines.map(l => '<tr' + (l.isMissed ? ' style="opacity:.6"' : '') + '><td>' + (l.nums.join(', ') || '–') + '</td><td>' + fmtDate(l.day) + '</td><td class="txt" style="text-align:right">' + WD[CAL.weekday(l.day)] + '</td><td class="txt">' + l.note + '</td></tr>').join('') +
        '</tbody></table></div>';
      out.innerHTML = h;
    },
    csv() {
      if (!cal.lines) return;
      const rows = [tx('Fraktion;Datum;Wochentag;Bemerkung')].concat(cal.lines.map(l => [l.nums.join('+'), fmtDate(l.day), WD[CAL.weekday(l.day)], l.note].join(';')));
      if (window.RoApp) { window.RoApp.saveFile(tx('bestrahlungstermine') + '.csv', 'text/csv', '\ufeff' + rows.join('\r\n')); return; }
      const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = tx('bestrahlungstermine') + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  };

  /* ======================================================================
   * Toleranzen
   * ==================================================================== */

  const tol = {
    name: 'tol',
    setup() { onInput('panel-tol', tol.render); },
    render() {
      const reg = $('o-regime').value;
      const q = $('o-filter').value.trim().toLowerCase();
      const dT = val('o-dT');
      const opts = isFinite(dT) && dT > 0 ? { lql: true, dT } : null;
      const tbl = $('o-table');
      if (reg === 'conv') {
        const rows = DATA.constraints.filter(c => !q || c.organ.toLowerCase().includes(q) || tx(c.organ).toLowerCase().includes(q));
        tbl.innerHTML = '<thead><tr><th>' + tx('Organ') + '</th><th>' + tx('Parameter') + '</th><th>' + tx('Grenzwert') + '</th><th>' + tx('Risiko / Endpunkt') + '</th><th>' + tx('Quelle') + '</th></tr></thead><tbody>' +
          rows.map(c => '<tr><td class="txt">' + esc(tx(c.organ)) + '</td><td class="txt">' + esc(tx(c.metric)) + '</td><td>' + esc(tx(c.value)) + '</td><td class="txt" style="white-space:normal">' + esc(tx(c.risk)) + '</td><td class="txt">' + esc(tx(c.src)) + '</td></tr>').join('') + '</tbody>';
        $('o-src').innerHTML = tx('Quellen: Marks LB et al., QUANTEC, IJROBP 2010; RTOG-Protokolle. Werte gelten für konventionelle Fraktionierung (≈ EQD2) und die jeweiligen Endpunkte/Volumendefinitionen der Originalarbeiten.');
      } else {
        const nfx = reg === 'f1' ? 1 : reg === 'f3' ? 3 : 5;
        const rows = DATA.sbrt.filter(c => !q || c.organ.toLowerCase().includes(q) || tx(c.organ).toLowerCase().includes(q));
        const eq = (D, ab) => D == null ? '–' : fmt(DVH.toEqd2(D, nfx, ab, opts), 1);
        tbl.innerHTML = '<thead><tr><th>' + tx('Organ') + '</th><th>' + tx('Volumen') + '</th><th>D<sub>Vol</sub> [Gy]</th><th>EQD2</th><th>D<sub>max</sub> [Gy]</th><th>EQD2</th><th>α/β</th><th>' + tx('Endpunkt') + '</th></tr></thead><tbody>' +
          rows.map(c => {
            const v = c[reg];
            return '<tr><td class="txt">' + esc(tx(c.organ)) + '</td><td class="txt">' + esc(tx(c.vol)) + '</td><td>' + (v[0] == null ? '–' : fmt(v[0], 1)) + '</td><td>' + eq(v[0], c.ab) +
              '</td><td>' + (v[1] == null ? '–' : fmt(v[1], 1)) + '</td><td>' + eq(v[1], c.ab) + '</td><td>' + fmtInput(c.ab) + '</td><td class="txt">' + esc(tx(c.end)) + '</td></tr>';
          }).join('') + '</tbody>';
        $('o-src').innerHTML = tx('Quelle: Benedict SH et al., AAPM TG-101, Med Phys 2010 (physikalische Dosen für {0} Fx). „kritisches Volumen“: Mindestvolumen, das unter der Dosis bleiben muss.', nfx) + ' ' +
          (opts ? tx('EQD2 mit LQ-L (d<sub>T</sub> = {0} Gy).', fmtInput(dT)) : tx('EQD2 mit LQ – bei hohen Einzeldosen überschätzt; d<sub>T</sub> für LQ-L oben eintragen.')) + ' ' + tx('Neuere Empfehlungen (z. B. HyTEC, Timmerman 2021) können abweichen.');
      }
    }
  };

  [brachy, reirr, dvh, tcp, cal, tol].forEach(m => RO.register(m));
})();
