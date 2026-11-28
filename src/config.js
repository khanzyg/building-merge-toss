/* ============================================================
   src/config.js — 게임 밸런스 / 단계 정의 / 테마 경로
   ------------------------------------------------------------
   ★ 밸런스는 전부 이 파일에서만 만진다.
   ★ 10단계는 LEVELS 배열 순서 = 게임 단계. 합치면 index+1 로 올라간다.
   ★ 에셋(그림)은 여기서 지정하지 않는다 — 테마가 지정한다.
     (themes/<id>/theme.json 의 levels[i].asset)
   ============================================================ */

/** 저장 키. 밸런스가 크게 바뀌면 v2 → v3 로 올려 기존 기록과 분리한다. */
export const STORE_KEY = "buildingMergeToss.v2";

/** 10단계 정의.
 *  r        : 원형 블록 반지름(px, CSS 픽셀 기준) — 물리 충돌 반지름과 동일
 *  value    : 자산 가치(원) — 보드 위 블록 가치의 합이 "내 자산"
 *  short    : NEXT 칩 등에 쓰는 짧은 이름
 *  emoji    : 테마 이미지 로딩 전/실패 시 대체 아이콘
 *  tint/tint2 : 대체 렌더(그라데이션) 색
 *
 *  V2: 반지름을 한 단계씩 키워 보드에서 묵직하게 보이도록 조정(최대 +6px).
 */
export const LEVELS = [
  { name: "100원",      short: "100",  emoji: "🪙", value: 100,         r: 18, tint: "#f6c583", tint2: "#b3712f", dark: false },
  { name: "500원",      short: "500",  emoji: "🪙", value: 500,         r: 23, tint: "#dbe5f0", tint2: "#7e8b9d", dark: false },
  { name: "만원",       short: "만원", emoji: "💵", value: 10000,       r: 28, tint: "#9fd9b5", tint2: "#2f7a54", dark: false },
  { name: "오만원",     short: "5만",  emoji: "💴", value: 50000,       r: 34, tint: "#ffe89a", tint2: "#cf9400", dark: false },
  { name: "금괴",       short: "금괴", emoji: "🥇", value: 1000000,     r: 40, tint: "#ffef9e", tint2: "#b98600", dark: false },
  { name: "원룸",       short: "원룸", emoji: "🏠", value: 100000000,   r: 47, tint: "#e6d3b4", tint2: "#a9834f", dark: false },
  { name: "오피스텔",   short: "오피스텔", emoji: "🏢", value: 300000000, r: 54, tint: "#a9c2ff", tint2: "#3f5aa8", dark: true },
  { name: "아파트",     short: "아파트", emoji: "🏬", value: 800000000, r: 62, tint: "#c7b3ff", tint2: "#5b3fa0", dark: true },
  { name: "초고층 타워", short: "타워", emoji: "🗼", value: 3000000000,  r: 69, tint: "#ffc2d8", tint2: "#9c2b58", dark: true },
  { name: "강남 빌딩",   short: "강남", emoji: "👑", value: 10000000000, r: 78, tint: "#fff0a8", tint2: "#a97b00", dark: true },
];

export const MAXLV = LEVELS.length - 1;

/** 첫 드롭 분포(레벨 인덱스) — 100원 50%, 500원 37.5%, 만원 12.5% */
export const START_LV = [0, 0, 0, 0, 1, 1, 1, 2];

/** 물리 상수 — 기존 41/41 테스트를 통과한 값 그대로. 함부로 바꾸지 말 것. */
export const LOGIC = {
  gravity: 2100,
  restitution: 0.05,
  wallRestitution: 0.22,
  friction: 0.30,
  iter: 6,
  subSteps: 3,
  airDrag: 0.9992,
  maxVelocity: 3400,
  mergeSnap: 1.4,
  topPad: 52,        // 드롭 기준선
  dangerPad: 108,    // 위험선 y
};

/** 부동산 계급 — 자산(원)이 min 이상이면 그 계급. 마지막 계급엔 상한 없음. */
export const RANKS = [
  { min: 0,             name: "반지하 월세",    short: "반지하", emoji: "🕳️", color: "#9a8163" },
  { min: 50000000,      name: "전세 입성",      short: "전세",   emoji: "🔑", color: "#b98a2e" },
  { min: 500000000,     name: "수도권 자가",    short: "내 집",  emoji: "🏠", color: "#3f8f6a" },
  { min: 3000000000,    name: "꼬마빌딩",       short: "꼬마빌딩", emoji: "🏢", color: "#3f6ac0" },
  { min: 10000000000,   name: "강남 건물주",    short: "강남",   emoji: "👑", color: "#d4900f" },
  { min: 30000000000,   name: "대한민국 재벌",  short: "재벌",   emoji: "🏛️", color: "#a83a8a" },
];

/** 피버 타임 — 콤보가 trigger 이상이면 duration 초 동안 지속, 머지 점수 mult 배 */
export const FEVER = {
  comboTrigger: 3,
  duration: 8,
  scoreMult: 2,
};

/** 순환 미션 — 앞에서부터 하나씩. 달성하면 reward 아이템 +1 */
export const MISSIONS = [
  { id: "combo2",  text: "2콤보 달성하기",   kind: "combo",  target: 2, reward: "bomb" },
  { id: "make2",   text: "만원권 만들기",     kind: "make",   target: 2, reward: "swap" },
  { id: "make3",   text: "5만원권 만들기",    kind: "make",   target: 3, reward: "bomb" },
  { id: "make4",   text: "금괴 합체하기",     kind: "make",   target: 4, reward: "swap" },
  { id: "fever1",  text: "피버 타임 발동!",   kind: "fever",  target: 1, reward: "bomb" },
  { id: "merges6", text: "6번 합체하기",      kind: "merges", target: 6, reward: "swap" },
];

/** 돌발 특수 블록 — 밸런스(너무 자주 나와 판을 막지 않도록) */
export const SPECIAL = {
  /** 🪨 세금 폭탄(돌덩이): 합체 불가 방해물. 폭탄 아이템으로만 파괴 */
  rock: {
    minAsset: 10000000,   // 1,000만원 이상부터 등장
    everyDrops: 7,        // 최소 7회 드롭마다 등장 후보
    chance: 0.5,          // 후보일 때 실제 등장 확률
    warnDrops: 1,         // 등장 1드롭 전 예고
    r: 30,
  },
  /** ✨ 황금 딱지: 닿은 첫 일반 블록을 1단계 승급 후 사라짐 */
  gold: {
    minAsset: 50000,      // 5만원 이상부터
    everyDrops: 9,
    chance: 0.4,
    r: 21,
    upgrade: 1,
  },
};

/** 테마 시스템 경로 */
export const THEME = {
  default: "paper-craft",
  base: "themes",              // themes/<id>/theme.json
  manifest: "themes/index.json",
  storageKey: "buildingMergeToss.theme",
};

/** 경제/수익화 값 — 앱인토스 실결제 연동 시 이 값만 상품 ID 로 교체하면 된다.
 *  src/main.js 의 [TOSS-IAP] / [TOSS-IAA] 지점과 함께 본다. */
export const ECONOMY = {
  mock: true,                       // false 로 바꾸면 실 SDK 호출 지점이 활성화된다
  currency: "KRW",
  rescue:   { price: 990, remove: 6,  product: "rescue_990" },   // 게임오버 이어하기
  itemPack: { price: 990, amount: 3,  product: "item_pack_990" }, // 아이템 3개 충전
  rewardedAd: { unit: "rewarded_item", amount: 1 },              // 광고 보고 아이템 1개
  themePack:  { price: 990, product: "theme_pack_990" },         // (예정) 유료 테마
};

/** 연출/사운드 튜닝 */
export const FX = {
  comboWindow: 1.55,     // 이 시간 안에 연속 합체하면 콤보 상승
  floatRise: 52,         // 금액 텍스트 상승 속도(px/s)
  confetti: 22,          // 기본 색종이 개수 (V2: 더 크고 많이)
  assetScale: 1.22,      // 블록 원 안에 그림을 그릴 때 확대 비율(테마가 덮어쓸 수 있음)
  shake: { lv4: 5.5, lv6: 8.5, lv8: 13, decay: 6.5 },   // 화면 흔들림(px, 초당 감쇠)
  hitstop: { lv4: 0.045, lv7: 0.06 },                   // 히트스톱(초) 45~60ms
  plate: 0.085,          // 종이 원판 두께(반지름 대비)
  glow: 70,              // 위험선 경고가 시작되는 거리(px)
};
