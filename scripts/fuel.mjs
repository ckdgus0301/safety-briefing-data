// 주유소 최저가 자료 만들기 (오피넷 무료 API → fuel.json, fuel-sigun.json)
// 실행: OPINET_KEY=... node scripts/fuel.mjs [sido|sigun|census]
//   sido : 전국·시도 휘발유 평균가 + 전국·시도별 최저가 주유소 20곳  → fuel.json      (약 20회)
//   sigun: 전국 시군구별 휘발유 최저가 주유소 20곳 (읍·면·동 포함)   → fuel-sigun.json (약 250회)
//   census: 행정동(동·읍)별 주유소 수 세기 → fuel-dong.json의 주유소 수 (앱에서 주유소 없는 동을 회색으로)
//           반경 5km 원 약 1,200개로 동·읍 전체를 덮어 오피넷 aroundAll로 센다. 하루 CENSUS_PER_DAY(200)회씩
//           나눠 약 1주에 한 바퀴, 다 세면 30일 쉬었다가 다시 센다 (주유소는 자주 바뀌지 않음). 진행 상황은 fuel-census.json
// 하루 일정(한국시간): 매일 06:10에 sido → sigun → census 한 번 → 약 470회
// 하루 수집 상한 FUEL_BUDGET(워크플로 800회)을 넘을 회차는 건너뛴다. 나머지는 직원 '내 주변' 실시간 조회 몫.
// 오피넷이 한도 초과(빈 응답)를 보내면 그날 남은 수집은 모두 건너뛰어 호출을 아낀다.
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import proj4 from 'proj4';

// 오피넷 좌표(KATEC, 베셀 타원체 TM) → GPS(WGS84) 위도·경도. 앱의 '내 위치 기준' 거리 계산용
const KATEC = '+proj=tmerc +lat_0=38 +lon_0=128 +k=0.9999 +x_0=400000 +y_0=600000 +ellps=bessel +units=m +no_defs +towgs84=-115.80,474.99,674.11,1.16,-2.31,-1.63,6.43';
function toGps(x, y) {
  if (!x || !y) return {};
  try {
    const [lng, lat] = proj4(KATEC, 'WGS84', [x, y]);
    if (lat < 32 || lat > 39.5 || lng < 124 || lng > 132) return {};
    return { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 };
  } catch {
    return {};
  }
}

const KEY = process.env.OPINET_KEY;
const MODE = process.argv[2] || 'sido';
const API = process.env.OPINET_API || 'https://www.opinet.co.kr/api/';
const PRODS = { B027: '휘발유' }; // 경유는 사용자 요청으로 뺌 (오피넷 호출도 줄어듦)
// 순서를 지키려고 배열로 둔다 (객체의 '10' 같은 숫자 키는 앞으로 정렬된다)
// 2026-07-01 행정구역 개편으로 오피넷 시도코드 07(전남)·16(광주)가 없어지고 20(전남광주)이 생겼다
// (오피넷 지역코드 문서 https://www.opinet.co.kr/user/custapi/openApiInfoDtl.do?apiId=5, 에너지플랫폼뉴스 2026-07-03 기사).
// 07·16으로는 시도 평균가·최저가가 빈 응답으로 오므로 20만 받는다.
const SIDO_LIST = [
  ['01', '서울'], ['15', '인천'], ['02', '경기'], ['03', '강원'], ['04', '충북'], ['05', '충남'], ['17', '대전'], ['19', '세종'],
  ['06', '전북'], ['20', '전남광주'], ['08', '경북'], ['14', '대구'], ['09', '경남'], ['10', '부산'], ['18', '울산'], ['11', '제주'],
];
const SIDO = Object.fromEntries(SIDO_LIST);
const BRAND = {
  SKE: 'SK에너지', GSC: 'GS칼텍스', HDO: 'HD현대오일뱅크', SOL: 'S-OIL', RTX: '고속도로알뜰',
  RTE: '자영알뜰', RTO: '자영알뜰', // 안내 문서에는 RTE, 실제 자료에는 RTO로 온다
  NHO: '농협알뜰', ETC: '자가상표', E1G: 'E1', SKG: 'SK가스',
};

if (!KEY) {
  console.log('OPINET_KEY가 없습니다. 저장소 Settings → Secrets → Actions에 OPINET_KEY를 등록하세요. 이번에는 건너뜁니다.');
  process.exit(0);
}

const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAUSE = Number(process.env.FUEL_PAUSE ?? 1000); // 호출 사이 쉬는 시간 (시험할 때만 줄임)
let calls = 0;
const today = () => kst().slice(0, 10);
const readJson = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

/* 하루 호출 기록 (fuel-usage.json): 한도를 넘기지 않으려고 회차마다 쌓는다 */
const BUDGET = Number(process.env.FUEL_BUDGET) || 1200;
// 이번 회차 예상 호출 수: 시군구는 실제 지역 수 × 2제품 (+ 지역 목록을 새로 받을 때 17회)
const areaN = Object.keys(readJson('fuel-areas.json')?.areas ?? {}).length;
const NEED = { sido: 25, sigun: 30, debug: 5, census: 20 }; // census는 남은 몫만큼만 쓴다
const usage = (() => {
  const u = readJson('fuel-usage.json');
  return u?.date === today() ? u : { date: today(), budget: BUDGET, calls: 0, limitAt: null, runs: [] };
})();
function saveUsage(mode, ok, note) {
  usage.budget = BUDGET;
  usage.calls += calls;
  usage.runs.push({ at: kst().slice(11), mode, calls, ok, ...(note ? { note } : {}) });
  writeFileSync('fuel-usage.json', JSON.stringify(usage, null, 1));
}

async function api(path, params) {
  const q = new URLSearchParams({ out: 'json', code: KEY, ...params });
  for (let i = 0; i < 3; i++) {
    calls++;
    try {
      const r = await fetch(`${API}${path}?${q}`, { headers: { 'User-Agent': 'safety-briefing-data/1.0' } });
      const t = await r.text();
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${t.slice(0, 200)}`);
      let d;
      try {
        d = JSON.parse(t);
      } catch {
        throw new Error(`JSON 아님: ${t.slice(0, 200)}`);
      }
      const oil = d?.RESULT?.OIL;
      if (!Array.isArray(oil)) throw new Error(`형식이 다름: ${t.slice(0, 200)}`);
      await sleep(PAUSE); // 짧은 시간에 몰아서 부르면 막힐 수 있어 1초씩 띄운다
      return oil;
    } catch (e) {
      console.log(`  ${path} ${JSON.stringify(params)} 실패 (${i + 1}/3): ${e.message}`);
      await sleep(1500 * (i + 1));
    }
  }
  throw new Error(`${path} 호출 실패`);
}

const num = (v) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
// 지번 주소 '경기 평택시 비전동 811-1' / '경기 수원시 장안구 정자동 1' / '경기 평택시 안중읍 현화리 1' → 비전동 · 정자동 · 안중읍
function dongOf(adr) {
  const t = String(adr ?? '').replace(/\s+/g, ' ').trim().split(' ');
  for (let i = 2; i < t.length; i++) if (/^[가-힣0-9·.]+(동|읍|면|가)$/.test(t[i]) && !/(시|군|구)$/.test(t[i])) return t[i];
  return '';
}
const station = (o) => ({
  id: String(o.UNI_ID ?? ''),
  name: String(o.OS_NM ?? '').trim(),
  brand: BRAND[o.POLL_DIV_CD] ?? '', // 모르는 코드는 화면에 그대로 나가지 않게 비워 둔다
  price: num(o.PRICE),
  addr: String(o.NEW_ADR || o.VAN_ADR || '').replace(/\s+/g, ' ').trim(),
  ...(dongOf(o.VAN_ADR) ? { dong: dongOf(o.VAN_ADR) } : {}),
  ...toGps(num(o.GIS_X_COOR), num(o.GIS_Y_COOR)),
});
const low = async (prodcd, area, cnt) =>
  (await api('lowTop10.do', { prodcd, cnt: String(cnt), ...(area ? { area } : {}) })).map(station).filter((s) => s.name && s.price);

async function sido() {
  const avg = {};
  for (const o of await api('avgAllPrice.do', {})) {
    if (PRODS[o.PRODCD]) avg[o.PRODCD] = { price: num(o.PRICE), diff: num(o.DIFF), date: String(o.TRADE_DT ?? '') };
  }
  // 전국 평균가는 항상 있어야 한다: 비어 있으면 한도 초과이므로 더 부르지 않고 바로 멈춘다
  if (!avg.B027) throw new Error('전국 평균가가 빈 응답 — 하루 호출 한도 초과로 보입니다.');
  const sidoAvg = {};
  for (const p of Object.keys(PRODS)) {
    for (const o of await api('avgSidoPrice.do', { prodcd: p })) {
      const cd = String(o.SIDOCD ?? '');
      if (!SIDO[cd]) continue;
      (sidoAvg[cd] ??= {})[p] = { price: num(o.PRICE), diff: num(o.DIFF) };
    }
  }
  const top = { '00': {} };
  for (const p of Object.keys(PRODS)) top['00'][p] = await low(p, '', 20);
  for (const [cd] of SIDO_LIST) {
    top[cd] = {};
    for (const p of Object.keys(PRODS)) top[cd][p] = await low(p, cd, 20);
  }
  // 오피넷은 하루 한도를 넘거나 막히면 오류 대신 빈 목록을 준다 → 빈 자료로 덮어쓰지 않는다
  const emptyTop = Object.values(top).filter((t) => !t.B027?.length).length;
  if (!avg.B027 || !top['00'].B027.length || emptyTop > 3) throw new Error(`빈 응답 (평균가 ${avg.B027 ? '있음' : '없음'}, 빈 지역 ${emptyTop}곳) — 하루 호출 한도 초과 또는 키 문제로 보입니다.`);
  const out = {
    updated: kst(),
    source: '오피넷(한국석유공사) 유가정보 API',
    prods: PRODS,
    avg,
    sido: SIDO_LIST.map(([code, name]) => ({ code, name, avg: sidoAvg[code] ?? {} })),
    top,
  };
  writeFileSync('fuel.json', JSON.stringify(out));
  console.log(`fuel.json 저장: 호출 ${calls}회`);
}

/* 시군구 목록은 거의 바뀌지 않으므로 fuel-areas.json에 두고 7일마다 새로 받는다 (회차마다 16회 절약) */
async function areaList() {
  const c = readJson('fuel-areas.json');
  const age = c?.updated ? (Date.now() - Date.parse(c.updated.replace(' ', 'T') + ':00+09:00')) / 864e5 : 99;
  // 시도 목록이 바뀌면(예: 전남·광주 → 전남광주 20) 7일이 지나지 않았어도 새로 받는다
  const haveSido = new Set(Object.values(c?.areas ?? {}).map((a) => a.sido));
  const covered = SIDO_LIST.every(([cd]) => haveSido.has(cd));
  if (c?.areas && Object.keys(c.areas).length > 150 && age < 7 && covered) return c.areas;
  const areas = {};
  for (const [cd] of SIDO_LIST) {
    const list = await api('areaCode.do', { area: cd });
    // 서울 지역 목록부터 비어 있으면 한도 초과: 남은 15번을 부르지 않고 멈춘다
    if (cd === SIDO_LIST[0][0] && !list.length) {
      if (c?.areas) return c.areas;
      throw new Error('시군구 목록이 빈 응답 — 하루 호출 한도 초과로 보입니다.');
    }
    for (const o of list) {
      const ac = String(o.AREA_CD ?? '');
      if (ac.length === 4) areas[ac] = { sido: cd, name: String(o.AREA_NM ?? '').trim() };
    }
  }
  const sidoN = new Set(Object.values(areas).map((a) => a.sido)).size;
  if (sidoN >= 15) writeFileSync('fuel-areas.json', JSON.stringify({ updated: kst(), areas }));
  else if (c?.areas) return c.areas; // 새로 받은 목록이 모자라면 예전 목록을 쓴다
  return areas;
}

// 시군구별 최저가: 하루에 다 못 받아도 받은 곳까지 저장하고, 다음 회차에 오래된 곳부터 이어 받는다.
// (오피넷 한도가 중간에 차면 연속 빈 응답 5번에서 멈춰 호출을 아낀다)
const SIGUN_FRESH_H = Number(process.env.SIGUN_FRESH_H) || 60; // 이 시간 안에 받은 곳은 다시 받지 않는다 (약 3일에 한 바퀴)
const SIGUN_PER_DAY = Number(process.env.SIGUN_PER_DAY) || 75; // 하루 시군구 호출 상한 (오피넷 하루 한도가 약 300회로 보여 실시간 조회 몫을 남김)
async function sigun() {
  const areas = await areaList();
  const prev = readJson('fuel-sigun.json');
  const old = prev?.areas ?? {};
  const age = (ac) => (old[ac]?.at ? (Date.now() - Date.parse(old[ac].at.replace(' ', 'T') + ':00+09:00')) / 36e5 : 1e9);
  const todo = Object.keys(areas)
    .filter((ac) => age(ac) >= SIGUN_FRESH_H)
    .sort((x, y) => age(y) - age(x));
  if (!todo.length) {
    console.log('시군구 자료가 모두 최근 것이라 건너뜁니다.');
    return;
  }
  const out = { updated: prev?.updated ?? kst(), source: '오피넷(한국석유공사) 유가정보 API', prod: 'B027', areas: {} };
  // 지금 목록에 있는 시군구만 남긴다 (예전 자료는 그대로 두고 새로 받은 곳만 바꿈)
  for (const ac of Object.keys(areas)) if (old[ac]?.top?.length) out.areas[ac] = { ...old[ac], ...areas[ac] };
  let got = 0;
  let empty = 0;
  let stopped = false;
  for (const ac of todo) {
    const a = areas[ac];
    const sigDay = usage.runs.filter((r) => r.mode === 'sigun').reduce((a, r) => a + r.calls, 0) + calls;
    if (sigDay >= SIGUN_PER_DAY) {
      console.log(`  오늘 시군구 호출 ${sigDay}회 — 하루 몫을 다 써서 멈춥니다 (남은 곳은 내일).`);
      break;
    }
    if (usage.calls + calls >= BUDGET - 5) {
      console.log(`  하루 수집 상한 ${BUDGET}회에 닿아 멈춥니다 (남은 곳은 다음 회차에).`);
      break;
    }
    try {
      const top = await low('B027', ac, 20);
      if (top.length) {
        out.areas[ac] = { ...a, top, at: kst() };
        got++;
        empty = 0;
      } else if (++empty >= 5) {
        stopped = true;
        break;
      }
    } catch (e) {
      console.log(`  ${a.name} 건너뜀: ${e.message}`);
    }
  }
  if (got) {
    out.updated = kst();
    writeFileSync('fuel-sigun.json', JSON.stringify(out));
  }
  const have = Object.keys(out.areas).length;
  const total = Object.keys(areas).length;
  console.log(`fuel-sigun.json ${got ? '저장' : '그대로'}: 이번에 ${got}곳 새로 받음, 자료 있는 시군구 ${have}/${total}곳, 호출 ${calls}회`);
  if (stopped) throw new Error(`시군구 ${got}곳 받은 뒤 연속 빈 응답 — 하루 호출 한도 초과로 보입니다. 남은 ${todo.length - got}곳은 다음 회차에 이어 받습니다.`);
}

/* ───────── 행정동별 주유소 수 (census) ───────── */
const CENSUS_R = 5000; // 오피넷 aroundAll 최대 반경
const CENSUS_PER_DAY = Number(process.env.CENSUS_PER_DAY) || 40;
const CENSUS_REST_DAYS = 60;
const toKatec = (lat, lng) => proj4('WGS84', KATEC, [lng, lat]);
function inRing(pt, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i][1] > pt[1] !== r[j][1] > pt[1] && pt[0] < ((r[j][0] - r[i][0]) * (pt[1] - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
}
const inPolys = (pt, polys) => polys.some((poly) => inRing(pt, poly[0]) && !poly.slice(1).some((h) => inRing(pt, h)));
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = dx || dy ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
/* 동·읍 경계를 빈틈없이 덮는 반경 5km 원들 (벌집 배치: 가로 √3·R, 세로 1.5·R 간격이면 빈틈이 없다) */
function censusTiles(shapes) {
  const S = shapes.map((s) => {
    const rings = s.polys.map((p) => p[0].map(([x, y]) => toKatec(y, x)));
    const b = [1e12, 1e12, -1e12, -1e12];
    for (const r of rings) for (const [X, Y] of r) { b[0] = Math.min(b[0], X); b[1] = Math.min(b[1], Y); b[2] = Math.max(b[2], X); b[3] = Math.max(b[3], Y); }
    return { rings, b };
  });
  const R = CENSUS_R, dx = Math.sqrt(3) * R, dy = 1.5 * R;
  const g = [1e12, 1e12, -1e12, -1e12];
  for (const s of S) { g[0] = Math.min(g[0], s.b[0]); g[1] = Math.min(g[1], s.b[1]); g[2] = Math.max(g[2], s.b[2]); g[3] = Math.max(g[3], s.b[3]); }
  const hit = (pt, s) => s.rings.some((r) => inRing(pt, r) || r.some((q, i) => i > 0 && segDist(pt, r[i - 1], q) <= R));
  const tiles = [];
  for (let j = 0, y = g[1]; y <= g[3] + R; y += dy, j++)
    for (let x = g[0] + (j % 2 ? dx / 2 : 0); x <= g[2] + R; x += dx)
      if (S.some((s) => x > s.b[0] - R && x < s.b[2] + R && y > s.b[1] - R && y < s.b[3] + R && hit([x, y], s))) tiles.push([Math.round(x), Math.round(y)]);
  return tiles;
}
/* 세어 둔 주유소 위치를 동·읍 경계에 넣어 fuel-dong.json의 주유소 수를 채운다 */
function applyCensus(st, shapesFile, dong, at) {
  // 다 셌다: 주유소를 동·읍 경계에 넣어 센다
  const pts = Object.values(st.stations).map(([x, y]) => toGps(x, y)).filter((p) => p.lat != null).map((p) => [p.lng, p.lat]);
  const count = new Map();
  for (const s of shapesFile.shapes) {
    const xs = s.polys.flatMap((p) => p[0].map((q) => q[0])), ys = s.polys.flatMap((p) => p[0].map((q) => q[1]));
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    count.set(`${s.sido}|${s.sgg}|${s.name}`, pts.filter((p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1 && inPolys(p, s.polys)).length);
  }
  // 오피넷 결과에 개수 상한이 있어 잘린 것으로 보이면(같은 최댓값이 여러 원에서 나옴) '빠짐없이 셈'으로 표시하지 않는다
  const maxN = Math.max(0, ...st.tileN);
  const atMax = st.tileN.filter((n) => n === maxN).length;
  const complete = !(maxN >= 10 && atMax >= 3); // 실제로는 가장 많은 원(도심)이 여러 개 똑같을 일이 드물다
  if (!complete) console.log(`주의: 원 ${atMax}개가 똑같이 ${maxN}곳 — 오피넷 결과 상한으로 잘렸을 수 있어 주유소 0곳 표시(회색)는 쓰지 않습니다.`);
  let zero = 0;
  for (const [sido, area] of Object.entries(dong.sido))
    for (const [sgg, rows] of Object.entries(area))
      for (const r of rows) {
        const n = count.get(`${sido}|${sgg}|${r[0]}`);
        r[3] = n ?? null; // 면은 세지 않음 (앱에서 네이버 지도 검색으로 안내)
        if (n === 0) zero++;
      }
  dong.census = { at, complete, stations: pts.length };
  writeFileSync('fuel-dong.json', JSON.stringify(dong));
  console.log(`fuel-dong.json 주유소 수 저장: 주유소 ${pts.length}곳, 주유소 없는 동·읍 ${zero}곳, 빠짐없이 셈: ${complete}`);
}
async function census() {
  const shapesFile = readJson('dong-shapes.json');
  const dong = readJson('fuel-dong.json');
  if (!shapesFile?.shapes?.length || !dong?.sido) throw new Error('dong-shapes.json / fuel-dong.json이 없습니다 (scripts/dong-build.mjs로 먼저 만드세요).');
  let st = readJson('fuel-census.json');
  const daysSince = (d) => (Date.now() - Date.parse(`${d}T00:00:00+09:00`)) / 864e5;
  if (st?.finished && st.base === shapesFile.base && daysSince(st.finished) < CENSUS_REST_DAYS) {
    // 쉬는 중에 fuel-dong.json을 다시 만들어 주유소 수가 비었으면, 세어 둔 결과를 호출 없이 다시 넣는다
    if (!dong.census) applyCensus(st, shapesFile, dong, st.finished);
    console.log(`행정동 주유소 수: ${st.finished}에 다 세어 쉬는 중 (${CENSUS_REST_DAYS}일마다 다시 셈). 호출 없음.`);
    return;
  }
  if (!st || st.base !== shapesFile.base || st.finished) {
    const tiles = censusTiles(shapesFile.shapes);
    st = { base: shapesFile.base, started: today(), finished: null, tiles, next: 0, tileN: [], stations: {} };
    console.log(`행정동 주유소 수: 새로 세기 시작 (원 ${tiles.length}개)`);
  }
  const cenDay = usage.runs.filter((r) => r.mode === 'census').reduce((a, r) => a + r.calls, 0);
  const room = Math.min(CENSUS_PER_DAY - cenDay, BUDGET - usage.calls - 5);
  let used = 0;
  // 빈 원(바다 쪽 등)이 정말 비었는지, 한도 초과로 빈 것인지 가린다. 한도 초과는 그날 계속되므로
  // 빈 원을 모아 두었다가 다음 원에 주유소가 나오면 '진짜 빈 원'으로 확정하고, 8개가 쌓이면 전국 평균가로 확인한다.
  let pend = [];
  const confirm = async () => {
    if (!pend.length) return;
    const before = calls;
    const avg = await api('avgAllPrice.do', {});
    used += calls - before;
    if (!avg.length) {
      st.next = pend[0]; // 한도 초과 뒤의 빈 원은 세지 않은 것으로 되돌린다
      pend = [];
      throw new Error('aroundAll 빈 응답 + 전국 평균가 빈 응답 — 하루 호출 한도 초과로 보입니다.');
    }
    pend = [];
  };
  try {
    while (st.next < st.tiles.length && used < room) {
      const [x, y] = st.tiles[st.next];
      const before = calls;
      const oil = await api('aroundAll.do', { x: String(x), y: String(y), radius: String(CENSUS_R), prodcd: 'B027', sort: '2' });
      used += calls - before;
      for (const o of oil) {
        const id = String(o.UNI_ID ?? '');
        const sx = num(o.GIS_X_COOR), sy = num(o.GIS_Y_COOR);
        if (id && sx && sy) st.stations[id] = [Math.round(sx), Math.round(sy)];
      }
      st.tileN[st.next] = oil.length;
      if (oil.length) pend = []; // 주유소가 나왔으니 한도 안: 앞의 빈 원들은 진짜 빈 원
      else pend.push(st.next);
      st.next++;
      if (pend.length >= 8) await confirm();
    }
    await confirm(); // 끝에 남은 빈 원도 확인
  } finally {
    writeFileSync('fuel-census.json', JSON.stringify(st));
  }
  console.log(`행정동 주유소 수: 원 ${st.next}/${st.tiles.length}개 셈, 주유소 ${Object.keys(st.stations).length}곳 (이번 호출 ${used}회)`);
  if (st.next < st.tiles.length) return;

  applyCensus(st, shapesFile, dong, today());
  st.finished = today();
  writeFileSync('fuel-census.json', JSON.stringify(st));
}

async function debug() {
  // 키는 찍지 않고 응답 모양만 본다
  const show = async (path, params) => {
    const q = new URLSearchParams({ out: 'json', code: KEY, ...params });
    const r = await fetch(`${API}${path}?${q}`);
    const t = await r.text();
    console.log(`DBG [${path} ${JSON.stringify(params)}] ${r.status} len=${t.length} body=${JSON.stringify(t.replace(/\s+/g, ' ').slice(0, 1500))}`);
    await sleep(3000);
  };
  await show('lowTop10.do', { prodcd: 'B027', area: '02', cnt: '2' });
  await show('aroundAll.do', { x: '302043.8781', y: '564561.1446', radius: '3000', prodcd: 'B027', sort: '1' });
  await show('detailById.do', { id: 'A0005277' });
  await show('avgRecentPrice.do', { prodcd: 'B027' });
  await show('searchByName.do', { osnm: '대자', area: '02' });
}

if (MODE !== 'debug' && !process.env.FUEL_FORCE) {
  // 한도 초과를 본 뒤 3시간 안에는 다시 부르지 않는다 (오피넷 한도가 풀리는 시각을 몰라 하루 몇 번 다시 해 본다)
  const sinceLimit = usage.limitAt ? (Date.parse(`${usage.date}T${usage.limitAt}:00+09:00`) - Date.now()) / -36e5 : 99;
  if (sinceLimit < 3) {
    console.log(`오늘 ${usage.limitAt}에 오피넷 한도 초과가 확인되어 건너뜁니다 (3시간 뒤 회차에 다시 시도).`);
    process.exit(0);
  }
  // 오늘 이미 받은 전국·시도 자료는 다시 받지 않는다
  if (MODE === 'sido' && usage.runs.some((r) => r.mode === 'sido' && r.ok)) {
    console.log('오늘 전국·시도 자료는 이미 받았습니다.');
    process.exit(0);
  }
  if (usage.calls + NEED[MODE] > BUDGET) {
    console.log(`오늘 수집 호출 ${usage.calls}회 + 이번 예상 ${NEED[MODE]}회가 하루 상한 ${BUDGET}회를 넘어 건너뜁니다 (실시간 조회 몫 보호).`);
    process.exit(0);
  }
}

try {
  await (MODE === 'debug' ? debug() : MODE === 'sigun' ? sigun() : MODE === 'census' ? census() : sido());
  if (MODE !== 'debug') {
    usage.limitAt = null;
    saveUsage(MODE, true);
  }
} catch (e) {
  console.log(`실패: ${e.message} (호출 ${calls}회) — 기존 파일은 그대로 둡니다.`);
  if (MODE !== 'debug') {
    const limit = /한도/.test(e.message);
    if (limit) usage.limitAt = kst().slice(11);
    saveUsage(MODE, false, limit ? '한도 초과로 보임' : e.message.slice(0, 120));
  }
  // 기존 파일이 없을 때만 실패로 표시 (있으면 다음 회차에 다시 시도)
  process.exit(MODE === 'census' || existsSync(MODE === 'sigun' ? 'fuel-sigun.json' : 'fuel.json') ? 0 : 1);
}
