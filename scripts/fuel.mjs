// 주유소 최저가 자료 만들기 (오피넷 무료 API → fuel.json, fuel-sigun.json)
// 실행: OPINET_KEY=... node scripts/fuel.mjs [sido|sigun]
//   sido : 전국·시도 평균가 + 전국·시도별 최저가 주유소 20곳 (휘발유·경유)  → fuel.json
//   sigun: 시군구별 휘발유 최저가 주유소 20곳                              → fuel-sigun.json
// 하루 호출 수: sido 39회 × 2번 + sigun 약 250회 × 1번 ≈ 330회 (오피넷 무료 API 하루 한도 안쪽으로 맞춤)
import { writeFileSync, existsSync } from 'node:fs';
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
const PRODS = { B027: '휘발유', D047: '경유' };
// 순서를 지키려고 배열로 둔다 (객체의 '10' 같은 숫자 키는 앞으로 정렬된다)
const SIDO_LIST = [
  ['01', '서울'], ['15', '인천'], ['02', '경기'], ['03', '강원'], ['04', '충북'], ['05', '충남'], ['17', '대전'], ['19', '세종'],
  ['06', '전북'], ['07', '전남'], ['16', '광주'], ['08', '경북'], ['14', '대구'], ['09', '경남'], ['10', '부산'], ['18', '울산'], ['11', '제주'],
];
const SIDO = Object.fromEntries(SIDO_LIST);
const BRAND = {
  SKE: 'SK에너지', GSC: 'GS칼텍스', HDO: 'HD현대오일뱅크', SOL: 'S-OIL', RTE: '자영알뜰', RTX: '고속도로알뜰',
  NHO: '농협알뜰', ETC: '자가상표', E1G: 'E1', SKG: 'SK가스',
};

if (!KEY) {
  console.log('OPINET_KEY가 없습니다. 저장소 Settings → Secrets → Actions에 OPINET_KEY를 등록하세요. 이번에는 건너뜁니다.');
  process.exit(0);
}

const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let calls = 0;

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
      await sleep(1000); // 짧은 시간에 몰아서 부르면 막힐 수 있어 1초씩 띄운다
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
const station = (o) => ({
  id: String(o.UNI_ID ?? ''),
  name: String(o.OS_NM ?? '').trim(),
  brand: BRAND[o.POLL_DIV_CD] ?? String(o.POLL_DIV_CD ?? ''),
  price: num(o.PRICE),
  addr: String(o.NEW_ADR || o.VAN_ADR || '').replace(/\s+/g, ' ').trim(),
  ...toGps(num(o.GIS_X_COOR), num(o.GIS_Y_COOR)),
});
const low = async (prodcd, area, cnt) =>
  (await api('lowTop10.do', { prodcd, cnt: String(cnt), ...(area ? { area } : {}) })).map(station).filter((s) => s.name && s.price);

async function sido() {
  const avg = {};
  for (const o of await api('avgAllPrice.do', {})) {
    if (PRODS[o.PRODCD]) avg[o.PRODCD] = { price: num(o.PRICE), diff: num(o.DIFF), date: String(o.TRADE_DT ?? '') };
  }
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
  const emptyTop = Object.values(top).filter((t) => !t.B027?.length || !t.D047?.length).length;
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

async function sigun() {
  const areas = {};
  for (const [cd] of SIDO_LIST) {
    const list = await api('areaCode.do', { area: cd });
    for (const o of list) {
      const ac = String(o.AREA_CD ?? '');
      if (ac.length === 4) areas[ac] = { sido: cd, name: String(o.AREA_NM ?? '').trim() };
    }
  }
  const out = { updated: kst(), source: '오피넷(한국석유공사) 유가정보 API', prod: 'B027', areas: {} };
  for (const [ac, a] of Object.entries(areas)) {
    try {
      out.areas[ac] = { ...a, top: await low('B027', ac, 20) };
    } catch (e) {
      console.log(`  ${a.name} 건너뜀: ${e.message}`);
    }
  }
  for (const [ac, a] of Object.entries(out.areas)) if (!a.top.length) delete out.areas[ac];
  const sidoN = new Set(Object.values(areas).map((a) => a.sido)).size;
  const got = Object.keys(out.areas).length;
  if (sidoN < 15 || got < Object.keys(areas).length * 0.8) throw new Error(`시군구 자료가 모자라 저장하지 않습니다 (시도 ${sidoN}곳, 시군구 ${got}/${Object.keys(areas).length}곳) — 하루 호출 한도 초과로 보입니다.`);
  writeFileSync('fuel-sigun.json', JSON.stringify(out));
  console.log(`fuel-sigun.json 저장: 시군구 ${Object.keys(out.areas).length}곳, 호출 ${calls}회`);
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

try {
  await (MODE === 'debug' ? debug() : MODE === 'sigun' ? sigun() : sido());
} catch (e) {
  console.log(`실패: ${e.message} (호출 ${calls}회) — 기존 파일은 그대로 둡니다.`);
  // 기존 파일이 없을 때만 실패로 표시 (있으면 다음 회차에 다시 시도)
  process.exit(existsSync(MODE === 'sigun' ? 'fuel-sigun.json' : 'fuel.json') ? 0 : 1);
}
