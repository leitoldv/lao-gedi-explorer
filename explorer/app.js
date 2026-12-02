/* GEDI V2.1 vs V3 Biomass Explorer: static app, Leaflet + one 2D canvas (no GPU needed).
   Data are pre-built by build/01 (stats), 02 (provinces, tree cover), 05 (models), 06 (footprints),
   09 (elevation, slope), 10 (GEDI L4B). If data/nfi.json is present (private build only), the Lao NFI plot layer
   and the plot comparison panel are enabled. */
(() => {
const D = window.EXPLORER_DATA || 'data/';   // the NFI lite package points this at the public site
const D_NFI = 'data/';                          // nfi.json is local (private builds); the single-file build sets window.NFI_DATA instead
const DATA_V = '20261202b';                      // bump when any data file changes (nfi.json, PNG layers, JSON), so browsers do not reuse an old copy                           // nfi.json is always local (private builds only)
const NAMES = {LAO: 'Laos', KHM: 'Cambodia', THA: 'Thailand', VNM: 'Vietnam', ALL: 'All four countries'};
const ISOS = ['LAO', 'KHM', 'THA', 'VNM'];
const VIEWS = {LAO: [18.2, 103.8, 6.6], KHM: [12.6, 104.9, 7.3], THA: [13.2, 101.0, 6], VNM: [16.0, 106.3, 6], ALL: [14.6, 103.4, 5.6]}; // lat, lon, Leaflet zoom
const STRATUM_LABEL = {EBT_SAs: 'Evergreen broadleaf (EBT)', DBT_SAs: 'Deciduous broadleaf (DBT)', GSW_SAs: 'Grass / shrub / woodland (GSW)', ENT_SAs: 'Evergreen needleleaf (ENT)'};
const PFT = [{code: 0, k: 'EBT', name: 'Evergreen broadleaf', c: [27, 120, 55]}, {code: 1, k: 'DBT', name: 'Deciduous broadleaf', c: [217, 143, 43]},
             {code: 2, k: 'GSW', name: 'Grass / shrub / woodland', c: [230, 210, 110]}, {code: 3, k: 'ENT', name: 'Evergreen needleleaf', c: [94, 79, 162]}];
const PFT_BY = Object.fromEntries(PFT.map(p => [p.code, p]));
const VIRIDIS = [[68,1,84],[72,40,120],[62,74,137],[49,104,142],[38,130,142],[31,158,137],[53,183,121],[109,205,89],[180,222,44],[253,231,37]];
const TREE = [[247,252,245],[229,245,224],[199,233,192],[161,217,155],[116,196,118],[65,171,93],[35,139,69],[0,109,44],[0,68,27]]; // tree cover (Greens), as build/02, 14
const HEIGHT = [[255,255,229],[247,252,185],[217,240,163],[172,221,142],[119,198,121],[64,170,92],[34,131,67],[0,103,55],[0,69,41]]; // canopy height RH98 (YlGn), 0-40 m (as build/06, 14)
/* diverging: blue = V3 lower, neutral grey = no difference, red = V3 higher */
const DIVERGE = [[33,102,172],[103,169,207],[190,214,230],[226,226,226],[244,200,180],[226,120,90],[178,24,43]];
const DMAX = 50, HMAX = 40; // ends of the difference and height ramps
const ramp = (stops, t) => { t = Math.max(0, Math.min(1, t)); const x = t * (stops.length - 1), i = Math.min(Math.floor(x), stops.length - 2), f = x - i;
  return stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f)); };
const agbColor = v => ramp(VIRIDIS, v / 300);
const dColor = d => ramp(DIVERGE, (d + DMAX) / (2 * DMAX));
const hColor = h => ramp(HEIGHT, h / HMAX);
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const fmt = (v, d = 0) => v == null || Number.isNaN(v) ? '–' : Number(v).toLocaleString(undefined, {maximumFractionDigits: d, minimumFractionDigits: d});
const sgn = (v, d = 0, u = '') => v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v), d) + u;
const day2date = d => new Date(Date.UTC(2018, 0, 1) + d * 864e5).toISOString().slice(0, 10);
const $ = id => document.getElementById(id);

/* layers: footprints (overview image when zoomed out, single 25 m footprints from FP_ZOOM), 1 km grids, context rasters */
const LAYERS = {
  fpd: {kind: 'fp', v: 'd', title: 'Footprints: difference V3 − V2.1'},
  fp3: {kind: 'fp', v: 'v3', title: 'Footprints: GEDI L4A V3 AGBD'},
  fp2: {kind: 'fp', v: 'v2', title: 'Footprints: GEDI L4A V2.1 AGBD'},
  fph: {kind: 'fp', v: 'h', title: 'Footprints: canopy height RH98'},
  fpp: {kind: 'fp', v: 'p', title: 'Footprints: L4A model stratum (PFT)'},
  l4b: {kind: 'l4b', title: 'GEDI L4B V2.1 gridded AGBD, 1 km'},
  tc: {kind: 'raster', title: 'Tree cover 2020'}, elev: {kind: 'raster', title: 'Elevation'}, slope: {kind: 'raster', title: 'Terrain slope'},
  none: {kind: 'none', title: 'Boundaries only'}};
const FP_ZOOM = 11, FP_MAX_TILES = 16, FP_CACHE = 48;

const S = {country: 'LAO', layer: 'fp3', mask: 0, basemap: 'light', zoom: VIEWS.LAO[2],
           l4b: {}, adm: {}, meta: null, rasters: null, dem: null, models: null, nfi: null, plot: null, prov: null};

/* ---------- data ---------- */
const getJSON = (f, optional) => fetch(D + f + '?v=' + DATA_V).then(r => { if (!r.ok) throw new Error(f); return r.json(); }).catch(e => { if (optional) return null; throw e; });
const FB = initMap();
Promise.all([getJSON('meta.json'), getJSON('rasters.json'), getJSON('dem.json', true), getJSON('models.json', true), ...ISOS.map(i => getJSON(`adm1_${i}.geojson`)), (window.NFI_DATA ? Promise.resolve(window.NFI_DATA) : fetch(D_NFI + 'nfi.json?v=' + DATA_V, {cache: 'no-cache'}).then(r => r.ok ? r.json() : null).catch(() => null))])
  .then(([meta, rasters, dem, models, ...rest]) => {
    S.meta = meta; S.rasters = rasters; S.dem = dem; S.models = models;
    ISOS.forEach((iso, k) => { S.adm[iso] = rest[k]; });
    S.nfi = rest[4];
    $('built').textContent = meta.built;
    if (!S.nfi) $('nfiHint').innerHTML = '<span class="muted">NFI plots are not included in this public build.</span>';
    render(); summary();
  }).catch(e => { $('summary').innerHTML = `<p class="warn">Data failed to load (${e.message}). If you opened this file directly, serve the folder instead: <code>python -m http.server</code> in the explorer folder, then open http://localhost:8000.</p>`; });

/* GEDI L4B 1 km EASE-Grid 2.0 files, one per country.
   Columns are linear in longitude; rows have latitude edges from the header. Kept as typed arrays + a cell lookup. */
function loadBinGrid(store, key, hdrFile, pick, parse) {
  if (store[key] !== undefined) return store[key]; store[key] = null;
  const H0 = S['_h_' + hdrFile] || (S['_h_' + hdrFile] = getJSON(hdrFile));
  H0.then(H => { const F = pick(H);
    return fetch(D + F.file).then(r => r.arrayBuffer()).then(buf => {
      const n = F.n; let o = 0;
      const take = T => { const a = new T(buf, o, n); o += n * T.BYTES_PER_ELEMENT; return a; };
      const g = {n, ix: take(Uint16Array), iy: take(Uint16Array), ...parse(take), NA: F.na,
                 lon0: H.lon_of_col0 + F.c0 * H.dlon, dlon: H.dlon, lat: H.lat_edges.slice(F.r0 - H.r0_edges)};
      g.w = 0; g.h = 0; for (let i = 0; i < n; i++) { if (g.ix[i] >= g.w) g.w = g.ix[i] + 1; if (g.iy[i] >= g.h) g.h = g.iy[i] + 1; }
      g.at = new Map(); for (let i = 0; i < n; i++) g.at.set(g.ix[i] * 65536 + g.iy[i], i);
      g.img = {}; store[key] = g; render();
    }); }).catch(e => console.error('grid', key, e));
  return null;
}
const loadL4B = iso => loadBinGrid(S.l4b, iso, 'grid_l4b.json', H => H.files[iso], take => ({mu: take(Int16Array), se: take(Int16Array), ns: take(Uint16Array)}));
/* value of grid cell i for the current layer (null = empty) */
function gridVal(g, i) { return g.mu[i] === g.NA ? null : g.mu[i] / 10; }

/* ---------- footprint tiles (build/06): 0.5 deg binary tiles, fetched for the area in view ---------- */
S.fp = {index: null, tiles: new Map(), img: {}};
function fpIndex() { if (!S.fp._idx) S.fp._idx = getJSON('fp_index.json').then(j => { S.fp.index = j; render(); }); return S.fp.index; }
function loadImg(store, file) { if (!store[file]) { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { im._ok = true; render(); }; im.src = D + file + '?v=' + DATA_V; store[file] = im; } return store[file]; }
function fpVisibleTiles() {
  const I = S.fp.index, b = FB.map.getBounds(); if (!I) return [];
  const T = I.tile_deg, out = [];
  for (let x = Math.floor(b.getWest() / T); x <= Math.floor(b.getEast() / T); x++) for (let y = Math.floor(b.getSouth() / T); y <= Math.floor(b.getNorth() / T); y++) { const k = x + '_' + y; if (I.tiles[k]) out.push(k); }
  return out.length > FP_MAX_TILES ? [] : out;
}
function fpLoad(keys) {
  const I = S.fp.index, T = I.tile_deg;
  keys.forEach(k => { if (S.fp.tiles.has(k)) return; S.fp.tiles.set(k, null);
    fetch(D + 'fp/' + k + '.bin').then(r => r.arrayBuffer()).then(buf => {
      const n = I.tiles[k], [tx, ty] = k.split('_').map(Number); let o = 0;
      const take = A => { const B = A.BYTES_PER_ELEMENT, a = o % B ? new A(buf.slice(o, o + n * B)) : new A(buf, o, n); o += n * B; return a; }; // arrays after the uint8 one can be unaligned
      const x = take(Uint16Array), y = take(Uint16Array), a3 = take(Int16Array), a2 = take(Int16Array), tc = take(Uint8Array),
            day = take(Uint16Array), h10 = take(Int16Array), st = take(Uint8Array);
      const lon = new Float64Array(n), lat = new Float64Array(n);
      for (let i = 0; i < n; i++) { lon[i] = tx * T + x[i] / 65535 * T; lat[i] = ty * T + y[i] / 65535 * T; }
      S.fp.tiles.set(k, {n, lon, lat, a3, a2, tc, day, h10, st, NA: I.na});
      while (S.fp.tiles.size > FP_CACHE) S.fp.tiles.delete(S.fp.tiles.keys().next().value); // drop oldest
      render(); }).catch(e => { console.error('footprint tile', k, e); }); });
}
/* value of footprint i for layer v ('v3', 'v2', 'd' = V3 - V2.1, 'h' = RH98, 'p' = stratum code); null if not shown */
function fpVal(T, i, v) {
  if (v === 'd') return T.a3[i] === T.NA || T.a2[i] === T.NA ? null : (T.a3[i] - T.a2[i]) / 10;
  if (v === 'h') return T.h10[i] === T.NA ? null : T.h10[i] / 10;
  if (v === 'p') return PFT_BY[T.st[i]] ? T.st[i] : null;
  const a = v === 'v3' ? T.a3[i] : T.a2[i]; return a === T.NA ? null : a / 10;
}
const fpColor = (v, x) => v === 'd' ? dColor(x) : v === 'h' ? hColor(x) : v === 'p' ? PFT_BY[x].c : agbColor(x);
function fpScene() {
  const L0 = LAYERS[S.layer]; if (L0.kind !== 'fp') return null;
  const I = fpIndex(); if (!I) return {mode: 'wait'};
  if (S.zoom < FP_ZOOM) return {mode: 'image', v: L0.v, img: loadImg(S.fp.img, I.overview.files[L0.v][String(S.mask)]), bounds: I.overview.bounds};
  const keys = fpVisibleTiles(); fpLoad(keys);
  return {mode: 'points', v: L0.v, tiles: keys.map(k => S.fp.tiles.get(k)).filter(Boolean), t: S.mask};
}
/* colour of an NFI plot's nearby shots for the current layer */
function shotFill(a3, a2) {
  if (S.layer === 'fp3') return a3 == null ? null : agbColor(a3);
  if (S.layer === 'fp2') return a2 == null ? null : agbColor(a2);
  if (S.layer === 'fpd') return a3 == null || a2 == null ? null : dColor(a3 - a2);
  return null;
}

function render() { if (!S.meta) return; FB.draw(); legend(); }

function tooltip({object, layer}) {
  if (!object || !layer) return null;
  const t = S.mask, id = layer.id, mk = t ? ` · tree cover ≥ ${t}%` : '';
  if (id === 'l4b') { const g = object.g, i = object.i;
    return {html: `<b>GEDI L4B V2.1: ${fmt(g.mu[i] / 10, 1)} ± ${fmt(g.se[i] === g.NA ? null : g.se[i] / 10, 1)} Mg/ha</b> (mean ± SE)<br><span style="opacity:.7">${fmt(g.ns[i])} footprints · 2019–2023 · 1 km EASE2 cell · no forest mask</span>`}; }
  if (id === 'raster') { const r = object; return {html: `<b>${r.title}: ${r.val}</b>`}; }
  if (id.startsWith('plot-shots')) { const o = object;
    return {html: `<b>V3 ${fmt(o[2], 1)} · V2.1 ${fmt(o[3], 1)} Mg/ha</b>${o[2] != null && o[3] != null ? ` (difference ${sgn(o[2] - o[3], 1)})` : ''}<br>RH98 ${fmt(o[4], 1)} m · ${fmt(o[6])} m from plot · tree cover ${fmt(o[5])}%`}; }
  if (id === 'fp') { const o = object, NA = o.NA, a3 = o.a3 === NA ? null : o.a3 / 10, a2 = o.a2 === NA ? null : o.a2 / 10, p = PFT_BY[o.st];
    return {html: `<b>V3 ${fmt(a3, 1)} · V2.1 ${fmt(a2, 1)} Mg/ha</b>${a3 != null && a2 != null ? ` (difference ${sgn(a3 - a2, 1)})` : ''}<br>`
      + `${day2date(o.day)} · RH98 ${fmt(o.h10 === NA ? null : o.h10 / 10, 1)} m · ${p ? `${p.name} (${p.k}) model` : 'other model'}<br><span style="opacity:.7">one 25 m footprint · tree cover ${o.tc}%</span>`}; }
  if (id === 'nfi') return {html: `<b>NFI plot ${object.plot_id}</b> · ${object.province}<br>Field AGB ${fmt(object.agb_plot, 1)} Mg/ha<br>mostly ${lcLabel(object.dominant_lc)}`};
  if (id === 'adm1') { const p = object.properties; return {html: `<b>${p.name}</b><br>V2.1 ${fmt(p['v2_agbd_' + t], 1)} · V3 ${fmt(p['v3_agbd_' + t], 1)} Mg/ha<br>same footprints: difference ${sgn(p['m_pct_' + t], 1, '%')}`}; }
  return null;
}

function onClick({object, layer}) {
  if (!object || !layer) return;
  if (layer.id === 'nfi') { S.plot = object; S.prov = null; FB.map.flyTo([object.lat, object.lon], Math.max(S.zoom, 13.5), {duration: 0.8}); render(); plotPanel(); $('panel').scrollTop = 0; return; }
  if (layer.id === 'adm1') { S.prov = object.properties; S.plot = null; render(); provPanel(); $('panel').scrollTop = 0; }
}

/* ---------- panel ---------- */
function countryStats(iso) {
  const t = S.mask, feats = S.adm[iso].features;
  let n3 = 0, s3 = 0, n2 = 0, s2 = 0;
  for (const f of feats) { const p = f.properties;
    if (p['v3_n_' + t] && p['v3_agbd_' + t] != null) { n3 += p['v3_n_' + t]; s3 += p['v3_n_' + t] * p['v3_agbd_' + t]; }
    if (p['v2_n_' + t] && p['v2_agbd_' + t] != null) { n2 += p['v2_n_' + t]; s2 += p['v2_n_' + t] * p['v2_agbd_' + t]; } }
  const c = S.meta.countries[iso], all = c.by_class[t].find(r => r.cls === 'all');
  return {n3, n2, v3: n3 ? s3 / n3 : null, v2: n2 ? s2 / n2 : null, nm: c.n_tc[t].matched, all, c};
}
function summary() {
  const t = S.mask, isos = S.country === 'ALL' ? ISOS : [S.country];
  const maskTxt = t ? `Forest mask: tree cover ≥ ${t}%` : 'No forest mask (all land)';
  let html = `<h2>${NAMES[S.country]}: how different are V2.1 and V3?</h2><p class="muted">${maskTxt}</p>`;
  if (isos.length === 1) {
    const r = countryStats(isos[0]);
    html += `<table class="tbl stat"><thead><tr><th></th><th>V2.1</th><th>V3</th></tr></thead><tbody>
      <tr><td>Footprints</td><td>${fmt(r.n2)}</td><td>${fmt(r.n3)}</td></tr>
      <tr><td>Mean AGBD, all footprints (Mg/ha)</td><td>${fmt(r.v2, 1)}</td><td>${fmt(r.v3, 1)}</td></tr></tbody></table>
      <div class="kv"><span>Footprints in both versions</span><span>${fmt(r.nm)}</span>
      <span>Difference on the same footprints (V3 − V2.1)</span><span>${sgn(r.all.delta, 1)} Mg/ha (${sgn(r.all.pct, 1, '%')})</span></div>`;
    html += `<h3>Difference by biomass class (same footprints)</h3>${classChart(r.c.by_class[t])}`;
    html += `<p class="muted" style="font-size:.78rem">Classes by V2.1 AGBD. A footprint in both versions has the same canopy-height (RH) metrics, so these differences come only from the refitted L4A models.</p>`;
    html += stratumTable(r.c.by_stratum);
  } else {
    html += isos.map(i => { const r = countryStats(i); return `<h3>${NAMES[i]} <span class="muted" style="font-weight:400">· same footprints ${sgn(r.all.pct, 1, '%')}</span></h3>${classChart(r.c.by_class[t], true)}`; }).join('');
    html += `<p class="muted" style="font-size:.78rem">Same footprints in both versions, by V2.1 AGBD class.</p>`;
  }
  if (S.models) html += `<h3>Why: the evergreen broadleaf (EBT) model</h3>${curveChart()}`;
  html += `<h3>Provinces: V2.1 vs V3 (all footprints)</h3>${provScatter(isos)}`;
  $('summary').innerHTML = html;
}
function classChart(rows, compact) {
  const rs = rows.filter(r => r.n > 0);
  const W = 340, rowH = compact ? 18 : 24, m = {l: 64, r: 54, t: 4, b: compact ? 4 : 20}, H = m.t + m.b + rs.length * rowH;
  const mx = Math.max(30, ...rs.map(r => Math.abs(r.pct))) * 1.05;
  const x = v => m.l + (v + mx) / (2 * mx) * (W - m.l - m.r), x0 = x(0);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Percent difference between V3 and V2.1 by biomass class">`;
  rs.forEach((r, i) => { const y = m.t + i * rowH, bh = rowH - 7, xa = x(Math.min(0, r.pct)), w = Math.abs(x(r.pct) - x0);
    const col = r.pct < 0 ? 'var(--lower)' : 'var(--higher)', lab = r.cls === 'all' ? 'All' : r.cls.replace('>=', '≥');
    s += `<g><title>${lab} Mg/ha: V2.1 ${fmt(r.v2, 1)}, V3 ${fmt(r.v3, 1)} (${sgn(r.delta, 1)} Mg/ha, ${sgn(r.pct, 1, '%')}), n = ${fmt(r.n)}</title>
      <rect x="0" y="${y}" width="${W}" height="${rowH}" fill="transparent"/>
      <text x="${m.l - 6}" y="${y + bh / 2 + 5}" text-anchor="end"${r.cls === 'all' ? ' font-weight="600"' : ''}>${lab}</text>
      <rect x="${xa}" y="${y + 1}" width="${Math.max(w, 1)}" height="${bh}" rx="2" fill="${col}" fill-opacity="${r.cls === 'all' ? 1 : .8}"/>
      <text x="${W - 4}" y="${y + bh / 2 + 5}" text-anchor="end" class="val">${sgn(r.pct, 1, '%')}</text></g>`; });
  s += `<line class="zero" x1="${x0}" x2="${x0}" y1="${m.t}" y2="${H - m.b}"/>`;
  if (!compact) s += `<text x="${x(-mx)}" y="${H - 5}">← V3 lower</text><text x="${x(mx)}" y="${H - 5}" text-anchor="end">V3 higher →</text>`;
  return s + '</svg>';
}
function stratumTable(bs) {
  const rows = Object.entries(bs).filter(([k]) => k !== 'other').sort((a, b) => b[1].n - a[1].n);
  const tot = rows.reduce((a, [, r]) => a + r.n, 0);
  return `<table class="tbl"><thead><tr><th>Model (plant functional type)</th><th>Footprints</th><th>V2.1</th><th>V3</th><th>Difference</th></tr></thead><tbody>${rows.map(([k, r]) =>
    `<tr><td>${STRATUM_LABEL[k] || k}</td><td>${fmt(100 * r.n / tot)}%</td><td>${fmt(r.v2, 0)}</td><td>${fmt(r.v3, 0)}</td><td>${sgn(r.pct, 1, '%')}</td></tr>`).join('')}</tbody></table>
    <p class="muted" style="font-size:.74rem">Same footprints, no mask. Mean AGBD in Mg/ha.</p>`;
}
function curveChart() {
  const C = S.models.curves, x = C.rh98, y2 = C.V2_EBT_SAs, y3 = C.V3_EBT_SAs, M = S.models.models;
  const hist = S.models.laos_rh98_hist, hx = hist.edges, hv = hist.v3, hmax = Math.max(...hv);
  const W = 340, H = 220, m = {l: 40, r: 10, t: 10, b: 34}, xmax = 45, ymax = Math.ceil(Math.max(...y2, ...y3) / 100) * 100;
  const sx = v => m.l + v / xmax * (W - m.l - m.r), sy = v => H - m.b - v / ymax * (H - m.t - m.b);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="GEDI L4A evergreen broadleaf model: AGBD vs RH98, V2.1 and V3">`;
  hv.forEach((v, i) => { const h = v / hmax * (H - m.t - m.b) * 0.35; if (h > 0.3) s += `<rect x="${sx(hx[i]) + .5}" y="${H - m.b - h}" width="${Math.max(sx(hx[i + 1]) - sx(hx[i]) - 1, .5)}" height="${h}" class="hist"/>`; });
  for (let v = 0; v <= ymax; v += 100) s += `<line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${sy(v)}" y2="${sy(v)}"/><text x="${m.l - 5}" y="${sy(v) + 4}" text-anchor="end">${v}</text>`;
  for (let v = 0; v <= xmax; v += 10) s += `<text x="${sx(v)}" y="${H - m.b + 14}" text-anchor="middle">${v}</text>`;
  const path = ys => ys.map((v, i) => `${i ? 'L' : 'M'}${sx(x[i]).toFixed(1)},${sy(v).toFixed(1)}`).join('');
  s += `<path d="${path(y2)}" fill="none" stroke="var(--v2)" stroke-width="2" stroke-dasharray="5 3"/><path d="${path(y3)}" fill="none" stroke="var(--v3)" stroke-width="2"/>`;
  x.forEach((v, i) => { s += `<g><title>RH98 ${v} m (median RH50 ${C.rh50_median[i]} m): V2.1 ${y2[i]} · V3 ${y3[i]} Mg/ha (${sgn(100 * (y3[i] - y2[i]) / Math.max(y2[i], 1), 0, '%')})</title><rect x="${sx(v) - 2.5}" y="${m.t}" width="5" height="${H - m.t - m.b}" fill="transparent"/></g>`; });
  s += `<text x="${(W + m.l) / 2}" y="${H - 4}" text-anchor="middle">RH98 canopy height, m</text><text transform="translate(11 ${(H - m.b) / 2}) rotate(-90)" text-anchor="middle">Predicted AGBD, Mg/ha</text></svg>`;
  const e2 = M.V2.EBT_SAs, e3 = M.V3.EBT_SAs;
  s += `<div class="key"><span><i class="sw dash"></i>V2.1</span><span><i class="sw solid"></i>V3</span><span><i class="sw hist"></i>Laos footprints by RH98</span></div>`;
  s += `<p class="muted" style="font-size:.78rem">Both versions predict South-East Asian broadleaf forest with a global model (<b>${e3.model}</b>), not a regional one. In V3 the RH98 coefficient rose from ${e2.par[2].toFixed(2)} to ${e3.par[2].toFixed(2)} and the intercept fell from ${e2.par[0].toFixed(1)} to ${e3.par[0].toFixed(1)}: short canopies get less biomass, tall canopies more. Curves use the median Laos RH50 at each RH98.</p>`;
  return s;
}
function provScatter(isos) {
  const t = S.mask, pts = isos.flatMap(i => S.adm[i].features.map(f => f.properties)).filter(p => p['v3_agbd_' + t] != null && p['v2_agbd_' + t] != null);
  const W = 340, H = 240, m = {l: 40, r: 10, t: 10, b: 34};
  const mx = Math.max(100, ...pts.map(p => Math.max(p['v3_agbd_' + t], p['v2_agbd_' + t]))) * 1.05;
  const sx = v => m.l + v / mx * (W - m.l - m.r), sy = v => H - m.b - v / mx * (H - m.t - m.b);
  const ticks = [0, 50, 100, 150, 200, 250, 300].filter(v => v <= mx);
  const cols = {LAO: css('--c1'), KHM: css('--c2'), THA: css('--c3'), VNM: css('--c4')};
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Province mean AGBD, V2.1 vs V3">`;
  ticks.forEach(v => { s += `<line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${sy(v)}" y2="${sy(v)}"/><text x="${m.l - 5}" y="${sy(v) + 4}" text-anchor="end">${v}</text><text x="${sx(v)}" y="${H - m.b + 14}" text-anchor="middle">${v}</text>`; });
  s += `<line class="one" x1="${sx(0)}" y1="${sy(0)}" x2="${sx(mx)}" y2="${sy(mx)}"/>`;
  s += `<text x="${(W + m.l) / 2}" y="${H - 4}" text-anchor="middle">V2.1 mean AGBD, Mg/ha</text><text transform="translate(11 ${(H - m.b) / 2}) rotate(-90)" text-anchor="middle">V3 mean AGBD, Mg/ha</text>`;
  pts.forEach(p => { const sel = S.prov && S.prov.name === p.name; s += `<circle cx="${sx(p['v2_agbd_' + t])}" cy="${sy(p['v3_agbd_' + t])}" r="${sel ? 6 : 4}" fill="${cols[p.iso]}" fill-opacity="${sel ? 1 : .8}" stroke="${sel ? css('--fg') : css('--panel')}" stroke-width="${sel ? 2 : 1}"><title>${p.name}: V2.1 ${fmt(p['v2_agbd_' + t])}, V3 ${fmt(p['v3_agbd_' + t])} Mg/ha</title></circle>`; });
  s += '</svg>';
  if (isos.length > 1) s += `<div class="key">${isos.map(i => `<span><i class="sw" style="background:${cols[i]}"></i>${NAMES[i]}</span>`).join('')}</div>`;
  s += `<p class="muted" style="font-size:.78rem">Each dot is a province; above the dashed line V3 is higher. "All footprints" includes footprints that pass only one version's quality filter.</p>`;
  return s;
}
function bars(items) {
  const mx = Math.max(...items.map(i => i.v || 0), 1) * 1.1;
  return `<div class="bars">${items.map(i => `<div class="bar"><span>${i.k}</span><span class="track"><span class="fill${i.hollow ? ' hollow' : ''}" style="width:${(i.v || 0) / mx * 100}%;--c:${i.c}"></span></span><b>${i.v == null ? '<span class="muted" style="font-weight:400">no footprints</span>' : fmt(i.v, 0)}</b></div>`).join('')}</div>`;
}
function provPanel() {
  const p = S.prov, t = S.mask; if (!p) { $('detail').innerHTML = ''; summary(); return; }
  $('detail').innerHTML = `<h2>${p.name}</h2><p class="muted">${NAMES[p.iso]} · ${t ? `tree cover ≥ ${t}%` : 'no forest mask'} · mean AGBD, Mg/ha</p>
    ${bars([{k: 'V2.1', v: p['v2_agbd_' + t], c: 'var(--v2)', hollow: true}, {k: 'V3', v: p['v3_agbd_' + t], c: 'var(--v3)'}])}
    <div class="kv"><span>Same footprints: V3 − V2.1</span><span>${sgn(p['m_delta_' + t], 1)} Mg/ha (${sgn(p['m_pct_' + t], 1, '%')})</span>
    <span>Footprints: V2.1 / V3 / both</span><span>${fmt(p['v2_n_' + t])} / ${fmt(p['v3_n_' + t])} / ${fmt(p['m_n_' + t])}</span>
    <span>Mean RH98 (V3)</span><span>${fmt(p['v3_rh98_' + t], 1)} m</span><span>Footprints using EBT model</span><span>${fmt(100 * (p['ebt_share_' + t] || 0), 0)}%</span>
    <span>Mean tree cover</span><span>${fmt(p.treecover_mean, 0)}%</span><span>Area in mask</span><span>${fmt(p['area_km2_' + t])} km²</span></div>
    <button class="link" id="clearSel">Back to country summary</button>`;
  $('clearSel').onclick = () => { S.prov = null; render(); provPanel(); };
  summary();
}
/* DOF land-cover code -> name, from nfi.json (private builds) */
const lcName = c => (S.nfi && S.nfi.lc_key && S.nfi.lc_key[c]) ? S.nfi.lc_key[c].name : null;
const lcLabel = c => lcName(c) ? `${lcName(c)} (${c})` : c;
const FOREST_LC = ['EG', 'MD', 'DD', 'CF', 'MCB'];   // as build/03 (lc_codes.csv forest = yes)
const lcForest = c => (S.nfi && S.nfi.lc_key && S.nfi.lc_key[c]) ? S.nfi.lc_key[c].forest : FOREST_LC.includes(c);
/* the plot's land-cover records ("MD 99.4 (75%); RV 10.4 (25%)") as a small table with DOF names */
function lcTable(rec) {
  const rows = String(rec || '').split('; ').map(x => x.match(/^(\S+) ([\d.]+) \((\d+)%\)$/)).filter(Boolean);
  if (!rows.length) return `<p style="font-size:.8rem">Land-cover records: ${rec || '–'}</p>`;
  return `<h3>Land cover in the plot (DOF classes)</h3><table class="tbl stat lc"><thead><tr><th>Class</th><th>Share</th><th>AGB</th></tr></thead><tbody>
    ${rows.map(([, c, agb, pct]) =>
      `<tr><td>${lcLabel(c)}${lcForest(c) ? '' : ' <span class="muted">· non-forest</span>'}</td><td>${pct}%</td><td>${fmt(+agb, 1)}</td></tr>`).join('')}</tbody></table>
    <p class="muted" style="font-size:.78rem">Share of the plot's measured area and AGB (Mg/ha) per class. Forest AGB uses forest classes only (EG, MD, DD, CF, MCB).</p>`;
}
function plotPanel() {
  const p = S.plot, t = S.mask; summary(); if (!p) { $('detail').innerHTML = ''; return; }
  const sh = (S.nfi.shots[String(p.plot_id)] || []).filter(s => s[5] >= t);
  $('detail').innerHTML = `<h2>NFI plot ${p.plot_id}</h2><p class="muted">${p.province} · mostly ${lcLabel(p.dominant_lc)} · forest share ${fmt(100 * p.forest_share)}% · Mg/ha</p>
    ${bars([{k: 'NFI field', v: p.agb_plot, c: 'var(--nfi)'},
            {k: 'V2.1 500 m', v: p[`v2_agbd_500_${t}`], c: 'var(--v2)', hollow: true}, {k: 'V3 500 m', v: p[`v3_agbd_500_${t}`], c: 'var(--v3)'},
            {k: 'V2.1 1 km', v: p[`v2_agbd_1000_${t}`], c: 'var(--v2)', hollow: true}, {k: 'V3 1 km', v: p[`v3_agbd_1000_${t}`], c: 'var(--v3)'}])}
    <div class="kv"><span>Footprints ≤ 500 m: V2.1 / V3</span><span>${p[`v2_n_500_${t}`]} / ${p[`v3_n_500_${t}`]}</span>
    <span>Footprints ≤ 1 km: V2.1 / V3</span><span>${p[`v2_n_1000_${t}`]} / ${p[`v3_n_1000_${t}`]}</span>
    <span>Footprints using EBT model (1 km)</span><span>${fmt(100 * (p.ebt_share_1000 || 0))}%</span></div>
    ${lcTable(p.lc_records)}
    <h3>All plots: did V3 get closer to the NFI?</h3>${plotScatter()}
    <p class="muted" style="font-size:.78rem">Field AGB is the area-weighted plot mean over all land-cover sections. Footprints within 1 km are drawn on the map (${sh.length} with the current mask).</p>
    <button class="link" id="clearSel">Back to country summary</button>`;
  $('clearSel').onclick = () => { S.plot = null; render(); plotPanel(); };
}
function plotScatter() {
  const t = S.mask, k3 = `v3_agbd_500_${t}`, k2 = `v2_agbd_500_${t}`;
  const pts = S.nfi.plots.filter(p => p[k3] != null && p[k2] != null && p.agb_plot != null);
  if (!pts.length) return '<p class="muted">No plots with footprints of both versions at this mask.</p>';
  const W = 340, H = 240, m = {l: 40, r: 10, t: 10, b: 34}, mx = 320;
  const sx = v => m.l + Math.min(v, mx) / mx * (W - m.l - m.r), sy = v => H - m.b - Math.min(v, mx) / mx * (H - m.t - m.b);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="NFI vs GEDI V2.1 and V3 per plot">`;
  [0, 100, 200, 300].forEach(v => { s += `<line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${sy(v)}" y2="${sy(v)}"/><text x="${m.l - 5}" y="${sy(v) + 4}" text-anchor="end">${v}</text><text x="${sx(v)}" y="${H - m.b + 14}" text-anchor="middle">${v}</text>`; });
  s += `<line class="one" x1="${sx(0)}" y1="${sy(0)}" x2="${sx(mx)}" y2="${sy(mx)}"/><text x="${(W + m.l) / 2}" y="${H - 4}" text-anchor="middle">NFI field AGB, Mg/ha</text><text transform="translate(11 ${(H - m.b) / 2}) rotate(-90)" text-anchor="middle">GEDI within 500 m, Mg/ha</text>`;
  pts.forEach(p => { const sel = S.plot && p.plot_id === S.plot.plot_id, X = sx(p.agb_plot);
    s += `<g><title>Plot ${p.plot_id}: NFI ${fmt(p.agb_plot)} · V2.1 ${fmt(p[k2])} · V3 ${fmt(p[k3])}</title>
      <line x1="${X}" x2="${X}" y1="${sy(p[k2])}" y2="${sy(p[k3])}" class="shift"/>
      <circle cx="${X}" cy="${sy(p[k2])}" r="${sel ? 5 : 3.2}" fill="var(--panel)" stroke="var(--v2)" stroke-width="1.5"/>
      <circle cx="${X}" cy="${sy(p[k3])}" r="${sel ? 6 : 3.5}" fill="${sel ? '#ffd600' : 'var(--v3)'}" stroke="${sel ? 'var(--fg)' : 'var(--panel)'}" stroke-width="${sel ? 2 : .8}"/></g>`; });
  const st = k => { const d = pts.map(p => p[k] - p.agb_plot), n = d.length; return {bias: d.reduce((a, b) => a + b, 0) / n, rmse: Math.sqrt(d.reduce((a, b) => a + b * b, 0) / n)}; };
  const a2 = st(k2), a3 = st(k3), mn = pts.reduce((a, p) => a + p.agb_plot, 0) / pts.length;
  s += `</svg><div class="key"><span><i class="sw ring"></i>V2.1</span><span><i class="sw" style="background:var(--v3)"></i>V3</span><span class="muted">line: V2.1 to V3 for the same plot</span></div>`;
  s += `<table class="tbl"><thead><tr><th>${pts.length} plots, NFI mean ${fmt(mn, 0)}</th><th>Bias</th><th>RMSE</th></tr></thead><tbody>
    <tr><td>V2.1</td><td>${sgn(a2.bias, 1)}</td><td>${fmt(a2.rmse, 1)}</td></tr><tr><td>V3</td><td>${sgn(a3.bias, 1)}</td><td>${fmt(a3.rmse, 1)}</td></tr></tbody></table>`;
  return s;
}

function legend() {
  const L = $('legend'), L0 = LAYERS[S.layer];
  if (L0.kind === 'none') { L.hidden = true; return; } L.hidden = false;
  const mk = S.mask && L0.kind === 'fp' ? ` <span class="muted">(tree cover ≥ ${S.mask}%)</span>` : '';
  const grad = stops => `<div class="ramp" style="background:linear-gradient(90deg,${stops.map((c, i, a) => `rgb(${c}) ${i / (a.length - 1) * 100}%`).join(',')})"></div>`;
  const zoomNote = S.zoom >= FP_ZOOM ? 'Each dot is one 25 m footprint · hover for date and values' : 'Zoomed out: one value per ~450 m pixel. Zoom in to see single footprints';
  let h = `<b>${L0.title}</b>${mk}`;
  if (L0.kind === 'fp') {
    if (L0.v === 'd') h += `<div class="muted">footprints in both versions</div>${grad(DIVERGE)}<div class="ends"><span>−${DMAX}</span><span>0</span><span>+${DMAX} Mg/ha</span></div>`;
    else if (L0.v === 'h') h += `${grad(HEIGHT)}<div class="ends"><span>0</span><span>${HMAX}+ m</span></div>`;
    else if (L0.v === 'p') h += `<div class="cats">${PFT.map(p => `<span><i class="sw" style="background:rgb(${p.c})"></i>${p.name} (${p.k})</span>`).join('')}</div><div class="muted">MODIS-based plant functional type that selects the L4A model${S.zoom < FP_ZOOM ? '; most frequent per pixel' : ''}</div>`;
    else h += `${grad(VIRIDIS)}<div class="ends"><span>0</span><span>300+ Mg/ha</span></div>`;
    h += `<div class="muted">${zoomNote}</div>`;
  } else if (L0.kind === 'l4b') h += `${grad(VIRIDIS)}<div class="ends"><span>0</span><span>300+ Mg/ha</span></div><div class="muted">Official NASA product: mean and standard error by hybrid inference, 2019–2023 · forest mask not applied</div>`;
  else if (S.layer === 'tc') h += `${grad(TREE)}<div class="ends"><span>0</span><span>100 %</span></div>`;
  else if (S.dem && S.dem[S.layer]) { const R = S.dem[S.layer], P = R.palette; h += `${grad([0, 64, 128, 192, 254].map(i => P[i]))}<div class="ends"><span>${R.vmin}</span><span>${R.vmax}+ ${R.units}</span></div><div class="muted">Copernicus DEM, 30 m, averaged to ~440 m</div>`; }
  L.innerHTML = h;
}

/* ---------- map: Leaflet + 2D canvas ---------- */
function initMap() {
  const el = $('map');
  const map = L.map(el, {zoomControl: true, zoomAnimation: false, fadeAnimation: false, preferCanvas: true, attributionControl: true, worldCopyJump: false})
    .setView([VIEWS.LAO[0], VIEWS.LAO[1]], VIEWS.LAO[2]);
  const TILES = {
    light: ['https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', 'Basemap © Esri, HERE, Garmin, © OpenStreetMap contributors'],
    sat: ['https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 'Imagery © Esri, Maxar, Earthstar Geographics']};
  let tiles = null, labels = null; // Esri grey canvas has a separate label layer, drawn above the data
  map.createPane('labels'); map.getPane('labels').style.zIndex = 450; map.getPane('labels').style.pointerEvents = 'none';
  const basemap = () => { if (tiles) tiles.remove(); if (labels) { labels.remove(); labels = null; }
    const [u, a] = TILES[S.basemap]; tiles = L.tileLayer(u, {attribution: a, maxZoom: 17}).addTo(map); tiles.bringToBack();
    if (S.basemap === 'light') labels = L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {pane: 'labels', maxZoom: 17, opacity: .8}).addTo(map); };
  basemap();
  $('map').appendChild($('legend'));

  const canvas = L.DomUtil.create('canvas', 'fbcanvas');
  map.getPanes().overlayPane.appendChild(canvas);
  const tip = document.createElement('div'); tip.className = 'fbtip'; tip.hidden = true; el.appendChild(tip);
  const rasterImg = {}, rasterPix = {}; // context rasters and their decoded pixels (for hover values)
  const P = ll => map.latLngToContainerPoint(ll);
  const mPerPx = lat => 40075016.686 * Math.cos(lat * Math.PI / 180) / (256 * Math.pow(2, map.getZoom()));
  const rgba = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const isos = () => S.country === 'ALL' ? ISOS : [S.country];

  function rasterInfo(name) {
    if (name === 'tc') return S.rasters && {file: S.rasters.treecover.file, bounds: S.rasters.bounds, opacity: 0.9};
    return S.dem && S.dem[name] && {file: S.dem[name].file, bounds: S.dem.bounds, opacity: 0.85, R: S.dem[name]};
  }
  /* draw a north-up lon/lat image in horizontal strips (Web Mercator stretches latitude) */
  function drawLonLatImage(ctx, im, [x0, y0, x1, y1], n, N, So) {
    const ih = im.naturalHeight || im.height, iw = im.naturalWidth || im.width; ctx.imageSmoothingEnabled = false;
    for (let k = 0; k < n; k++) { const la1 = y1 - (y1 - y0) * k / n, la0 = y1 - (y1 - y0) * (k + 1) / n; if (la0 > N || la1 < So) continue;
      const a = P([la1, x0]), c = P([la0, x1]); ctx.drawImage(im, 0, ih * k / n, iw, ih / n, a.x, a.y, c.x - a.x, c.y - a.y + 0.5); }
  }
  /* a 1 km grid as an offscreen image (one pixel per cell), drawn in strips of EASE rows */
  function gridImage(g, key) {
    if (g.img[key]) return g.img[key];
    const cv = document.createElement('canvas'); cv.width = g.w; cv.height = g.h;
    const c2 = cv.getContext('2d'), id = c2.createImageData(g.w, g.h), px = id.data;
    for (let i = 0; i < g.n; i++) { const v = gridVal(g, i); if (v == null) continue; const c = agbColor(v), o = (g.iy[i] * g.w + g.ix[i]) * 4;
      px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 235; }
    c2.putImageData(id, 0, 0); return (g.img[key] = cv);
  }
  function drawGrid(ctx, g, key, N, So) {
    const im = gridImage(g, key), step = 6; ctx.imageSmoothingEnabled = false;
    for (let r = 0; r < g.h; r += step) { const r1 = Math.min(g.h, r + step), la1 = g.lat[r], la0 = g.lat[r1]; if (la0 > N || la1 < So) continue;
      const a = P([la1, g.lon0]), c = P([la0, g.lon0 + g.w * g.dlon]); ctx.drawImage(im, 0, r, g.w, r1 - r, a.x, a.y, c.x - a.x, c.y - a.y + 0.5); }
  }
  function ring(ctx, poly) { poly.forEach(r => { r.forEach(([x, y], i) => { const p = P([y, x]); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }); ctx.closePath(); }); }
  function polys(f) { const g = f.geometry; return g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; }
  const feats = () => isos().flatMap(i => S.adm[i] ? S.adm[i].features : []);
  const plotShots = () => S.nfi && S.plot && (S.country === 'LAO' || S.country === 'ALL') ? (S.nfi.shots[String(S.plot.plot_id)] || []).filter(o => o[5] >= S.mask) : [];

  function draw() {
    if (!S.meta) return;
    const size = map.getSize(), dpr = window.devicePixelRatio || 1;
    canvas.width = size.x * dpr; canvas.height = size.y * dpr; canvas.style.width = size.x + 'px'; canvas.style.height = size.y + 'px';
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
    const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, size.x, size.y);
    const b = map.getBounds().pad(0.05), N = b.getNorth(), So = b.getSouth(), L0 = LAYERS[S.layer], F = feats();
    // every data layer is clipped to the selected country (or the four countries)
    ctx.save(); ctx.beginPath(); F.forEach(f => polys(f).forEach(pl => ring(ctx, pl))); ctx.clip();
    if (L0.kind === 'raster') { const R = rasterInfo(S.layer);
      if (R) { const im = loadImg(rasterImg, R.file); if (im._ok) { ctx.globalAlpha = R.opacity; drawLonLatImage(ctx, im, R.bounds, 80, N, So); ctx.globalAlpha = 1; } } }
    if (L0.kind === 'l4b') { ctx.globalAlpha = 0.9;
      for (const iso of isos()) { const g = loadL4B(iso); if (g) drawGrid(ctx, g, S.layer, N, So); }
      ctx.globalAlpha = 1; }
    const fp = fpScene(); draw.fp = fp;
    if (fp && fp.mode === 'image' && fp.img._ok) drawLonLatImage(ctx, fp.img, fp.bounds, 80, N, So);
    if (fp && fp.mode === 'points') { // project with Web Mercator math (fast for ~10^5 points), bin colours to limit style changes
      const z = map.getZoom(), sc256 = 256 * Math.pow(2, z), o0 = map.project(map.containerPointToLatLng([0, 0]), z);
      const px = lon => (lon + 180) / 360 * sc256 - o0.x, py = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * sc256 - o0.y; };
      const rad = Math.max(0.8, 12.5 / mPerPx(map.getCenter().lat)), d = 2 * rad, v = fp.v;
      const cat = v === 'p', NB = cat ? 4 : 40, lo = v === 'd' ? -DMAX : 0, span = v === 'd' ? 2 * DMAX : v === 'h' ? HMAX : 300, bins = Array.from({length: NB}, () => []);
      for (const T of fp.tiles) for (let i = 0; i < T.n; i++) { if (T.tc[i] < fp.t) continue; const x = fpVal(T, i, v); if (x == null) continue; const X = px(T.lon[i]), Y = py(T.lat[i]);
        if (X < -d || Y < -d || X > size.x + d || Y > size.y + d) continue; bins[cat ? x : Math.min(NB - 1, Math.max(0, Math.floor((x - lo) / span * NB)))].push(X, Y); }
      bins.forEach((bb, k) => { if (!bb.length) return; ctx.fillStyle = rgba(cat ? PFT_BY[k].c : fpColor(v, lo + (k + 0.5) / NB * span));
        if (d < 3) for (let j = 0; j < bb.length; j += 2) ctx.fillRect(bb[j] - rad, bb[j + 1] - rad, d, d);
        else { ctx.beginPath(); for (let j = 0; j < bb.length; j += 2) { ctx.moveTo(bb[j] + rad, bb[j + 1]); ctx.arc(bb[j], bb[j + 1], rad, 0, 6.2832); } ctx.fill(); } }); }
    ctx.restore();
    ctx.lineWidth = 0.8; ctx.strokeStyle = S.basemap === 'sat' ? 'rgba(255,255,255,.67)' : 'rgba(40,55,45,.6)';
    for (const f of F) { ctx.beginPath(); polys(f).forEach(pl => ring(ctx, pl));
      if (S.prov && f.properties.name === S.prov.name && f.properties.iso === S.prov.iso) { ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fill('evenodd'); }
      ctx.stroke(); }
    const dot = (lon, lat, rPx, fill, stroke, lw) => { const p = P([lat, lon]); if (p.x < -10 || p.y < -10 || p.x > size.x + 10 || p.y > size.y + 10) return;
      ctx.beginPath(); ctx.arc(p.x, p.y, rPx, 0, 6.2832); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke(); } };
    const nfi = S.nfi && (S.country === 'LAO' || S.country === 'ALL') ? S.nfi.plots : [];
    if (S.plot && nfi.length) { const mp = mPerPx(S.plot.lat);
      [500, 1000].forEach(m => dot(S.plot.lon, S.plot.lat, m / mp, null, 'rgba(255,255,255,.86)', 1.2));
      const r = Math.max(2.5, 12.5 / mp); for (const o of plotShots()) { const c = shotFill(o[2], o[3]); dot(o[0], o[1], r, c ? rgba(c) : 'rgba(255,255,255,.8)', 'rgba(255,255,255,.8)', .5); } }
    for (const p of nfi) { const sel = S.plot && p.plot_id === S.plot.plot_id; dot(p.lon, p.lat, sel ? 8 : 5.5, sel ? '#ffd600' : 'rgba(255,255,255,.95)', '#141e19', 1.4); }
  }

  /* hit testing: NFI plots, footprints, plot shots, grid cells, raster pixels, provinces */
  function cellAt(g, lon, lat) {
    const ix = Math.floor((lon - g.lon0) / g.dlon), Lt = g.lat;
    if (ix < 0 || ix >= g.w || lat > Lt[0] || lat < Lt[Lt.length - 1]) return -1;
    let lo = 0, hi = Lt.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (Lt[mid] >= lat) lo = mid; else hi = mid; }
    const i = g.at.get(ix * 65536 + lo); return i == null ? -1 : i;
  }
  function rasterValue(name, lon, lat) {
    const R = rasterInfo(name); if (!R || !R.R) return null; const im = rasterImg[R.file]; if (!im || !im._ok) return null;
    let pix = rasterPix[name];
    if (!pix) { const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight; const c2 = cv.getContext('2d'); c2.drawImage(im, 0, 0);
      const lut = new Map(R.R.palette.map((c, k) => [(c[0] << 16) | (c[1] << 8) | c[2], k]));
      pix = rasterPix[name] = {data: c2.getImageData(0, 0, cv.width, cv.height).data, w: cv.width, h: cv.height, lut}; }
    const [x0, y0, x1, y1] = R.bounds, cx = Math.floor((lon - x0) / (x1 - x0) * pix.w), cy = Math.floor((y1 - lat) / (y1 - y0) * pix.h);
    if (cx < 0 || cy < 0 || cx >= pix.w || cy >= pix.h) return null; const o = (cy * pix.w + cx) * 4; if (pix.data[o + 3] === 0) return null;
    const k = pix.lut.get((pix.data[o] << 16) | (pix.data[o + 1] << 8) | pix.data[o + 2]); if (k == null) return null;
    return R.R.vmin + k / 254 * (R.R.vmax - R.R.vmin);
  }
  function inPoly(lon, lat, f) { let inside = false;
    for (const pl of polys(f)) for (const r of pl) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside; }
    return inside; }
  function hit(e) {
    const pt = e.containerPoint, lon = e.latlng.lng, lat = e.latlng.lat, F = feats(), L0 = LAYERS[S.layer];
    const near = (lo, la, px) => { const p = P([la, lo]); return Math.hypot(p.x - pt.x, p.y - pt.y) <= px; };
    const nfi = S.nfi && (S.country === 'LAO' || S.country === 'ALL') ? S.nfi.plots : [];
    for (const p of nfi) if (near(p.lon, p.lat, 8)) return {object: p, layer: {id: 'nfi'}};
    const inside = F.find(f => inPoly(lon, lat, f));
    const fp = draw.fp;
    if (inside && fp && fp.mode === 'points') { const T0 = S.fp.index.tile_deg, T = S.fp.tiles.get(Math.floor(lon / T0) + '_' + Math.floor(lat / T0));
      if (T) { const mp = mPerPx(lat), dl = 6 * mp / 111320, dlo = dl / Math.cos(lat * Math.PI / 180);
        let best = -1, bd = 6;
        for (let i = 0; i < T.n; i++) { if (Math.abs(T.lat[i] - lat) > dl || Math.abs(T.lon[i] - lon) > dlo || T.tc[i] < S.mask || fpVal(T, i, fp.v) == null) continue;
          const p = P([T.lat[i], T.lon[i]]), dd = Math.hypot(p.x - pt.x, p.y - pt.y); if (dd < bd) { bd = dd; best = i; } }
        if (best >= 0) return {object: {a3: T.a3[best], a2: T.a2[best], tc: T.tc[best], day: T.day[best], h10: T.h10[best], st: T.st[best], NA: T.NA}, layer: {id: 'fp'}}; } }
    for (const o of plotShots()) if (near(o[0], o[1], 5)) return {object: o, layer: {id: 'plot-shots'}};
    if (inside && L0.kind === 'l4b') { const g = S.l4b[inside.properties.iso];
      if (g) { const i = cellAt(g, lon, lat); if (i >= 0 && gridVal(g, i) != null) return {object: {g, i}, layer: {id: 'l4b'}, prov: inside}; } }
    if (inside && L0.kind === 'raster' && S.layer !== 'tc') { const v = rasterValue(S.layer, lon, lat);
      if (v != null) return {object: {title: L0.title, val: `${fmt(v, 0)} ${S.dem[S.layer].units}${S.layer === 'slope' ? ' (mean of 30 m pixels)' : ''}`}, layer: {id: 'raster'}, prov: inside}; }
    if (inside) return {object: inside, layer: {id: 'adm1'}};
    return null;
  }
  let raf = 0, last = null;
  map.on('mousemove', e => { last = e; if (raf) return; raf = requestAnimationFrame(() => { raf = 0; const h = hit(last), t = h && tooltip(h);
    if (!t) { tip.hidden = true; el.style.cursor = ''; return; }
    tip.innerHTML = t.html; tip.hidden = false; el.style.cursor = 'pointer';
    const p = last.containerPoint, w = tip.offsetWidth, sz = map.getSize(); tip.style.left = Math.min(p.x + 14, sz.x - w - 6) + 'px'; tip.style.top = (p.y + 14) + 'px'; }); });
  map.on('mouseout movestart', () => { tip.hidden = true; });
  map.on('click', e => { const h = hit(e); if (!h) return; if (h.prov) { onClick({object: h.prov, layer: {id: 'adm1'}}); return; } onClick(h); });
  map.on('moveend zoomend resize', () => { const z = map.getZoom(), old = S.zoom; S.zoom = z;
    if ((old >= FP_ZOOM) !== (z >= FP_ZOOM)) render(); else draw(); });
  return {map, draw, basemap, hit};
}

/* ---------- controls ---------- */
$('country').onchange = e => { S.country = e.target.value; S.prov = null; S.plot = null; const v = VIEWS[S.country]; FB.map.flyTo([v[0], v[1]], v[2], {duration: 0.8}); render(); provPanel(); };
$('layer').onchange = e => { S.layer = e.target.value; render(); };
$('mask').onchange = e => { S.mask = +e.target.value; render(); S.plot ? plotPanel() : provPanel(); };
$('basemap').onchange = e => { S.basemap = e.target.value; FB.basemap(); render(); };
/* presenter / test hooks: __explorer.plot(107), __explorer.province('Savannakhet'), __explorer.layer('fp3') */
window.__explorer = {state: S, fb: FB,
  plot: id => { const p = S.nfi && S.nfi.plots.find(q => q.plot_id === id); if (p) onClick({object: p, layer: {id: 'nfi'}}); return !!p; },
  province: name => { for (const i of ISOS) { const f = S.adm[i].features.find(q => q.properties.name === name); if (f) { onClick({object: f, layer: {id: 'adm1'}}); return true; } } return false; },
  layer: l => { $('layer').value = l; S.layer = l; render(); }};
})();
