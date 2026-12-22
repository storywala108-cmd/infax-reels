// One-time: makes assets/map/world.json (compact) from Natural Earth 1:10m, India point of view (public domain),
// so India's border is always drawn the official way. node scripts/build-map.js <ne_10m_ind.geojson>
'use strict';
const fs = require('fs');
const g = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
function simplify(pts, tol) { // Douglas-Peucker
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let m = 0, mi = -1; const [x1, y1] = pts[a], [x2, y2] = pts[b], dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) { const [x, y] = pts[i]; const t = L ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / L)) : 0; const d = Math.hypot(x - x1 - t * dx, y - y1 - t * dy); if (d > m) { m = d; mi = i; } }
    if (m > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const out = [];
for (const f of g.features) {
  const india = f.properties.ADMIN === 'India', tol = india ? 0.02 : 0.07;
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const rings = polys.map((p) => { const r = p[0]; const mid = Math.floor(r.length / 2); return [...simplify(r.slice(0, mid + 1), tol), ...simplify(r.slice(mid), tol).slice(1)].map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]); }).filter((r) => r.length > 4 && (india || Math.max(...r.map((q) => q[0])) - Math.min(...r.map((q) => q[0])) > 0.3));
  if (rings.length) out.push({ n: f.properties.ADMIN, i: india ? 1 : 0, r: rings });
}
fs.writeFileSync('assets/map/world.json', JSON.stringify(out));
console.log(out.length, 'countries', (fs.statSync('assets/map/world.json').size / 1024).toFixed(0), 'KB');
