/* GEDI V2 vs V3 Biomass Explorer — static app. Default map: Leaflet + 2D canvas (no GPU needed); with ?webgl=1, deck.gl + MapLibre.
   Data are pre-aggregated by build/01, 02, 05. If data/nfi.json is present (private build only),
   the Lao NFI plot layer and the plot comparison panel are enabled. */
(() => {
const D = 'data/';
const NAMES = {LAO: 'Laos', KHM: 'Cambodia', THA: 'Thailand', VNM: 'Vietnam', ALL: 'All four countries'};
const ISOS = ['LAO', 'KHM', 'THA', 'VNM'];
const VIEWS = {
  LAO: {longitude: 103.8, latitude: 18.2, zoom: 5.6}, KHM: {longitude: 104.9, latitude: 12.6, zoom: 6.3},
  THA: {longitude: 101.0, latitude: 13.2, zoom: 5.0}, VNM: {longitude: 106.3, latitude: 16.0, zoom: 5.0},
  ALL: {longitude: 103.4, latitude: 14.6, zoom: 4.6}};
const STRATA = ['EBT (evergreen broadleaf)', 'DBT (deciduous broadleaf)', 'GSW (grass/shrub/woodland)', 'ENT (evergreen needleleaf)'];
const STRATUM_LABEL = {EBT_SAs: 'Evergreen broadleaf', DBT_SAs: 'Deciduous broadleaf', GSW_SAs: 'Grass / shrub / woodland', ENT_SAs: 'Evergreen needleleaf'};
const VIRIDIS = [[68,1,84],[72,40,120],[62,74,137],[49,104,142],[38,130,142],[31,158,137],[53,183,121],[109,205,89],[180,222,44],[253,231,37]];
const GREENS = [[247,252,245],[229,245,224],[199,233,192],[161,217,155],[116,196,118],[65,171,93],[35,139,69],[0,109,44],[0,68,27]];
/* diverging: blue = V3 lower, neutral grey = no change, red = V3 higher */
const DIVERGE = [[33,102,172],[103,169,207],[190,214,230],[226,226,226],[244,200,180],[226,120,90],[178,24,43]];
const DMAX = 50; // Mg/ha at the ends of the change ramp
const ramp = (stops, t) => { t = Math.max(0, Math.min(1, t)); const x = t * (stops.length - 1), i = Math.min(Math.floor(x), stops.length - 2), f = x - i;
  return stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f)); };
const agbColor = v => ramp(VIRIDIS, v / 300);
const dColor = d => ramp(DIVERGE, (d + DMAX) / (2 * DMAX));
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const fmt = (v, d = 0) => v == null || Number.isNaN(v) ? '–' : Number(v).toLocaleString(undefined, {maximumFractionDigits: d, minimumFractionDigits: d});
const sgn = (v, d = 0, u = '') => v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v), d) + u;
const $ = id => document.getElementById(id);
const GRID_LAYERS = ['v3', 'v2', 'delta'];
const FP_LAYERS = {fp3: 'v3', fp2: 'v2', fpd: 'd'}; // footprint layers: overview image when zoomed out, real 25 m footprints from FP_ZOOM
const FP_ZOOM = 10, FP_MAX_TILES = 16, FP_CACHE = 48;

const S = {country: 'LAO', layer: 'delta', mask: 0, basemap: 'light', zoom: VIEWS.LAO.zoom,
           grids: {}, fine: {}, adm: {}, meta: null, rasters: null, models: null, nfi: null, plot: null, prov: null};

const STYLES = {
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  sat: {version: 8, sources: {esri: {type: 'raster', tileSize: 256, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
        tiles: ['https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}']}},
        layers: [{id: 'bg', type: 'background', paint: {'background-color': '#1b1f1c'}}, {id: 'esri', type: 'raster', source: 'esri'}]}};

const HAS_GL = typeof deck !== 'undefined' && (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch (e) { return false; } })(); // deck.gl is loaded only with ?webgl=1
const deckgl = HAS_GL ? new deck.DeckGL({
  container: 'map', mapStyle: STYLES.light, initialViewState: VIEWS.LAO, controller: true,
  onViewStateChange: ({viewState}) => { const z = viewState.zoom; const cross = (a, b) => (a >= 7) !== (b >= 7) || (a >= 9.5) !== (b >= 9.5); const old = S.zoom; S.zoom = z;
    if (cross(old, z) || (old >= FP_ZOOM) !== (z >= FP_ZOOM)) render(); else if (FP_LAYERS[S.layer]) { clearTimeout(S._fpT); S._fpT = setTimeout(render, 250); } },
  getTooltip: tooltip, layers: []}) : {setProps() {}};
const FB = HAS_GL ? null : initFallback(); // canvas map for browsers without WebGL2
function flyTo(v) {
  if (HAS_GL) deckgl.setProps({initialViewState: {...v, transitionDuration: v.transitionDuration || 900}});
  else FB.map.flyTo([v.latitude, v.longitude], v.zoom + 1, {duration: 0.8}); // Leaflet zoom = deck zoom + 1 (256 px tiles)
}
$('map').appendChild($('legend'));

/* ---------- data ---------- */
const getJSON = (f, optional) => fetch(D + f).then(r => { if (!r.ok) throw new Error(f); return r.json(); }).catch(e => { if (optional) return null; throw e; });
Promise.all([getJSON('meta.json'), getJSON('rasters.json'), getJSON('models.json', true), ...ISOS.map(i => getJSON(`grid_${i}.json`)), ...ISOS.map(i => getJSON(`adm1_${i}.geojson`)), getJSON('nfi.json', true)])
  .then(([meta, rasters, models, ...rest]) => {
    S.meta = meta; S.rasters = rasters; S.models = models;
    ISOS.forEach((iso, k) => { S.grids[iso] = toCells(rest[k], iso); S.adm[iso] = rest[4 + k]; });
    S.nfi = rest[8];
    $('built').textContent = meta.built;
    if (!S.nfi) $('nfiHint').innerHTML = '<span class="muted">NFI plots are not included in this public build.</span>';
    render(); summary();
  }).catch(e => { $('summary').innerHTML = `<p class="warn">Data failed to load (${e.message}). If you opened this file directly, serve the folder instead: <code>python -m http.server</code> in the explorer folder, then open http://localhost:8000.</p>`; });

/* Grid cells are EASE-Grid 2.0 (EPSG:6933, as GEDI L4B): columns are linear in longitude, rows are not,
   so each cell carries its lon/lat edges (x0, x1, y0, y1). Each cell array carries .ease for point lookup. */
function toCells(g, iso) {
  const out = new Array(g.ix.length), L = g.lat_edges;
  for (let i = 0; i < g.ix.length; i++) {
    const ix = g.ix[i], iy = g.iy[i], x0 = g.lon0 + ix * g.dlon;
    const c = {iso, ix, iy, x0, x1: x0 + g.dlon, y0: L[iy + 1], y1: L[iy], km: g.res_km};
    for (const t of g.thresholds) {
      c['n3_' + t] = g['v3_n_' + t][i]; c['a3_' + t] = g['v3_' + t][i]; c['h_' + t] = g['v3_rh98_' + t][i];
      c['n2_' + t] = g['v2_n_' + t][i]; c['a2_' + t] = g['v2_' + t][i];
      c['nm_' + t] = g['m_n_' + t][i]; c['d_' + t] = g['m_' + t][i];
    }
    out[i] = c;
  }
  out.ease = {lon0: g.lon0, dlon: g.dlon, lat: L};
  return out;
}
/* Laos at 1 km: one small binary file per tree-cover threshold, loaded on first use (layout in grid_LAO_1km.json). */
function loadFine(t) {
  if (S.fine[t] !== undefined) return; S.fine[t] = null;
  const hdr = S._fineHdr || (S._fineHdr = getJSON('grid_LAO_1km.json'));
  hdr.then(H => { const F = H.files[t];
    return fetch(D + F.file).then(r => r.arrayBuffer()).then(buf => {
      const n = F.n, NA = F.na; let o = 0;
      const take = T => { const a = new T(buf, o, n); o += n * T.BYTES_PER_ELEMENT; return a; };
      const ix = take(Uint16Array), iy = take(Uint16Array), a3 = take(Int16Array), a2 = take(Int16Array), d10 = take(Int16Array),
            n3 = take(Uint16Array), nm = take(Uint16Array), h10 = take(Int16Array);
      const lon0 = H.lon_of_col0 + F.c0 * H.dlon, lat = H.lat_edges.slice(F.r0 - H.r0_edges), out = new Array(n);
      for (let i = 0; i < n; i++) { const x0 = lon0 + ix[i] * H.dlon;
        out[i] = {iso: 'LAO', ix: ix[i], iy: iy[i], x0, x1: x0 + H.dlon, y0: lat[iy[i] + 1], y1: lat[iy[i]], km: 1,
          ['a3_' + t]: a3[i] === NA ? null : a3[i] / 10, ['a2_' + t]: a2[i] === NA ? null : a2[i] / 10, ['d_' + t]: d10[i] === NA ? null : d10[i] / 10,
          ['n3_' + t]: n3[i], ['n2_' + t]: a2[i] === NA ? 0 : null, ['nm_' + t]: nm[i], ['h_' + t]: h10[i] === NA ? null : h10[i] / 10}; }
      out.ease = {lon0, dlon: H.dlon, lat}; S.fine[t] = out; render();
    }); }).catch(e => console.error('1 km grid', e));
}
/* ---------- footprint tiles (build/06): 0.5 deg binary tiles, fetched for the area in view ---------- */
S.fp = {index: null, tiles: new Map(), img: {}};
function fpIndex() { if (!S.fp._idx) S.fp._idx = getJSON('fp_index.json').then(j => { S.fp.index = j; render(); }); return S.fp.index; }
function fpImage(v, t) { const f = S.fp.index.overview.files[v][String(t)];
  if (!S.fp.img[f]) { const im = new Image(); im.onload = () => { im._ok = true; render(); }; im.src = D + f; S.fp.img[f] = im; } return S.fp.img[f]; }
function viewBounds() {
  if (!HAS_GL) { const b = FB.map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; }
  try { return deckgl.getViewports()[0].getBounds(); } catch (e) { return null; }
}
function fpVisibleTiles() {
  const I = S.fp.index, b = viewBounds(); if (!I || !b) return [];
  const T = I.tile_deg, out = [];
  for (let x = Math.floor(b[0] / T); x <= Math.floor(b[2] / T); x++) for (let y = Math.floor(b[1] / T); y <= Math.floor(b[3] / T); y++) { const k = x + '_' + y; if (I.tiles[k]) out.push(k); }
  return out.length > FP_MAX_TILES ? [] : out;
}
function fpLoad(keys) {
  const I = S.fp.index, T = I.tile_deg;
  keys.forEach(k => { if (S.fp.tiles.has(k)) return; S.fp.tiles.set(k, null);
    fetch(D + 'fp/' + k + '.bin').then(r => r.arrayBuffer()).then(buf => {
      const n = I.tiles[k], [tx, ty] = k.split('_').map(Number); let o = 0;
      const take = A => { const a = new A(buf, o, n); o += n * A.BYTES_PER_ELEMENT; return a; };
      const x = take(Uint16Array), y = take(Uint16Array), a3 = take(Int16Array), a2 = take(Int16Array), tc = take(Uint8Array);
      const lon = new Float64Array(n), lat = new Float64Array(n);
      for (let i = 0; i < n; i++) { lon[i] = tx * T + x[i] / 65535 * T; lat[i] = ty * T + y[i] / 65535 * T; }
      S.fp.tiles.set(k, {n, lon, lat, a3, a2, tc, NA: I.na});
      while (S.fp.tiles.size > FP_CACHE) S.fp.tiles.delete(S.fp.tiles.keys().next().value); // drop oldest
      render(); }).catch(e => { console.error('footprint tile', k, e); }); });
}
/* value and colour of footprint i in tile T for layer v ('v3', 'v2' or 'd' = V3 - V2.1); null if not shown */
function fpVal(T, i, v) {
  if (v === 'd') return T.a3[i] === T.NA || T.a2[i] === T.NA ? null : (T.a3[i] - T.a2[i]) / 10;
  const a = v === 'v3' ? T.a3[i] : T.a2[i]; return a === T.NA ? null : a / 10;
}
const fpColor = (v, x) => v === 'd' ? dColor(x) : agbColor(x);
/* footprint scene for the current view: {mode:'image', img, bounds} or {mode:'points', tiles:[...]} */
function fpScene() {
  const v = FP_LAYERS[S.layer]; if (!v) return null;
  const I = fpIndex(); if (!I) return {mode: 'wait'};
  if (S.zoom < FP_ZOOM) return {mode: 'image', v, img: fpImage(v, S.mask), bounds: I.overview.bounds};
  const keys = fpVisibleTiles(); fpLoad(keys);
  return {mode: 'points', v, tiles: keys.map(k => S.fp.tiles.get(k)).filter(Boolean), t: S.mask};
}

/* colour for the current layer, for cells and shots (null = not drawn) */
function cellFill(c, t) {
  if (S.layer === 'v3') return c['n3_' + t] > 0 ? [...agbColor(c['a3_' + t]), 235] : null;
  if (S.layer === 'v2') return c['n2_' + t] > 0 ? [...agbColor(c['a2_' + t]), 235] : null;
  if (S.layer === 'delta') return c['nm_' + t] > 0 ? [...dColor(c['d_' + t]), 235] : null;
  return null;
}
function shotFill(a3, a2) {
  if (S.layer === 'v3') return a3 == null ? null : [...agbColor(a3), 245];
  if (S.layer === 'v2') return a2 == null ? null : [...agbColor(a2), 245];
  if (S.layer === 'delta') return a3 == null || a2 == null ? null : [...dColor(a3 - a2), 245];
  return null;
}

/* ---------- layers ---------- */
function render() {
  if (!S.meta) return;
  const t = S.mask, isos = S.country === 'ALL' ? ISOS : [S.country], layers = [];
  const gridLayer = GRID_LAYERS.includes(S.layer);
  const useFine = S.country === 'LAO' && S.zoom >= 7;
  if (useFine && gridLayer) loadFine(t);
  if (!HAS_GL) { FB.draw(); legend(); return; }
  const fps = fpScene();
  if (fps && fps.mode === 'image' && fps.img._ok) layers.push(new deck.BitmapLayer({id: 'fp-img-' + fps.v + S.mask, image: fps.img, bounds: fps.bounds,
    _imageCoordinateSystem: deck.COORDINATE_SYSTEM.LNGLAT, textureParameters: {minFilter: 'nearest', magFilter: 'nearest'}}));
  if (fps && fps.mode === 'points') fps.tiles.forEach((T, j) => { const pts = [];
    for (let i = 0; i < T.n; i++) { const x = fpVal(T, i, fps.v); if (T.tc[i] >= fps.t && x != null) pts.push({lon: T.lon[i], lat: T.lat[i], a3: T.a3[i], a2: T.a2[i], tc: T.tc[i], NA: T.NA, x}); }
    layers.push(new deck.ScatterplotLayer({id: `fp-pts-${fps.v}-${fps.t}-${j}-${T.n}`, data: pts, pickable: true, radiusUnits: 'meters', getRadius: 12.5, radiusMinPixels: 1.2,
      getPosition: o => [o.lon, o.lat], getFillColor: o => [...fpColor(fps.v, o.x), 245]})); });
  if (gridLayer) {
    const data = useFine && S.fine[t] ? S.fine[t] : isos.flatMap(i => S.grids[i]);
    layers.push(new deck.SolidPolygonLayer({id: 'grid', data, pickable: true, opacity: 0.88,
      getPolygon: c => [[c.x0, c.y0], [c.x1, c.y0], [c.x1, c.y1], [c.x0, c.y1]],
      getFillColor: c => cellFill(c, t) || [0, 0, 0, 0],
      updateTriggers: {getFillColor: [t, S.layer]}}));
  } else if (S.layer === 'tc') {
    const R = S.rasters;
    layers.push(new deck.BitmapLayer({id: 'raster-tc', image: D + R.treecover.file, bounds: R.bounds, opacity: 0.9,
      _imageCoordinateSystem: deck.COORDINATE_SYSTEM.LNGLAT}));
  }
  layers.push(new deck.GeoJsonLayer({id: 'adm1', data: isos.flatMap(i => S.adm[i].features), pickable: true, filled: true, stroked: true,
    getFillColor: f => S.prov && f.properties.name === S.prov.name && f.properties.iso === S.prov.iso ? [255, 255, 255, 40] : [0, 0, 0, 0],
    getLineColor: S.basemap === 'sat' ? [255, 255, 255, 170] : [40, 55, 45, 150], lineWidthMinPixels: 0.8,
    updateTriggers: {getFillColor: [S.prov && S.prov.name], getLineColor: [S.basemap]}}));
  if (S.nfi && (S.country === 'LAO' || S.country === 'ALL')) {
    if (S.plot) {
      const sh = (S.nfi.shots[String(S.plot.plot_id)] || []).filter(s => s[5] >= t);
      layers.push(new deck.ScatterplotLayer({id: 'plot-rings', data: [500, 1000], stroked: true, filled: false, radiusUnits: 'meters',
        getRadius: r => r, getPosition: () => [S.plot.lon, S.plot.lat], getLineColor: [255, 255, 255, 220], lineWidthMinPixels: 1.2}));
      layers.push(new deck.ScatterplotLayer({id: `plot-shots-${S.layer}-${t}`, data: gridLayer ? sh.filter(s => shotFill(s[2], s[3])) : sh, pickable: true,
        radiusUnits: 'meters', getRadius: 12.5, radiusMinPixels: 2.5, getPosition: s => [s[0], s[1]],
        getFillColor: s => shotFill(s[2], s[3]) || [255, 255, 255, 200], stroked: true, getLineColor: [255, 255, 255, 200], lineWidthMinPixels: 0.5}));
    }
    layers.push(new deck.ScatterplotLayer({id: 'nfi', data: S.nfi.plots, pickable: true, radiusUnits: 'pixels', getRadius: p => S.plot && p.plot_id === S.plot.plot_id ? 8 : 5.5,
      getPosition: p => [p.lon, p.lat], getFillColor: p => S.plot && p.plot_id === S.plot.plot_id ? [255, 214, 0, 255] : [255, 255, 255, 240],
      stroked: true, getLineColor: [20, 30, 25, 255], lineWidthMinPixels: 1.4, updateTriggers: {getRadius: [S.plot && S.plot.plot_id], getFillColor: [S.plot && S.plot.plot_id]}}));
  }
  if (!HAS_GL) { FB.draw(); legend(); return; }
  try { deckgl.setProps({layers, onClick}); } catch (e) { console.error(e); }
  legend();
}

function tooltip({object, layer}) {
  if (!object || !layer) return null;
  const t = S.mask, id = layer.id, mk = t ? ` · tree cover ≥ ${t}%` : '';
  if (id === 'grid') { const o = object;
    return {html: `<b>V3 ${fmt(o['a3_' + t], 1)} · V2 ${fmt(o['a2_' + t], 1)} Mg/ha</b> <span style="opacity:.7">(all shots)</span><br>`
      + `Same shots: V3 − V2 = <b>${sgn(o['d_' + t], 1)} Mg/ha</b> (n = ${fmt(o['nm_' + t])})<br>`
      + `<span style="opacity:.7">${fmt(o['n3_' + t])} V3${o['n2_' + t] != null ? ` / ${fmt(o['n2_' + t])} V2` : ''} shots · RH98 ${fmt(o['h_' + t], 1)} m · ${o.km} km EASE2 cell${mk}</span>`}; }
  if (id.startsWith('plot-shots')) { const o = object;
    return {html: `<b>V3 ${fmt(o[2], 1)} · V2 ${fmt(o[3], 1)} Mg/ha</b>${o[2] != null && o[3] != null ? ` (${sgn(o[2] - o[3], 1)})` : ''}<br>RH98 ${fmt(o[4], 1)} m · ${fmt(o[6])} m from plot · tree cover ${fmt(o[5])}%`}; }
  if (id === 'fp' || id.startsWith('fp-pts')) { const o = object, NA = o.NA, a3 = o.a3 === NA ? null : o.a3 / 10, a2 = o.a2 === NA ? null : o.a2 / 10;
    return {html: `<b>V3 ${fmt(a3, 1)} · V2 ${fmt(a2, 1)} Mg/ha</b>${a3 != null && a2 != null ? ` (${sgn(a3 - a2, 1)})` : ''}<br>one 25 m footprint · tree cover ${o.tc}%`}; }
  if (id === 'nfi') return {html: `<b>NFI plot ${object.plot_id}</b> · ${object.province}<br>Field AGB ${fmt(object.agb_plot, 1)} Mg/ha · ${object.dominant_lc}`};
  if (id === 'adm1') { const p = object.properties; return {html: `<b>${p.name}</b><br>V2 ${fmt(p['v2_agbd_' + t], 1)} → V3 ${fmt(p['v3_agbd_' + t], 1)} Mg/ha<br>same shots: ${sgn(p['m_pct_' + t], 1, '%')}`}; }
  return null;
}

function onClick({object, layer}) {
  if (!object || !layer) return;
  if (layer.id === 'nfi') { S.plot = object; S.prov = null; flyTo({longitude: object.lon, latitude: object.lat, zoom: Math.max(S.zoom, 12.5), transitionDuration: 800}); render(); plotPanel(); $('panel').scrollTop = 0; return; }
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
  let html = `<h2>${NAMES[S.country]}: what changed from V2.1 to V3?</h2><p class="muted">${maskTxt}</p>`;
  if (isos.length === 1) {
    const r = countryStats(isos[0]);
    html += `<div class="kv"><span>Shots: V2.1 / V3 / in both</span><span>${fmt(r.n2)} / ${fmt(r.n3)} / ${fmt(r.nm)}</span>
      <span>Mean AGBD, all shots: V2.1 → V3</span><span>${fmt(r.v2, 1)} → ${fmt(r.v3, 1)}</span>
      <span>Same shots: V3 − V2.1</span><span>${sgn(r.all.delta, 1)} Mg/ha (${sgn(r.all.pct, 1, '%')})</span></div>`;
    html += `<h3>Change by biomass class (same shots)</h3>${classChart(r.c.by_class[t])}`;
    html += `<p class="muted" style="font-size:.78rem">Classes by V2.1 AGBD. A shot in both versions has identical canopy-height (RH) metrics, so these differences come only from the refitted L4A models.</p>`;
    html += stratumTable(r.c.by_stratum);
  } else {
    html += isos.map(i => { const r = countryStats(i); return `<h3>${NAMES[i]} <span class="muted" style="font-weight:400">· same shots ${sgn(r.all.pct, 1, '%')}</span></h3>${classChart(r.c.by_class[t], true)}`; }).join('');
    html += `<p class="muted" style="font-size:.78rem">Same shots in both versions, by V2.1 AGBD class.</p>`;
  }
  if (S.models) html += `<h3>Why: the evergreen broadleaf model</h3>${curveChart()}`;
  html += `<h3>Provinces: V2.1 vs V3 (all shots)</h3>${provScatter(isos)}`;
  $('summary').innerHTML = html;
}
function classChart(rows, compact) {
  const rs = rows.filter(r => r.n > 0);
  const W = 340, rowH = compact ? 18 : 24, m = {l: 64, r: 54, t: 4, b: compact ? 4 : 20}, H = m.t + m.b + rs.length * rowH;
  const mx = Math.max(30, ...rs.map(r => Math.abs(r.pct))) * 1.05;
  const x = v => m.l + (v + mx) / (2 * mx) * (W - m.l - m.r), x0 = x(0);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Percent change from V2.1 to V3 by biomass class">`;
  rs.forEach((r, i) => { const y = m.t + i * rowH, bh = rowH - 7, xa = x(Math.min(0, r.pct)), w = Math.abs(x(r.pct) - x0);
    const col = r.pct < 0 ? 'var(--lower)' : 'var(--higher)', lab = r.cls === 'all' ? 'All' : r.cls.replace('>=', '≥');
    s += `<g><title>${lab} Mg/ha: V2.1 ${fmt(r.v2, 1)} → V3 ${fmt(r.v3, 1)} (${sgn(r.delta, 1)} Mg/ha, ${sgn(r.pct, 1, '%')}), n = ${fmt(r.n)}</title>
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
  return `<table class="tbl"><thead><tr><th>Model (plant functional type)</th><th>Shots</th><th>V2.1</th><th>V3</th><th>Change</th></tr></thead><tbody>${rows.map(([k, r]) =>
    `<tr><td>${STRATUM_LABEL[k] || k}</td><td>${fmt(100 * r.n / tot)}%</td><td>${fmt(r.v2, 0)}</td><td>${fmt(r.v3, 0)}</td><td>${sgn(r.pct, 1, '%')}</td></tr>`).join('')}</tbody></table>
    <p class="muted" style="font-size:.74rem">Same shots, no mask. Mean AGBD in Mg/ha.</p>`;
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
  s += `<div class="key"><span><i class="sw dash"></i>V2.1</span><span><i class="sw solid"></i>V3</span><span><i class="sw hist"></i>Laos shots by RH98</span></div>`;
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
  pts.forEach(p => { const sel = S.prov && S.prov.name === p.name; s += `<circle cx="${sx(p['v2_agbd_' + t])}" cy="${sy(p['v3_agbd_' + t])}" r="${sel ? 6 : 4}" fill="${cols[p.iso]}" fill-opacity="${sel ? 1 : .8}" stroke="${sel ? css('--fg') : css('--panel')}" stroke-width="${sel ? 2 : 1}"><title>${p.name}: V2.1 ${fmt(p['v2_agbd_' + t])} → V3 ${fmt(p['v3_agbd_' + t])} Mg/ha</title></circle>`; });
  s += '</svg>';
  if (isos.length > 1) s += `<div class="key">${isos.map(i => `<span><i class="sw" style="background:${cols[i]}"></i>${NAMES[i]}</span>`).join('')}</div>`;
  s += `<p class="muted" style="font-size:.78rem">Each dot is a province; above the dashed line V3 is higher. "All shots" includes shots that pass only one version's quality filter.</p>`;
  return s;
}
function bars(items) {
  const mx = Math.max(...items.map(i => i.v || 0), 1) * 1.1;
  return `<div class="bars">${items.map(i => `<div class="bar"><span>${i.k}</span><span class="track"><span class="fill${i.hollow ? ' hollow' : ''}" style="width:${(i.v || 0) / mx * 100}%;--c:${i.c}"></span></span><b>${i.v == null ? '<span class="muted" style="font-weight:400">no shots</span>' : fmt(i.v, 0)}</b></div>`).join('')}</div>`;
}
function provPanel() {
  const p = S.prov, t = S.mask; if (!p) { $('detail').innerHTML = ''; summary(); return; }
  $('detail').innerHTML = `<h2>${p.name}</h2><p class="muted">${NAMES[p.iso]} · ${t ? `tree cover ≥ ${t}%` : 'no forest mask'} · mean AGBD, Mg/ha</p>
    ${bars([{k: 'V2.1', v: p['v2_agbd_' + t], c: 'var(--v2)', hollow: true}, {k: 'V3', v: p['v3_agbd_' + t], c: 'var(--v3)'}])}
    <div class="kv"><span>Same shots: V3 − V2.1</span><span>${sgn(p['m_delta_' + t], 1)} Mg/ha (${sgn(p['m_pct_' + t], 1, '%')})</span>
    <span>Shots: V2.1 / V3 / both</span><span>${fmt(p['v2_n_' + t])} / ${fmt(p['v3_n_' + t])} / ${fmt(p['m_n_' + t])}</span>
    <span>Mean RH98 (V3)</span><span>${fmt(p['v3_rh98_' + t], 1)} m</span><span>Shots using EBT model</span><span>${fmt(100 * (p['ebt_share_' + t] || 0), 0)}%</span>
    <span>Mean tree cover</span><span>${fmt(p.treecover_mean, 0)}%</span><span>Area in mask</span><span>${fmt(p['area_km2_' + t])} km²</span></div>
    <button class="link" id="clearSel">Back to country summary</button>`;
  $('clearSel').onclick = () => { S.prov = null; render(); provPanel(); };
  summary();
}
function plotPanel() {
  const p = S.plot, t = S.mask; summary(); if (!p) { $('detail').innerHTML = ''; return; }
  const sh = (S.nfi.shots[String(p.plot_id)] || []).filter(s => s[5] >= t);
  $('detail').innerHTML = `<h2>NFI plot ${p.plot_id}</h2><p class="muted">${p.province} · dominant ${p.dominant_lc} · forest share ${fmt(100 * p.forest_share)}% · Mg/ha</p>
    ${bars([{k: 'NFI field', v: p.agb_plot, c: 'var(--nfi)'},
            {k: 'V2.1 500 m', v: p[`v2_agbd_500_${t}`], c: 'var(--v2)', hollow: true}, {k: 'V3 500 m', v: p[`v3_agbd_500_${t}`], c: 'var(--v3)'},
            {k: 'V2.1 1 km', v: p[`v2_agbd_1000_${t}`], c: 'var(--v2)', hollow: true}, {k: 'V3 1 km', v: p[`v3_agbd_1000_${t}`], c: 'var(--v3)'}])}
    <div class="kv"><span>Shots ≤ 500 m: V2.1 / V3</span><span>${p[`v2_n_500_${t}`]} / ${p[`v3_n_500_${t}`]}</span>
    <span>Shots ≤ 1 km: V2.1 / V3</span><span>${p[`v2_n_1000_${t}`]} / ${p[`v3_n_1000_${t}`]}</span>
    <span>Shots using EBT model (1 km)</span><span>${fmt(100 * (p.ebt_share_1000 || 0))}%</span></div>
    <p style="font-size:.8rem">Land-cover records: ${p.lc_records}</p>
    <h3>All plots: did V3 get closer to the NFI?</h3>${plotScatter()}
    <p class="muted" style="font-size:.78rem">Field AGB is the area-weighted plot mean over all land-cover sections. Shots within 1 km are drawn on the map (${sh.length} with the current mask).</p>
    <button class="link" id="clearSel">Back to country summary</button>`;
  $('clearSel').onclick = () => { S.plot = null; render(); plotPanel(); };
}
function plotScatter() {
  const t = S.mask, k3 = `v3_agbd_500_${t}`, k2 = `v2_agbd_500_${t}`;
  const pts = S.nfi.plots.filter(p => p[k3] != null && p[k2] != null && p.agb_plot != null);
  if (!pts.length) return '<p class="muted">No plots with shots of both versions at this mask.</p>';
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
  s += `</svg><div class="key"><span><i class="sw ring"></i>V2.1</span><span><i class="sw" style="background:var(--v3)"></i>V3</span><span class="muted">line: shift from V2.1 to V3</span></div>`;
  s += `<table class="tbl"><thead><tr><th>${pts.length} plots, NFI mean ${fmt(mn, 0)}</th><th>Bias</th><th>RMSE</th></tr></thead><tbody>
    <tr><td>V2.1</td><td>${sgn(a2.bias, 1)}</td><td>${fmt(a2.rmse, 1)}</td></tr><tr><td>V3</td><td>${sgn(a3.bias, 1)}</td><td>${fmt(a3.rmse, 1)}</td></tr></tbody></table>`;
  return s;
}

function legend() {
  const L = $('legend');
  if (S.layer === 'none') { L.hidden = true; return; } L.hidden = false;
  const res = `<div class="muted">EASE-Grid 2.0 ${S.country === 'LAO' && S.zoom >= 7 ? '1 km' : '9 km'} cells · for single footprints, use the footprint layers</div>`;
  const mk = S.mask && S.layer !== 'tc' ? ` <span class="muted">(tree cover ≥ ${S.mask}%)</span>` : '';
  const grad = stops => `<div class="ramp" style="background:linear-gradient(90deg,${stops.map((c, i, a) => `rgb(${c}) ${i / (a.length - 1) * 100}%`).join(',')})"></div>`;
  if (S.layer === 'delta') L.innerHTML = `<b>Change V3 − V2.1</b>${mk}<div class="muted">mean over shots in both versions</div>${grad(DIVERGE)}<div class="ends"><span>−${DMAX}</span><span>0</span><span>+${DMAX} Mg/ha</span></div>${res}`;
  else if (S.layer === 'fpd') L.innerHTML = `<b>Footprints: change V3 − V2.1</b>${mk}<div class="muted">shots in both versions</div>${grad(DIVERGE)}<div class="ends"><span>−${DMAX}</span><span>0</span><span>+${DMAX} Mg/ha</span></div>`
    + `<div class="muted">${S.zoom >= FP_ZOOM ? 'Each dot is one 25 m footprint' : 'Zoomed out: mean change per ~450 m pixel. Zoom in further to see single footprints'}</div>`;
  else if (FP_LAYERS[S.layer]) L.innerHTML = `<b>${S.layer === 'fp3' ? 'GEDI L4A V3' : 'GEDI L4A V2.1'} footprints, AGBD</b>${mk}${grad(VIRIDIS)}<div class="ends"><span>0</span><span>300+ Mg/ha</span></div>`
    + `<div class="muted">${S.zoom >= FP_ZOOM ? 'Each dot is one 25 m footprint' : `Zoomed out: mean of footprints per ~450 m pixel. Zoom in further to see single footprints`}</div>`;
  else if (S.layer === 'tc') L.innerHTML = `<b>Tree cover 2020</b>${grad(GREENS)}<div class="ends"><span>0</span><span>100 %</span></div>`;
  else L.innerHTML = `<b>${S.layer === 'v3' ? 'GEDI L4A V3' : 'GEDI L4A V2.1'} mean AGBD</b>${mk}${grad(VIRIDIS)}<div class="ends"><span>0</span><span>300+ Mg/ha</span></div>${res}`;
}


/* ---------- fallback map: Leaflet + 2D canvas (no WebGL needed) ----------
   Same data, colours, clicks, tooltips and panels as the deck.gl map; drawn on one canvas. */
function initFallback() {
  const el = $('map');
  const map = L.map(el, {zoomControl: true, zoomAnimation: false, fadeAnimation: false, preferCanvas: true, attributionControl: true, worldCopyJump: false})
    .setView([VIEWS.LAO.latitude, VIEWS.LAO.longitude], VIEWS.LAO.zoom + 1);
  const TILES = {
    light: ['https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', 'Basemap © Esri, HERE, Garmin, © OpenStreetMap contributors'],
    sat: ['https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 'Imagery © Esri, Maxar, Earthstar Geographics']};
  let tiles = null, labels = null; // Esri grey canvas has a separate label layer, drawn above the data
  map.createPane('labels'); map.getPane('labels').style.zIndex = 450; map.getPane('labels').style.pointerEvents = 'none';
  const basemap = () => { if (tiles) tiles.remove(); if (labels) { labels.remove(); labels = null; }
    const [u, a] = TILES[S.basemap]; tiles = L.tileLayer(u, {attribution: a, maxZoom: 16}).addTo(map); tiles.bringToBack();
    if (S.basemap === 'light') labels = L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {pane: 'labels', maxZoom: 16, opacity: .8}).addTo(map); };
  basemap();

  const canvas = L.DomUtil.create('canvas', 'fbcanvas');
  map.getPanes().overlayPane.appendChild(canvas);
  const tip = document.createElement('div'); tip.className = 'deck-tooltip fbtip'; tip.hidden = true; el.appendChild(tip);
  const tcImg = new Image(); let tcReady = false; tcImg.onload = () => { tcReady = true; draw(); };
  const idx = new WeakMap(); // grid arrays -> Map("ix,iy" -> cell)
  const P = ll => map.latLngToContainerPoint(ll);
  const mPerPx = lat => 40075016.686 * Math.cos(lat * Math.PI / 180) / (256 * Math.pow(2, map.getZoom()));
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a == null ? (c[3] == null ? 1 : c[3] / 255) : a})`;

  function scene() {
    const t = S.mask, isos = S.country === 'ALL' ? ISOS : [S.country];
    const gridLayer = GRID_LAYERS.includes(S.layer), useFine = S.country === 'LAO' && S.zoom >= 7;
    if (useFine && gridLayer) loadFine(t);
    const lao = S.country === 'LAO' || S.country === 'ALL';
    const shots = [];
    const plotShots = S.nfi && S.plot && lao ? (S.nfi.shots[String(S.plot.plot_id)] || []).filter(o => o[5] >= t && (!gridLayer || shotFill(o[2], o[3]))) : [];
    return {t, isos, gridLayer, lao, fp: fpScene(), grid: gridLayer ? (useFine && S.fine[t] ? [S.fine[t]] : isos.map(i => S.grids[i])) : [],
            feats: isos.flatMap(i => S.adm[i].features), shots, plotShots, nfi: S.nfi && lao ? S.nfi.plots : []};
  }
  function ring(ctx, poly) { poly.forEach(r => { r.forEach(([x, y], i) => { const p = P([y, x]); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }); ctx.closePath(); }); }
  function polys(f) { const g = f.geometry; return g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; }

  function draw() {
    if (!S.meta) return;
    const size = map.getSize(), dpr = window.devicePixelRatio || 1;
    canvas.width = size.x * dpr; canvas.height = size.y * dpr; canvas.style.width = size.x + 'px'; canvas.style.height = size.y + 'px';
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
    const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, size.x, size.y);
    const sc = scene(), b = map.getBounds().pad(0.05), W = b.getWest(), E = b.getEast(), So = b.getSouth(), N = b.getNorth();
    if (S.layer === 'tc') {
      const R = S.rasters; if (!tcImg.src) tcImg.src = D + R.treecover.file;
      if (tcReady) { const [x0, y0, x1, y1] = R.bounds, n = 60, ih = tcImg.naturalHeight, iw = tcImg.naturalWidth; ctx.globalAlpha = 0.9; ctx.imageSmoothingEnabled = false;
        for (let k = 0; k < n; k++) { const la1 = y1 - (y1 - y0) * k / n, la0 = y1 - (y1 - y0) * (k + 1) / n; if (la0 > N || la1 < So) continue;
          const a = P([la1, x0]), c = P([la0, x1]); ctx.drawImage(tcImg, 0, ih * k / n, iw, ih / n, a.x, a.y, c.x - a.x, c.y - a.y + 0.5); }
        ctx.globalAlpha = 1; }
    }
    const clipFp = sc.fp && S.country !== 'ALL'; // footprint data cover all four countries: clip to the selected one
    if (clipFp) { ctx.save(); ctx.beginPath(); sc.feats.forEach(f => polys(f).forEach(pl => ring(ctx, pl))); ctx.clip(); }
    if (sc.fp && sc.fp.mode === 'image' && sc.fp.img._ok) { const im = sc.fp.img, [x0, y0, x1, y1] = sc.fp.bounds, n = 80, ih = im.naturalHeight, iw = im.naturalWidth;
      ctx.imageSmoothingEnabled = false;
      for (let k = 0; k < n; k++) { const la1 = y1 - (y1 - y0) * k / n, la0 = y1 - (y1 - y0) * (k + 1) / n; if (la0 > N || la1 < So) continue;
        const a = P([la1, x0]), c = P([la0, x1]); ctx.drawImage(im, 0, ih * k / n, iw, ih / n, a.x, a.y, c.x - a.x, c.y - a.y + 0.5); } }
    if (sc.fp && sc.fp.mode === 'points') { // project with Web Mercator math (fast for ~10^5 points), bin colours to limit style changes
      const z = map.getZoom(), sc256 = 256 * Math.pow(2, z), o0 = map.project(map.containerPointToLatLng([0, 0]), z);
      const px = lon => (lon + 180) / 360 * sc256 - o0.x, py = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * sc256 - o0.y; };
      const rad = Math.max(0.8, 12.5 / mPerPx(map.getCenter().lat)), d = 2 * rad, NB = 40, bins = Array.from({length: NB}, () => []);
      const v = sc.fp.v, lo = v === 'd' ? -DMAX : 0, span = v === 'd' ? 2 * DMAX : 300;
      for (const T of sc.fp.tiles) {
        for (let i = 0; i < T.n; i++) { if (T.tc[i] < sc.t) continue; const x = fpVal(T, i, v); if (x == null) continue; const X = px(T.lon[i]), Y = py(T.lat[i]);
          if (X < -d || Y < -d || X > size.x + d || Y > size.y + d) continue; bins[Math.min(NB - 1, Math.max(0, Math.floor((x - lo) / span * NB)))].push(X, Y); } }
      bins.forEach((b, k) => { if (!b.length) return; ctx.fillStyle = rgba(fpColor(v, lo + (k + 0.5) / NB * span), 1);
        if (d < 3) for (let j = 0; j < b.length; j += 2) ctx.fillRect(b[j] - rad, b[j + 1] - rad, d, d);
        else { ctx.beginPath(); for (let j = 0; j < b.length; j += 2) { ctx.moveTo(b[j] + rad, b[j + 1]); ctx.arc(b[j], b[j + 1], rad, 0, 6.2832); } ctx.fill(); } });
      sc.fp.screen = {px, py}; }
    if (clipFp) ctx.restore();
    if (sc.gridLayer) { ctx.globalAlpha = 0.88;
      for (const cells of sc.grid) for (const c of cells) { if (c.x0 > E || c.x1 < W || c.y0 > N || c.y1 < So) continue;
        const col = cellFill(c, sc.t); if (!col) continue; const a = P([c.y1, c.x0]), z = P([c.y0, c.x1]);
        ctx.fillStyle = rgba(col, 1); ctx.fillRect(a.x, a.y, z.x - a.x + 0.6, z.y - a.y + 0.6); }
      ctx.globalAlpha = 1; }
    ctx.lineWidth = 0.8; ctx.strokeStyle = S.basemap === 'sat' ? 'rgba(255,255,255,.67)' : 'rgba(40,55,45,.6)';
    for (const f of sc.feats) { ctx.beginPath(); polys(f).forEach(pl => ring(ctx, pl));
      if (S.prov && f.properties.name === S.prov.name && f.properties.iso === S.prov.iso) { ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fill('evenodd'); }
      ctx.stroke(); }
    const dot = (lon, lat, rPx, fill, stroke, lw) => { const p = P([lat, lon]); if (p.x < -10 || p.y < -10 || p.x > size.x + 10 || p.y > size.y + 10) return;
      ctx.beginPath(); ctx.arc(p.x, p.y, rPx, 0, 6.2832); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke(); } };
    if (S.plot && sc.nfi.length) { const mp = mPerPx(S.plot.lat);
      [500, 1000].forEach(m => dot(S.plot.lon, S.plot.lat, m / mp, null, 'rgba(255,255,255,.86)', 1.2));
      const r = Math.max(2.5, 12.5 / mp); for (const o of sc.plotShots) dot(o[0], o[1], r, rgba(shotFill(o[2], o[3]) || [255, 255, 255, 200]), 'rgba(255,255,255,.8)', .5); }
    for (const p of sc.nfi) { const sel = S.plot && p.plot_id === S.plot.plot_id; dot(p.lon, p.lat, sel ? 8 : 5.5, sel ? '#ffd600' : 'rgba(255,255,255,.95)', '#141e19', 1.4); }
  }

  /* hit testing, same priority as the deck.gl layers: NFI plots, footprints, plot shots, grid, provinces */
  function cellAt(cells, lon, lat) {
    if (!cells.length) return null; let m = idx.get(cells);
    if (!m) { m = new Map(cells.map(c => [c.ix + ',' + c.iy, c])); idx.set(cells, m); }
    const E2 = cells.ease, ix = Math.floor((lon - E2.lon0) / E2.dlon), L = E2.lat; // rows: latitude edges descending
    if (lat > L[0] || lat < L[L.length - 1]) return null;
    let lo = 0, hi = L.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (L[mid] >= lat) lo = mid; else hi = mid; }
    return m.get(ix + ',' + lo) || null;
  }
  function inPoly(lon, lat, f) { let inside = false;
    for (const pl of polys(f)) for (const r of pl) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside; }
    return inside; }
  function hit(e) {
    const sc = scene(), pt = e.containerPoint, lon = e.latlng.lng, lat = e.latlng.lat;
    const near = (lo, la, px) => { const p = P([la, lo]); return Math.hypot(p.x - pt.x, p.y - pt.y) <= px; };
    for (const p of sc.nfi) if (near(p.lon, p.lat, 8)) return {object: p, layer: {id: 'nfi'}};
    if (sc.fp && sc.fp.mode === 'points' && (S.country === 'ALL' || sc.feats.some(f => inPoly(lon, lat, f)))) { const T0 = S.fp.index.tile_deg, k = Math.floor(lon / T0) + '_' + Math.floor(lat / T0), T = S.fp.tiles.get(k);
      if (T) { const mp = mPerPx(lat), dl = 6 * mp / 111320, dlo = dl / Math.cos(lat * Math.PI / 180);
        let best = -1, bd = 6;
        for (let i = 0; i < T.n; i++) { if (Math.abs(T.lat[i] - lat) > dl || Math.abs(T.lon[i] - lon) > dlo || T.tc[i] < sc.t || fpVal(T, i, sc.fp.v) == null) continue;
          const p = P([T.lat[i], T.lon[i]]), dd = Math.hypot(p.x - pt.x, p.y - pt.y); if (dd < bd) { bd = dd; best = i; } }
        if (best >= 0) return {object: {a3: T.a3[best], a2: T.a2[best], tc: T.tc[best], NA: T.NA}, layer: {id: 'fp'}}; } }
    for (const o of sc.plotShots) if (near(o[0], o[1], 5)) return {object: o, layer: {id: 'plot-shots'}};
    for (const cells of sc.grid) { const c = cellAt(cells, lon, lat); if (c && cellFill(c, sc.t)) return {object: c, layer: {id: 'grid'}, _prov: true}; }
    for (const f of sc.feats) if (inPoly(lon, lat, f)) return {object: f, layer: {id: 'adm1'}};
    return null;
  }
  let raf = 0, last = null;
  map.on('mousemove', e => { last = e; if (raf) return; raf = requestAnimationFrame(() => { raf = 0; const h = hit(last), t = h && tooltip(h);
    if (!t) { tip.hidden = true; el.style.cursor = ''; return; }
    tip.innerHTML = t.html; tip.hidden = false; el.style.cursor = 'pointer';
    const p = last.containerPoint, w = tip.offsetWidth, sz = map.getSize(); tip.style.left = Math.min(p.x + 14, sz.x - w - 6) + 'px'; tip.style.top = (p.y + 14) + 'px'; }); });
  map.on('mouseout movestart', () => { tip.hidden = true; });
  map.on('click', e => { const h = hit(e); if (!h) return; if (h.layer.id === 'grid') { const f = scene().feats.find(q => inPoly(e.latlng.lng, e.latlng.lat, q)); if (f) onClick({object: f, layer: {id: 'adm1'}}); return; } onClick(h); });
  map.on('moveend zoomend resize', () => { const z = map.getZoom() - 1, old = S.zoom; S.zoom = z; const cross = (a, b) => (a >= 7) !== (b >= 7) || (a >= 9.5) !== (b >= 9.5);
    if (cross(old, z)) render(); else draw(); });
  return {map, draw, basemap, hit};
}

/* ---------- controls ---------- */
$('country').onchange = e => { S.country = e.target.value; S.prov = null; S.plot = null; flyTo(VIEWS[S.country]); render(); provPanel(); };
$('layer').onchange = e => { S.layer = e.target.value; render(); };
$('mask').onchange = e => { S.mask = +e.target.value; render(); S.plot ? plotPanel() : provPanel(); };
$('basemap').onchange = e => { S.basemap = e.target.value; if (HAS_GL) deckgl.setProps({mapStyle: STYLES[S.basemap]}); else FB.basemap(); render(); };
/* presenter / test hooks: __explorer.plot(107), __explorer.province('Savannakhet'), __explorer.layer('v2') */
window.__explorer = {state: S, fb: FB,
  plot: id => { const p = S.nfi && S.nfi.plots.find(q => q.plot_id === id); if (p) onClick({object: p, layer: {id: 'nfi'}}); return !!p; },
  province: name => { for (const i of ISOS) { const f = S.adm[i].features.find(q => q.properties.name === name); if (f) { onClick({object: f, layer: {id: 'adm1'}}); return true; } } return false; },
  layer: l => { $('layer').value = l; S.layer = l; render(); }};
})();
