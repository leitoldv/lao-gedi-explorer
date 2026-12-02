"""
gedi_map.py: lightweight Leaflet maps for the GEDI hands-on notebook.

Draws GEDI footprints on a 2D canvas (no WebGL needed, unlike lonboard/deck.gl, which shows a blank map in
browsers with WebGL turned off). Works in Google Colab, SEPAL and Jupyter: the map is an HTML page shown in an
iframe, with Leaflet loaded from a CDN (internet needed). Used by LAO_GEDI_handson.ipynb and 00_setup_check.ipynb.

leaflet_map(shots, plots=None, provinces=None, image=None, center=(17.3, 104.2), zoom=6, height=520,
            circle=None, colour="d")  -> IPython HTML object
  shots      DataFrame with lon, lat, agbd_v3, agbd_v2 (and optionally rh98, year)
  plots      DataFrame with lon, lat and any columns to show on hover (plot_id, province, ...)
  provinces  GeoDataFrame of outlines (drawn as thin lines)
  image      (data-URL PNG, [west, south, east, north]) background image, e.g. tree cover
  circle     (lat, lon, radius_m): a ring around a plot (Task B)
  colour     first colouring: "d" difference V3 - V2.1, "v3", "v2"
"""
import base64, html, json, uuid
import numpy as np

LEAFLET = "https://unpkg.com/leaflet@1.9.4/dist/"


def _b64(a):
    return base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()


def _i16(v):
    v = np.asarray(v, float)
    return np.where(np.isfinite(v), np.clip(np.round(v * 10), -32767, 32767), -32768).astype("<i2")


def leaflet_map(shots, plots=None, provinces=None, image=None, center=(17.3, 104.2), zoom=6, height=520,
                circle=None, colour="d"):
    s = shots
    data = {"n": int(len(s)), "lon": _b64(s.lon.values.astype("<f4")), "lat": _b64(s.lat.values.astype("<f4")),
            "v3": _b64(_i16(s.agbd_v3)), "v2": _b64(_i16(s.agbd_v2)),
            "h": _b64(_i16(s.rh98 if "rh98" in s else np.full(len(s), np.nan))),
            "yr": _b64((s.year.values if "year" in s else np.zeros(len(s))).astype("<i2"))}
    pl = []
    if plots is not None:
        for _, r in plots.iterrows():
            info = {k: (None if (isinstance(v, float) and not np.isfinite(v)) else (round(v, 1) if isinstance(v, float) else v))
                    for k, v in r.items() if k not in ("lon", "lat", "geometry")}
            pl.append([float(r.lat), float(r.lon), {k: (v.item() if hasattr(v, "item") else v) for k, v in info.items()}])
    prov = json.loads(provinces.to_json()) if provinces is not None else None
    cfg = {"center": list(center), "zoom": zoom, "colour": colour, "plots": pl, "prov": prov,
           "image": list(image) if image else None, "circle": list(circle) if circle else None}
    page = f"""<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="{LEAFLET}leaflet.css"><script src="{LEAFLET}leaflet.js"></script>
<style>html,body{{margin:0;height:100%;font:13px/1.35 Arial,sans-serif}}#m{{position:absolute;inset:0}}
#ui{{position:absolute;z-index:1000;top:8px;right:8px;background:#fff;padding:6px 8px;border-radius:6px;box-shadow:0 1px 4px #0005}}
#ui button{{font:12px Arial;margin:2px;padding:3px 7px;border:1px solid #999;background:#f4f4f4;border-radius:4px;cursor:pointer}}
#ui button.on{{background:#333;color:#fff;border-color:#333}}
#lg{{position:absolute;z-index:1000;left:8px;bottom:22px;background:#fffe;padding:6px 8px;border-radius:6px;box-shadow:0 1px 4px #0004;width:210px}}
#lg .r{{height:10px;border-radius:2px}} #lg .e{{display:flex;justify-content:space-between;font-size:11px;color:#444}}
#tip{{position:absolute;z-index:1001;pointer-events:none;background:#fff;padding:5px 7px;border-radius:5px;box-shadow:0 1px 4px #0006;font-size:12px;display:none;max-width:260px}}
#err{{position:absolute;inset:0;display:none;align-items:center;justify-content:center;color:#900;padding:20px;text-align:center}}</style>
</head><body><div id="m"></div><div id="ui"></div><div id="lg"></div><div id="tip"></div>
<div id="err">The map library could not load (internet needed: unpkg.com).</div>
<script>
(function() {{
if (!window.L) {{ document.getElementById('err').style.display = 'flex'; return; }}
const D = {json.dumps(data)}, C = {json.dumps(cfg)};
const dec = (b, T) => {{ const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new T(u.buffer); }};
const lon = dec(D.lon, Float32Array), lat = dec(D.lat, Float32Array), v3 = dec(D.v3, Int16Array), v2 = dec(D.v2, Int16Array),
      hh = dec(D.h, Int16Array), yr = dec(D.yr, Int16Array), NA = -32768, N = D.n;
const VIR = [[68,1,84],[72,40,120],[62,74,137],[49,104,142],[38,130,142],[31,158,137],[53,183,121],[109,205,89],[180,222,44],[253,231,37]];
const DIV = [[33,102,172],[103,169,207],[190,214,230],[226,226,226],[244,200,180],[226,120,90],[178,24,43]];
const ramp = (S, t) => {{ t = Math.max(0, Math.min(1, t)); const x = t * (S.length - 1), i = Math.min(Math.floor(x), S.length - 2), f = x - i;
  return S[i].map((c, k) => Math.round(c + f * (S[i + 1][k] - c))); }};
const MODES = {{d: ['Difference V3 − V2.1', i => v3[i] === NA || v2[i] === NA ? null : ramp(DIV, ((v3[i] - v2[i]) / 10 + 50) / 100), DIV, ['−50', '0', '+50 Mg/ha']],
               v3: ['V3', i => v3[i] === NA ? null : ramp(VIR, v3[i] / 3000), VIR, ['0', '300+ Mg/ha']],
               v2: ['V2.1', i => v2[i] === NA ? null : ramp(VIR, v2[i] / 3000), VIR, ['0', '300+ Mg/ha']]}};
let mode = C.colour;
const map = L.map('m', {{preferCanvas: true, zoomAnimation: false}}).setView(C.center, C.zoom);
L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{{z}}/{{y}}/{{x}}',
  {{maxZoom: 17, attribution: 'Basemap © Esri'}}).addTo(map);
if (C.image) L.imageOverlay(C.image[0], [[C.image[1][1], C.image[1][0]], [C.image[1][3], C.image[1][2]]], {{opacity: 0.35}}).addTo(map);
if (C.prov) L.geoJSON(C.prov, {{style: {{color: '#333', weight: 1, fill: false}}, interactive: false}}).addTo(map);
if (C.circle) L.circle([C.circle[0], C.circle[1]], {{radius: C.circle[2], color: '#2f6fd6', weight: 2, fill: false, dashArray: '5 4', interactive: false}}).addTo(map);
// footprints on one canvas
const cv = document.createElement('canvas'); cv.style.position = 'absolute'; cv.style.pointerEvents = 'none';
map.getPanes().overlayPane.appendChild(cv); const ctx = cv.getContext('2d'); let grid = new Map(), px = [];
function draw() {{
  const sz = map.getSize(), tl = map.containerPointToLayerPoint([0, 0]); L.DomUtil.setPosition(cv, tl);
  cv.width = sz.x; cv.height = sz.y; ctx.clearRect(0, 0, sz.x, sz.y); grid = new Map(); px = new Array(N);
  const mpp = 40075016.7 * Math.cos(map.getCenter().lat * Math.PI / 180) / Math.pow(2, map.getZoom() + 8);
  const r = Math.max(1.2, 12.5 / mpp), b = map.getBounds().pad(0.02), f = MODES[mode][1];
  for (let i = 0; i < N; i++) {{
    if (lat[i] < b.getSouth() || lat[i] > b.getNorth() || lon[i] < b.getWest() || lon[i] > b.getEast()) continue;
    const c = f(i); if (!c) continue; const p = map.latLngToContainerPoint([lat[i], lon[i]]); px[i] = p;
    ctx.fillStyle = `rgb(${{c}})`; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.2832); ctx.fill();
    const k = (p.x >> 3) + ',' + (p.y >> 3); (grid.get(k) || grid.set(k, []).get(k)).push(i); }}
}}
map.on('moveend zoomend resize', draw); draw();
// NFI plots
const pinfo = o => Object.entries(o).filter(([k, v]) => v !== null && v !== '').map(([k, v]) => `<b>${{k}}</b>: ${{v}}`).join('<br>');
for (const [la, lo, info] of C.plots) L.circleMarker([la, lo], {{radius: 6, color: '#000', weight: 1.5, fillColor: '#fff', fillOpacity: 1}})
  .bindTooltip(pinfo(info), {{direction: 'top'}}).addTo(map);
// hover a footprint
const tip = document.getElementById('tip'), f1 = v => v === NA ? '–' : (v / 10).toFixed(1);
map.on('mousemove', e => {{ const p = e.containerPoint; let best = -1, bd = 6;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const i of (grid.get(((p.x >> 3) + dx) + ',' + ((p.y >> 3) + dy)) || [])) {{
    const d = Math.hypot(px[i].x - p.x, px[i].y - p.y); if (d < bd) {{ bd = d; best = i; }} }}
  if (best < 0) {{ tip.style.display = 'none'; return; }}
  const d = v3[best] === NA || v2[best] === NA ? '–' : ((v3[best] - v2[best]) / 10 > 0 ? '+' : '') + ((v3[best] - v2[best]) / 10).toFixed(1);
  tip.innerHTML = `<b>GEDI footprint</b>${{yr[best] ? ' · ' + yr[best] : ''}}<br>V3 ${{f1(v3[best])}} · V2.1 ${{f1(v2[best])}} Mg/ha (difference ${{d}})<br>RH98 ${{f1(hh[best])}} m`;
  tip.style.display = 'block'; tip.style.left = (p.x + 12) + 'px'; tip.style.top = (p.y + 12) + 'px'; }});
map.on('mouseout', () => tip.style.display = 'none');
// colour buttons + legend
const ui = document.getElementById('ui'), lg = document.getElementById('lg');
function legend() {{ const [t, , S, e] = MODES[mode];
  lg.innerHTML = `<b>Footprints: ${{t}}</b><div class="r" style="background:linear-gradient(90deg,${{S.map((c, i) => `rgb(${{c}}) ${{i / (S.length - 1) * 100}}%`).join(',')}})"></div><div class="e">${{e.map(x => `<span>${{x}}</span>`).join('')}}</div>`; }}
for (const k of ['d', 'v3', 'v2']) {{ const b = document.createElement('button'); b.textContent = MODES[k][0]; b.dataset.k = k;
  b.onclick = () => {{ mode = k; [...ui.children].forEach(x => x.classList.toggle('on', x.dataset.k === k)); legend(); draw(); }}; ui.appendChild(b); }}
[...ui.children].forEach(x => x.classList.toggle('on', x.dataset.k === mode)); legend();
}})();
</script></body></html>"""
    # plain ASCII, so no host page can garble it: non-ASCII characters only occur in JS strings, so \\u escapes are exact
    page = "".join(c if ord(c) < 128 else "\\u%04x" % ord(c) for c in page)
    import warnings
    from IPython.display import HTML
    with warnings.catch_warnings():   # IPython suggests IFrame for any <iframe>; srcdoc is intended here (no file or server needed)
        warnings.simplefilter("ignore")
        return HTML(f'<iframe id="gm{uuid.uuid4().hex[:8]}" srcdoc="{html.escape(page, quote=True)}" '
                    f'style="width:100%;height:{int(height)}px;border:1px solid #ccc;border-radius:6px" loading="eager"></iframe>')
