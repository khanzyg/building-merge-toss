# 🏢 100억 건물주 만들기 · 페이퍼 아트

토스 **앱인토스(Apps in Toss)** 미니앱 출시를 염두에 둔 **페이퍼 아트(종이접기) 머지 게임**입니다.
빌드 도구 없이 **순수 ES Module + 정적 파일**만으로 돌아가고, GitHub Pages 에서 바로 플레이됩니다.

> 🎮 플레이: **https://khanzyg.github.io/building-merge-toss/**
> 🤖 다른 AI(GPT·Claude)가 이어서 개발하기: **[AI_HANDOFF.md](AI_HANDOFF.md)** · **[AGENTS.md](AGENTS.md)**

---

## 게임 규칙

| 단계 | 블록 | 자산 가치 |
|---|---|---|
| 1 | 🪙 100원 동전 | 100원 |
| 2 | 🪙 500원 동전 | 500원 |
| 3 | 💵 만원 지폐 | 1만원 |
| 4 | 💴 오만원 지폐 | 5만원 |
| 5 | 🥇 금괴 | 100만원 |
| 6 | 🏠 원룸 | 1억 |
| 7 | 🏢 오피스텔 | 3억 |
| 8 | 🏬 아파트 | 8억 |
| 9 | 🗼 초고층 타워 | 30억 |
| 10 | 👑 강남 빌딩 | 100억 |

- **조작**: 화면을 누른 채 좌우로 드래그 → **손을 떼면 낙하** (데스크톱은 클릭, ←/→ + Space)
- 같은 블록끼리 닿으면 **한 단계 위로 합쳐집니다.**
- **내 자산** = 보드 위 모든 블록 가치의 합
- **DANGER 선** 위에 블록이 1초 넘게 머물면 게임 오버
- **최고 기록**은 `localStorage` 에 저장
- 강남 빌딩을 만들면 **100억 건물주 달성** 연출

## 연출 / 수익화 UX

- 💥 **합체 연출**: 스쿼시&스트레치 바운스, 색종이 컨페티, 떠오르는 `+5만원!`, 종이 물결 링
- 🎵 **사운드**: WebAudio 합성(음원 파일 0개). 연속 콤보 시 **음계가 한 칸씩 상승**, 종이 바스락 노이즈 + 팝
- 📳 **진동**: 지원 기기에서 합체/폭탄 시 짧게
- 🎨 **테마**: `🎨 테마` 버튼 → 테마 목록/미리보기/적용. 새 테마는 `themes/<id>/theme.json` 하나로 추가
- 하단 아이템(무료 체험 1회씩 → 소진 시 모의 결제·광고 모달): 💣 폭탄 / ↩️ 되돌리기 / 🔄 블록 교체
- 게임 오버: 💳 990원 긴급 구제 / 📺 광고 보고 부활 / 📣 자랑하기

> 모든 결제·광고는 **모의 처리**입니다(`src/config.js` 의 `ECONOMY.mock`). 실제 결제·광고 호출은 일어나지 않습니다.

---

## 파일 구조

```
index.html                  껍데기: HUD · 모달 마크업 + styles/app.css + src/main.js 로드
styles/app.css              페이퍼 아트 UI (색은 전부 CSS 변수 ← 테마 팔레트)
src/
  config.js                 ★밸런스: 10단계 크기/점수/드롭 확률, 물리 상수, 경제 값
  physics.js                원형 강체 물리 + 머지 엔진 (DOM 무관, 순수 계산)
  audio.js                  WebAudio 합성 사운드 (콤보 음계·바스락·진동)
  effects.js                스쿼시&스트레치·색종이·금액 텍스트·물결 링
  theme.js                  테마 매니저 (theme.json 로드 · CSS 변수 주입 · 이미지 프리로드)
  main.js                   게임 루프 · 입력 · HUD · 모달 · 렌더 (+앱인토스 연동 지점)
themes/
  index.json                설치된 테마 목록(UI 목록/미리보기)
  paper-craft/
    theme.json              기본 테마 정의 (팔레트·사운드·10단계 그림 경로)
    assets/lv0~lv9-*.png    종이 메달 블록 384×384 투명 PNG (10장, 합계 ~432KB)
tools/prepare_assets.py     생성한 원본 이미지 → 게임용 투명 PNG 후처리(flood fill + 256색)
test/headless_test.py       브라우저 없이 모듈을 그대로 돌리는 자동 테스트 (quickjs)
docs/apps-in-toss-conditions.md  앱인토스 게임 출시 조건 조사 결과 (2026-11-28 기준)
```

## 로컬 실행

ES Module 은 `file://` 로 열면 브라우저가 막습니다(CORS). **정적 서버**로 열어주세요.

```bash
cd building-merge-toss
python3 -m http.server 8080
# → http://localhost:8080
```

## 자동 테스트

```bash
pip install quickjs pillow
python3 test/headless_test.py
```

가짜 DOM + quickjs 로 `src/` 모듈 7개를 **실제로 실행**해 다음을 검증합니다.

- 모듈 로드(전역 이름 충돌 시 즉시 실패) · 부팅 · 드롭 · 머지 · 자산 표기(원/만원/억)
- 25회 연속 드롭 시 NaN·경계 이탈 없음
- 위험선 초과 → 게임 오버 → 부활 → 계속 진행
- 아이템 3종 + 소진 시 상점 모달 + 광고/모의결제 지급
- 콤보 연출(파티클·금액 텍스트·스쿼시) 생성
- 타워 2개 → 강남 빌딩(승리 연출), 최고 레벨끼리는 더 안 합쳐짐
- `themes/*/theme.json` 스키마 · 10단계 PNG 규격(정사각·투명·512px 이하)

최근 결과: **54/54 통과**

## 기술 메모

- **물리**: 외부 엔진 없이 직접 구현한 원형 강체 솔버 — 고정 타임스텝(1/120s) + 서브스텝 3 + 반복 솔버 6회, 위치 보정 + 임펄스(반발 0.05, 벽 0.22), 정지 판정으로 미세 진동 억제
- **머지**: 같은 레벨 두 블록이 닿는 순간(1.4px 여유) 중점에서 다음 레벨 생성 → 연쇄 머지
- **렌더**: Canvas 2D, DPR 대응. 종이 원판 위에 테마 PNG 를 원형 클립으로 얹고, 스쿼시&스트레치로 접지점 고정 변형
- **테마**: `theme.json` 의 `palette` 가 CSS 변수로 주입되어 보드·HUD·모달 색이 한 번에 바뀜
- **반응형**: 세로 화면 전용, 안전영역(safe-area) 대응

## 앱인토스로 옮길 때

`.ait` 번들은 정적 산출물을 그대로 감싸면 됩니다. 코드에서 손댈 지점은 두 곳뿐입니다.

- `src/main.js` 의 `requestPurchase()` / `requestRewardedAd()` → `IAP.createOneTimePurchaseOrder` / 인앱 광고 SDK
- `localStorage` 최고기록 → 토스 사용자 식별키(userKey) 기반 저장

자세한 위치·상품 ID는 **[AI_HANDOFF.md](AI_HANDOFF.md)** 의 “앱인토스 연동” 절을 참고하세요.
출시 요건(등급분류·사업자·광고 조건)은 `docs/apps-in-toss-conditions.md`.
