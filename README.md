# 안전소방 브리핑 자료

'안전소방 브리핑' 앱이 읽는 공개 자료입니다. 매일 아침 자동 작업이 갱신합니다.

| 파일 | 내용 | 갱신 |
|---|---|---|
| `law.json` | 안전·소방 법령 개정(확정)과 입법·행정예고 | 매일 06:52 (한국시간) |
| `fuel.json` | 전국·시도 휘발유 평균가와 최저가 주유소 20곳 (오피넷) | 매일 06:10 (한국시간, GitHub Actions, `OPINET_KEY` 필요) |
| `fuel-sigun.json` | 전국 시군구별 휘발유 최저가 주유소 20곳 (오피넷, GPS 좌표·읍면동 포함) | 매일 06:10 (한국시간, 전국·시도 다음) |
| `fuel-areas.json` | 오피넷 시군구 코드 목록 (7일마다 새로 받음) | 자동 |
| `fuel-dong.json` | 전국 행정동(주민센터 단위, 3,559곳) 목록·대표점 좌표와 동·읍별 오피넷 주유소 수 (앱 동네 버튼·검색, 주유소 없는 동은 회색) | 목록: 경계가 바뀔 때 `scripts/dong-build.mjs` / 주유소 수: 매일 06:10 수집 뒤 하루 최대 200회씩, 한 바퀴(약 1주) 다 세면 30일 쉼 |
| `dong-shapes.json` | 동·읍 간략 경계 (주유소 수를 셀 때만 씀, 면은 앱에서 네이버 지도 검색) | `scripts/dong-build.mjs` |
| `fuel-census.json` | 행정동 주유소 수 세기 진행 상황 | 자동 |
| `fuel-usage.json` | 오늘 수집에 쓴 오피넷 호출 수 (하루 상한 `FUEL_BUDGET` 500회, 나머지는 앱 실시간 조회 몫) | 회차마다 |
| `accidents.json` | 국내 중대재해(산업재해 사망사고) 사례와 고용노동부 안내 | 매일 05:47 (한국시간) |
| `library/index.json` | 안전보건 자료실 차례표: 분류별 건수, 새로 올라온 자료 80건 | 매일 07:17 (한국시간, GitHub Actions) |
| `library/{분류}.json` | 분류별 전체 목록: policy 정책동향, reg 규정 및 지침, guide 안전지침, edu 안전보건교육, ops OPS, case 재해사례, sign 안전보건표지, rule 안전수칙, book 책자, etc 기타 | 매일 07:17 (한국시간) |

## law.json

```
{
  "updated": "YYYY-MM-DD HH:MM",
  "last_success": "YYYY-MM-DD HH:MM",
  "headline": "오늘 가장 중요한 소식 1~2문장",
  "items": [{
    "id", "date", "cat": "산업안전|중대재해|소방|재난",
    "type": "공포|시행|입법예고|행정예고|국회 발의|기타",
    "law", "title", "summary", "points": [...], "effective",
    "deadline"(예고만), "milestones": [{"date","text"}], "check",
    "url", "source", "added"
  }],
  "links": [{"name","url"}]
}
```

## accidents.json

```
{
  "updated": "YYYY-MM-DD HH:MM",
  "headline": "...",
  "stats": {"title","text","url","source"},
  "notices": [{"date","title","text","url","source"}],
  "cases": [{
    "id", "date", "industry": "건설업|제조업|기타",
    "type": "떨어짐|끼임|부딪힘·깔림|맞음|화재·폭발|질식·중독|감전|무너짐|기타",
    "title", "place", "victim", "summary", "cause", "prevention": [...],
    "comment", "url", "source", "links": [{"name","url"}], "note",
    "fig": {"scene","label","h"}, "added"
  }]
}
```

`fig.scene` 값: fall-roof, fall-scaffold, fall-ladder, fall-edge, fall-opening, caught-roll, caught-machine, vehicle-reverse, vehicle-machine, struck-hook, struck-falling, collapse-slope, fire, suffocation, electric

## library/*.json (안전보건 자료실)

```
{
  "v": 1, "cat": "ops", "name": "OPS",
  "kinds": [["OPS","f"], ["건설업","p","게시판 번호"], ["고시","u"], ...],   // f=파일 p=게시판 글 u=주소
  "langs": ["영어","중국어", ...],
  "rows": [[제목, 등록일(YYYYMMDD), kinds 순번, 파일 번호·글 번호·주소, "순번:형식:KB|…" 또는 발령번호, 외국어(비트), 검색용 낱말, 유튜브 등 바로 보는 주소], ...]
}
```

- 출처: 안전보건공단 산업안전포털(portal.kosha.or.kr)의 공개 목록(안전보건 자료실, 재해사례·통계 게시판, 고시·예규·훈령, 기술지원규정)과 이 저장소의 `accidents.json` 고용노동부 안내
- **제목·등록일·번호만 담고 파일은 담지 않습니다.** 앱에서 누르면 공단·고용노동부·국가법령정보센터의 원문이 열립니다. 자료의 저작권과 이용 조건(대부분 공공누리 4유형)은 각 기관을 따릅니다.
- 만들기: `node scripts/library.mjs` (한 부분을 받지 못하면 지난 목록을 그대로 두고 `index.json`의 `kept`에 적습니다. 대부분 실패하면 아무것도 바꾸지 않습니다)

자료는 보도·공식 발표를 요약한 것입니다. 보고서에 쓰기 전 원문과 국가법령정보센터 현행 조문을 확인하세요.

### 행정동 자료 (fuel-dong.json)
- 경계 출처: [admdongkor](https://github.com/vuski/admdongkor) — 통계청 행정동 경계 기반 공개 자료(코드 MIT). 지도 자료 원 출처의 이용 조건은 갱신할 때 다시 확인한다.
- 다시 만들기: admdongkor npm 패키지로 읍면동 GeoJSON(`emd`)을 받아 `node scripts/dong-build.mjs emd.json 20261001` (기준 시점이 바뀌면 주유소 수를 처음부터 다시 셈)
- 전남광주통합특별시: 2026-07-01 행정구역 개편으로 오피넷 시도코드가 `20(전남광주)` 하나가 됐다(07 전남·16 광주 폐지). `fuel.json`·`fuel-sigun.json`도 20 하나로 받는다. `fuel-dong.json`의 행정동 자료는 옛 광주 5개 구(동·서·남·북·광산구)를 `광주`, 나머지를 `전남`으로 나눠 두고, 앱이 둘을 합쳐 `전남광주`로 보여 준다.
- 인천광역시: 2026-07-01 개편(중구·동구 폐지 → 제물포구·영종구 신설, 서구 → 서해구·검단구)은 오피넷 `areaCode.do`가 주는 시군구 코드·이름을 그대로 쓰므로 따로 고정한 목록이 없다.
