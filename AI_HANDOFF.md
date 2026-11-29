# AI_HANDOFF.md — 이 프로젝트를 이어받는 AI 를 위한 문서

> 최종 갱신: 2026-11-29 (V3-1) · 대상: GPT / Claude / 기타 코딩 에이전트
> 이 문서만 읽고도 **새 테마 추가 · 밸런스 수정 · 앱인토스 연동**까지 할 수 있게 쓰였습니다.
> 규칙은 [AGENTS.md](AGENTS.md) 에 짧게 정리되어 있습니다.

---

## 0. 30초 요약

| 항목 | 값 |
|---|---|
| 게임 | 《100억 건물주 만들기》 — 같은 블록을 합쳐 100억 강남 빌딩까지 키우는 머지 퍼즐 |
| 배포 | **https://khanzyg.github.io/building-merge-toss/** (GitHub Pages, `main` / root) |
| 스택 | **HTML + CSS + 순수 ES Module. 빌드 없음. 의존성 0. CDN 0.** |
| 실행 | `python3 -m http.server 8080` → `http://localhost:8080` |
| 테스트 | `python3 test/headless_test.py` → `212/212 통과` |
| 화풍 | 페이퍼 아트(종이접기) — 10단계 종이 메달 PNG + 건축 도면 보드 |
| 진행 | **V3 타임어택** — 60초 카운트다운 · 구간 돌파 +15초 · 광고/아이템 연장 |
| V3-1 | 초보자 **60/90초 A/B** · 첫 판 계측 · **시간권 영구 재고** · **광고 판당 1회** · 일일 보상 · 표준 랭킹(목업) |
| V2 시스템 | 부동산 계급 게이지 · 순환 미션 · 피버 게이지 · 세금 폭탄/황금 딱지 · 히트스톱/셰이크 |
| 수익화 | 모의 결제/광고 (앱인토스 SDK 교체 지점 2곳: `src/main.js` `requestPurchase` / `requestRewardedAd`) |
| 저장 | `localStorage` 키 4개 — `buildingMergeToss.v3`(최고기록+영구 재고+일일 보상) · `.ab.v1`(A/B 배정) · `.leaderboard.v1`(표준 랭킹) · `.telemetry.v1`(계측 로그) |

**왜 이렇게 나눴나**: 테마를 팔고(유료 테마), 밸런스를 바꾸고, 앱인토스로 옮기는 일이
모두 "한 파일만 고치면 되는" 구조를 목표로 했습니다.

```
밸런스  → src/config.js
그림·색 → themes/<id>/theme.json (+ PNG 10장)
연출    → src/effects.js
소리    → src/audio.js
규칙    → src/progress.js  (계급·미션·피버·특수블록·타임어택)
계측    → src/analytics.js (A/B·이벤트 로그·일일 보상·로컬 랭킹)
화면    → index.html + styles/app.css + src/main.js
```

---

## 1. 실행 · 테스트 · 배포

```bash
# 로컬 실행 (ES Module 은 file:// 로 못 열기 때문에 서버 필요)
python3 -m http.server 8080          # → http://localhost:8080

# 자동 테스트 (quickjs + Pillow)
pip install quickjs pillow
python3 test/headless_test.py

# 배포: main 브랜치에 push 하면 GitHub Pages 가 그대로 서빙 (빌드 단계 없음)
python3 tools/bump_version.py          # ★ 캐시 무효화(?v=) 값 +1 — 배포 전에 항상
python3 test/headless_test.py
git add -A && git commit -m "feat: ..." && git push origin main

# 배포 확인 (30~60초 뒤 built)
gh api repos/khanzyg/building-merge-toss/pages/builds/latest --jq .status
```

> ⚠️ **GitHub Pages 는 `cache-control: max-age=600`** 입니다. 그래서 index.html 이 부르는
> `styles/app.css?v=` · `src/main.js?v=` 와 모듈끼리 import 하는 `?v=` 를 **배포할 때마다**
> `tools/bump_version.py` 로 올립니다(한 번에 15곳). HTML 자체는 10분 캐시되므로,
> 방금 배포한 화면을 바로 확인하려면 `…/?v=아무숫자` 처럼 쿼리를 붙여 여세요.

배포 확인: `https://khanzyg.github.io/building-merge-toss/` 접속 → 블록 그림이 뜨고 콘솔 에러 0.

---

## 2. 구조와 의존성

```
index.html ── styles/app.css
     └── src/main.js
           ├── src/config.js      (밸런스 상수만)
           ├── src/util.js        (clamp·fmtWon·roundRect·loadImage·fetchJSON)
           ├── src/analytics.js   (A/B 배정·계측 로그·일일 보상·로컬 랭킹 — DOM 모름)
           ├── src/progress.js    (순수 규칙: 계급·미션·피버·특수블록 스케줄·타임어택)
           ├── src/physics.js     (순수 계산: DOM 모름)
           ├── src/effects.js     (파티클·스쿼시·배너·금액 텍스트)
           ├── src/audio.js       (WebAudio 합성)
           └── src/theme.js       (theme.json 로드 → CSS 변수 + 이미지)
```

의존성 방향은 **한 방향**입니다. `config/util` 은 아무것도 import 하지 않고,
`progress` 는 `util`+`config` 만, `physics` 는 `util` 만, `main` 이 전부를 조립합니다. 순환 import 없음.

### 2-1. `src/config.js` — 밸런스의 단일 출처

| export | 의미 |
|---|---|
| `LEVELS` | 10단계 정의 `{name, short, emoji, value, r, tint, tint2, dark}` · `r`=충돌 반지름(px), `value`=자산 가치(원) |
| `MAXLV` | `LEVELS.length - 1` (=9) |
| `START_LV` | 새 블록 드롭 분포(레벨 인덱스 배열). 기본 `[0,0,0,0,1,1,1,2]` = 100원 50% / 500원 37.5% / 만원 12.5% |
| `LOGIC` | 중력·반발·마찰·반복수·서브스텝·위험선 등 물리 상수 |
| `RANKS` | 부동산 계급 `{min, name, short, emoji, color}` — 자산 `>= min` 이면 그 계급 (6단계) |
| `FEVER` | `{duration:5, scoreMult:2, gaugePerMerge:.30, gaugeComboBonus:.06, decay:.045}` — 합체로 게이지가 차고 100% 면 5초 수익 2배 |
| `TIME_ATTACK` | `{start:60, warnAt:5, rushAt:10, adSec:20, itemSec:15, bonuses:[{at,sec,label}×5]}` — 자산 구간 돌파 보너스 |
| `MISSIONS` | 순환 미션 `{id, text, kind:'combo'|'make'|'fever'|'merges', target, reward:'bomb'|'swap'}` |
| `SPECIAL` | 돌발 블록 밸런스 — `rock`(자산 1,000만↑, 7드롭마다, 확률 .5, r27) / `gold`(5만↑, 9드롭마다, 확률 .4, r19) |
| `THEME` | `default:"paper-craft"`, `base:"themes"`, `manifest:"themes/index.json"`, `storageKey` |
| `AB_TEST` | 첫 판 A/B — `groups:[60,90]`(초) · `default:60` · 저장 키 3개(ab/telemetry/leaderboard) · `boardLimit:10` · `logLimit:300` |
| `ECONOMY` | 상품 ID/가격(`rescue`·`itemPack`·`timePack`·`rewardedAd`·`timeAd`) + `adPerRun:1`(판당 광고 상한) + `daily:{time:1}`(일일 보상). `mock:true` 면 결제·광고를 호출하지 않음 |
| `FX` | 콤보 판정 시간, 금액 텍스트 상승 속도, 컨페티 수, `assetScale`, `shake`(레벨별 흔들림), `hitstop`(45~60ms), `plate`(종이 두께) |

> ⚠️ `LOGIC` 을 바꾸면 물리 테스트(연속 드롭·게임오버·머지)가 깨질 수 있습니다. 바꿀 땐 테스트부터 돌리세요.

### 2-2. `src/physics.js` — 물리 + 머지

```js
import { PhysicsWorld } from "./physics.js";
const world = new PhysicsWorld({
  levels: LEVELS, logic: LOGIC, maxLevel: MAXLV,
  onMerge: (newBody, level, x, y) => { /* 점수·연출·사운드는 게임이 처리 */ },
});
world.make(level, x, y, vx, vy);   // 블록 추가
world.makeToken(kind, x, y, r, vx, vy); // 특수 토큰('rock'|'gold') — level -1, 합체 불가
world.step(dt, W, H);              // 1스텝. 게임오버 확정 시 true 반환
world.bodies;                      // 현재 블록 배열
```

- 물리 모델: 원형 강체, 고정 타임스텝 1/120 + 서브스텝 3 + 반복 솔버 6회, 위치 보정 + 임펄스.
- `merge()` 는 `onMerge` 만 호출하고 **점수/사운드/DOM 을 건드리지 않습니다.**
  → 이 파일만 복사해 서버 시뮬레이션·밸런스 봇을 돌릴 수 있습니다(브라우저 없이).
- `token` 이 붙은 몸체는 어떤 블록과도 합체되지 않습니다(돌덩이는 폭탄으로만 제거, 황금 딱지 소모는 `main.js` 가 처리).

### 2-2-1. `src/progress.js` — 규칙(순수 계산)

| export | 역할 |
|---|---|
| `rankInfo(asset)` | `{index, rank, next, progress, pct, toNext}` — 계급 게이지 계산 |
| `RankTracker` | `update(asset)` → `{info, up, from}` 로 승급 감지 |
| `MissionCycle` | `onMerge({level, combo})` / `onFever()` → 완료된 미션 또는 null, `label` |
| `FeverState` | `check(combo)` 로 발동, `update(dt)`, `active`, `mult`, `left` |
| `SpecialScheduler` | 드롭마다 `next(asset)` → `null`/`"warn"`/`"rock"`/`"gold"` |

DOM·캔버스·사운드를 모르므로 헤드리스 테스트(12~15번 섹션)가 그대로 검증합니다.

### 2-2-2. `src/analytics.js` — V3-1 계측·재방문 장치

| export | 역할 |
|---|---|
| `AbTest` | 첫 방문 60/90초 1회 배정. `?ab=60`/`?ab=90` 강제(저장 배정은 덮어쓰지 않음), `sec` = 판 제한시간 |
| `Telemetry` | `record(name, data)` 이벤트 로그(메모리 + localStorage 최근 300개), `events()`, `summary()`(2판째 시작률·종료 사유), `dump()`, `clear()` |
| `DailyReward` | 하루 1회(KST 날짜) 출석 보상 상태 — `status(ms)`, `claim(ms)`, `hydrate/export` |
| `LocalLeaderboard` | 표준판 목업 리더보드 — `submit({asset, runId, rank, ab, reason})`(같은 판은 더 클 때만 갱신), `list()` |

계측 이벤트: `ab_assigned` · `game_start` · `first_drop` · `first_merge` · `milestone_100m` · `game_end`(`reason: time|line|win`) · `second_game_start`.
브라우저 콘솔에서 `__MERGE_GAME__.analytics.summary()` 로 바로 집계를 볼 수 있습니다.

### 2-3. `src/main.js` — 게임

| 함수 | 역할 |
|---|---|
| `boot()` | 저장값 로드 → 리사이즈 → 큐 채우기 → 루프 시작 → 테마 비동기 로드 |
| `frame(now)` | rAF 루프. `world.step()` → 이펙트 갱신 → `render()` |
| `dropAt(x01)` | 스냅샷 저장 후 드롭, 다음 블록으로 (+특수 블록 판정) |
| `handleMerge(nb, lv, x, y)` | **콤보 · 피버 · 히트스톱 · 셰이크 · 금액 텍스트 · 컨페티 · 사운드 · 미션 · 승리** |
| `startFever()` / `endFever()` | 8초 피버 시작/종료(보드 글로우·배지·금가루) |
| `updateRank()` / `showRankBanner()` | 계급 게이지 갱신 + 승급 배너·사운드 |
| `completeMission(m)` | 미션 보상(폭탄/블록 교체 +1) 지급 후 다음 미션 |
| `spawnSpecial(kind, x)` | 돌덩이/황금 딱지 토큰 낙하 |
| `resolveGold()` | 황금 딱지가 닿은 첫 블록을 1단계 승급 후 제거 |
| `predictLanding(cx, r)` | 착지 예측 y — 조준선 아래 착지 링 표시용 |
| `drawBlock(b)` | 종이 원판 두께 + 광택 림 + 그림자 + 테마 PNG(원형 클립) + 스쿼시 |
| `buildThemeList()` | 테마 모달 DOM 생성 |
| `requestPurchase()` / `requestRewardedAd()` | **★ 앱인토스 연동 지점** |
| `watchRewardedAd(unit, onGrant)` / `showMockAd()` | 리워드 광고 1회 → 보상. **판당 합산 1회 상한 + 이중 탭 잠금 + 완료 통지 중복 방어** |
| `newRun()` / `finishRun(reason)` | 판 시작/종료 — 판별 무료분 리셋, 계측 `game_start`·`game_end`, 표준판 랭킹 제출 |
| `isStandardRun()` / `standardReason()` / `updateStandardFlag()` | 표준 랭킹 자격 판별(영구 재고 시간권·광고·구제 사용 시 제외)과 HUD·모달 표시 |
| `itemCount()` / `spendItem()` / `addRunItem()` / `addPurchasedItem()` | 아이템 재고 — 무료분(runItems)과 영구 재고(purchased) 분리, 사용은 1개씩 |
| `claimDaily()` / `renderDaily()` / `buildRankList()` | 일일 보상 수령·표시, 로컬 리더보드 목록 |
| `renderTime()` / `renderFever()` | 타임어택 카운트다운 · 피버 게이지 HUD 갱신 |
| `awardTimeBonuses()` | 자산 구간(1·5·10·50·100억) 돌파 시 +15초 (구간마다 1회) |
| `endByTime()` / `extendTime(sec)` / `useTimeItem()` | 시간 종료 모달 → 광고/아이템 이어하기 |
| `window.__MERGE_GAME__` | 개발/테스트 핸들 (`S`, `world`, `drop`, `step`, `newGame`, `timeAtk`, `fmtWon` …) |

디버깅 팁: 브라우저 콘솔에서

```js
const G = window.__MERGE_GAME__;
G.S.bodies = [];                          // 보드 비우기
G.S.bodies.push(G.world.make(9, 180, 600, 0, 0));  // 강남 빌딩 소환
G.S.asset = G.S.bodies.reduce((s,b)=>s+G.LEVELS[b.level].value,0); G.updateHUD();
G.startFever();                           // 피버 강제 발동
G.spawnSpecial('rock', 180);              // 세금 폭탄 낙하
G.spawnSpecial('gold', 180);              // 황금 딱지 낙하
G.S.asset = 500000000; G.updateHUD();     // 계급 승급 배너 확인
```

### 2-4. V2 시스템 — 어디를 만지면 되는가

| 시스템 | 동작 | 튜닝 위치 |
|---|---|---|
| **부동산 계급** | 자산에 따라 6단계(반지하 월세 → 대한민국 재벌). HUD 게이지·진행률·다음 계급까지 남은 금액. 승급 시 상단 배너 + 아르페지오 | `config.RANKS` (임계값·이름·색) |
| **순환 미션** | 보드 좌상단 칩. `combo`/`make`(레벨 n 만들기)/`fever`/`merges` 4종을 순서대로. 달성 시 폭탄 또는 블록 교체 +1 | `config.MISSIONS` (문구·목표·보상) |
| **타임어택** | 60초 카운트다운(첫 드롭 시작·모달 중 정지). 1억→5억→10억→50억→100억 돌파마다 `+15초 보너스!`. 0초면 시간 종료 모달에서 광고 +20초/아이템 +15초로 이어하기 | `config.TIME_ATTACK` |
| **시간 경고** | 남은 5초 이하 또는 위험선에 자리 잡은 블록 근접 → 보드·시간 카드 붉은 점멸 + 심박수(쿵-쿵), 10초부터 긴급 `📺 +20초` 버튼 | `config.TIME_ATTACK.warnAt/rushAt`, `dangerPressure()` |
| **A/B 시험** | 첫 방문에 60초/90초 군을 1회 배정(저장). 피버·보너스는 두 군 동일 — 이번 배포에서는 피버 충전값을 건드리지 않음 | `config.AB_TEST` |
| **재고(시간권)** | 판마다 무료 1개씩 + 영구 재고. 990원 시간팩 +3은 판을 재시작해도 보존, 사용 시 무료분 → 재고 1개 차감 | `config.ECONOMY.timePack` · `spendItem()` |
| **광고 상한** | 긴급·종료 연장·상점·부활 합산 **판당 1회**. 미준비/취소는 횟수 차감 없음 | `config.ECONOMY.adPerRun` |
| **일일 보상 / 표준 랭킹** | 하루 1회 시간권 +1(영구 재고). 무료분만 쓴 판만 목업 주간 랭킹에 기록 | `config.ECONOMY.daily` · `analytics.js` |
| **피버 타임** | 합체마다 게이지가 차고(콤보가 길수록 더 빨리) **100% 면 5초**. 보드 테두리 금빛 + 금가루 + 상단 배지. 머지 가치 상승분을 한 번 더 지급(=수익 2배) | `config.FEVER` |
| **세금 폭탄(돌덩이)** | 자산 1,000만원↑ · 7드롭마다 확률 50% · 1드롭 전 예고. 합체 불가, 🧨 철거 폭탄으로만 제거 | `config.SPECIAL.rock` |
| **황금 딱지** | 자산 5만원↑ · 9드롭마다 확률 40%. 떨어져 닿은 첫 일반 블록을 1단계 승급 후 소멸 | `config.SPECIAL.gold` |
| **손맛** | 금괴(lv4) 이상 합체 시 화면 흔들림 + 45~60ms 히트스톱 + 스케일 펀치, 레벨 높을수록 강함. 만원권(lv2) 이상은 지폐·동전 파티클 | `config.FX.shake` / `hitstop` / `cash` |
| **사운드 단계** | 코인(lv0~1)=맑은 금속 핑 · 지폐/금괴(lv2~4)=찰진 스냅 · 건물(lv5~9)=서브베이스 쿵+화음 · 시간보너스 차임 · 심박수 | `src/audio.js` `_coinSound`/`_snapSound`/`_thudSound`/`bonus`/`heartbeat` |

> ⚠️ **피버 점수는 `S.feverBonus` 에 따로 쌓입니다.** 보드 자산(`recomputeAsset()`)이 `보드 합계 + feverBonus` 이므로,
> 피버 중 머지를 되돌리거나 새 게임을 시작할 때 `feverBonus` 도 같이 초기화해야 합니다(스냅샷에도 포함됨).

---

## 3. 새 테마 추가하는 정확한 절차

테마 = **팔레트 + 블록 그림 10장 + 사운드 피치** 한 묶음. 코드 수정은 **없습니다.**

### 3-1. 폴더 만들기

```
themes/<theme-id>/
  theme.json
  assets/
    lv0-coin100.png … lv9-gangnam.png   (10장, 이름 자유)
```
`<theme-id>` 는 소문자·하이픈 (`paper-craft`, `neon-night`, `halloween-2026` …).

### 3-2. `theme.json` 스키마 (전부 이 파일이 결정)

```jsonc
{
  "id": "paper-craft",            // 폴더명과 반드시 동일
  "name": "페이퍼 아트",           // UI 표시 이름
  "version": "1.0.0",
  "author": "Pickle",
  "price": 0,                     // 0 = 무료, >0 = 유료(테마 상점 연동용 값)
  "currency": "KRW",
  "description": "오리고 접은 종이 메달 블록 · 크라프트 보드",
  "preview": "assets/lv9-gangnam.png",   // 목록 썸네일

  "block": {
    "assetScale": 1.14,           // 블록 원 안에서 그림을 얼마나 확대할지(1.0~1.3)
    "ring": "#fff8ec",            // 종이 원판 색
    "shadow": "rgba(90,60,30,.30)",
    "label": false                // 블록 위에 이름 텍스트 표시(그림에 글자가 없을 때 true)
  },
  "sound": { "basePitch": 1 },    // 1 = 기본. 1.2 면 전체 음이 높아짐

  "palette": {                    // ★ CSS 변수로 그대로 주입된다(styles/app.css 참고)
    "bg-1": "#fdf3e0", "bg-2": "#ecd8b6", "bg-3": "#dfc59c",
    "stage-1": "#e9d3ae", "stage-2": "#d9bd93",
    "ink": "#4a3524", "ink-2": "#7a6047", "muted": "#9a8163",
    "paper": "#fffaf0", "paper-2": "#f6e9d2",
    "kraft": "#c9a578", "kraft-2": "#a9834f",
    "accent": "#e2703a", "accent-2": "#f2a95c",
    "gold": "#e0a11c", "danger": "#c9452f", "ring": "#fff8ec"
  },

  "levels": [                     // 정확히 10개, LEVELS 순서와 1:1
    { "asset": "assets/lv0-coin100.png",   "emoji": "🪙", "label": "100" },
    { "asset": "assets/lv1-coin500.png",   "emoji": "🪙", "label": "500" },
    { "asset": "assets/lv2-bill10000.png", "emoji": "💵", "label": "만원" },
    { "asset": "assets/lv3-bill50000.png", "emoji": "💴", "label": "5만" },
    { "asset": "assets/lv4-gold.png",      "emoji": "🥇", "label": "금괴" },
    { "asset": "assets/lv5-room.png",      "emoji": "🏠", "label": "원룸" },
    { "asset": "assets/lv6-officetel.png", "emoji": "🏢", "label": "오피스텔" },
    { "asset": "assets/lv7-apartment.png", "emoji": "🏬", "label": "아파트" },
    { "asset": "assets/lv8-tower.png",     "emoji": "🗼", "label": "타워" },
    { "asset": "assets/lv9-gangnam.png",   "emoji": "👑", "label": "강남" }
  ]
}
```

`asset` 를 `null` 로 두면 그 단계만 이모지로 그려집니다(그라데이션 폴백).

### 3-3. PNG 규격 (지키면 작은 화면에서도 깨끗)

| 항목 | 값 |
|---|---|
| 크기 | **384×384** (256도 허용, 512 초과 금지 — 테스트가 검사) |
| 포맷 | **RGBA 투명 PNG** (배경 투명) — 256색 양자화 권장 |
| 용량 | 1장 **≤ 60KB** (10장 합계 500KB 이내) |
| 구도 | **원형 메달**이 캔버스 중앙에 꽉 차게. 모서리 여백 최소 |
| 금지 | 글자/숫자(깨져 보임), 워터마크, 사진 실사 |

그림 만들기 → 후처리:

1. 이미지 생성(흰 배경 + 원형 뱃지): `images '<영어 프롬프트>' --edit downloads/paper-sample-gold.png --out downloads/pa-lvN.png`
2. `python3 tools/prepare_assets.py` — 흰 배경 flood fill → 알파, 정사각 크롭, 384px, 256색
   (경로만 바꾸면 다른 테마에도 재사용 가능: `--src DIR --out DIR`)

### 3-4. 목록에 등록

`themes/index.json` 에 한 줄 추가 (없어도 게임은 돌지만, 테마 목록 UI 에 안 나옵니다):

```json
{
  "id": "neon-night",
  "name": "네온 나이트",
  "description": "형광 종이 · 어두운 보드",
  "price": 0,
  "preview": "themes/neon-night/assets/lv9-gangnam.png"
}
```

### 3-5. 유료 테마로 팔기

1. `theme.json` 의 `"price": 990` 으로.
2. `themes/index.json` 항목에 `"locked": true` 를 주면 목록에 **🔒 준비 중** 으로 뜨고 선택 불가.
3. 실제 판매를 붙이려면 `src/main.js` 의 테마 버튼 클릭 핸들러에서 `t.locked` 분기를
   `requestPurchase(ECONOMY.themePack.product)` → 성공 시 `locked` 해제(로컬 저장)로 교체.
   상품 ID 는 `src/config.js` 의 `ECONOMY.themePack`.
4. 앱인토스는 **게임 미니앱 최대 80개 상품**, 공급가 400~1,400,000원(10원 단위) 제한이 있습니다.

### 3-6. 등록 확인

```bash
python3 test/headless_test.py    # 11번 섹션이 themes/ 전체 스키마·PNG 규격을 검사
```

---

## 4. 앱인토스(`.ait`) 연동 — 정확한 지점

### 4-1. 번들 만들기

정적 파일 그대로가 산출물입니다. 저장소 루트를 압축해 `.ait` 로 올리면 됩니다
(압축 해제 기준 100MB 이하). `node_modules`·`.git` 은 제외.

### 4-2. 실결제 (IAP) — `src/main.js` `requestPurchase()` (약 375행)

```js
// 지금 (모의)
function requestPurchase(productId, priceLabel) {
  if (ECONOMY.mock) return { ok: true, mock: true };
  ...
}

// 교체 후
import { IAP } from "@apps-in-toss/web-framework";

async function requestPurchase(productId) {
  const res = await IAP.createOneTimePurchaseOrder({
    options: {
      productId,                                   // ECONOMY.rescue.product 등
      processProductGrant: ({ orderId }) => {      // 지급은 여기서 "한 번만"
        grantProduct(productId);
        return true;
      },
    },
  });
  return { ok: true, res };
}
```

- 호출부는 `settle(result, onOk, onFail)` 이 **동기값/Promise 를 모두 처리**하므로
  함수만 `async` 로 바꾸면 나머지는 그대로 동작합니다.
- 지급 로직(`S.items[...] += n`, `rescue()`)은 `bind("btnShopPay" …)` / `bind("btnRescue" …)` 안에 있습니다.
- **미결 주문 복구** 권장: 앱 시작 시 `IAP.getPendingOrders()` → `completeProductGrant` 로 지급 누락 방지.
- `ECONOMY.mock = false` 로 바꾸는 순간부터 실제 호출입니다. 테스트는 `mock:true` 전제입니다.

### 4-3. 인앱 광고 (IAA) — `src/main.js` `requestRewardedAd()` (약 387행)

```js
import { GoogleAdMob } from "@apps-in-toss/web-framework";

function requestRewardedAd(unitId) {
  return GoogleAdMob.loadFullScreenAd({ adGroupId: unitId })
    .then((ad) => ad.show())
    .then(() => ({ ok: true }));
}
```

- 지급은 전부 `watchRewardedAd(unit, onGrant)` 를 거칩니다.
  · 아이템 +1 : `btnShopAd` → `ECONOMY.rewardedAd.unit`
  · 시간 +20초 : `btnTimeUpAd` / `btnQuickAd` / 시간 상점 → `ECONOMY.timeAd.unit`
  · 부활 : `btnRevive`
- 광고 ID·그룹은 콘솔에서 발번해 `ECONOMY.rewardedAd.unit` / `ECONOMY.timeAd.unit` 에 넣습니다.
  (`timeAd.sec` 값이 실제 연장 초 — 광고 보상 정책이 바뀌면 여기만 고칩니다.)
- 2026-12-26부터 **자연 유입 방문자 500명** 조건이 붙습니다(`docs/apps-in-toss-conditions.md` §3-3).

### 4-4. 그 밖에 손봐야 할 것 (체크리스트)

- [ ] **사용자 식별키(userKey)** 기반 저장: `saveState/loadState`(`src/main.js`)의 `localStorage` 를
      토스 로그인/식별키 저장소로 교체 — 게임 가이드가 “플레이 기록 유지”를 요구. 지금은 `saveState/loadState` 두 함수에 모여 있고,
      A/B 배정·계측 로그·리더보드는 `src/analytics.js` 클래스에 저장소를 주입하는 구조라 같은 방식으로 갈아끼우면 된다.
- [ ] **미니앱 종료 확인 모달** (게임 출시 가이드 필수)
- [ ] **인게임 풀스크린**, 세로 모드 고정, 안드로이드 백버튼 동작
- [ ] **게임 등급분류 정보**를 브릿지 뷰에 표시 (등급 없으면 출시 불가)
- [ ] 인터랙션 지연 2초 미만 / 메모리 급증 없음 / Dynamic Island 영역 레이아웃
- [ ] iOS·Android WebView 에서 `vibrate` 미지원 → 이미 가드 처리됨(`src/util.js` `vibrate`)

---

## 5. 다음에 하면 좋은 것 (로드맵 제안)

1. ~~부동산 계급 게이지 · 순환 미션 · 피버 타임 · 특수 블록~~ → **V2 에서 구현됨**
1-1. ~~타임어택 · 구간 보너스 · 광고/아이템 연장 · 피버 게이지 · 심박수 경고 · 철거 폭탄~~ → **V3 에서 구현됨**
2. **유료 테마 2~3종** (`neon-night`, `halloween-2026` …) — §3-5 절차 그대로
3. ~~일일 보상/출석~~ → **V3-1 에서 모의 구현**(하루 1회·KST). 다음은 연속 출석 보너스·주간 목표
4. ~~랭킹~~ → **V3-1 에서 로컬 목업 구현**. 실제 랭킹은 앱인토스 리더보드(미니앱당 1개) 연동이 남음
5. **BGM** — `src/audio.js` 에 짧은 루프 1개(합성 or 20KB 이내 ogg) 추가
6. **접근성** — `prefers-reduced-motion` 이면 컨페티/셰이크/피버 필터 끄기
7. **밸런스 봇** — `physics.js` + `progress.js` 만 quickjs 로 돌려 “무작위 플레이 1000판” 자동 시뮬

## 6. 알려진 한계

- `file://` 로 직접 열면 ES Module CORS 로 동작하지 않습니다(정적 서버 필요). 의도된 트레이드오프입니다.
- **배포 후 캐시**: GitHub Pages 가 `max-age=600` 이라 HTML 은 최대 10분 늦게 갱신될 수 있고,
  CSS/JS 는 `?v=` 값을 올려야 즉시 바뀝니다(§1 의 `tools/bump_version.py`).
- 테마 목록은 `themes/index.json` 을 읽습니다. **폴더만 만들고 index.json 을 안 고치면 목록에 안 나옵니다**
  (폴더 스캔은 브라우저에서 불가능).
- `assetScale` 이 1.25 를 넘으면 메달 테두리가 잘려 보입니다.
- 오디오는 첫 터치 이후에만 재생됩니다(모바일 자동재생 정책) — `sfx.unlock()` 이 처리.
- 저장은 최고 기록 + 영구 재고(구매·보상 시간권) + 일일 보상 + 표준 랭킹 + 계측 로그. **진행 중 보드는 저장하지 않습니다.**
  A/B 배정(`.ab.v1`)은 `?ab=` 강제 지정으로 덮어쓰지 않습니다(실사용자 배정 보호).
- **광고는 판당 합산 1회**입니다(`ECONOMY.adPerRun`). 2회 실험은 1회 지표(광고後 이탈·재도전)를 본 뒤 결정합니다.
- **표준 랭킹 자격**: 무료분 아이템과 구간 보너스만 쓴 판. 영구 재고 시간권(990원·일일 보상)·광고·긴급 구제를 쓴 판은 제외.
  랭킹은 로컬 목업이며 서버 제출·부정 방지는 없습니다.
- 돌덩이는 폭탄으로만 치울 수 있어, 폭탄이 0개일 때 돌덩이가 위험선을 막으면 답답할 수 있습니다 — 그래서 등장을
  “자산 1,000만원↑ · 7드롭마다 · 확률 50%” 로 묶어 두었습니다. 답답하면 `config.SPECIAL.rock` 을 낮추세요.
- 타임어택은 **첫 드롭에서 시작**하고 모달이 떠 있는 동안은 멈춥니다. 판 시작 제한시간은 A/B 군(60/90초)을 따릅니다.
  판별 무료 아이템은 1개씩이고, 구매·보상 재고는 판이 끝나도 남습니다.
- 시간 종료 모달에는 닫기 버튼이 없습니다(광고·아이템·자랑·다시 중 선택). 앱인토스에서는 이 지점이 전환율의 핵심입니다.

---

## 7. 다른 AI에게 바로 붙여넣는 요청 예시

```
이 저장소(khanzyg/building-merge-toss)를 이어서 개발해줘.
먼저 AGENTS.md 와 AI_HANDOFF.md 를 읽고, 구조와 규칙을 파악한 뒤 작업해.
빌드 도구 없이 순수 ES Module 을 유지하고, 작업 후에는 반드시
`python3 test/headless_test.py` 가 전부 통과하는지 확인해.
이번 작업: <여기에 원하는 것 — 예: "네온 나이트 테마 추가" / "앱인토스 IAP 연동">
```
