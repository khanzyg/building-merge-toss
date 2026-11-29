# AGENTS.md — AI 에이전트 작업 규칙

이 저장소는 **사람 + AI(GPT·Claude 등)가 같이 이어서 개발하는 것**을 전제로 만들었습니다.
코드를 만지기 전에 이 파일과 **[AI_HANDOFF.md](AI_HANDOFF.md)** 를 읽으세요.

```
읽는 순서:  AGENTS.md (규칙)  →  AI_HANDOFF.md (구조·절차·연동 지점)  →  src/config.js (밸런스)
```

## 1. 절대 규칙 (깨면 안 됨)

1. **빌드 도구 없음.** 번들러·`package.json`·CDN·외부 폰트를 추가하지 마세요.
   파일을 저장하고 새로고침하면 바로 반영되는 상태를 유지합니다.
2. **순수 ES Module.** `index.html` 은 `<script type="module" src="src/main.js?v=N">` 만 로드합니다.
   모듈은 `import ... from "./x.js?v=N"` 상대 경로만 사용합니다(절대경로·npm 패키지 금지).
   `?v=N` 은 GitHub Pages 캐시(max-age 600) 무효화용 — 지우지 말고 `python3 tools/bump_version.py` 로 올립니다.
3. **모듈 경계 유지.** `src/physics.js` 는 DOM·Canvas·사운드를 몰라야 합니다(순수 계산).
   `src/theme.js` 는 게임 규칙을, `src/main.js` 는 밸런스 상수를 몰라도 되게 유지합니다.
4. **밸런스는 `src/config.js` 에서만.** 단계 크기·점수·드롭 확률·물리 상수를 다른 파일에 흩지 마세요.
5. **테마 그림은 코드가 아니라 `themes/` 에.** 블록 이미지 경로·색을 JS 에 하드코딩하지 마세요.
6. **테스트를 깨지 말 것.** 아래 명령이 **전부 통과**해야 합니다.

```bash
pip install quickjs pillow
python3 test/headless_test.py      # 기대: 모든 테스트 통과 ✅
```

7. **한국어 UI.** 새 문구는 한국어 존댓말/게임 말투로. 결제·광고 관련 문구에는 항상 “모의”임을 남깁니다.
8. **상단 전역 이름 충돌 금지.** 테스트는 모듈을 한 스크립트로 이어 붙여 실행하므로
   `src/` 각 파일의 최상위 `const`/`function` 이름이 겹치면 즉시 실패합니다(공용은 `src/util.js`).

## 2. 어디를 고치면 되는가

| 하고 싶은 일 | 고칠 파일 |
|---|---|
| 블록 크기·점수·드롭 확률·중력 조정 | `src/config.js` (`LEVELS`, `START_LV`, `LOGIC`) |
| 제한시간·구간 보너스·광고/아이템 연장 초 조정 | `src/config.js` (`TIME_ATTACK`) |
| 새 테마 추가/교체 | `themes/<id>/theme.json` + `themes/index.json` (+ PNG 10장) |
| 보드·HUD 색/모양 | `themes/<id>/theme.json` 의 `palette`, `styles/app.css` |
| 합체 연출 강도 | `src/effects.js`, `src/config.js` 의 `FX` |
| 사운드(음계·바스락) | `src/audio.js` |
| 화면 구성·모달·입력 | `index.html`, `src/main.js` |
| 실결제/실광고 연동 | `src/main.js` 의 `requestPurchase()` / `requestRewardedAd()` |
| 블록 이미지 다시 만들기 | `tools/prepare_assets.py` (+ image generation) |

## 3. 커밋 규칙

- 메시지는 `feat:`, `fix:`, `balance:`, `theme:`, `docs:`, `test:` 접두어 + 한국어 한 줄.
- **배포 전 `python3 tools/bump_version.py`** 로 `?v=` 를 올리고(캐시 무효화), 테스트를 통과시킵니다.
- 커밋 전 `python3 test/headless_test.py` 를 돌리고, UI 를 건드렸으면 Pages 에서 실제 화면을 확인합니다.
- `themes/` 에 PNG 를 추가하면 1장 **≤ 60KB** 를 지키세요(모바일 로딩).

## 4. 하지 말 것

- `localStorage` 키를 이유 없이 바꾸지 마세요. 현재 키는 `buildingMergeToss.v3` 이고,
  `loadBest()` 가 `buildingMergeToss.v2` 의 최고 기록을 읽어 이어받습니다. 키를 또 올릴 때는 이 폴백을 함께 고치세요.
- 물리 상수(`LOGIC`)를 근거 없이 바꾸지 말 것. 41개 물리 체크가 이 값에 맞춰져 있습니다.
- 결제/광고를 **실제로 호출**하는 코드를 테스트 경로에 넣지 말 것 (`ECONOMY.mock = true` 유지).
- 저작권 있는 상품 이미지·폰트·로고를 에셋으로 넣지 말 것 (테마는 자체 제작 종이 아트만).
