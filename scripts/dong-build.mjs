// 행정동(주민센터 단위) 자료 만들기 — 경계가 바뀔 때(분기 1회 정도) 한 번씩 돌린다.
// 입력: admdongkor(통계청 행정동 경계 기반 공개 자료, MIT) 읍면동 GeoJSON (WGS84)
//   node scripts/dong-build.mjs emd.json 20261001
// 출력: fuel-dong.json   앱이 받는 목록 { sido: { '경기': { '평택시': [[행정동, 위도, 경도, 주유소 수|null], ...] } } }
//       dong-shapes.json 동별 주유소 수를 셀 때 쓰는 간략 경계 (동·읍만, 면은 앱에서 네이버 검색으로 안내)
import fs from 'fs';

const [src, base = ''] = process.argv.slice(2);
const fc = JSON.parse(fs.readFileSync(src, 'utf8'));

// 오피넷 시도 이름(두 글자)으로 맞춘다
const SIDO = {
  서울특별시: '서울', 부산광역시: '부산', 대구광역시: '대구', 인천광역시: '인천', 광주광역시: '광주', 대전광역시: '대전',
  울산광역시: '울산', 세종특별자치시: '세종', 경기도: '경기', 강원특별자치도: '강원', 강원도: '강원', 충청북도: '충북',
  충청남도: '충남', 전북특별자치도: '전북', 전라북도: '전북', 전라남도: '전남', 경상북도: '경북', 경상남도: '경남', 제주특별자치도: '제주',
};
const GWANGJU_GU = new Set(['동구', '서구', '남구', '북구', '광산구']);
const sidoOf = (p) => {
  // 전남광주통합특별시: 오피넷은 시도코드 20(전남광주) 하나로 내려주지만, 행정동 자료는 옛 광주 5개 구를 '광주', 나머지를 '전남'으로 나눠 둔다(앱이 둘을 합쳐 보여 준다)
  if (p.sidonm.includes('전남광주') || p.sidonm.includes('광주전남')) return GWANGJU_GU.has(p.sggnm) ? '광주' : '전남';
  return SIDO[p.sidonm] ?? null;
};

// 다각형 넓이·무게중심 (경위도 그대로: 동 하나 크기에서는 오차가 작다)
function ringArea(r) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
  return a / 2;
}
function ringCentroid(r) {
  let a = 0, x = 0, y = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
    a += f; x += (r[j][0] + r[i][0]) * f; y += (r[j][1] + r[i][1]) * f;
  }
  return a ? [x / (3 * a), y / (3 * a)] : r[0];
}
function inRing(pt, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i][1] > pt[1] !== r[j][1] > pt[1] && pt[0] < ((r[j][0] - r[i][0]) * (pt[1] - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
}
const inPoly = (pt, poly) => inRing(pt, poly[0]) && !poly.slice(1).some((h) => inRing(pt, h));
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = dx || dy ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
const edgeDist = (p, poly) => Math.min(...poly.map((r) => Math.min(...r.slice(1).map((b, i) => segDist(p, r[i], b)))));
// 대표점: 가장 큰 조각의 무게중심. 그 점이 동 밖(휜 모양)이면 동 안에서 경계와 가장 먼 점을 격자로 찾는다
function repPoint(geom) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  const big = polys.reduce((m, p) => (Math.abs(ringArea(p[0])) > Math.abs(ringArea(m[0])) ? p : m));
  const c = ringCentroid(big[0]);
  if (inPoly(c, big)) return c;
  const xs = big[0].map((p) => p[0]), ys = big[0].map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best = big[0][0], bd = -1;
  for (let i = 1; i < 40; i++) for (let j = 1; j < 40; j++) {
    const p = [x0 + ((x1 - x0) * i) / 40, y0 + ((y1 - y0) * j) / 40];
    if (!inPoly(p, big)) continue;
    const d = edgeDist(p, big);
    if (d > bd) { bd = d; best = p; }
  }
  return best;
}
// 경계 간략화 (Douglas-Peucker, 약 30m) — 주유소가 어느 동에 있는지 가리는 데만 쓴다
function simplify(r, tol = 0.0003) {
  if (r.length < 5) return r;
  const keep = new Uint8Array(r.length); keep[0] = keep[r.length - 1] = 1;
  const stack = [[0, r.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let idx = -1, md = tol;
    for (let i = a + 1; i < b; i++) { const d = segDist(r[i], r[a], r[b]); if (d > md) { md = d; idx = i; } }
    if (idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out = r.filter((_, i) => keep[i]);
  return out.length >= 4 ? out : r;
}
const r5 = (v) => Math.round(v * 1e5) / 1e5;

const app = {}; const shapes = []; let skipped = 0;
for (const f of fc.features) {
  const p = f.properties; const sido = sidoOf(p);
  if (!sido || !f.geometry) { skipped++; continue; }
  const [lng, lat] = repPoint(f.geometry);
  ((app[sido] ??= {})[p.sggnm] ??= []).push([p.emdnm, r5(lat), r5(lng), null]);
  if (!/면$/.test(p.emdnm)) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    shapes.push({ code: p.emdcd, sido, sgg: p.sggnm, name: p.emdnm, polys: polys.map((poly) => poly.map((ring) => simplify(ring).map(([x, y]) => [r5(x), r5(y)]))) });
  }
}
for (const area of Object.values(app)) for (const rows of Object.values(area)) rows.sort((a, b) => a[0].localeCompare(b[0], 'ko'));
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const out = { updated: today, base, source: '행정동 경계: admdongkor(통계청 행정동 경계 기반 공개 자료)', census: null, sido: app };
fs.writeFileSync('fuel-dong.json', JSON.stringify(out));
fs.writeFileSync('dong-shapes.json', JSON.stringify({ base, shapes }));
const n = Object.values(app).reduce((t, a) => t + Object.values(a).reduce((u, r) => u + r.length, 0), 0);
console.log(`행정동 ${n}곳 (경계 없음·시도 불명 ${skipped}), 주유소 수 셀 경계 ${shapes.length}곳`);
