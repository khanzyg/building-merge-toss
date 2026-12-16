/* ============================================================
   src/main.js — 게임 본체 (루프 · 입력 · HUD · 모달 · 렌더)
   ------------------------------------------------------------
   의존: config(밸런스) · physics(물리) · audio(소리) ·
         effects(연출) · theme(그림/색) · progress(계급/미션/피버)
   이 파일은 "게임 진행"만 담당하고, 그림·소리·밸런스·규칙은
   전부 다른 모듈에서 온다. 그래서 테마 교체/밸런스 수정이 한 파일로 끝난다.

   V2 추가: 부동산 계급 게이지 · 순환 미션 · 피버 타임 ·
            돌발 특수 블록(세금 폭탄/황금 딱지) · 히트스톱/화면 흔들림 ·
            착지 예측 링 · 도면 그리드 보드
   V3 추가(타임어택): 60초 카운트다운 · 자산 구간 돌파 +15초 보너스 ·
            시간 연장 아이템/리워드 광고(+20초) · 피버 게이지(100%→5초) ·
            지폐·동전 파티클 · 남은 5초 심박수 경고 · 철거 폭탄(🧨)
   ============================================================ */

import { LEVELS, MAXLV, START_LV, dropPool, LOGIC, THEME, ECONOMY, FX, STORE_KEY, STORE_KEY_LEGACY, RANKS, FEVER, MISSIONS, SPECIAL, TIME_ATTACK } from "./config.js?v=15";
import { TAU, clamp, rand, fmtWon, roundRect, deviceVibration } from "./util.js?v=15";
import { AbTest, Telemetry, DailyReward, LocalLeaderboard } from "./analytics.js?v=15";
import { createTossMock } from "./toss.js?v=15";
import { playVictory, resetVictory } from "./victory.js?v=15";
import { PhysicsWorld } from "./physics.js?v=15";
import { Effects, bounceScale } from "./effects.js?v=15";
import { AudioEngine } from "./audio.js?v=15";
import { ThemeManager } from "./theme.js?v=15";
import { RankTracker, MissionCycle, FeverState, SpecialScheduler, TimeAttack, rankInfo } from "./progress.js?v=15";

/* ------------------------------------------------------------
   DOM
   ------------------------------------------------------------ */
// Only static nodes are cached. Theme list children are recreated independently.
const hudNodes = new Map();
function hudNode(id) {
  if (!hudNodes.has(id)) hudNodes.set(id, document.getElementById(id));
  return hudNodes.get(id);
}
function textIfChanged(el, value) {
  if (el && el.textContent !== String(value)) el.textContent = String(value);
}
function widthIfChanged(el, value) {
  if (el?.style && el.style.width !== value) el.style.width = value;
}
function classIfChanged(el, name, enabled) {
  if (el?.classList && el.classList.contains(name) !== !!enabled) el.classList.toggle(name, !!enabled);
}
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const stage = document.getElementById("stage");
const elAsset = document.getElementById("asset");
const elBest = document.getElementById("best");
const elNextFace = document.getElementById("nextFace");
const elNextVal = document.getElementById("nextVal");
const elHint = document.getElementById("hint");
const elFoot = document.getElementById("foot");

const elRankEmoji = document.getElementById("rankEmoji");
const elRankName = document.getElementById("rankName");
const elRankPct = document.getElementById("rankPct");
const elRankFill = document.getElementById("rankFill");
const elRankNext = document.getElementById("rankNext");
const elRankBar = document.getElementById("rankBar");
const elMissionText = document.getElementById("missionText");
const elMissionChip = document.getElementById("missionChip");
const elFeverBadge = document.getElementById("feverBadge");
const elFeverGauge = document.getElementById("feverGauge");
const elFeverFill = document.getElementById("feverFill");
const elFeverPct = document.getElementById("feverPct");
const elTimeCard = document.getElementById("timeCard");
const elTimeLeft = document.getElementById("timeLeft");
const elTimeFill = document.getElementById("timeFill");
const elTimeFoot = document.getElementById("timeFoot");
const elQuickAd = document.getElementById("btnQuickAd");
const elStdFlag = document.getElementById("stdFlag");

const mdOver = document.getElementById("mdOver");
const mdShop = document.getElementById("mdShop");
const mdWin = document.getElementById("mdWin");
const mdTheme = document.getElementById("mdTheme");
const mdTimeUp = document.getElementById("mdTimeUp");
const mdAd = document.getElementById("mdAd");
const mdDaily = document.getElementById("mdDaily");
const mdRank = document.getElementById("mdRank");
const mdExit = document.getElementById("mdExit");
const toss = createTossMock({
  onExitRequest: () => openModal(mdExit),
  onClose: () => {
    // This is an offline rehearsal, not a host close or a ranking submission.
    if (S.run?.firstDrop && !S.run.ended) analytics.record("leave", {game:S.run.index, peak:S.run.peak});
    saveState(true);
    analytics.flush();
    closeModal(mdExit);
    startOver();
    toast("이번 판을 마쳤어요. 새로 시작할 수 있어요.");
  },
});
document.getElementById("gradeLabel").textContent = toss.getGradeLabel();

let W = 360, H = 600, DPR = 1;

/* ------------------------------------------------------------
   상태
   ------------------------------------------------------------ */
/** 판마다 새로 지급되는 무료 아이템(미션 보상 포함) — 저장하지 않는다 */
const DEFAULT_RUN_ITEMS = { bomb: 1, time: 1, undo: 1, swap: 1 };
/** 구매·보상으로 쌓이는 영구 재고 — 판이 끝나도 남는다(저장 대상) */
const EMPTY_STOCK = { bomb: 0, time: 0, undo: 0, swap: 0 };
const ITEM_KINDS = ["bomb", "time", "undo", "swap"];

const S = {
  queue: [],
  current: 0,
  next: 0,
  asset: 0,
  best: 0,
  itemMode: null,                                  // 'bomb' | null
  runItems: Object.assign({}, DEFAULT_RUN_ITEMS),  // 이번 판 무료분(+미션 보상) — 판마다 리셋
  purchased: Object.assign({}, EMPTY_STOCK),       // 영구 재고(990원 시간팩·일일 보상) — 보존
  snapshot: null,
  dropCool: 0,
  won: false,
  aim: 0.5,
  aiming: false,
  combo: 0,
  lastMergeAt: -99,
  soundOn: true,
  lastDrop: 0,
  /* --- V3-1 계측/랭킹 --- */
  run: null,            // 이번 판 정보 {id, index, ab, limit, stockTime, ads, rescue, firstDrop …}
  runSeq: 0,            // 판 번호(세션 안에서 1부터)
  sessionStart: 0,
  /* --- V2 --- */
  feverBonus: 0,        // 피버 동안 추가로 번 자산(보드 합계와 별도)
  drops: 0,             // 총 드롭 수(특수 블록 스케줄용)
  merges: 0,
  hitstop: 0,           // 남은 히트스톱(초)
  shakeT: 0,            // 화면 흔들림 잔량(0~1)
  shakeMag: 0,          // 흔들림 최대 px
  rockIncoming: false,  // 다음 드롭에 돌덩이 예고됨
  /* --- V3 타임어택 --- */
  timeUp: false,        // 시간 종료 상태(이어하기 대기)
  urgent: false,        // 남은 5초/위험선 근접 — 붉은 점멸 + 심박수
  heartT: 0,            // 다음 심박수까지 남은 초
  punch: 0,             // 스케일 펀치 잔량(0~1)
};

/** 물리 월드 — S.bodies / S.gameOver / S.overTimer 는 월드 값을 그대로 본다 */
const world = new PhysicsWorld({
  levels: LEVELS,
  logic: LOGIC,
  maxLevel: MAXLV,
  onMerge: handleMerge,
});
Object.defineProperties(S, {
  /* S.items 는 "무료분 + 영구 재고" 합계를 보여주는 읽기 뷰다(기존 코드·테스트 호환).
     실제 차감/지급은 spendItem()·addRunItem()·addPurchasedItem() 로만 한다. */
  items: {
    enumerable: true,
    get: () => combinedItems(),
    set: (v) => { S.runItems = Object.assign({}, DEFAULT_RUN_ITEMS, v || {}); },
  },
  bodies: {
    enumerable: true,
    get: () => world.bodies,
    set: (v) => world.reset(v),
  },                              // devel/test 편의: S.bodies 직접 대입 가능
  gameOver: {
    enumerable: true,
    get: () => world.gameOver,
    set: (v) => { world.gameOver = !!v; },
  },
  overTimer: {
    enumerable: true,
    get: () => world.overTimer,
    set: (v) => { world.overTimer = v; },
  },
});

const fx = new Effects({ floatRise: FX.floatRise });
const sfx = new AudioEngine();
const ranks = new RankTracker(0);
const missions = new MissionCycle(MISSIONS);
const fever = new FeverState(FEVER);
const specials = new SpecialScheduler(SPECIAL);
const timeAtk = new TimeAttack(TIME_ATTACK);

/* ------------------------------------------------------------
   V3-1: A/B 배정 · 계측 · 일일 보상 · 표준 랭킹(목업)
   ------------------------------------------------------------ */
function safeStorage() {
  try { if (typeof localStorage !== "undefined" && localStorage) return localStorage; } catch (e) {}
  return null;
}
function currentSearch() {
  try { return (typeof location !== "undefined" && location && location.search) || ""; } catch (e) { return ""; }
}

const ab = new AbTest({ storage: safeStorage(), search: currentSearch() });
const analytics = new Telemetry({ storage: safeStorage(), context: { ab: ab.group } });
const daily = new DailyReward({ reward: ECONOMY.daily || { time: 1 } });
const board = new LocalLeaderboard({ storage: safeStorage(), group: ab.group });
/** 광고 요청 중 이중 탭 잠금 — 판당 상한은 S.run.ads 가 센다 */
const adGate = { busy: false };
let pendingReward = null;
function invalidateReward() {
  pendingReward = null;
  adGate.busy = false;
  clearTimeout(mockAdTimer);
  for (const id of ["btnShopPay", "btnRescue"]) document.getElementById(id).disabled = false;
}
// One ticket owns the entire async operation, including its overlay. An obsolete
// result may neither pay nor unlock a later operation, even on duplicate callbacks.
function transact(kind, isAd, request, grant) {
  if (pendingReward || !S.run || S.won) return false;
  const ticket = pendingReward = { runId: S.run.id, kind, isAd };
  adGate.busy = isAd;
  analytics.record(isAd ? "ad_request" : "purchase_start", {kind, mock:ECONOMY.mock});
  for (const id of ["btnShopPay", "btnRescue"]) document.getElementById(id).disabled = true;
  const current = () => pendingReward === ticket && ticket.runId === S.run?.id;
  const finish = (success, failure) => {
    if (!current()) return;
    try {
      if (!success) {
        const reason = isAd ? toss.adError(failure).reason : "cancelled";
        analytics.record(isAd ? "ad_unavailable" : "purchase_cancel", {kind, reason});
        toast(isAd ? "광고를 불러오지 못했어요. 횟수는 그대로예요" : "결제를 시작하지 못했어요");
        return;
      }
      const result = grant();
      if (result !== false) analytics.record(isAd ? "ad_complete" : "purchase_grant", {kind, mock:ECONOMY.mock});
      if (result !== false && isAd) S.run.ads++;
      if (typeof result === "function") {
        // A committed purchase can hand back one immediate use after the lock.
        invalidateReward();
        result();
      }
    } catch (error) {
      toast("지급 내역 확인이 필요해요. 다시 결제하지 마세요");
    } finally {
      if (current()) invalidateReward();
      updateStandardFlag();
      refreshAdUI();
    }
  };
  try {
    settle(request(), () => {
      if (!current()) return;
      if (isAd && ECONOMY.mock) showMockAd(() => finish(true));
      else finish(true);
    }, error => finish(false, error));
  } catch (error) { finish(false, error); }
  return true;
}

// A separate local demo receipt must never confer a live entitlement.
const mockSkins = new Set();
function ownsSkin(id) {
  if (!ECONOMY.mock || id !== "snow") return false;
  try { return mockSkins.has(id) || safeStorage()?.getItem(THEME.storageKey + ".demo." + id) === "1"; }
  catch { return mockSkins.has(id); }
}
const themes = new ThemeManager({
  owns: ownsSkin,
  onChange: (theme) => {
    analytics.record("theme", {id:theme.id});
    try {
      sfx.setBasePitch((theme.sound && theme.sound.basePitch) || 1);
      drawNextChip();
      buildThemeList();
      const name = theme.name || "테마";
      if (elFoot) elFoot.textContent = `${name} 테마 · 실제 결제·광고는 일어나지 않아요`;
    } catch (e) { /* 테마 UI는 실패해도 게임을 막지 않는다 */ }
  },
});

/* ------------------------------------------------------------
   저장 — 최고 기록 + 영구 재고(구매 시간권) + 일일 보상 상태
   ------------------------------------------------------------
   ★ localStorage 키는 규칙대로 buildingMergeToss.v3 유지.
     {best} → {best, purchased, daily} 확장은 기존 값이 없을 때 기본값으로 읽는다.
   ★ 구매·사용·재시작을 모두 이 두 함수(saveState/loadState)로 모아 두면,
     나중에 앱인토스 사용자 식별키 저장소로 옮길 때 여기만 갈아끼우면 된다. */
let bestTimer = null;
function queueBestSave() {
  if (bestTimer !== null) return;
  bestTimer = setTimeout(() => { bestTimer = null; saveState(true); }, 500);
}
window.addEventListener("pagehide", () => {
  saveState(true);
  if (S.run?.firstDrop && !S.run.ended) analytics.record("leave", {game:S.run.index, peak:S.run.peak});
  analytics.flush();
});
window.addEventListener("storage", e => {
  if (e.key === STORE_KEY && e.newValue) {
    loadState();
    refreshItemBadges();
    renderDaily();
    elBest.textContent = fmtWon(S.best);
  }
});
function readSave(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; }
}
function saveState(bestOnly = false) {
  try {
    const latest = readSave(STORE_KEY);
    const best = Math.max(Number(latest.best) || 0, S.best);
    const payload = bestOnly ? { ...latest, best } : {
      ...latest,
      best,
      purchased: Object.assign({}, S.purchased),
      daily: daily.export(),
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(STORE_KEY, JSON.stringify(payload));
  } catch (e) {}
}
function loadState() {
  try {
    for (const key of [STORE_KEY, STORE_KEY_LEGACY]) {
      const o = readSave(key);
      if (!o) continue;
      if (typeof o.best === "number" && o.best > S.best) S.best = o.best;
      if (key !== STORE_KEY) continue;            // v2 키는 최고 기록만 이어받는다
      if (o.purchased && typeof o.purchased === "object") {
        for (const k of ITEM_KINDS) {
          const n = Number(o.purchased[k]);
          if (isFinite(n) && n >= 0) S.purchased[k] = Math.min(99, Math.floor(n));
        }
      }
      if (o.daily) daily.hydrate(o.daily);
    }
  } catch (e) {}
}

/* ------------------------------------------------------------
   아이템 재고 — 판별 무료분(runItems) / 영구 재고(purchased) 분리
   ------------------------------------------------------------ */
function runItemCount(kind) { return (S.runItems && S.runItems[kind]) || 0; }
function stockItemCount(kind) { return (S.purchased && S.purchased[kind]) || 0; }
/** 화면·테스트에 보이는 보유 합계 */
function itemCount(kind) { return Math.min(99, runItemCount(kind) + stockItemCount(kind)); }
function combinedItems() {
  const out = {};
  for (let i = 0; i < ITEM_KINDS.length; i++) out[ITEM_KINDS[i]] = itemCount(ITEM_KINDS[i]);
  return out;
}
/** 판 안에서만 쓰는 무료분·미션 보상 지급 */
function addRunItem(kind, n) {
  if (ITEM_KINDS.indexOf(kind) < 0) return 0;
  S.runItems[kind] = Math.max(0, Math.min(9, runItemCount(kind) + (Number(n) || 0)));
  refreshItemBadges();
  return S.runItems[kind];
}
/** 영구 재고 적립(990원 시간팩·일일 보상) — 즉시 저장 */
function addPurchasedItem(kind, n) {
  if (ITEM_KINDS.indexOf(kind) < 0) return 0;
  S.purchased[kind] = Math.max(0, Math.min(99, stockItemCount(kind) + (Number(n) || 0)));
  saveState();
  refreshItemBadges();
  return S.purchased[kind];
}
/** 무료분 → 영구 재고 순서로 "정확하게 1개"만 차감. 차감한 풀 이름 또는 null */
function spendItem(kind) {
  if (ITEM_KINDS.indexOf(kind) < 0) return null;
  if (runItemCount(kind) > 0) {
    S.runItems[kind] -= 1;
    analytics.record("item_use", {kind, pool:"free"});
    refreshItemBadges();
    return "free";
  }
  if (stockItemCount(kind) > 0) {
    S.purchased[kind] -= 1;
    analytics.record("item_use", {kind, pool:"stock"});
    if (S.run) {
      S.run.usedStock = true;
      updateStandardFlag();
    }
    saveState();
    refreshItemBadges();
    return "purchased";
  }
  return null;
}

/* ------------------------------------------------------------
   판(run) 상태 — 표준 랭킹 자격 · 계측
   ------------------------------------------------------------ */
/** 새 판 시작. 인덱스·계측 game_start / second_game_start 기록 */
function newRun() {
  S.runSeq = (S.runSeq || 0) + 1;
  const run = {
    id: analytics.session + "-g" + S.runSeq,
    index: S.runSeq,
    ab: ab.group,
    limit: ab.sec,
    startedAt: Date.now(),
    peak: 0,
    stockTime: 0,       // 영구 재고 시간권 사용 횟수(표준 랭킹 제외 사유)
    ads: 0,             // 보상형 광고 시청 횟수(판당 상한 ECONOMY.adPerRun)
    rescue: 0,          // 위험선 구제·부활 횟수
    firstDrop: false,
    firstMerge: false,
    reached: new Set(),
    ended: false,
    endReason: null,
    won: false,
  };
  S.run = run;
  S.runItems = Object.assign({}, DEFAULT_RUN_ITEMS);
  adGate.busy = false;
  return run;
}

/** 표준 랭킹 제외 사유(없으면 "") — 무료분 아이템·구간 보너스는 허용 */
function standardReason(run) {
  const r = run || S.run;
  if (!r) return "";
  if (r.stockTime > 0) return "영구 재고 시간권 사용";
  if (r.usedStock) return "보관함 아이템 사용";
  if (r.ads > 0) return "광고 사용";
  if (r.rescue > 0) return "긴급 구제 사용";
  return "";
}
function isStandardRun(run) { return standardReason(run) === ""; }

/** HUD·결과 모달의 표준 랭킹 표시를 현재 판에 맞춘다 */
function updateStandardFlag() {
  const ok = isStandardRun();
  const full = ok ? "🏆 기록 도전 중" : "🏆 표준 랭킹 제외 — " + standardReason();
  if (elStdFlag) {
    if (elStdFlag.textContent !== full) elStdFlag.textContent = full;
    if (elStdFlag.classList) elStdFlag.classList.toggle("out", !ok);
  }
  const short = ok ? "제출 가능" : "제외 — " + standardReason();
  const ids = ["timeStd", "overStd", "winStd"];
  for (let i = 0; i < ids.length; i++) {
    const el = hudNode(ids[i]);
    if (el && el.textContent !== short) el.textContent = short;
  }
}

/** 판 종료 1회 기록(시간 종료/위험선/승리) + 표준판 로컬 랭킹 제출 */
function finishRun(reason) {
  const run = S.run;
  if (!run || run.ended) return null;
  run.ended = true;
  run.endReason = reason;
  if (reason === "win") run.won = true;
  S.asset = recomputeAsset();
  if (S.asset > S.best) { S.best = S.asset; queueBestSave(); }
  run.peak = Math.max(S.asset, run.peak);
  const standard = isStandardRun(run);
  analytics.record("game_end", {
    game: run.index, reason: reason, peak: run.peak, asset: S.asset, best: S.best,
    durationMs: Date.now() - run.startedAt, standard: standard,
    stockTime: run.stockTime, ads: run.ads, rescue: run.rescue,
    merges: S.merges, drops: S.drops, won: run.won,
  });
  let place = null;
  if (standard) {
    const info = rankInfo(run.peak);
    const res = board.submit({ asset: run.peak, rank: info.rank.name, runId: run.id, ab: run.ab, at: Date.now(), reason: reason });
    if (res && res.ok) place = res.place;
  }
  updateStandardFlag();
  buildRankList();
  return { standard: standard, place: place };
}

function checkMilestone() {
  if (!S.run?.firstDrop) return;
  for (const m of [100,500,1000,3000,10000]) {
    if (S.asset >= m * 1e6 && !S.run.reached.has(m)) {
      S.run.reached.add(m);
      analytics.record("milestone_" + m + "m", {ms: Date.now() - S.run.startedAt});
    }
  }
}

/* ------------------------------------------------------------
   리사이즈
   ------------------------------------------------------------ */
function resize() {
  const w = stage.clientWidth || 360, h = stage.clientHeight || 600;
  const scale = Math.max(1, 320 / Math.max(200,w), 415 / Math.max(210,h));
  W = Math.round(w * scale);
  H = Math.round(h * scale);
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  for (const b of world.bodies) {
    b.x = clamp(b.x, b.r + 1, W - b.r - 1);
    b.y = Math.min(b.y, H - b.r - 1);
  }
}

/* ------------------------------------------------------------
   블록 큐 / 드롭
   ------------------------------------------------------------ */
function rollLevel() {
  const pool = dropPool(S.asset);
  return pool[Math.floor(Math.random() * pool.length)];
}
function refillQueue() {
  while (S.queue.length < 3) S.queue.push(rollLevel());
}
function takeNext() {
  refillQueue();
  const lv = S.queue.shift();
  refillQueue();
  S.next = S.queue[0];
  S.current = lv;
  drawNextChip();
}
function drawNextChip() {
  const meta = themes.levelMeta(S.next);
  if (meta.asset && elNextFace.style) {
    // ⚠️ style.background(shorthand) 를 쓰지 말 것 — background-size/position 까지 초기화된다
    elNextFace.style.backgroundImage = `url("${meta.asset.src}")`;
    elNextFace.style.backgroundSize = "190%";
    elNextFace.style.backgroundPosition = "center";
    elNextFace.textContent = "";
  } else {
    const L = LEVELS[S.next];
    elNextFace.style.backgroundImage = `linear-gradient(160deg, ${L.tint}, ${L.tint2})`;
    elNextFace.style.backgroundSize = "auto";
    elNextFace.style.backgroundPosition = "center";
    elNextFace.textContent = LEVELS[S.next].emoji;
  }
  elNextVal.textContent = meta.label;
}

function dropYFor(radius) {
  return Math.max(LOGIC.topPad, radius * 0.95 + 10);
}
function dropY(level) {
  return dropYFor(LEVELS[level].r);
}

function captureSnapshot() {
  S.snapshot = {
    bodies: world.bodies.map((b) => ({
      level: b.level, x: b.x, y: b.y, vx: b.vx, vy: b.vy,
      token: b.token || null, r: b.r,
    })),
    current: S.current,
    queue: S.queue.slice(),
    next: S.next,
    asset: S.asset,
    feverBonus: S.feverBonus,
  };
}

function dropAt(nx) {
  if (paused() || S.dropCool > 0) return;
  captureSnapshot();

  /* 첫 드롭에서 타임어택 시작 */
  if (!timeAtk.running && !timeAtk.ended) {
    timeAtk.start();
    renderTime();
  }

  const x0 = clamp(nx * W, 18, W - 18);
  S.drops += 1;
  S.lastDrop = performance.now();
  if (S.run && !S.run.firstDrop) {
    S.run.firstDrop = true;
    analytics.setContext({game:S.run.index});
    const run = S.run;
    S.starts = (S.starts || 0) + 1;
    analytics.record("game_start", { game: run.index, limit: run.limit });
    if (S.starts === 2) analytics.record("second_game_start", { game: run.index, ms: Date.now() - S.sessionStart });
    analytics.record("first_drop", { game: S.run.index, ms: Date.now() - S.run.startedAt });
  }

  // 돌발 특수 블록 판정 (예고 → 등장)
  const ev = specials.next(S.asset, world.bodies.filter(b => b.token === "rock").length);
  S.rockIncoming = specials.rockWarn === 1;
  if (ev === "warn") {
    fx.banner(W / 2, H * 0.34, "🪨 세금 폭탄 예고!", themes.palette.danger || "#c9452f", 22);
    toast(SPECIAL.rock.warnDrops + "번 뒤에 세금 폭탄이 떨어져요! 폭탄 아이템으로만 부술 수 있어요");
    sfx.warn();
    vibrate([10, 60, 10]);
  } else if (ev === "rock") {
    S.rockIncoming = false;
    spawnSpecial("rock", x0);
    S.dropCool = 0.26;
    sfx.drop();
    updateHUD();
    hideHintSoon();
    return;                     // 이번 드롭은 돌덩이 — 큐는 그대로
  }

  const L = LEVELS[S.current];
  const x = clamp(nx * W, L.r + 4, W - L.r - 4);
  const b = world.make(S.current, x, dropY(S.current), 0, 240);
  b.scale = 1;

  if (ev === "gold") {
    spawnSpecial("gold", clamp(x + L.r * 0.4, SPECIAL.gold.r + 4, W - SPECIAL.gold.r - 4));
  }

  S.asset = recomputeAsset();
  awardTimeBonuses();
  S.dropCool = 0.26;
  sfx.drop();
  vibrate(4);
  updateHUD();
  takeNext();
  hideHintSoon();
}

/** 특수 토큰 생성 — 돌덩이(rock) / 황금 딱지(gold) */
function spawnSpecial(kind, x) {
  analytics.record("special", {kind});
  const cfg = kind === "rock" ? SPECIAL.rock : SPECIAL.gold;
  const r = cfg.r;
  const cx = clamp(x, r + 4, W - r - 4);
  const b = world.makeToken(kind, cx, dropYFor(r), r, 0, kind === "rock" ? 260 : 200);
  b.scale = 1;
  if (kind === "rock") {
    bigBanner(cx, 150, "🪨 세금 폭탄!", themes.palette.danger || "#c9452f", 20);
    fx.dust(cx, dropYFor(r), "#8b857c", 10);
    sfx.warn();
    vibrate([16, 40, 16]);
  } else {
    fx.burst(cx, dropYFor(r), "#ffd75e", 12, 1.1);
    bigBanner(cx, 214, "✨ 황금 딱지!", themes.palette.gold || "#e0a11c", 18);
    sfx.gold();
  }
  return b;
}

function recomputeAsset() {
  let sum = 0;
  for (const b of world.bodies) {
    if (b.level < 0) continue;              // 특수 토큰은 자산에 포함하지 않는다
    sum += LEVELS[b.level].value;
  }
  return sum + S.feverBonus;
}

/* ------------------------------------------------------------
   합체 처리 (physics → 게임)
   ------------------------------------------------------------ */
function handleMerge(nb, lv, x, y) {
  const now = S.playClock;
  if (now - S.lastMergeAt < FX.comboWindow) S.combo += 1;
  else S.combo = 1;
  S.lastMergeAt = now;
  S.merges += 1;
  if (S.run && !S.run.firstMerge) {
    S.run.firstMerge = true;
    analytics.record("first_merge", { game: S.run.index, level: lv, ms: Date.now() - S.run.startedAt });
  }

  /* 피버: 합체마다 게이지가 차오르고 100% 면 5초간 수익 2배 */
  const feverJustStarted = fever.addMerge(S.combo);
  if (feverJustStarted) startFever();

  /* 피버 중에는 이번 합체의 "가치 상승분"을 한 번 더 준다(=2배) */
  const gain = lv >= 1
    ? LEVELS[lv].value - 2 * LEVELS[lv - 1].value
    : LEVELS[lv].value;
  if (fever.active) S.feverBonus += Math.max(0, gain);

  S.asset = recomputeAsset();
  awardTimeBonuses();
  const meta = themes.levelMeta(lv);
  const mult = fever.active ? FEVER.scoreMult : 1;

  /* ---- 연출 ---- */
  fx.floatText(
    x, y - nb.r * 0.55,
    plusText(gain, mult),
    fever.active ? (themes.palette.gold || "#e0a11c") : (themes.palette.accent || "#e2703a")
  );
  fx.burst(x, y, themes.palette.gold || "#e0a11c", lv >= 5 ? 14 : 9, lv >= 5 ? 1.3 : 1);
  fx.confetti(x, y, themes.fxColors, Math.min(FX.confetti + lv * 2, 44), lv >= 6 ? 1.4 : 1);
  fx.ripple(x, y, themes.block.ring || "#fff8ec", lv >= 4 ? 1.5 : 1);
  if (lv >= 4) fx.dust(x, y, themes.palette.kraft || "#c9a578", 8 + lv);

  /* ---- 지폐·동전 폭발 (돈이 터지는 손맛) ---- */
  if (lv >= FX.cash.from) {
    const power = lv >= 7 ? 1.5 : lv >= 5 ? 1.2 : 0.9;
    fx.cashBurst(x, y, power, FX.cash.bills + (lv >= 6 ? 4 : 0), FX.cash.coins + lv);
  }

  /* ---- 콤보 팝업: 2 COMBO! / 3 COMBO! … ---- */
  if (S.combo >= 2 && !feverJustStarted && lv < MAXLV) {
    const label = S.combo >= 5 ? `FEVER! ×${S.combo}` : `${S.combo} COMBO!`;
    bigBanner(clamp(x, W * 0.28, W * 0.72), Math.max(y - nb.r - 22, H * 0.3),
      label, S.combo >= 4 ? (themes.palette.gold || "#e0a11c") : (themes.palette.accent || "#e2703a"),
      25 + Math.min(S.combo, 6) * 2);
  }

  /* ---- 손맛: 히트스톱 + 화면 흔들림 + 스케일 펀치 (금괴 이상) ---- */
  if (lv >= 4) {
    S.hitstop = Math.max(S.hitstop, lv >= 7 ? FX.hitstop.lv7 : FX.hitstop.lv4);
    const mag = lv >= 8 ? FX.shake.lv8 : lv >= 6 ? FX.shake.lv6 : FX.shake.lv4;
    S.shakeMag = Math.max(S.shakeMag, mag);
    S.shakeT = 1;
    S.punch = Math.min(1.4, S.punch + (lv >= 7 ? 1.1 : 0.55));
  }

  sfx.merge(lv, S.combo);
  vibrate(lv >= 6 ? 26 : 12);
  flashAsset();
  updateHUD();

  /* ---- 미션 ---- */
  const done = missions.onMerge({ level: lv, combo: S.combo });
  if (done) completeMission(done);

  if (lv === MAXLV && !S.won) {
    S.won = true;
    sfx.win();
    finishRun("win");
    resultLater("win", showWin, playVictory(LEVELS[MAXLV].value, themes.asset(MAXLV)));
  }
  return meta;
}

/* 큰 배너가 겹치지 않게 — 0.3초 안에 또 뜨면 위로 밀어 올린다 */
let lastBannerAt = 0;
let bannerLane = 0;
function bigBanner(x, y, text, color, size) {
  const now = performance.now();
  bannerLane = now - lastBannerAt < 320 ? Math.min(bannerLane + 1, 2) : 0;
  lastBannerAt = now;
  // 큰 배너는 위로 밀고, 작은 배너는 위쪽 공간이 있으면 위로(아래는 DANGER 선과 겹친다)
  let shift = 0;
  if (bannerLane) shift = size >= 22 ? -bannerLane * (size + 12) : (y < 150 ? -bannerLane * 24 : bannerLane * 26);
  // Simultaneous messages yield to the first beat.
  fx.banner(x, clamp(y + shift, 24, H - 24), text, color, size * (1 - 0.11 * bannerLane));
}

function plusText(gain, mult) {
  const txt = "+" + fmtWon(Math.max(0, gain));
  return mult > 1 ? `${txt} ×${mult}` : txt;
}


/* ------------------------------------------------------------
   V2: 피버 / 계급 / 미션
   ------------------------------------------------------------ */
function startFever() {
  analytics.record("fever", {combo:S.combo});
  if (!fever.active) {
    fever.left = FEVER.duration;
    fever.total = FEVER.duration;
  }
  if (stage && stage.classList) stage.classList.add("fever");
  if (elFeverBadge && elFeverBadge.classList) elFeverBadge.classList.add("show");
  bigBanner(W / 2, H * 0.26, "🔥 FEVER TIME!", themes.palette.gold || "#e0a11c", 32);
  fx.burst(W / 2, H * 0.42, "#ffd75e", 18, 1.6);
  fx.cashBurst(W / 2, H * 0.5, 1.4, 10, 16);
  sfx.fever();
  vibrate([18, 50, 18, 50, 30]);
  toast(`🔥 피버 타임! ${FEVER.duration}초간 머지 수익 ${FEVER.scoreMult}배`);
  S.punch = 1.2;
  renderFever();
  const done = missions.onFever();
  if (done) completeMission(done);
}

function endFever() {
  if (stage && stage.classList) stage.classList.remove("fever");
  if (elFeverBadge && elFeverBadge.classList) elFeverBadge.classList.remove("show");
  renderFever();
}

function renderRank(info) {
  if (elRankEmoji) elRankEmoji.textContent = info.rank.emoji;
  if (elRankName) elRankName.textContent = info.rank.name;
  if (elRankPct) elRankPct.textContent = info.pct + "%";
  if (elRankFill && elRankFill.style) elRankFill.style.width = info.pct + "%";
  if (elRankBar && elRankBar.style) elRankBar.style.background = info.rank.color;
  if (elRankNext) {
    elRankNext.textContent = info.next
      ? `다음 ${info.next.name} · ${fmtWon(info.toNext)} 남음`
      : "최고 계급 달성! 🏛️";
  }
}

let rankBannerTimer = null;
function showRankBanner(info) {
  analytics.record("promotion", {rank:info.index});
  const el = document.getElementById("rankBanner");
  if (el && el.classList) {
    const caption = document.getElementById("rankBannerText");
    caption.textContent = `${info.rank.emoji} ${info.rank.name} 달성!`;
    el.classList.add("show");
    clearTimeout(rankBannerTimer);
    rankBannerTimer = setTimeout(() => el.classList.remove("show"), 2400);
  }
  bigBanner(W / 2, H * 0.3, `${info.rank.emoji} ${info.rank.name}!`, themes.palette.gold || "#e0a11c", 30);
  fx.confetti(W / 2, H * 0.32, themes.fxColors, 40, 1.5);
  sfx.rankUp();
  vibrate([12, 40, 12, 40, 24]);
}

function updateRank() {
  const r = ranks.update(S.asset);
  renderRank(r.info);
  if (r.up && !world.bodies.some(b => b.level === MAXLV)) showRankBanner(r.info);
}

function updateMissionChip() {
  if (elMissionText) elMissionText.textContent = missions.label;
}

/* ------------------------------------------------------------
   V3: 타임어택 — 카운트다운 · 구간 보너스 · 연장
   ------------------------------------------------------------ */
/** 남은 시간 표시 갱신(매 프레임 호출해도 문자열이 바뀔 때만 DOM 을 만진다) */
let lastTimeText = null;
function renderTime() {
  const left = Math.max(0, timeAtk.left);
  const txt = left.toFixed(1);
  const seconds = Math.ceil(left);
  if (!S.won && (S.announcedDrops !== S.drops || (timeAtk.running && seconds % 10 === 0 && seconds !== S.announcedTime))) {
    S.announcedDrops = S.drops;
    S.announcedTime = seconds;
    textIfChanged(hudNode("boardStatus"), fmtWon(S.asset) + ", " + seconds + "초, 다음 " + (S.rockIncoming ? "세금 돌" : LEVELS[S.next]?.name));
  }
  if (elTimeLeft && txt !== lastTimeText) { elTimeLeft.textContent = txt; lastTimeText = txt; }
  widthIfChanged(elTimeFill, Math.round(timeAtk.ratio * 100) + "%");
  const urgent = timeAtk.warn || S.timeUp;
  classIfChanged(elTimeCard, "urgent", urgent);
  if (elTimeFoot) {
    textIfChanged(elTimeFoot, timeAtk.ended ? "시간 종료"
      : !timeAtk.running ? "드롭하면 시작"
      : left <= TIME_ATTACK.warnAt ? "위험! 시간 연장"
      : left <= TIME_ATTACK.rushAt ? (canWatchAd() ? "광고로 +" + ECONOMY.timeAd.sec + "초" : "조금만 더!")
      : "다음 구간을 노려요");
  }
  classIfChanged(elQuickAd, "show", timeAtk.rush && !modalOpen() && canWatchAd());
}

/** 피버 게이지 표시 */
function renderFever() {
  const on = fever.active;
  widthIfChanged(elFeverFill, (on ? 100 : fever.pct) + "%");
  textIfChanged(elFeverPct, on ? `×${FEVER.scoreMult}` : `${fever.pct}%`);
  classIfChanged(elFeverGauge, "on", on || fever.gauge >= 0.66);
  if (elFeverBadge && elFeverBadge.classList) {
    classIfChanged(elFeverBadge, "show", on);
    if (on) textIfChanged(elFeverBadge, `🔥 FEVER ×${FEVER.scoreMult} · ${fever.left.toFixed(1)}s`);
  }
}

/** 자산 구간(1억·3억·8억·30억) 돌파 → +15초 */
function awardTimeBonuses() {
  if (paused() || !timeAtk.running || timeAtk.ended) return;
  const hit = timeAtk.checkAsset(S.asset);
  if (!hit.length) return;
  for (const b of hit) {
    timeAtk.add(b.sec);
    bigBanner(W / 2, H * 0.36, `⏱️ +${b.sec}초 보너스!`, themes.palette.gold || "#e0a11c", 30);
    fx.floatText(W / 2, H * 0.45, `${b.label} 돌파!`, themes.palette.accent || "#e2703a");
    fx.confetti(W / 2, H * 0.38, themes.fxColors, 24, 1.15);
    sfx.bonus();
    vibrate([12, 30, 12]);
    toast(`${b.label} 돌파! 시간 +${b.sec}초 보너스 🎉`);
  }
  renderTime();
  flashTime();
}

function flashTime() {
  if (!elTimeCard || !elTimeCard.classList) return;
  elTimeCard.classList.add("bump");
  setTimeout(() => elTimeCard.classList.remove("bump"), 380);
}

/** 시간 연장 — 아이템/광고/이어하기 공통. 종료 상태면 플레이도 재개한다. */
function extendTime(sec, opts = {}) {
  if (S.won || (world.gameOver && !S.timeUp) || !(sec > 0)) return false;
  const num = Math.max(0, Number(sec) || 0);
  timeAtk.add(num);
  if (S.timeUp) {
    S.run.resultTicket++;
    S.timeUp = false;
    world.gameOver = false;
  }
  closeModal(mdTimeUp);
  bigBanner(W / 2, H * 0.3, `⏱️ +${num}초!`, themes.palette.accent || "#e2703a", 30);
  fx.confetti(W / 2, H * 0.34, themes.fxColors, 26, 1.2);
  fx.floatText(W / 2, H * 0.4, "GO GO GO!", themes.palette.gold || "#e0a11c");
  sfx.bonus();
  vibrate([14, 40, 18]);
  renderTime();
  updateHUD();
  toast(opts.toast || `남은 시간 +${num}초! 이어서 달려요 🔥`);
}

/** 남은 시간 0 → 시간 종료 모달 */
function endByTime() {
  if (S.timeUp || S.won) return;
  S.timeUp = true;
  world.gameOver = true;
  S.asset = recomputeAsset();
  if (S.asset > S.best) { S.best = S.asset; queueBestSave(); }
  updateHUD();
  renderTime();
  sfx.timeUp();
  vibrate([30, 60, 30, 60, 40]);
  const info = rankInfo(S.asset);
  const lead = document.getElementById("timeUpLead");
  if (lead) lead.textContent = runLimitSec() + "초가 끝났어요.";
  const ta = document.getElementById("timeAsset");
  if (ta) ta.textContent = fmtWon(S.asset);
  const tc = document.getElementById("timeCount");
  if (tc) tc.textContent = world.bodies.length + "개";
  const tr = document.getElementById("timeRank");
  if (tr) tr.textContent = `${info.rank.emoji} ${info.rank.name}`;
  const cnt = document.getElementById("timeUpCnt");
  if (cnt) cnt.textContent = itemCount("time");
  refreshAdUI();
  toast(isStandardRun() ? "다시 시작하면 이번 판 최고 자산을 기록해요" : "시간이 다 됐어요");
  resultLater("time", () => openModal(mdTimeUp), 320);
}

/** 시간 연장 아이템(⏱️ +15초) 사용 — 무료분 먼저, 없으면 영구 재고에서 1개 */
function useTimeItem() {
  if (S.won || (world.gameOver && !S.timeUp) || pendingReward) return false;
  sfx.unlock();
  const pool = spendItem("time");
  if (!pool) {
    openShop("time");
    toast(canWatchAd() ? "광고로 " + ECONOMY.timeAd.sec + "초 더 받을 수 있어요" : "시간권을 다 썼어요");
    return false;
  }
  /* 영구 재고(990원 시간팩·일일 보상)를 쓴 판은 표준 랭킹에서 제외한다 */
  if (pool === "purchased" && S.run) {
    S.run.stockTime += 1;
    updateStandardFlag();
  }
  const cnt = document.getElementById("timeUpCnt");
  if (cnt) cnt.textContent = itemCount("time");
  extendTime(TIME_ATTACK.itemSec);
  return true;
}

/** 모달이 떠 있는 동안은 시간이 흐르지 않는다 */
function syncMusic() {
  sfx.setPlaying(!!S.run?.firstDrop && timeAtk.running && !paused());
}
function paused() {
  return world.gameOver || S.timeUp || S.won || !!pendingReward || modalOpen() || document.hidden === true;
}
function resultLater(reason, fn, delay) {
  const run = S.run;
  const ticket = run.resultTicket = (run.resultTicket || 0) + 1;
  setTimeout(() => {
    if (run !== S.run || ticket !== run.resultTicket) return;
    if (reason === "win" ? S.won : reason === "time" ? S.timeUp : world.gameOver && !S.timeUp) fn();
  }, delay);
}

function modalOpen() {
  const list = [mdOver, mdShop, mdWin, mdTheme, mdTimeUp, mdAd, mdDaily, mdRank, mdExit];
  for (const m of list) if (m && m.classList && m.classList.contains("show")) return true;
  return false;
}

/** 보드가 위험선에 근접했는가(붉은 점멸·심박수 판정)
 *  — 떨어지는 중인 블록은 제외하고, 자리가 잡힌 블록만 본다(physics 의 게임오버 판정과 같은 기준). */
function dangerPressure() {
  const dy = LOGIC.dangerPad;
  let near = 0;
  for (const b of world.bodies) {
    if ((b.slow || 0) < 0.45) continue;
    const d = (b.y - b.r) - dy;
    if (d < FX.glow) near = Math.max(near, 1 - Math.max(0, d) / FX.glow);
  }
  return near > 0.55 || world.overTimer > 0.12;
}

function completeMission(m) {
  analytics.record("mission", {id:m.id});
  daily.complete();
  saveState();
  renderDaily();
  const before = runItemCount(m.reward);
  grantItem(m.reward, m.amount || 1);
  const granted = runItemCount(m.reward) - before;
  if (elMissionChip && elMissionChip.classList) {
    elMissionChip.classList.add("done");
    setTimeout(() => elMissionChip.classList.remove("done"), 700);
  }
  bigBanner(W * 0.3, 78, "🎯 미션 클리어!", themes.palette.accent || "#e2703a", 17);
  sfx.mission();
  vibrate([10, 30, 10]);
  const itemName = {bomb:"폭탄",swap:"블록 교체",time:"시간권",undo:"되돌리기"}[m.reward];
  toast(granted ? "미션 완료! " + itemName + " +" + granted : "미션 완료! " + itemName + " 보유 한도예요");
  updateMissionChip();
}

function grantItem(kind, n = 1) {
  /* 미션 보상은 그 판에서만 쓰는 무료분에 들어간다(영구 재고 아님) */
  addRunItem(kind, n);
}

/* ------------------------------------------------------------
   V2: 황금 딱지 — 닿은 첫 일반 블록을 1단계 승급
   ------------------------------------------------------------ */
function upgradeBlock(b) {
  const nl = Math.min(MAXLV, b.level + 1);
  if (nl === b.level) return;
  b.level = nl;
  b.r = LEVELS[nl].r;
  b.pop = 1;
  b.bt = 0;
  b.scale = 1;
  S.asset = recomputeAsset();
  awardTimeBonuses();
  updateHUD();
  if (nl === MAXLV && !S.won) {
    S.won = true;
    sfx.win();
    finishRun("win");
    resultLater("win", showWin, playVictory(LEVELS[MAXLV].value, themes.asset(MAXLV)));
  }
}

function resolveGold() {
  const all = world.bodies;
  const golds = [];
  for (const b of all) if (b.token === "gold") golds.push(b);
  if (!golds.length) return;

  for (const g of golds) {
    let target = null;
    let bestD = Infinity;
    for (const b of all) {
      if (b.token || b.level < 0 || b === g) continue;
      const d = Math.hypot(b.x - g.x, b.y - g.y) - (b.r + g.r);
      if (d < 3 && d < bestD) { bestD = d; target = b; }
    }
    if (!target) continue;

    world.bodies = world.bodies.filter((x) => x !== g);
    fx.burst(g.x, g.y, "#ffd75e", 14, 1.25);
    fx.banner(g.x, g.y - 26, "✨ 승급!", themes.palette.gold || "#e0a11c", 20);
    sfx.gold();
    vibrate(18);
    upgradeBlock(target);
  }
}

/* ------------------------------------------------------------
   HUD
   ------------------------------------------------------------ */
// A short, same-direction ease. Scoring never reads the animated value.
let assetRoll = null;
function drawAssetRoll() {
  if (!assetRoll) return;
  const p = clamp((S.playClock - assetRoll.at) / 0.24, 0, 1);
  if (p >= 1 || paused() || !fever.active || reducedMotion()) {
    assetRoll = null;
    textIfChanged(elAsset, fmtWon(S.asset));
    return;
  }
  const value = assetRoll.to - (assetRoll.to - assetRoll.from) * (1 - p) ** 3;
  textIfChanged(elAsset, fmtWon(Math.round(value)));
}
function vibrate(ms) {
  if (S.soundOn && !reducedMotion()) deviceVibration(ms);
}
function reducedMotion() {
  return !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}
function updateHUD() {
  if (S.run && !S.run.ended) S.run.peak = Math.max(S.run.peak, S.asset);
  if (S.asset > S.shownAsset && fever.active && !paused() && !reducedMotion()) {
    assetRoll = { from:S.shownAsset, to:S.asset, at:S.playClock };
  } else if (S.asset !== S.shownAsset) assetRoll = null;
  S.shownAsset = S.asset;
  if (!assetRoll) textIfChanged(elAsset, fmtWon(S.asset));
  if (S.asset > S.best) { S.best = S.asset; queueBestSave(); }
  elBest.textContent = fmtWon(S.best);

  let top = 0;
  for (const b of world.bodies) if (b.level > top) top = b.level;
  const goalEl = hudNode("goal");
  if (goalEl) goalEl.textContent = LEVELS[Math.min(top + 1, MAXLV)].name;

  updateRank();
  updateMissionChip();
  refreshItemBadges();
  renderTime();
  renderFever();
  checkMilestone();
  updateStandardFlag();
}

function flashAsset() {
  if (!elAsset.classList) return;
  elAsset.classList.add("bump");
  setTimeout(() => elAsset.classList.remove("bump"), 130);
}

function refreshItemBadges() {
  const map = {
    bomb: ["cntBomb", "btnBomb"],
    time: ["cntTime", "btnTime"],
    undo: ["cntUndo", "btnUndo"],
    swap: ["cntSwap", "btnSwap"],
  };
  for (const k in map) {
    const cnt = itemCount(k);
    const el = hudNode(map[k][0]);
    const btn = hudNode(map[k][1]);
    textIfChanged(el, cnt);
    if (btn) btn.classList.toggle("empty", cnt <= 0);
  }
  const bb = hudNode("btnBomb");
  if (bb) bb.classList.toggle("active", S.itemMode === "bomb");
}

let toastTimer = null;
function toast(msg, ms) {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), ms || 1900);
}

let hintHidden = false;
function hideHintSoon() {
  if (hintHidden) return;
  hintHidden = true;
  setTimeout(() => { if (elHint.style) elHint.style.opacity = "0"; }, 700);
}

/* ------------------------------------------------------------
   아이템
   ------------------------------------------------------------ */
function useBomb(x, y) {
  const R = LOGIC.bombRadius;
  let n = 0;
  let rocks = 0;
  world.bodies = world.bodies.filter((b) => {
    const d = Math.hypot(b.x - x, b.y - y);
    if (d < R + b.r * 0.65) {
      n++;
      if (b.token === "rock") rocks++;
      return false;
    }
    return true;
  });
  if (n === 0) { toast("근처에 부술 블록이 없어요"); return false; }
  fx.burst(x, y, "#ffd75e", 12, 1.4);
  fx.confetti(x, y, themes.fxColors, 30, 1.25);
  fx.floatText(x, y - 20, "💥 " + n + "개", "#c9452f");
  if (rocks) {
    fx.banner(x, Math.max(y - 60, 80), "🪨 세금 폭탄 파괴!", themes.palette.danger || "#c9452f", 20);
    sfx.rockBreak();
  } else {
    sfx.boom();
  }
  vibrate(30);
  S.asset = recomputeAsset();
  updateHUD();
  return true;
}

function doUndo() {
  if (!S.snapshot) { toast("되돌릴 수 있는 한 수가 없어요"); return false; }
  world.bodies = S.snapshot.bodies.map((o) => {
    if (o.token) return world.makeToken(o.token, o.x, o.y, o.r, o.vx, o.vy);
    const b = world.make(o.level, o.x, o.y, o.vx, o.vy);
    b.scale = 1;
    return b;
  });
  S.current = S.snapshot.current;
  S.next = S.snapshot.next;
  S.feverBonus = S.snapshot.feverBonus || 0;
  S.queue = S.snapshot.queue.slice();
  S.asset = recomputeAsset();
  world.overTimer = 0;
  world.gameOver = false;
  S.snapshot = null;
  drawNextChip();
  updateHUD();
  toast("블록만 되돌렸어요. 시간·미션·피버·보상·사용한 아이템은 그대로예요");
  return true;
}

function doSwap() {
  const choices = dropPool(S.asset).filter(level => level !== S.next);
  if (!choices.length) return false;
  S.next = choices[Math.floor(Math.random() * choices.length)];
  S.queue[0] = S.next;
  drawNextChip();
  toast("다음 블록을 바꿨어요");
  return true;
}

function itemPress(kind) {
  if (paused() && !(S.timeUp && kind === "time")) return;
  sfx.unlock();
  /* 시간 아이템은 게임오버(시간 종료 포함) 상태에서도 쓸 수 있다 */
  if (world.gameOver && kind !== "time") return;
  if (kind === "time") {
    useTimeItem();
    return;
  }
  if (kind === "bomb") {
    if (itemCount("bomb") <= 0) { openShop("bomb"); return; }
    S.bufferedAim = null;
    S.itemMode = S.itemMode === "bomb" ? null : "bomb";
    refreshItemBadges();
    if (S.itemMode === "bomb") toast("터뜨릴 곳을 탭하세요 🧨");
    return;
  }
  if (kind === "undo") {
    if (itemCount("undo") <= 0) { openShop("undo"); return; }
    if (doUndo()) { spendItem("undo"); refreshItemBadges(); }
    return;
  }
  if (kind === "swap") {
    if (itemCount("swap") <= 0) { openShop("swap"); return; }
    if (doSwap()) spendItem("swap");
    refreshItemBadges();
  }
}

/* ------------------------------------------------------------
   결제 / 광고 (모의)
   ------------------------------------------------------------
   ★★ 앱인토스 연동 지점 ★★
   ECONOMY.mock = false 로 바꾸고 아래 주석의 SDK 호출로 교체하면 실결제/실광고.
     · 결제: IAP.createOneTimePurchaseOrder({ options:{ productId, processProductGrant }})
             https://developers-apps-in-toss.toss.im/guide/monetization/in-app-payment
     · 광고: GoogleAdMob / loadFullScreenAd (리워드형)
             https://developers-apps-in-toss.toss.im/guide/monetization/in-app-ad
   상품 ID 는 src/config.js 의 ECONOMY 에 있다.
   ------------------------------------------------------------ */
/** 콘솔이 없는 환경(quickjs 테스트 등)에서도 안전한 경고 */
function warnLog() {
  if (typeof console === "undefined" || !console || typeof console.warn !== "function") return;
  try { console.warn.apply(console, arguments); } catch (e) {}
}

/* 모의 모드에서는 즉시 { ok:true } 를 돌려주고(동기),
   실 SDK 로 바꾸면 Promise 를 돌려주도록 만든다. 아래 settle() 이 둘 다 처리한다. */
function requestPurchase(productId, priceLabel) {
  if (ECONOMY.mock) return { ok: true, mock: true };
  /* [TOSS-IAP] 실제 결제로 교체할 자리 — Promise 를 돌려주면 된다
     const { IAP } = await import("@apps-in-toss/web-framework");
     return IAP.createOneTimePurchaseOrder({
       options: { productId, processProductGrant: (p) => { grant(); return true; } },
     }).then(() => ({ ok: true }));
  */
  warnLog("[TOSS-IAP] 실결제 미연동:", productId, priceLabel);
  return { ok: false, reason: "not_configured" };
}

function requestRewardedAd(unitId) {
  if (ECONOMY.mock) return { ok: true, mock: true };
  /* [TOSS-IAA] 리워드 광고로 교체할 자리 — Promise 를 돌려주면 된다
     const { GoogleAdMob } = await import("@apps-in-toss/web-framework");
     return GoogleAdMob.loadFullScreenAd({ adGroupId: unitId })
       .show().then(() => ({ ok: true }));
  */
  warnLog("[TOSS-IAA] 실광고 미연동:", unitId);
  return { ok: false, reason: "not_configured" };
}

/** 동기 결과/ Promise 둘 다 받아 성공·실패 분기 */
function settle(result, onOk, onFail) {
  if (result && typeof result.then === "function") {
    result.then((r) => (r && r.ok ? onOk(r) : onFail && onFail(r))).catch(error => onFail && onFail(error));
  } else if (result && result.ok) {
    onOk(result);
  } else if (onFail) {
    onFail(result);
  }
}

/** 이번 판에 남은 광고 횟수(모든 진입점 합산) */
function adRemaining() {
  const cap = Math.max(0, Number(ECONOMY.adPerRun) || 0);
  return Math.max(0, cap - ((S.run && S.run.ads) || 0));
}
function canWatchAd() { return toss.adAvailable() && adRemaining() > 0; }

/** 광고 버튼·안내 문구를 현재 남은 횟수에 맞춘다 */
function refreshAdUI() {
  const left = adRemaining();
  const ids = ["btnTimeUpAd", "btnQuickAd", "btnShopAd", "btnRevive"];
  for (let i = 0; i < ids.length; i++) {
    const el = document.getElementById(ids[i]);
    if (!el) continue;
    el.hidden = !toss.adAvailable();
    if (el.classList) el.classList.toggle("off", !canWatchAd());
    el.disabled = !canWatchAd();
    if (el.hidden && document.activeElement === el) refreshModalFocus();
  }
  const note = !toss.adAvailable() ? "지금은 광고를 볼 수 없어요" : left <= 0 ? "이번 판 광고를 다 썼어요 (한 판 " + ECONOMY.adPerRun + "회)" : "";
  const label = "📺 광고 보고 +" + ECONOMY.timeAd.sec + "초";
  elQuickAd.textContent = label;
  document.getElementById("btnTimeUpAd").textContent = label + " 이어하기";
  document.getElementById("btnRevive").textContent = "📺 광고 보고 이어하기";
  const notes = ["timeUpAdNote", "overAdNote", "shopAdNote"];
  for (let i = 0; i < notes.length; i++) {
    const el = document.getElementById(notes[i]);
    if (el && el.textContent !== note) el.textContent = note;
  }
  if (elQuickAd && elQuickAd.classList) {
    elQuickAd.classList.toggle("show", timeAtk.rush && !modalOpen() && canWatchAd());
  }
}

/** 리워드 광고 1회 시청 → 보상 지급.
 *  · 한 판 모든 진입점(긴급·시간연장·상점·부활) 합산 1회 상한(ECONOMY.adPerRun).
 *  · 요청 중 이중 탭거부(adGate.busy), 미준비·중도 취소는 보상·횟수 차감 없음.
 *  · 완료 통지가 중복으로 와도 grantOnce 가 1회만 지급한다.
 *  · 실제 앱인토스: requestRewardedAd(unit) 이 Promise 를 돌려주면 그대로 동작한다.
 *  · 웹/모의 모드(ECONOMY.mock): 짧은 모의 광고 오버레이를 보여준 뒤 지급한다. */
function watchRewardedAd(unit, onGrant) {
  sfx.unlock();
  if (adGate.busy) { toast("광고 처리 중이에요. 잠시만 기다려 주세요"); return false; }
  if (!toss.adAvailable()) return false;
  if (!canWatchAd()) { toast("광고는 한 판에 " + (ECONOMY.adPerRun || 1) + "번만 볼 수 있어요"); refreshAdUI(); return false; }

  return transact(unit, true, () => requestRewardedAd(unit), onGrant);
}

/** 웹 테스트용 모의 광고 — 3·2·1 카운트 뒤 보상 지급 */
let mockAdTimer = null;
function showMockAd(onDone) {
  analytics.record("ad_impression", {mock:true});
  const ticket = pendingReward;
  const el = document.getElementById("adCount");
  openModal(mdAd);
  renderTime();
  let n = 3;
  if (el) el.textContent = n;
  sfx.ui();
  clearTimeout(mockAdTimer);
  const step = () => {
    if (ticket !== pendingReward) return;
    n -= 1;
    if (n > 0) {
      if (el) el.textContent = n;
      sfx.tick();
      mockAdTimer = setTimeout(step, 420);
    } else {
      closeModal(mdAd);
      if (el) el.textContent = "3";
      try { if (onDone) onDone(); } catch (e) { /* 보상 지급 실패가 게임을 멈추지 않게 */ }
      renderTime();
    }
  };
  mockAdTimer = setTimeout(step, 420);
}

/* ------------------------------------------------------------
   모달
   ------------------------------------------------------------ */
function openModal(el) {
  clearAim();
  S.bufferedAim = null;
  if (el && el.classList) {
    el.classList.add("show");
    if (!dialogs.includes(el)) {
      focusOwners.set(el, document.activeElement);
      dialogs.push(el);
    }
    refreshModalFocus();
  }
  syncMusic();
}
const dialogs = [];
const focusOwners = new Map();
function dialogButtons(el) {
  return Array.from(el?.querySelectorAll?.("button:not([disabled]):not([hidden])") || []);
}
function refreshModalFocus(returnTo) {
  const top = dialogs[dialogs.length - 1];
  for (const p of document.querySelectorAll?.("#app > .hud,#app > .stage,#app > .items,#app > .modal") || []) {
    p.inert = !!top && p !== top;
    if (p.classList.contains("modal")) p.style.zIndex = String(30 + dialogs.indexOf(p));
  }
  const target = top ? (dialogButtons(top)[0] || top) : (returnTo?.isConnected ? returnTo : canvas);
  target.focus?.({preventScroll:true});
}
function closeModal(el) {
  if (!el?.classList?.contains("show")) return;
  if (el === mdExit) toss.cancelExit();
  el.classList.remove("show");
  const at = dialogs.indexOf(el);
  if (at >= 0) dialogs.splice(at,1);
  refreshModalFocus(focusOwners.get(el));
  focusOwners.delete(el);
}
function dismissDialog() {
  const top = dialogs[dialogs.length - 1];
  if (!top) return false;
  if (!pendingReward && ![mdAd,mdWin,mdOver,mdTimeUp].includes(top)) closeModal(top);
  return true;
}
// Hook the native host back callback here in a signed build. Do not trap browser history.
function handleBack() {
  if (dismissDialog()) return;
  if (!paused()) toss.back();
}
document.addEventListener("keydown", e => {
  const top = dialogs[dialogs.length - 1];
  if (e.key === "Escape") {
    e.preventDefault();
    if (!e.repeat) handleBack();
    return;
  }
  if (!top) return;
  if (e.key !== "Tab") return;
  const list = dialogButtons(top);
  e.preventDefault();
  const current = list.indexOf(document.activeElement);
  const next = e.shiftKey ? (current <= 0 ? list.length-1 : current-1) : (current+1)%list.length;
  (list[next] || top).focus?.();
});

let shopTarget = "bomb";
const ITEM_META = {
  bomb: { emoji: "🧨", title: "철거 폭탄이 없어요", sub: "주변 블록을 한 번에 날려요. 세금 폭탄은 이걸로만 부술 수 있어요." },
  time: { emoji: "⏱️", title: "시간 연장이 없어요", sub: "시간권 한 장은 바로 쓰고 나머지는 다음 판에도 쓸 수 있어요." },
  undo: { emoji: "↩️", title: "되돌리기가 없어요", sub: "블록만 되돌려요. 시간·미션·피버·특수 블록 순서·사용한 아이템은 그대로예요." },
  swap: { emoji: "🔄", title: "블록 교체가 없어요", sub: "다음 블록을 다른 걸로 바꿔요." },
};
function openShop(kind) {
  if (pendingReward) return;
  shopTarget = kind;
  const m = ITEM_META[kind] || ITEM_META.bomb;
  const em = document.getElementById("shopEmoji");
  const ti = document.getElementById("shopTitle");
  const su = document.getElementById("shopSub");
  const ad = document.getElementById("btnShopAd");
  const pay = document.getElementById("btnShopPay");
  if (em) em.textContent = m.emoji;
  if (ti) ti.textContent = m.title;
  if (su) su.textContent = m.sub + " 충전하면 한 번 바로 사용해요.";
  if (ad) ad.textContent = kind === "time"
    ? `📺 광고 보고 +${ECONOMY.timeAd.sec}초 받기`
    : `📺 광고 보고 ${ECONOMY.rewardedAd.amount}개 받기`;
  if (pay) {
    const pack = kind === "time" ? ECONOMY.timePack : ECONOMY.itemPack;
    pay.disabled = stockItemCount(kind) + pack.amount > 99;
    pay.textContent = kind === "time"
      ? `💳 ${pack.price}원에 시간권 ${pack.amount}개 충전`
      : `💳 ${pack.price}원에 ${pack.amount}개 충전`;
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = "모의";
    pay.appendChild(tag);
  }
  renderShopOwned(kind);
  refreshAdUI();
  openModal(mdShop);
}

/** 상점 보유 현황 — 무료분과 영구 재고를 구분해서 보여준다 */
function renderShopOwned(kind) {
  const el = document.getElementById("shopOwned");
  if (!el) return;
  const k = kind || shopTarget;
  if (k === "time") {
    el.textContent = `보유 시간권 — 이번 판 무료 ${runItemCount("time")}개 + 구매·보상 재고 ${stockItemCount("time")}개 = ${itemCount("time")}개`;
  } else {
    el.textContent = `보유 — 이번 판 무료 ${runItemCount(k)}개 + 구매 재고 ${stockItemCount(k)}개 = ${itemCount(k)}개`;
  }
}

function startOver() {
  resetVictory();
  // 다시 시작 = 이어하기 거절 확정. 이때까지는 등수도 최종 계측도 남기지 않는다.
  if (S.run && !S.run.ended && (S.timeUp || world.gameOver)) {
    finishRun(S.timeUp ? "time" : "line");
  }
  invalidateReward();
  world.reset([]);
  fx.clear();
  fever.reset();
  endFever();
  timeAtk.reset(ab.sec);              // A/B 군(60초/90초)으로 카운트다운 시작
  ranks.reset(0);
  missions.reset();
  specials.reset();
  S.queue = [];
  S.asset = 0;
  S.won = false;                    // 최고 기록(S.best)은 유지
  S.snapshot = null;
  clearAim();
  S.bufferedAim = null;
  acc = 0;
  S.itemMode = null;
  S.dropCool = 0;
  S.combo = 0;
  S.lastMergeAt = -Infinity;
  S.playClock = 0;
  S.shownAsset = 0;
  assetRoll = null;
  S.merges = 0;
  S.drops = 0;
  S.feverBonus = 0;
  S.hitstop = 0;
  S.shakeT = 0;
  S.rockIncoming = false;
  S.timeUp = false;
  S.urgent = false;
  S.heartT = 0;
  S.punch = 0;
  lastTimeText = null;
  if (stage && stage.classList) stage.classList.remove("urgent");
  newRun();                          // 판별 무료분 리셋 + 계측 game_start
  refillQueue();
  takeNext();
  updateHUD();
  updateStandardFlag();
  refreshAdUI();
  closeModal(mdOver);
  closeModal(mdWin);
  closeModal(mdShop);
  closeModal(mdTimeUp);
  closeModal(mdAd);
  closeModal(mdExit);
}

/** 이번 판 제한시간(초) — A/B 군 */
function runLimitSec() {
  if (S.run && S.run.limit) return S.run.limit;
  return ab.sec || TIME_ATTACK.start;
}

/** A/B 군에 맞춰 화면 문구를 맞춘다(힌트·시간종료 안내) */
function applyGroupCopy() {
  const sec = runLimitSec();
  const hintSub = document.getElementById("hintSub");
  if (hintSub) hintSub.textContent = `${sec}초 안에 100억! 구간 돌파마다 추가 시간`;
  const lead = document.getElementById("timeUpLead");
  if (lead) lead.textContent = `${sec}초가 끝났어요.`;
  const tag = document.getElementById("abTag");
  if (tag) tag.textContent = `⏱ ${sec}초 도전`;
}

function endGame() {
  world.gameOver = true;
  S.timeUp = false;
  S.asset = recomputeAsset();
  if (S.asset > S.best) { S.best = S.asset; queueBestSave(); }
  updateHUD();
  sfx.over();
  vibrate([20, 60, 20]);
  const oa = document.getElementById("overAsset");
  if (oa) oa.textContent = fmtWon(S.asset);
  refreshAdUI();
  resultLater("line", () => openModal(mdOver), 260);
}

function rescue() {
  if (S.won || !world.gameOver || S.timeUp) return false;
  S.run.resultTicket++;
  if (timeAtk.left < ECONOMY.rescue.minSec) timeAtk.add(ECONOMY.rescue.minSec - timeAtk.left);
  const sorted = [...world.bodies].sort((a, b) => a.y - b.y);
  const kill = new Set(sorted.slice(0, Math.min(ECONOMY.rescue.remove, sorted.length)).map((b) => b.id));
  world.bodies = world.bodies.filter((b) => !kill.has(b.id));
  world.overTimer = 0;
  world.gameOver = false;
  if (S.run) S.run.rescue += 1;          // 표준 랭킹 제외 사유
  S.asset = recomputeAsset();
  updateHUD();
  updateStandardFlag();
  refreshAdUI();
  closeModal(mdOver);
  toast("긴급 구제 완료! 이어서 하세요");
}

function shareText() {
  const info = rankInfo(S.best);
  const publicUrl = location.href.split(/[?#]/)[0];
  return `🏢 100억 건물주 만들기\n내 자산 ${fmtWon(S.best)} · ${info.rank.name} ${info.rank.emoji}\n너도 강남 빌딩 세워봐 👑\n${publicUrl}`;
}
async function share() {
  const text = shareText();
  try {
    if (navigator.share) { await navigator.share({ title: "100억 건물주 만들기", text }); return; }
    await navigator.clipboard.writeText(text);
    toast("자랑 문구를 복사했어요 📋");
  } catch (e) {
    if (e?.name === "AbortError") return;
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      toast("자랑 문구를 복사했어요 📋");
    } catch (e2) { toast(text); }
  }
}

function showWin() {
  resetVictory();
  const wa = document.getElementById("winAsset");
  const wb = document.getElementById("winBest");
  if (wa) wa.textContent = fmtWon(S.asset);
  if (wb) wb.textContent = fmtWon(S.best);
  updateStandardFlag();
  openModal(mdWin);
}

/* ------------------------------------------------------------
   V3-1: 일일 보상 (하루 1회·한국시간 기준) · 표준 랭킹 목업 목록
   ------------------------------------------------------------ */
function renderDaily() {
  const st = daily.status();
  const sub = document.getElementById("dailySub");
  if (sub) sub.textContent = st.canClaim
    ? "하루 한 번, 시간 연장 아이템을 받아요. 받은 시간권은 판이 끝나도 남아요. (모의 보상 · 실제 결제 없음)"
    : "오늘 보상은 이미 받았어요. 내일 또 만나요! (모의 보상 · 실제 결제 없음)";
  const streak = document.getElementById("dailyStreak");
  if (streak) streak.textContent = st.streak + "일";
  const reward = document.getElementById("dailyReward");
  const opt = ECONOMY.daily;
  if (reward) reward.textContent = st.canClaim ? "시간권 " + daily.nextTime() + "장" : "오늘 수령 완료";
  textIfChanged(hudNode("weeklyProgress"), st.weekly + " / " + opt.weeklyGoal);
  textIfChanged(hudNode("missionTotal"), "누적 " + st.missions + "개 · 연속 출석 " + opt.every + "일마다 시간권 " + opt.extra + "장 더!");
  const weekly = hudNode("btnWeekly");
  weekly.hidden = st.weekly < opt.weeklyGoal;
  weekly.disabled = st.weekPaid;
  weekly.textContent = st.weekPaid ? "이번 주 수령 완료" : "주간 시간권 " + opt.weeklyExtra + "장 받기";
  const btn = document.getElementById("btnDailyClaim");
  if (btn) {
    btn.textContent = st.canClaim ? "🎁 오늘 보상 받기" : "✅ 오늘은 이미 받았어요";
    if ("disabled" in btn) btn.disabled = !st.canClaim;
    if (btn.classList) btn.classList.toggle("off", !st.canClaim);
  }
  const dot = document.getElementById("dailyDot");
  if (dot && dot.classList) dot.classList.toggle("show", st.canClaim);
  return st;
}

/** 오늘의 출석 보상 수령 — 성공 시 영구 재고에 시간권 +N */
function claimDaily(nowMs) {
  if (stockItemCount("time") + daily.nextTime(nowMs) > 99) { toast("시간권을 먼저 사용해 주세요"); return false; }
  const res = daily.claim(nowMs);
  if (!res.ok) {
    toast("오늘 보상은 이미 받았어요. 내일 또 만나요!");
    renderDaily();
    return false;
  }
  analytics.record("daily_reward", {streak:res.streak});
  const n = (res.reward && res.reward.time) || 0;
  if (n > 0) addPurchasedItem("time", n);
  saveState();
  sfx.bonus();
  vibrate([12, 30, 12]);
  toast(`🎁 출석 보상! 시간권 +${n}개 (영구 재고) · ${res.streak}일 연속`);
  bigBanner(W / 2, H * 0.3, "🎁 출석 보상!", themes.palette.gold || "#e0a11c", 26);
  renderDaily();
  renderShopOwned(shopTarget);
  return true;
}

/** 표준 랭킹(목업) 목록 렌더 — finishRun 에서도 불린다 */
function buildRankList() {
  const list = document.getElementById("rankList");
  const rows = board.list();
  const heading = document.getElementById("rankHeading");
  if (heading) heading.textContent = ab.group + "초 · 최고 자산 순위";
  if (list) {
    list.textContent = "";
    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "lb-empty";
      empty.textContent = "아직 기록이 없어요. 무료 아이템만 쓴 첫 판을 남겨 보세요!";
      list.appendChild(empty);
    } else {
      for (let i = 0; i < rows.length; i++) {
        const e = rows[i];
        const row = document.createElement("div");
        row.className = "lb-row" + (i === 0 ? " top" : "");
        const pos = document.createElement("span");
        pos.className = "lb-pos";
        pos.textContent = String(i + 1);
        const nm = document.createElement("span");
        nm.className = "lb-name";
        nm.textContent = (e.rank || "기록") + (e.ab ? " · " + e.ab + "초 군" : "");
        const val = document.createElement("b");
        val.className = "lb-asset";
        val.textContent = fmtWon(e.asset);
        row.appendChild(pos);
        row.appendChild(nm);
        row.appendChild(val);
        list.appendChild(row);
      }
    }
  }
  const mine = document.getElementById("rankMine");
  if (mine) {
    mine.textContent = isStandardRun()
      ? "이번 판은 기록 대상이에요. 승리하거나 다시 시작할 때 최고 자산을 남겨요."
      : "이번 판은 표준 랭킹에서 제외돼요 — " + standardReason();
  }
}

/* ------------------------------------------------------------
   테마 UI
   ------------------------------------------------------------ */
function buildThemeList() {
  const list = document.getElementById("themeList");
  if (!list) return;
  list.textContent = "";
  const installed = themes.installedId;

  themes.themes.forEach((t) => {
    const btn = document.createElement("button");
    btn.className = "theme-item" + (t.id === installed ? " on" : "") + (t.locked ? " locked" : "");

    const thumb = document.createElement("div");
    thumb.className = "thumb";
    const url = themes.previewOf(t.id);
    if (url) thumb.style.backgroundImage = `url("${url}")`;

    const meta = document.createElement("div");
    meta.className = "meta";
    const nm = document.createElement("div");
    nm.className = "nm";
    nm.textContent = t.name || t.id;
    const ds = document.createElement("div");
    ds.className = "ds";
    ds.textContent = t.description || "";
    meta.appendChild(nm);
    meta.appendChild(ds);

    const state = document.createElement("div");
    state.className = "state";
    if (t.locked) state.textContent = "🔒 준비 중";
    else if (t.id === installed) state.textContent = "사용 중";
    else if (t.price > 0 && ownsSkin(t.id)) state.textContent = "보유";
    else state.textContent = (t.price > 0 ? `${t.price}원` : "무료");

    btn.appendChild(thumb);
    btn.appendChild(meta);
    btn.appendChild(state);
    btn.addEventListener("click", () => {
      sfx.ui();
      if (t.locked) { toast("곧 만나요! 준비 중인 테마예요"); return; }
      const apply = () => themes.apply(t.id).then(result => {
        if (!result.ok) {
          if (result.reason !== "stale") toast("테마를 불러오지 못했어요");
          return;
        }
        closeModal(mdTheme);
        toast(t.name + " 테마를 입혔어요");
      });
      if (!t.price || ownsSkin(t.id)) { apply(); return; }
      if (t.id !== "snow" || t.price !== ECONOMY.themePack.price || !ECONOMY.mock) {
        toast("아직 구매할 수 없는 테마예요");
        return;
      }
      if (!window.confirm(t.name + " · " + t.price + "원 모의 구매를 해볼까요? 실제로 결제되지 않아요.")) return;
      transact("skin:" + t.id, false, () => requestPurchase(ECONOMY.themePack.product, t.price), () => {
        mockSkins.add(t.id);
        try { safeStorage()?.setItem(THEME.storageKey + ".demo." + t.id, "1"); } catch {}
        return apply;
      });
    });
    list.appendChild(btn);
  });
}

/* ------------------------------------------------------------
   입력
   ------------------------------------------------------------ */
function localPoint(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
function clearAim() {
  S.aiming = false;
  S.pointer = null;
  S.bombPoint = null;
}
function requestDrop(aim) {
  if (paused()) return;
  if (S.dropCool > 0) {
    S.bufferedAim = aim;  // latest input only; no burst of queued drops
    return;
  }
  dropAt(aim);
}
function trackAim(e) {
  const p = localPoint(e);
  S.aim = clamp(p.x / W, 0, 1);
  if (S.itemMode === "bomb") S.bombPoint = p;
  return p;
}

canvas.addEventListener("pointerdown", e => {
  if (paused() || S.pointer != null || e.isPrimary === false || (e.button != null && e.button !== 0)) return;
  e.preventDefault();
  sfx.unlock();
  S.pointer = e.pointerId;
  S.aiming = true;
  trackAim(e);
  if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
}, { passive:false });
canvas.addEventListener("pointermove", e => {
  if (S.pointer !== e.pointerId || paused()) return;
  e.preventDefault();
  trackAim(e);
}, { passive:false });
canvas.addEventListener("pointerup", e => {
  if (!S.aiming || S.pointer !== e.pointerId) return;
  e.preventDefault();
  const p = trackAim(e);
  clearAim();
  if (paused() || p.x < 0 || p.y < 0 || p.x > W || p.y > H) return;
  if (S.itemMode !== "bomb") return requestDrop(S.aim);
  if (useBomb(p.x, p.y)) {
    spendItem("bomb");
    S.itemMode = null;
    refreshItemBadges();
  }
}, { passive:false });
for (const type of ["pointercancel","lostpointercapture"]) {
  canvas.addEventListener(type, e => { if (e.pointerId === S.pointer) clearAim(); });
}

window.addEventListener("keydown", e => {
  if (paused() || S.aiming || e.altKey || e.ctrlKey || e.metaKey ||
      e.target?.closest?.("button,input,textarea,select,a,[contenteditable=true]")) return;
  const step = (e.shiftKey ? 4 : 16) / W;
  if (e.key === "ArrowLeft") S.aim = clamp(S.aim - step, 0, 1);
  else if (e.key === "ArrowRight") S.aim = clamp(S.aim + step, 0, 1);
  else if (e.key === " " || e.key === "Enter") {
    if (!e.repeat && !S.itemMode) requestDrop(S.aim);
  } else return;
  e.preventDefault();
});

/* ------------------------------------------------------------
   렌더 — 보드 장식
   ------------------------------------------------------------ */
function drawDangerZone() {
  const dy = LOGIC.dangerPad;
  const palette = themes.palette;
  const color = palette.danger || "#c9452f";
  const t = performance.now() / 1000;

  // 위험선에 가까운 블록이 있을수록 강해지는 경고
  let near = 0;
  for (const b of world.bodies) {
    const d = (b.y - b.r) - dy;
    if (d < FX.glow) near = Math.max(near, 1 - Math.max(0, d) / FX.glow);
  }
  const warn = world.overTimer > 0.12;
  const pulse = 0.5 + 0.5 * Math.sin(t * (warn ? 9 : 5));
  const level = Math.max(near, warn ? 1 : 0);

  if (level > 0.02) {
    const a = 0.05 + level * (0.10 + 0.07 * pulse);
    const grad = ctx.createLinearGradient(0, 0, 0, dy);
    grad.addColorStop(0, "rgba(201,69,47,0)");
    grad.addColorStop(1, `rgba(201,69,47,${a})`);
    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, dy);
    ctx.restore();
  }

  ctx.save();
  // 경고 글로우가 붉게 맥박친다
  ctx.shadowColor = color;
  ctx.shadowBlur = 4 + 14 * level * (0.6 + 0.4 * pulse);
  ctx.setLineDash([8, 7]);
  ctx.lineDashOffset = -t * (level > 0.4 ? 34 : 12);
  ctx.lineWidth = 1.6 + 1.2 * level;
  ctx.globalAlpha = 0.45 + 0.55 * level;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(6, dy);
  ctx.lineTo(W - 6, dy);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;

  // 위험선 라벨(종이 테이프)
  ctx.globalAlpha = warn || near > 0.5 ? 1 : 0.75;
  ctx.font = "900 8.5px -apple-system, 'Apple SD Gothic Neo', sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const label = "DANGER";
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = palette.paper || "#fffaf0";
  roundRect(ctx, 7, dy - 8.5, tw + 13, 16, 4);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = `rgba(201,69,47,${0.3 + 0.5 * level})`;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fillText(label, 13.5, dy + 0.5);
  ctx.restore();
}

/** 착지 예측 — 이 x 로 떨어뜨렸을 때 가장 먼저 닿는 y(블록 중심) */
function predictLanding(cx, r) {
  let best = H - 3;                      // 바닥에 놓였을 때 중심 y
  for (const b of world.bodies) {
    const dx = cx - b.x;
    const rr = r + b.r;
    if (Math.abs(dx) < rr) {
      const dy = Math.sqrt(Math.max(0, rr * rr - dx * dx));
      const y = b.y - dy;
      if (y < best) best = y;
    }
  }
  return clamp(best, r + 2, H - r);
}

function drawDropGuide() {
  if (S.bombPoint) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(S.bombPoint.x, S.bombPoint.y, LOGIC.bombRadius, 0, TAU);
    ctx.strokeStyle = themes.palette.danger;
    ctx.lineWidth = 2;
    ctx.fillStyle = "rgba(199,47,28,.18)";
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  if (world.gameOver || S.won || S.itemMode) return;
  const L = S.rockIncoming ? SPECIAL.rock : LEVELS[S.current];
  const cx = clamp(S.aim * W, L.r + 4, W - L.r - 4);
  const accent = themes.palette.accent || "#e2703a";
  const top = dropYFor(L.r) + L.r;
  const land = predictLanding(cx, L.r);
  const a = S.aiming ? 0.42 : 0.2;

  ctx.save();
  ctx.globalAlpha = a;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.3;
  ctx.setLineDash([4, 7]);
  ctx.beginPath();
  ctx.moveTo(cx, top);
  ctx.lineTo(cx, Math.max(top, land - L.r * 0.2));
  ctx.stroke();
  ctx.setLineDash([]);

  // 착지 링
  ctx.globalAlpha = S.aiming ? 0.85 : 0.45;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.ellipse(cx, land + L.r * 0.55, L.r * 0.82, L.r * 0.26, 0, 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = S.aiming ? 0.35 : 0.2;
  ctx.beginPath();
  ctx.ellipse(cx, land + L.r * 0.55, L.r * 0.5, L.r * 0.16, 0, 0, TAU);
  ctx.stroke();

  // 착지 지점 십자
  ctx.globalAlpha = S.aiming ? 0.7 : 0.32;
  const k = Math.max(3, L.r * 0.18);
  ctx.beginPath();
  ctx.moveTo(cx - k, land + L.r * 0.55);
  ctx.lineTo(cx + k, land + L.r * 0.55);
  ctx.moveTo(cx, land + L.r * 0.55 - k * 0.6);
  ctx.lineTo(cx, land + L.r * 0.55 + k * 0.6);
  ctx.stroke();

  // 착지 미리보기(아주 옅은 그림자 원)
  ctx.globalAlpha = S.aiming ? 0.16 : 0.08;
  ctx.fillStyle = themes.palette.kraft || "#c9a578";
  ctx.beginPath();
  ctx.ellipse(cx, land + L.r * 0.62, L.r * 0.95, L.r * 0.95, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

/* ------------------------------------------------------------
   렌더 — 블록
   ------------------------------------------------------------ */
/** 종이 원판 공통(두께·광택) — 그림 위/아래 장식 */
const paperGradients = new Map();
function platePaint(key, create) {
  if (!paperGradients.has(key)) {
    if (paperGradients.size >= 96) paperGradients.clear();
    paperGradients.set(key, create());
  }
  return paperGradients.get(key);
}
function drawPaperPlate(r, ringColor, tint, tint2, th) {
  // 두께(단면)
  ctx.fillStyle = tint2;
  ctx.globalAlpha *= 0.92;
  ctx.beginPath();
  ctx.arc(0, th, r * 0.985, 0, TAU);
  ctx.fill();
  ctx.globalAlpha /= 0.92;

  // 원판 본체
  const g = platePaint("base:" + r + ringColor + tint, () => {
    const g = ctx.createRadialGradient(-r * 0.34, -r * 0.42, r * 0.1, 0, -r * 0.04, r * 1.16);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.52, ringColor);
    g.addColorStop(1, tint);
    return g;
  });
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, -th * 0.22, r * 0.99, 0, TAU);
  ctx.fill();
}

/** 원판 위 장식 — 위쪽 광택 림 + 아래쪽 어두운 림 */
function drawPlateRim(r, th) {
  ctx.lineWidth = Math.max(1.2, r * 0.055);
  ctx.strokeStyle = "rgba(255,255,255,.78)";
  ctx.beginPath();
  ctx.arc(0, -th * 0.22, r * 0.955, Math.PI * 1.05, Math.PI * 1.95);
  ctx.stroke();

  ctx.lineWidth = Math.max(1, r * 0.035);
  ctx.strokeStyle = "rgba(120,86,50,.32)";
  ctx.beginPath();
  ctx.arc(0, -th * 0.22, r * 0.99, 0, TAU);
  ctx.stroke();

  // 상단 하이라이트
  const g = platePaint("rim:" + r, () => {
    const g = ctx.createLinearGradient(0, -r, 0, r * 0.2);
    g.addColorStop(0, "rgba(255,255,255,.55)");
    g.addColorStop(0.35, "rgba(255,255,255,.10)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    return g;
  });
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, -th * 0.22, r * 0.86, Math.PI, TAU);
  ctx.fill();
}

function drawBlock(b, alpha = 1) {
  if (b.token === "rock") return drawRock(b, alpha);
  if (b.token === "gold") return drawGold(b, alpha);

  const L = LEVELS[b.level];
  const meta = themes.levelMeta(b.level);
  const block = themes.block || {};
  const { sx, sy } = reducedMotion() ? {sx:1,sy:1} : bounceScale(b);
  const r = b.r * (b.scale || 1);
  const th = r * FX.plate;

  // 바닥 그림자 — 부드러운 원형
  ctx.save();
  ctx.globalAlpha = 0.30 * alpha;
  ctx.fillStyle = "rgba(86,58,30,.36)";
  ctx.beginPath();
  ctx.ellipse(b.x, b.y + r * 1.0, r * 1.2, r * 0.36, 0, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(b.x, b.y + r * (1 - sy));
  ctx.scale(sx, sy);

  const ring = block.ring || "#fff8ec";
  drawPaperPlate(r, ring, L.tint, L.tint2, th);

  // 그림
  if (meta.asset && meta.asset.src) {
    const s = meta.assetScale || block.assetScale || FX.assetScale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, -th * 0.22, r * 0.985, 0, TAU);
    ctx.clip();
    const d = r * 2 * s;
    try {
      ctx.drawImage(meta.asset, -d / 2, -th * 0.22 - d / 2, d, d);
    } catch (e) { /* 이미지 로드 실패는 무시 */ }
    ctx.restore();
  } else {
    // 이모지 폴백
    const fg = ctx.createLinearGradient(0, -r, 0, r);
    fg.addColorStop(0, L.tint);
    fg.addColorStop(1, L.tint2);
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(0, -th * 0.22, r * 0.84, 0, TAU);
    ctx.fill();
    const fs = Math.max(9, Math.min(r * 1.15, 30));
    ctx.font = `900 ${fs}px -apple-system, "Apple SD Gothic Neo", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = L.dark ? "rgba(255,255,255,.95)" : "rgba(48,28,0,.92)";
    ctx.fillText(b.level <= 1 ? L.short : L.emoji, 0, -th * 0.22);
    if (b.level > 1 && r >= 20) {
      ctx.font = `800 ${Math.max(7, r * 0.34)}px -apple-system, "Apple SD Gothic Neo", sans-serif`;
      ctx.fillText(L.short, 0, -th * 0.22 + r * 0.72);
    }
  }

  drawPlateRim(r, th);

  // 합체 반짝임
  if (b.pop > 0) {
    ctx.globalAlpha = alpha * b.pop * 0.9;
    ctx.lineWidth = 3.4 * b.pop;
    ctx.strokeStyle = themes.palette.gold || "#e0a11c";
    ctx.beginPath();
    ctx.arc(0, -th * 0.22, r * (1 + 0.14 * (1 - b.pop)), 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

/** 🪨 세금 폭탄 — 합체 불가 돌덩이 */
function drawRock(b, alpha = 1) {
  const r = b.r * (b.scale || 1);
  const th = r * 0.1;
  const t = performance.now() / 1000;
  const pulse = 0.5 + 0.5 * Math.sin(t * 4.2);

  // 붉은 경고 기운
  ctx.save();
  ctx.globalAlpha = alpha * (0.14 + 0.16 * pulse);
  const halo = ctx.createRadialGradient(b.x, b.y, r * 0.7, b.x, b.y, r * 1.45);
  halo.addColorStop(0, "rgba(201,69,47,.9)");
  halo.addColorStop(1, "rgba(201,69,47,0)");
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(b.x, b.y, r * 1.45, 0, TAU); ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = 0.3 * alpha;
  const sh = ctx.createRadialGradient(b.x, b.y + r, r * 0.2, b.x, b.y + r, r * 1.2);
  sh.addColorStop(0, "rgba(50,40,30,.55)");
  sh.addColorStop(1, "rgba(50,40,30,0)");
  ctx.fillStyle = sh;
  ctx.beginPath();
  ctx.ellipse(b.x, b.y + r * 0.98, r * 1.1, r * 0.32, 0, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(b.x, b.y);
  ctx.rotate(0.1);

  // 아래 두께
  ctx.fillStyle = "#4a453f";
  ctx.beginPath(); ctx.arc(0, th, r * 0.99, 0, TAU); ctx.fill();

  // 본체
  const g = ctx.createRadialGradient(-r * 0.32, -r * 0.4, r * 0.1, 0, 0, r * 1.12);
  g.addColorStop(0, "#ded8ce");
  g.addColorStop(0.45, "#a8a199");
  g.addColorStop(0.82, "#7d766e");
  g.addColorStop(1, "#5c564f");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, -th * 0.3, r * 0.99, 0, TAU); ctx.fill();

  // 면(facet)
  ctx.strokeStyle = "rgba(255,255,255,.30)";
  ctx.lineWidth = Math.max(1.2, r * 0.05);
  ctx.beginPath();
  ctx.moveTo(-r * 0.62, -r * 0.22);
  ctx.lineTo(-r * 0.12, -r * 0.66);
  ctx.lineTo(r * 0.46, -r * 0.3);
  ctx.stroke();

  // 균열
  ctx.strokeStyle = "rgba(48,40,34,.62)";
  ctx.lineWidth = Math.max(1.2, r * 0.06);
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(-r * 0.34, -r * 0.56);
  ctx.lineTo(-r * 0.08, -r * 0.06);
  ctx.lineTo(-r * 0.36, r * 0.44);
  ctx.moveTo(-r * 0.08, -r * 0.06);
  ctx.lineTo(r * 0.5, r * 0.08);
  ctx.moveTo(-r * 0.08, -r * 0.06);
  ctx.lineTo(-r * 0.02, -r * 0.5);
  ctx.stroke();

  // 붉은 경고 링
  ctx.strokeStyle = `rgba(201,69,47,${0.65 + 0.3 * pulse})`;
  ctx.lineWidth = Math.max(1.6, r * 0.085);
  ctx.beginPath();
  ctx.arc(0, -th * 0.3, r * 0.9, 0, TAU);
  ctx.stroke();

  // 상단 하이라이트
  ctx.fillStyle = "rgba(255,255,255,.22)";
  ctx.beginPath();
  ctx.arc(0, -th * 0.3, r * 0.86, Math.PI * 1.05, Math.PI * 1.55);
  ctx.fill();

  ctx.font = `900 ${Math.max(10, r * 0.62)}px -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("💣", 0, -th * 0.3 + r * 0.02);

  // 경고 배지(!)
  const bx = r * 0.72, by = -r * 0.72;
  ctx.fillStyle = "#c9452f";
  ctx.beginPath(); ctx.arc(bx, by, r * 0.3, 0, TAU); ctx.fill();
  ctx.strokeStyle = "#fff6e6";
  ctx.lineWidth = Math.max(1.4, r * 0.07);
  ctx.stroke();
  ctx.fillStyle = "#fff6e6";
  ctx.font = `900 ${Math.max(9, r * 0.42)}px -apple-system, sans-serif`;
  ctx.fillText("!", bx, by + r * 0.01);
  ctx.restore();
}

/** ✨ 황금 딱지 — 찬스 토큰(반짝임) */
function drawGold(b, alpha = 1) {
  const r = b.r * (b.scale || 1);
  const t = performance.now() / 1000;
  const pulse = 0.5 + 0.5 * Math.sin(t * 7);

  ctx.save();
  ctx.globalAlpha = alpha * (0.35 + 0.35 * pulse);
  ctx.shadowColor = "#ffd75e";
  ctx.shadowBlur = 18 + 10 * pulse;
  ctx.fillStyle = "#ffd75e";
  ctx.beginPath(); ctx.arc(b.x, b.y, r * 1.12, 0, TAU); ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(b.x, b.y);
  ctx.rotate(t * 1.2);
  const g = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, 0, r);
  g.addColorStop(0, "#fffbe6");
  g.addColorStop(0.5, "#ffdf7a");
  g.addColorStop(1, "#d99b16");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, r * 0.95, 0, TAU); ctx.fill();

  // 6갈래 별
  ctx.fillStyle = "rgba(255,255,255,.92)";
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * TAU;
    const rr = i % 2 === 0 ? r * 0.62 : r * 0.24;
    const x = Math.cos(ang) * rr, y = Math.sin(ang) * rr;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPreviewBlock() {
  if (world.gameOver || S.won || S.itemMode) return;
  const L = S.rockIncoming ? SPECIAL.rock : LEVELS[S.current];
  const cx = clamp(S.aim * W, L.r + 4, W - L.r - 4);
  const bob = S.aiming || reducedMotion() ? 0 : Math.sin(performance.now() / 420) * 2.4;
  const ghost = {
    level: S.current,
    x: cx,
    token: S.rockIncoming ? "rock" : null,
    y: dropYFor(L.r) + bob,
    r: L.r,
    scale: S.aiming ? 1 : 0.88,
    pop: 0,
    bt: null,
  };
  ctx.save();
  if (!S.aiming) ctx.globalAlpha = 0.62;
  drawBlock(ghost, S.aiming ? 1 : 0.75);
  ctx.restore();
}

/** 피버 중 화면 테두리 금빛 + 상단 배지 */
function drawFeverOverlay() {
  const k = fever.total > 0 ? fever.left / fever.total : 0;
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 130);
  ctx.save();
  const g = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.32, W / 2, H * 0.45, Math.max(W, H) * 0.78);
  g.addColorStop(0, "rgba(255,200,60,0)");
  g.addColorStop(1, `rgba(255,176,32,${0.10 + 0.10 * pulse + 0.08 * (1 - k)})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  /* 황금빛 화면 테두리 */
  ctx.lineWidth = 2.5 + 1.8 * pulse;
  ctx.strokeStyle = `rgba(255,205,70,${0.55 + 0.35 * pulse})`;
  ctx.shadowColor = "#ffc93c";
  ctx.shadowBlur = 16 + 10 * pulse;
  ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
  ctx.restore();
}

/** 남은 5초 · 위험선 근접 — 화면 가장자리 붉은 맥박 */
function drawUrgentOverlay() {
  const t = performance.now() / 1000;
  const pulse = 0.5 + 0.5 * Math.sin(t * 9.2);
  ctx.save();
  const g = ctx.createRadialGradient(
    W / 2, H / 2, Math.min(W, H) * 0.36,
    W / 2, H / 2, Math.max(W, H) * 0.72
  );
  g.addColorStop(0, "rgba(201,69,47,0)");
  g.addColorStop(1, `rgba(201,69,47,${0.08 + 0.12 * pulse})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.lineWidth = 1.5 + 2 * pulse;
  ctx.strokeStyle = `rgba(201,69,47,${0.35 + 0.45 * pulse})`;
  ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
  ctx.restore();
}

function render() {
  ctx.clearRect(0, 0, W, H);

  // 화면 흔들림
  let ox = 0, oy = 0;
  if (!reducedMotion() && S.shakeT > 0) {
    const k = S.shakeT * S.shakeT;
    const now = performance.now();
    ox = Math.sin(now / 17) * S.shakeMag * k;
    oy = Math.cos(now / 13) * S.shakeMag * 0.75 * k;
  }

  ctx.save();
  ctx.translate(ox, oy);

  /* 스케일 펀치 — 고레벨 합체 순간 화면이 살짝 부풀었다 돌아온다 */
  if (!reducedMotion() && S.punch > 0) {
    const k = 1 + 0.014 * S.punch;
    ctx.translate(W / 2, H / 2);
    ctx.scale(k, k);
    ctx.translate(-W / 2, -H / 2);
  }

  drawDangerZone();
  drawDropGuide();
  for (const b of world.bodies) drawBlock(b);
  drawPreviewBlock();
  if (fever.active && !reducedMotion()) drawFeverOverlay();
  if (!reducedMotion()) fx.draw(ctx);
  if (S.urgent && !reducedMotion()) drawUrgentOverlay();

  ctx.restore();

  if (S.itemMode === "bomb") {
    ctx.save();
    ctx.fillStyle = "rgba(226,112,58,.07)";
    ctx.fillRect(0, 0, W, H);
    ctx.font = "800 12px -apple-system, 'Apple SD Gothic Neo', sans-serif";
    ctx.fillStyle = themes.palette.accent || "#e2703a";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText("터뜨릴 곳을 탭하세요", W / 2, 12);
    ctx.restore();
  }
}

/* ------------------------------------------------------------
   루프
   ------------------------------------------------------------ */
let last = 0;
let acc = 0;
const FIXED = 1 / 120;

function frame(now) {
  const raw = Math.min((now - last) / 1000, 0.05);
  last = now;

  /* 타임어택 카운트다운 — 모달/게임오버 중에는 멈춘다 */
  if (!paused() && timeAtk.running) {
    S.playClock += raw;
    if (timeAtk.update(raw) === "end") endByTime();
  }

  /* 히트스톱: 짧게 시간을 멈춰 묵직한 타격감 */
  if (paused()) {
    acc = 0;
  } else if (S.hitstop > 0) {
    S.hitstop = Math.max(0, S.hitstop - raw);
  } else if (!world.gameOver) {
    acc += raw;
    let guard = 0;
    while (acc >= FIXED && guard++ < 12) {
      for (let s = 0; s < LOGIC.subSteps; s++) {
        const over = world.step(FIXED / LOGIC.subSteps, W, H);
        if (S.won) break;
        if (over) { endGame(); break; }
      }
      if (world.gameOver || S.won) { acc = 0; break; }
      acc -= FIXED;
    }
    if (!paused() && S.dropCool > 0) S.dropCool = Math.max(0, S.dropCool - raw);
    if (!paused()) resolveGold();
    if (!paused() && S.dropCool <= 0 && S.bufferedAim != null) {
      const aim = S.bufferedAim;
      S.bufferedAim = null;
      dropAt(aim);
    }
  } else {
    acc = 0;
  }

  /* 피버 타이머·연출 */
  const wasFever = fever.active;
  if (!paused()) fever.update(raw);
  if (wasFever && !fever.active) endFever();
  if (!paused() && !reducedMotion() && fever.active) {
    S.feverDustAcc = (S.feverDustAcc || 0) + raw;
    while (S.feverDustAcc > 0.045) {
      S.feverDustAcc -= 0.045;
      fx.feverDust(rand(6, W - 6), H + 6, Math.random() < 0.5 ? "#ffd75e" : "#fff0b0");
    }
  }

  /* 화면 흔들림·스케일 펀치 감쇠 */
  if (S.shakeT > 0) {
    S.shakeT = Math.max(0, S.shakeT - raw * FX.shake.decay);
    if (S.shakeT === 0) S.shakeMag = 0;
  }
  if (S.punch > 0) S.punch = Math.max(0, S.punch - raw * 5.5);

  /* 타임어택 HUD · 위기 연출(남은 5초 / 위험선 근접 → 붉은 점멸 + 심박수) */
  renderTime();
  renderFever();
  const urgentNow = !paused() && (timeAtk.warn || dangerPressure());
  if (urgentNow !== S.urgent) {
    S.urgent = urgentNow;
    if (stage && stage.classList) stage.classList.toggle("urgent", urgentNow);
  }
  if (S.urgent) {
    S.heartT -= raw;
    if (S.heartT <= 0) {
      sfx.heartbeat();
      vibrate(16);
      S.heartT = timeAtk.left <= 3 ? 0.40 : 0.62;
    }
  } else {
    S.heartT = 0;
  }

  syncMusic();
  drawAssetRoll();
  fx.update(raw, W, H);
  render();
  requestAnimationFrame(frame);
}

/* ------------------------------------------------------------
   UI 바인딩
   ------------------------------------------------------------ */
function bind(id, type, fn) {
  const el = document.getElementById(id);
  if (el && el.addEventListener) el.addEventListener(type, fn);
}

bind("btnBomb", "click", () => itemPress("bomb"));
bind("btnTime", "click", () => itemPress("time"));
bind("btnUndo", "click", () => itemPress("undo"));
bind("btnSwap", "click", () => itemPress("swap"));

/* 시간 종료 모달 */
bind("btnTimeUpAd", "click", () => {
  if (!S.timeUp) return;
  watchRewardedAd(ECONOMY.timeAd.unit, () => extendTime(ECONOMY.timeAd.sec, { toast: `광고 완료! +${ECONOMY.timeAd.sec}초 이어서 달려요 🔥` }));
});
bind("btnTimeUpItem", "click", () => useTimeItem());
bind("btnTimeUpShare", "click", share);
bind("btnTimeUpRestart", "click", startOver);

/* 보드 밖 긴급 광고 버튼 */
bind("btnQuickAd", "click", () => {
  if (world.gameOver || S.won) return;
  watchRewardedAd(ECONOMY.timeAd.unit, () => extendTime(ECONOMY.timeAd.sec, { toast: `광고 완료! +${ECONOMY.timeAd.sec}초` }));
});

bind("btnRescue", "click", () => {
  sfx.unlock();
  if (world.gameOver && !S.timeUp) transact("rescue", false, () =>
    requestPurchase(ECONOMY.rescue.product, ECONOMY.rescue.price), rescue);
});

bind("btnRevive", "click", () => {
  if (!world.gameOver || S.timeUp) return;
  watchRewardedAd(ECONOMY.rewardedAd.unit, () => rescue());
});

bind("btnShare", "click", share);
bind("btnRestart", "click", startOver);
bind("btnWinShare", "click", share);
bind("btnWinClose", "click", startOver);

bind("btnShopAd", "click", () => {
  if (!mdShop.classList.contains("show")) return;
  const kind = shopTarget;
  if (kind === "time") {
    /* 시간은 아이템을 쌓지 않고 바로 +20초 — 가장 짧은 이탈 없는 연장 경로 */
    watchRewardedAd(ECONOMY.timeAd.unit, () => {
      closeModal(mdShop);
      extendTime(ECONOMY.timeAd.sec, { toast: `광고 완료! +${ECONOMY.timeAd.sec}초` });
    });
    return;
  }
  watchRewardedAd(ECONOMY.rewardedAd.unit, () => {
    addRunItem(kind, ECONOMY.rewardedAd.amount);
    renderShopOwned(kind);
    closeModal(mdShop);
    toast(`광고 시청 완료 (+${ECONOMY.rewardedAd.amount})`);
  });
});

bind("btnShopPay", "click", () => {
  if (!mdShop.classList.contains("show")) return;
  const kind = shopTarget;
  const isTime = kind === "time";
  const pack = isTime ? ECONOMY.timePack : ECONOMY.itemPack;
  if (stockItemCount(kind) + pack.amount > 99) {
    toast("99개까지만 보관할 수 있어요. 먼저 몇 개 사용해 주세요");
    return;
  }
  transact(kind, false, () => requestPurchase(pack.product, pack.price), () => {
    if (stockItemCount(kind) + pack.amount > 99) {
      toast("보관함이 가득 찼어요. 주문 내역에서 복구 또는 환불을 확인해 주세요");
      return false;
    }
    /* 시간팩은 영구 재고에 적립 — 새 판을 시작해도 남는다 */
    addPurchasedItem(kind, pack.amount);
    renderShopOwned(kind);
    const cnt = document.getElementById("timeUpCnt");
    if (cnt) cnt.textContent = itemCount("time");
    closeModal(mdShop);
    return () => {
      itemPress(kind);
      toast("모의 충전 · " + (kind === "bomb" ? "터뜨릴 곳을 골라 주세요" : "보관함에 " + stockItemCount(kind) + "개 남았어요"));
    };
  });
});

bind("btnShopClose", "click", () => { if (!pendingReward) closeModal(mdShop); });

/* V3-1: 일일 보상 · 표준 랭킹 */
bind("btnDaily", "click", () => { sfx.ui(); renderDaily(); openModal(mdDaily); });
bind("btnDailyClaim", "click", () => { sfx.unlock(); claimDaily(); });
bind("btnWeekly", "click", () => {
  if (stockItemCount("time") + ECONOMY.daily.weeklyExtra > 99) { toast("먼저 시간권을 사용해 주세요"); return; }
  const n = daily.claimWeek();
  if (n) {
    addPurchasedItem("time", n);
    analytics.record("weekly_reward", {amount:n});
    toast("이번 주 미션 성공! 시간권 " + n + "장을 받았어요");
  }
  renderDaily();
});
bind("btnDailyClose", "click", () => closeModal(mdDaily));
bind("btnRank", "click", () => { sfx.ui(); buildRankList(); openModal(mdRank); });
bind("btnRankClose", "click", () => closeModal(mdRank));

bind("btnTheme", "click", () => {
  sfx.ui();
  buildThemeList();
  openModal(mdTheme);
});
bind("btnThemeClose", "click", () => closeModal(mdTheme));
bind("btnExitAsk", "click", () => {
  if (pendingReward) return;
  closeModal(mdTheme);
  handleBack();
});
bind("btnExitCancel", "click", () => closeModal(mdExit));
bind("btnExitConfirm", "click", () => toss.confirmExit());

bind("btnSound", "click", () => {
  sfx.unlock();
  S.soundOn = !S.soundOn;
  sfx.setEnabled(S.soundOn);
  const b = document.getElementById("btnSound");
  b?.setAttribute("aria-pressed",String(S.soundOn));
  if (b) b.textContent = S.soundOn ? "🔊" : "🔇";
  toast(S.soundOn ? "소리 켜짐" : "소리 꺼짐");
});

window.addEventListener("resize", resize);
window.addEventListener("orientationchange", () => setTimeout(resize, 220));

document.addEventListener("visibilitychange", () => { syncMusic(); clearAim(); S.bufferedAim = null; last = performance.now(); acc = 0; });

/* ------------------------------------------------------------
   시작
   ------------------------------------------------------------ */
/* 런타임 에러 수집 — 화면 배포 후 “에러 0” 확인/원격 디버깅용 (window.__GAME_ERRORS__) */
window.__GAME_ERRORS__ = [];
window.addEventListener("error", (e) => {
  try { window.__GAME_ERRORS__.push(String((e && e.message) || e)); } catch (err) {}
});
window.addEventListener("unhandledrejection", (e) => {
  try { window.__GAME_ERRORS__.push("promise: " + String((e && e.reason) || e)); } catch (err) {}
});

function boot() {
  S.sessionStart = Date.now();
  loadState();
  /* A/B 배정 결과를 계측에 1회 남긴다 — source: random(첫 배정) / saved(기존) / param(테스트 강제) */
  analytics.record("ab_assigned", { group: ab.group, source: ab.source, stored: ab.savedGroup });
  resize();
  startOver();                       // 첫 판 준비(판별 무료분·계측 game_start 포함)
  applyGroupCopy();
  renderDaily();
  buildRankList();
  setTimeout(hideHintSoon, 6000);
  requestAnimationFrame((t) => { last = t; frame(t); });

  // 테마는 비동기로 — 실패/지연돼도 게임은 이미 돌아간다
  themes.init(THEME.default).then((res) => {
    if (!res || !res.ok) return;
    updateHUD();
    drawNextChip();
  }).catch(() => { /* 이모지 폴백으로 계속 */ });
}

boot();
