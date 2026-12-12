# 안전소방 브리핑 자료

'안전소방 브리핑' 앱이 읽는 공개 자료입니다. 매일 아침 자동 작업이 갱신합니다.

| 파일 | 내용 | 갱신 |
|---|---|---|
| `law.json` | 안전·소방 법령 개정(확정)과 입법·행정예고 | 매일 06:52 (한국시간) |
| `fuel.json` | 전국·시도 휘발유·경유 평균가와 최저가 주유소 20곳 (오피넷) | 하루 4번 06:37·10:37·14:37·18:37 (한국시간, GitHub Actions, `OPINET_KEY` 필요) |
| `fuel-sigun.json` | 전국 시군구별 휘발유(`top`)·경유(`topD`) 최저가 주유소 20곳 (오피넷, GPS 좌표 포함) | 하루 2번 06:10·13:10 (한국시간) |
| `fuel-areas.json` | 오피넷 시군구 코드 목록 (7일마다 새로 받음) | 자동 |
| `fuel-usage.json` | 오늘 수집에 쓴 오피넷 호출 수 (하루 상한 `FUEL_BUDGET` 1,200회, 나머지는 앱 실시간 조회 몫) | 회차마다 |
| `accidents.json` | 국내 중대재해(산업재해 사망사고) 사례와 고용노동부 안내 | 매일 05:47 (한국시간) |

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

자료는 보도·공식 발표를 요약한 것입니다. 보고서에 쓰기 전 원문과 국가법령정보센터 현행 조문을 확인하세요.
