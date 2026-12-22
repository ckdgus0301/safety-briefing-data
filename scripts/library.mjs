// 안전보건 자료실 목록 만들기 → library/*.json
// 사용: node scripts/library.mjs            (목록을 새로 받고, 새 자료의 파일 정보는 최대 1,500건까지 확인)
//       node scripts/library.mjs --files 0  (파일 정보 확인 없이 목록만)
// 자료: 안전보건공단 산업안전포털(portal.kosha.or.kr)의 공개 목록과 이 저장소의 accidents.json(고용노동부 안내).
// 제목·등록일·파일 번호만 담는다. 파일은 담지 않고, 앱에서 누르면 포털의 원문 주소가 열린다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const B = 'https://portal.kosha.or.kr';
const DIR = new URL('../library/', import.meta.url);
const ROOT = new URL('../', import.meta.url);
const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
const MAX_FILES = arg('--files', 1500); // 한 번에 파일 정보를 확인할 최대 건수
const T0 = Date.now();
const LIMIT_MS = arg('--minutes', 25) * 60e3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const ymd = (s) => Number(String(s ?? '').replace(/\D/g, '').slice(0, 8)) || 0;

async function req(path, init) {
  let err;
  for (let i = 0; i < 4; i++) {
    try {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 60000);
      try {
        const r = await fetch(B + path, { ...init, method: 'POST', signal: c.signal, headers: { Referer: `${B}/archive`, ...init.headers } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.json();
      } finally {
        clearTimeout(t);
      }
    } catch (e) {
      err = e;
      await sleep(1500 * (i + 1));
    }
  }
  throw new Error(`${path}: ${err?.message}`);
}
const post = (path, body) => req(path, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/* ───────── 1) 안전보건 자료실(전체 자료): OPS·교안·동영상·책자·스티커 등 ───────── */
const MEDIA = '/api/portal24/bizV/p/VCPDG01007/selectMediaList';
const NO_CTGR = Object.fromEntries([1, 2, 3, 4, 5].flatMap((n) => [[`ctgr0${n}`, 0], [`arrCtgrStr0${n}`, '']]));
async function media(shpCd) {
  const ROWS = 200;
  const q = (page) => post(MEDIA, { ...NO_CTGR, startDt: '20000101', endDt: `${new Date().getFullYear() + 1}1231`, searchType: 'all', searchVal: '', selectPeriod: '1', page, rowsPerPage: ROWS, shpCd }).then((r) => r.payload);
  const first = await q(1);
  let list = first.list;
  for (let p = 2; p <= Math.ceil(first.totalCount / ROWS); p++) list = list.concat((await q(p)).list);
  if (list.length < first.totalCount * 0.98) throw new Error(`${shpCd}: 개수가 맞지 않습니다 ${list.length}/${first.totalCount}`);
  return list;
}

/* ───────── 2) 게시판: 재해사례·재해조사보고서·산업재해 현황 등 ───────── */
async function board(bbsId) {
  const q = (page, rows) =>
    req('/api/compn24/auth/stdtboard/process.do', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', chnlid: 'portal24' },
      body: `_JSON=${encodeURIComponent(
        encodeURIComponent(
          JSON.stringify({
            common: { frontInfo: { viewId: '', menuId: '', siteId: '' }, frontAuthKey: '', auth: {}, securityInfo: {}, data: { pagingInfo: null, whereId: null, tboard: { systemCd: '20', channel: 'web', bbsId, bbsGrpId: '', serviceId: 'basicAccess' } } },
            service: {
              info: { id: '', type: '' },
              data: {
                searchDefaultCndGrid: [{ orPstNm: '', orPstCn: '', curPageCo: page, recodePageCo: rows, rowsPerPage: rows, pstSeCd: '1200001', atcflCntSrchYn: 'N', artclNoList: [], pstNoOrder: 'Y', isDesc: 'Y', sortType: '01', sortOrder: '1', isAddPstCn: 'N' }],
                searchArtclCndGrid: [],
              },
            },
          }),
        ),
      )}`,
    }).then((r) => {
      if (!r.response) throw new Error(`게시판 응답 없음: ${r.message ?? ''}`);
      return r.response;
    });
  const ROWS = 400;
  const first = await q(1, ROWS);
  const total = Number(first.totalNormalCnt ?? first.totalCnt);
  let list = first.bbsPstGrid ?? [];
  for (let p = 2; p <= Math.ceil(total / ROWS); p++) list = list.concat((await q(p, ROWS)).bbsPstGrid ?? []);
  if (list.length < total * 0.98) throw new Error(`${bbsId}: 개수가 맞지 않습니다 ${list.length}/${total}`);
  return list;
}

/* ───────── 3) 파일 정보(순번·형식·크기) ───────── */
async function fileInfo(no) {
  let list = [];
  // 붐빌 때 빈 답을 주는 일이 있어 비어 있으면 한 번 더 묻는다
  for (let i = 0; i < 2 && !list.length; i++) {
    if (i) await sleep(500);
    list = (await post('/api/portal24/bizA/p/files/getFileList', { fileId: no, fileUploadType: '02', atcflTaskColNm: 'lastFile', atcflSeTaskComCdNm: 'Y' })).payload ?? [];
  }
  return list
    .filter((f) => f.delYn !== 'Y')
    .sort((a, b) => (a.sortSeq ?? a.atcflSeq) - (b.sortSeq ?? b.atcflSeq))
    .slice(0, 12)
    .map((f) => `${f.atcflSeq}:${String(f.atcflExtnNm ?? '').toLowerCase()}:${Math.max(1, Math.round(Number(f.atcflSz) / 1024))}`)
    .join('|');
}

/* ───────── 분류 ───────── */
// 종류: 이름과 여는 방법. f=파일(포털 내려받기) p=게시판 글 u=주소
const KINDS = [
  ['OPS', 'f'], // 0
  ['교안(PPT)', 'f'],
  ['동영상', 'f'],
  ['애니메이션', 'f'],
  ['책자', 'f'], // 4
  ['스티커', 'f'],
  ['포스터', 'f'],
  ['리플릿', 'f'],
  ['현수막', 'f'],
  ['기타 자료', 'f'], // 9
  ['VR', 'f'],
  ['KOSHA GUIDE', 'f'], // 11
  ['중대재해 자료실', 'p', 'B2025080400001'],
  ['산업재해 현황', 'p', 'B2025022104018'],
  ['통계 인포그래픽', 'p', 'B2025022104019'],
  ['중대재해 사고백서', 'p', 'B2025022104001'],
  ['이슈리포트', 'p', 'B2025022104015'],
  ['국제동향', 'p', 'B2025022104016'],
  ['재해조사보고서', 'p', 'B2026031000001'],
  ['건설업', 'p', 'B2025022104003'],
  ['제조업', 'p', 'B2025022104002'],
  ['조선업', 'p', 'B2025022104004'],
  ['서비스업', 'p', 'B2025022104005'],
  ['공공기관', 'p', 'B2025022104010'],
  ['중대산업사고', 'p', 'B2025022104009'],
  ['질식·중독', 'p', 'B2025022104008'],
  ['직업병', 'p', 'B2025022104007'],
  ['재해사례집', 'p', 'B2025022104012'],
  ['재해사례집', 'p', 'B2025022104011'],
  ['재해사례집', 'p', 'B2025022104014'],
  ['재해사례집', 'p', 'B2025022104013'],
  ['고시', 'u'], // 31
  ['예규', 'u'],
  ['훈령', 'u'],
  ['고용노동부', 'u'], // 34
];
const kindOf = (name, bbs) => KINDS.findIndex((k) => k[0] === name && (!bbs || k[2] === bbs));
const SHP = { 12: 0, '07': 1, '02': 2, '05': 3, '01': 4, 13: 5, '09': 6, '06': 7, '04': 7, 21: 8, 18: 10 };
const LANGS = ['영어', '중국어', '베트남어', '태국어', '우즈베크어', '미얀마어', '스리랑카어', '네팔어', '몽골어', '캄보디아어', '벵골어', '인도네시아어', '라오스어', '파키스탄어', '키르기스어', '동티모르어', '타지크어', '기타 외국어'];
const LANG_KEY = ['영어', '중국', '베트남', '태국', '우즈베키스탄', '미얀마', '스리랑카', '네팔', '몽골', '캄보디아', '방글라데시', '인도네시아', '라오스', '파키스탄', '키르기스스탄', '동티모르', '타지키스탄', '기타국가'];
const langBits = (s) => LANG_KEY.reduce((n, k, i) => (String(s ?? '').includes(k) ? n | (1 << i) : n), 0);
const GUIDEBOOK = /가이드|매뉴얼|안내서|지침|규정|길잡이|체계\s*구축|편람|해설|업무\s*처리|표준\s*모델|운영\s*요령/;

/** 분류 이름과 담는 규칙 (한 자료가 두 분류에 들어갈 수 있다) */
const CATS = {
  policy: '정책동향',
  reg: '규정 및 지침',
  guide: '안전지침',
  edu: '안전보건교육',
  ops: 'OPS',
  case: '재해사례',
  sign: '안전보건표지',
  rule: '안전수칙',
  book: '책자',
  etc: '기타',
};
const out = Object.fromEntries(Object.keys(CATS).map((c) => [c, []]));
const put = (cat, row) => out[cat].push(row);

/* ───────── 지난 결과: 파일 정보와 고용노동부 안내는 이어서 쓴다 ───────── */
const prev = new Map(); // 파일 번호 → 파일 정보
const prevRows = {};
if (existsSync(DIR)) {
  for (const c of Object.keys(CATS)) {
    const u = new URL(`${c}.json`, DIR);
    if (!existsSync(u)) continue;
    try {
      const d = JSON.parse(readFileSync(u, 'utf8'));
      prevRows[c] = d;
      for (const r of d.rows) if (d.kinds[r[2]]?.[1] === 'f' && r[4]) prev.set(r[3], r[4]);
    } catch (e) {
      console.error(`${c}.json 읽기 실패:`, e.message);
    }
  }
}
/** 받기에 실패한 부분은 지난 목록을 그대로 쓴다 */
const kept = [];
async function part(name, cats, isMine, go) {
  try {
    await go();
    const n = new Set(cats.flatMap((c) => out[c]).filter((r) => isMine(r[2])).map((r) => r[3])).size;
    console.log(`${name}: ${n}건 (${Math.round((Date.now() - T0) / 1000)}초)`);
  } catch (e) {
    console.error(`${name} 실패, 지난 목록 유지:`, e.message);
    kept.push(name);
    for (const c of cats) {
      const d = prevRows[c];
      if (!d) continue;
      for (const r of d.rows) {
        const k = d.kinds[r[2]];
        const i = KINDS.findIndex((x) => x[0] === k?.[0] && x[1] === k?.[1] && x[2] === k?.[2]);
        if (i >= 0 && isMine(i)) put(c, [r[0], r[1], i, ...r.slice(3)]);
      }
    }
  }
}

/* ───────── 받기 ───────── */
const mediaRows = [];
const isMedia = (i) => i <= 10;
await part('안전보건 자료실', ['edu', 'ops', 'sign', 'rule', 'book', 'reg', 'etc'], isMedia, async () => {
  const groups = await Promise.all(['12', '02', '01', '07', '10'].map(media));
  const seen = new Set();
  for (const x of groups.flat()) {
    if (seen.has(x.medSeq)) continue;
    seen.add(x.medSeq);
    const title = clean(x.medName);
    const link = String(x.ytbUrlAddr ?? '').trim();
    const no = String(x.contsAtcflNo ?? '').trim();
    if (!title || (!no && !/^https?:/.test(link))) continue; // 열 수 있는 파일이 없는 자료는 뺀다
    const kind = SHP[x.contsFbctnShpCd] ?? 9;
    // 검색용 낱말: 제목에 이미 있는 말은 뺀다
    const t = title.replace(/\s/g, '');
    const words = [...new Set(clean(x.medKeyword).split(/[,\s/·]+/))].filter((w) => w.length > 1 && w.length < 16 && !t.includes(w)).slice(0, 8).join(' ');
    // 파일과 함께 유튜브·VR 전용관 주소가 있으면 바로 볼 수 있게 따로 담는다
    const row = [title, ymd(x.contsRegYmd), kind, no || link, no ? (prev.get(no) ?? '') : '', langBits(x.langCrtrNtnltyNm), words, no && /^https?:\/\//.test(link) ? link : ''];
    mediaRows.push(row);
    if (kind === 0) put('ops', row);
    else if (kind === 1 || kind === 2 || kind === 3 || kind === 10) put('edu', row);
    else if (kind === 5 || kind === 8 || /표지(?!판\s*설치)/.test(title)) put('sign', row);
    else if (kind === 4) put(GUIDEBOOK.test(title) ? 'reg' : 'book', row);
    else put('etc', row);
    if (/수칙/.test(title)) put('rule', row);
  }
});

const boards = async (cat, list, since = 0) => {
  for (const [name, id] of list) {
    const k = kindOf(name, id);
    await part(`${name} 게시판`, [cat], (i) => i === k, async () => {
      const seen = new Set();
      for (const x of await board(id)) {
        const d = ymd(x.pstgYmd || x.regYmd);
        if (seen.has(x.pstNo) || d < since || x.useYn === 'N' || x.rlsYn === 'N') continue;
        seen.add(x.pstNo);
        put(cat, [clean(x.pstNm), d, k, x.pstNo]);
      }
    });
  }
};
await Promise.all([
  boards('policy', [['중대재해 자료실', 'B2025080400001'], ['산업재해 현황', 'B2025022104018'], ['통계 인포그래픽', 'B2025022104019'], ['중대재해 사고백서', 'B2025022104001'], ['이슈리포트', 'B2025022104015']]),
  boards('policy', [['국제동향', 'B2025022104016']], 20190101),
  boards('case', [['재해조사보고서', 'B2026031000001'], ['제조업', 'B2025022104002'], ['조선업', 'B2025022104004'], ['서비스업', 'B2025022104005'], ['공공기관', 'B2025022104010'], ['중대산업사고', 'B2025022104009']]),
  boards('case', [['건설업', 'B2025022104003']]),
  boards('case', [['질식·중독', 'B2025022104008'], ['직업병', 'B2025022104007'], ['재해사례집', 'B2025022104012'], ['재해사례집', 'B2025022104011'], ['재해사례집', 'B2025022104014'], ['재해사례집', 'B2025022104013']]),
]);

// 고용노동부 고시·예규·훈령 (국가법령정보센터 원문)
const K_RULE = [kindOf('고시'), kindOf('예규'), kindOf('훈령')];
await part('행정규칙', ['reg'], (i) => K_RULE.includes(i), async () => {
  const r = await post('/api/portal24/bizV/p/VCPDG07002/noticeGuideline', {});
  if (!r.payload?.list?.length) throw new Error('목록이 비었습니다');
  for (const x of r.payload.list) {
    const name = clean(x.lawName);
    const type = /예규/.test(x.lawPrmData) ? '예규' : /훈령/.test(x.lawPrmData) ? '훈령' : '고시';
    // 국가법령정보센터에서 이름으로 바로 여는 주소 (늘 현행 규정이 열린다)
    put('reg', [name, ymd(x.lawDate), kindOf(type), `https://www.law.go.kr/행정규칙/${name.replace(/\s/g, '')}`, `${clean(x.lawPrmData)} 제${clean(x.lawCode)}호`]);
  }
});

// KOSHA GUIDE(기술지원규정) 현행 목록
const K_GUIDE = kindOf('KOSHA GUIDE');
await part('KOSHA GUIDE', ['guide'], (i) => i === K_GUIDE, async () => {
  const q = (page) => post('/api/portal24/bizV/p/VCPDG08009/selectList', { techGdlnCtgryCd: '', techGdlnSttsSeCdIng: '1', techGdlnSttsSeCdDel: '0', startDt: null, endDt: null, searchType: 'all', searchVal: null, page, rowsPerPage: '100' }).then((r) => r.payload);
  const first = await q(1);
  let list = first.list;
  for (let p = 2; p <= Math.ceil(Number(first.totalCount) / first.list.length); p++) list = list.concat((await q(p)).list);
  if (list.length < Number(first.totalCount)) throw new Error(`개수가 맞지 않습니다 ${list.length}/${first.totalCount}`);
  for (const x of list) if (x.techGdlnOrgnlAtcflNo) put('guide', [`${x.techGdlnNo} ${clean(x.techGdlnNm)}`, ymd(x.techGdlnOfancYmd), K_GUIDE, x.techGdlnOrgnlAtcflNo, `${Number(x.techGdlnOrgnlAtcflNoSeq ?? 1)}:pdf:0`]);
});

// 고용노동부 안내: accidents.json 의 notices 를 계속 모아 둔다
const K_MOEL = kindOf('고용노동부');
{
  const seen = new Map();
  for (const r of prevRows.policy?.rows ?? []) if (prevRows.policy.kinds[r[2]]?.[0] === '고용노동부') seen.set(r[3], [r[0], r[1], K_MOEL, r[3]]);
  try {
    const acc = JSON.parse(readFileSync(new URL('accidents.json', ROOT), 'utf8'));
    for (const n of acc.notices ?? []) if (/^https?:\/\/([\w-]+\.)*(moel|korea|kosha)\.(go|or)?\.?kr\//.test(n.url ?? '') && !/\/list\.do$/.test(n.url)) seen.set(n.url, [clean(n.title), ymd(n.date), K_MOEL, n.url]);
  } catch (e) {
    console.error('accidents.json 읽기 실패:', e.message);
  }
  for (const r of seen.values()) put('policy', r);
}

/* ───────── 파일 정보 확인: 새 자료(최신 것부터) → 파일이 바뀌었을 수 있는 자료(최근 30일 것과, 나머지는 한 달에 한 번씩 돌아가며) ───────── */
if (kept.length > 5) {
  console.error(`대부분 받지 못해 그대로 둡니다: ${kept.join(', ')}`);
  process.exit(1);
}
{
  const mine = mediaRows.filter((r) => !/^http/.test(r[3])).sort((a, b) => b[1] - a[1]);
  const fresh = mine.filter((r) => !r[4]);
  const day = Math.floor(Date.now() / 864e5) % 30;
  const month = Number(new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10).replace(/-/g, ''));
  const turn = (no) => [...no].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7) % 30;
  const again = MAX_FILES ? mine.filter((r) => r[4] && (r[1] >= month || turn(r[3]) === day)) : [];
  const pick = fresh.slice(0, MAX_FILES).concat(again);
  let i = 0;
  let ok = 0;
  let bad = 0;
  let changed = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (i < pick.length && Date.now() - T0 < LIMIT_MS && bad < 40) {
        const r = pick[i++];
        try {
          const info = await fileInfo(r[3]);
          if (r[4] && info && info !== r[4]) changed++;
          if (info) r[4] = info;
          ok++;
          if (ok % 500 === 0) {
            console.log(`파일 정보 ${ok}/${pick.length} (${Math.round((Date.now() - T0) / 1000)}초)`);
            save();
          }
        } catch {
          bad++;
        }
      }
    }),
  );
  console.log(`파일 정보: 새 자료 ${fresh.length}건 · 다시 확인 ${again.length}건 가운데 ${ok}건 확인, 바뀐 것 ${changed}건, 실패 ${bad}건`);
}

/* ───────── 저장 ───────── */
function save() {
  mkdirSync(DIR, { recursive: true });
  const kst = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const cats = {};
  const recent = [];
  for (const [c, name] of Object.entries(CATS)) {
    const rows = out[c]
      .slice()
      .sort((a, b) => b[1] - a[1] || String(b[3]).localeCompare(String(a[3])))
      .map((r) => {
        const x = r.slice();
        while (x.length > 4 && (x[x.length - 1] === '' || x[x.length - 1] === 0)) x.pop();
        return x;
      });
    const text = JSON.stringify({ v: 1, cat: c, name, kinds: KINDS, langs: LANGS, rows });
    const u = new URL(`${c}.json`, DIR);
    if (!existsSync(u) || readFileSync(u, 'utf8') !== text) writeFileSync(u, text);
    cats[c] = { name, n: rows.length, ko: rows.filter((r) => !(r[5] > 0)).length, latest: rows[0]?.[1] ?? 0, size: Buffer.byteLength(text) };
    for (const r of rows.filter((r) => !(r[5] > 0)).slice(0, 25)) recent.push([c, ...r]);
  }
  const seen = new Set();
  const top = recent
    .sort((a, b) => b[2] - a[2])
    .filter((r) => !seen.has(r[4]) && seen.add(r[4]))
    .slice(0, 80);
  writeFileSync(new URL('index.json', DIR), JSON.stringify({ v: 1, updated: kst, kept, cats, kinds: KINDS, langs: LANGS, recent: top }));
}
save();
for (const [c, name] of Object.entries(CATS)) console.log(`${name}: ${out[c].length}건`);
console.log(`끝 (${Math.round((Date.now() - T0) / 1000)}초)${kept.length ? ` · 지난 목록을 쓴 부분: ${kept.join(', ')}` : ''}`);
