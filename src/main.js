/* ============================================================
   src/main.js — 게임 본체 (루프 · 입력 · HUD · 모달 · 렌더)
   ------------------------------------------------------------
   의존: config(밸런스) · physics(물리) · audio(소리) ·
         effects(연출) · theme(그림/색)
   이 파일은 "게임 진행"만 담당하고, 그림·소리·밸런스는 전부
   다른 모듈에서 온다. 그래서 테마 교체/밸런스 수정이 한 파일로 끝난다.
   ============================================================ */

import { LEVELS, MAXLV, START_LV, LOGIC, THEME, ECONOMY, FX, STORE_KEY } from "./config.js";
import { TAU, clamp, rand, fmtWon, roundRect, vibrate } from "./util.js";
import { PhysicsWorld } from "./physics.js";
import { Effects, bounceScale } from "./effects.js";
import { AudioEngine } from "./audio.js";
import { ThemeManager } from "./theme.js";

/* ------------------------------------------------------------
   DOM
   ------------------------------------------------------------ */
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const stage = document.getElementById("stage");
const elAsset = document.getElementById("asset");
const elBest = document.getElementById("best");
const elNextFace = document.getElementById("nextFace");
const elNextVal = document.getElementById("nextVal");
const elHint = document.getElementById("hint");
const elCombo = document.getElementById("combo");
const elFoot = document.getElementById("foot");

const mdOver = document.getElementById("mdOver");
const mdShop = document.getElementById("mdShop");
const mdWin = document.getElementById("mdWin");
const mdTheme = document.getElementById("mdTheme");

let W = 360, H = 600, DPR = 1;

/* ------------------------------------------------------------
   상태
   ------------------------------------------------------------ */
const S = {
  queue: [],
  current: 0,
  next: 0,
  asset: 0,
  best: 0,
  itemMode: null,                                  // 'bomb' | null
  items: { bomb: 1, undo: 1, swap: 1 },
  snapshot: null,
  dropCool: 0,
  won: false,
  aim: 0.5,
  aiming: false,
  combo: 0,
  lastMergeAt: -99,
  soundOn: true,
  lastDrop: 0,
};

/** 물리 월드 — S.bodies / S.gameOver / S.overTimer 는 월드 값을 그대로 본다 */
const world = new PhysicsWorld({
  levels: LEVELS,
  logic: LOGIC,
  maxLevel: MAXLV,
  onMerge: handleMerge,
});
Object.defineProperties(S, {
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
const themes = new ThemeManager({
  onChange: (theme) => {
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
   저장(최고 기록)
   ------------------------------------------------------------ */
function saveBest() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ best: S.best })); } catch (e) {}
}
function loadBest() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { const o = JSON.parse(raw); if (o && typeof o.best === "number") S.best = o.best; }
  } catch (e) {}
}

/* ------------------------------------------------------------
   리사이즈
   ------------------------------------------------------------ */
function resize() {
  W = Math.max(240, Math.floor(stage.clientWidth || 360));
  H = Math.max(320, Math.floor(stage.clientHeight || 600));
  DPR = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.width = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  canvas.style.width = W + "px";
  canvas.style.height = H + "px";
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
  return START_LV[Math.floor(Math.random() * START_LV.length)];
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

function dropY(level) {
  return Math.max(LOGIC.topPad, LEVELS[level].r * 0.95 + 10);
}

function captureSnapshot() {
  S.snapshot = {
    bodies: world.bodies.map((b) => ({ level: b.level, x: b.x, y: b.y, vx: b.vx, vy: b.vy })),
    current: S.current,
    next: S.next,
    asset: S.asset,
  };
}

function dropAt(nx) {
  if (world.gameOver || S.dropCool > 0) return;
  captureSnapshot();
  const L = LEVELS[S.current];
  const x = clamp(nx * W, L.r + 4, W - L.r - 4);
  const b = world.make(S.current, x, dropY(S.current), 0, 240);
  b.scale = 0.72;
  S.asset = recomputeAsset();
  S.dropCool = 0.26;
  S.lastDrop = performance.now();
  sfx.drop();
  vibrate(4);
  updateHUD();
  takeNext();
  hideHintSoon();
}

function recomputeAsset() {
  return world.bodies.reduce((s, b) => s + LEVELS[b.level].value, 0);
}

/* ------------------------------------------------------------
   합체 처리 (physics → 게임)
   ------------------------------------------------------------ */
function handleMerge(nb, lv, x, y) {
  const now = performance.now() / 1000;
  if (now - S.lastMergeAt < FX.comboWindow) S.combo += 1;
  else S.combo = 1;
  S.lastMergeAt = now;

  S.asset = recomputeAsset();
  const meta = themes.levelMeta(lv);

  fx.floatText(x, y - nb.r * 0.55, "+" + fmtWon(LEVELS[lv].value), themes.palette.accent || "#e2703a");
  fx.confetti(x, y, themes.fxColors, Math.min(FX.confetti + lv * 2, 34), lv >= 6 ? 1.35 : 1);
  fx.ripple(x, y, themes.block.ring || "#fff8ec");
  sfx.merge(lv, S.combo - 1);
  vibrate(lv >= 6 ? 26 : 12);
  flashAsset();
  showCombo(S.combo);
  updateHUD();

  if (lv === MAXLV && !S.won) {
    S.won = true;
    sfx.win();
    setTimeout(showWin, 520);
  }
  return meta;
}

let comboTimer = null;
function showCombo(n) {
  if (!elCombo) return;
  if (n < 2) { elCombo.classList.remove("show"); return; }
  elCombo.textContent = n >= 5 ? `🔥 COMBO ×${n}` : `COMBO ×${n}`;
  elCombo.classList.add("show");
  clearTimeout(comboTimer);
  comboTimer = setTimeout(() => elCombo.classList.remove("show"), 900);
}

/* ------------------------------------------------------------
   HUD
   ------------------------------------------------------------ */
function updateHUD() {
  const txt = fmtWon(S.asset);
  elAsset.textContent = txt;
  if (S.asset > S.best) { S.best = S.asset; saveBest(); }
  elBest.textContent = fmtWon(S.best);

  let top = 0;
  for (const b of world.bodies) if (b.level > top) top = b.level;
  const goalEl = document.getElementById("goal");
  if (goalEl) goalEl.textContent = LEVELS[Math.min(top + 1, MAXLV)].name;

  refreshItemBadges();
}

function flashAsset() {
  if (!elAsset.classList) return;
  elAsset.classList.remove("bump");
  void elAsset.offsetWidth;
  elAsset.classList.add("bump");
  setTimeout(() => elAsset.classList.remove("bump"), 130);
}

function refreshItemBadges() {
  const map = { bomb: ["cntBomb", "btnBomb"], undo: ["cntUndo", "btnUndo"], swap: ["cntSwap", "btnSwap"] };
  for (const k in map) {
    const cnt = S.items[k];
    const el = document.getElementById(map[k][0]);
    const btn = document.getElementById(map[k][1]);
    if (el) el.textContent = cnt;
    if (btn) btn.classList.toggle("empty", cnt <= 0);
  }
  const bb = document.getElementById("btnBomb");
  if (bb) bb.classList.toggle("active", S.itemMode === "bomb");
}

let toastTimer = null;
function toast(msg) {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 1800);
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
  const R = 92;
  let n = 0;
  world.bodies = world.bodies.filter((b) => {
    const d = Math.hypot(b.x - x, b.y - y);
    if (d < R + b.r * 0.65) { n++; return false; }
    return true;
  });
  if (n === 0) { toast("근처에 부술 블록이 없어요"); return false; }
  fx.confetti(x, y, themes.fxColors, 26, 1.2);
  fx.floatText(x, y - 20, "💥 " + n + "개", "#c9452f");
  sfx.boom();
  vibrate(30);
  S.asset = recomputeAsset();
  updateHUD();
  return true;
}

function doUndo() {
  if (!S.snapshot) { toast("되돌릴 수 있는 한 수가 없어요"); return false; }
  world.bodies = S.snapshot.bodies.map((o) => {
    const b = world.make(o.level, o.x, o.y, o.vx, o.vy);
    b.scale = 1;
    return b;
  });
  S.current = S.snapshot.current;
  S.next = S.snapshot.next;
  S.queue = [];
  refillQueue();
  S.asset = recomputeAsset();
  world.overTimer = 0;
  world.gameOver = false;
  S.snapshot = null;
  drawNextChip();
  updateHUD();
  toast("한 수 되돌렸어요");
  return true;
}

function doSwap() {
  S.next = rollLevel();
  S.queue[0] = S.next;
  drawNextChip();
  toast("다음 블록을 바꿨어요");
  return true;
}

function itemPress(kind) {
  sfx.unlock();
  if (world.gameOver && kind !== "undo") return;
  if (kind === "bomb") {
    if (S.items.bomb <= 0) { openShop("bomb"); return; }
    S.itemMode = S.itemMode === "bomb" ? null : "bomb";
    refreshItemBadges();
    if (S.itemMode === "bomb") toast("터뜨릴 곳을 탭하세요 💣");
    return;
  }
  if (kind === "undo") {
    if (S.items.undo <= 0) { openShop("undo"); return; }
    if (doUndo()) { S.items.undo -= 1; refreshItemBadges(); }
    return;
  }
  if (kind === "swap") {
    if (S.items.swap <= 0) { openShop("swap"); return; }
    S.items.swap -= 1;
    doSwap();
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
  console.warn("[TOSS-IAP] 실결제 미연동:", productId, priceLabel);
  return { ok: false, reason: "not_configured" };
}

function requestRewardedAd(unitId) {
  if (ECONOMY.mock) return { ok: true, mock: true };
  /* [TOSS-IAA] 리워드 광고로 교체할 자리 — Promise 를 돌려주면 된다
     const { GoogleAdMob } = await import("@apps-in-toss/web-framework");
     return GoogleAdMob.loadFullScreenAd({ adGroupId: unitId })
       .show().then(() => ({ ok: true }));
  */
  console.warn("[TOSS-IAA] 실광고 미연동:", unitId);
  return { ok: false, reason: "not_configured" };
}

/** 동기 결과/ Promise 둘 다 받아 성공·실패 분기 */
function settle(result, onOk, onFail) {
  if (result && typeof result.then === "function") {
    result.then((r) => (r && r.ok ? onOk(r) : onFail && onFail(r))).catch(() => onFail && onFail(null));
  } else if (result && result.ok) {
    onOk(result);
  } else if (onFail) {
    onFail(result);
  }
}

/* ------------------------------------------------------------
   모달
   ------------------------------------------------------------ */
function openModal(el) { if (el && el.classList) el.classList.add("show"); }
function closeModal(el) { if (el && el.classList) el.classList.remove("show"); }

let shopTarget = "bomb";
const ITEM_META = {
  bomb: { emoji: "💣", title: "폭탄이 없어요", sub: "주변 블록을 한 번에 날려요. 광고를 보거나 990원으로 충전할 수 있어요." },
  undo: { emoji: "↩️", title: "되돌리기가 없어요", sub: "마지막 한 수를 취소해요. 광고를 보거나 990원으로 충전할 수 있어요." },
  swap: { emoji: "🔄", title: "블록 교체가 없어요", sub: "다음 블록을 다른 걸로 바꿔요. 광고를 보거나 990원으로 충전할 수 있어요." },
};
function openShop(kind) {
  shopTarget = kind;
  const m = ITEM_META[kind];
  const em = document.getElementById("shopEmoji");
  const ti = document.getElementById("shopTitle");
  const su = document.getElementById("shopSub");
  if (em) em.textContent = m.emoji;
  if (ti) ti.textContent = m.title;
  if (su) su.textContent = m.sub;
  openModal(mdShop);
}

function startOver() {
  world.reset([]);
  fx.clear();
  S.queue = [];
  S.asset = 0;
  S.won = false;
  S.snapshot = null;
  S.itemMode = null;
  S.dropCool = 0;
  S.combo = 0;
  S.items = { bomb: 1, undo: 1, swap: 1 };
  refillQueue();
  takeNext();
  updateHUD();
  closeModal(mdOver);
  closeModal(mdWin);
  closeModal(mdShop);
}

function endGame() {
  world.gameOver = true;
  S.asset = recomputeAsset();
  if (S.asset > S.best) { S.best = S.asset; saveBest(); }
  updateHUD();
  sfx.over();
  vibrate([20, 60, 20]);
  const oa = document.getElementById("overAsset");
  if (oa) oa.textContent = fmtWon(S.asset);
  setTimeout(() => openModal(mdOver), 260);
}

function rescue() {
  const sorted = [...world.bodies].sort((a, b) => a.y - b.y);
  const kill = new Set(sorted.slice(0, Math.min(ECONOMY.rescue.remove, sorted.length)).map((b) => b.id));
  world.bodies = world.bodies.filter((b) => !kill.has(b.id));
  world.overTimer = 0;
  world.gameOver = false;
  S.asset = recomputeAsset();
  updateHUD();
  closeModal(mdOver);
  toast("긴급 구제 완료! 이어서 하세요");
}

function shareText() {
  return `🏢 100억 건물주 만들기\n내 자산 ${fmtWon(S.best)} · 최고 기록!\n너도 강남 빌딩 세워봐 👑\n${location.href}`;
}
async function share() {
  const text = shareText();
  try {
    if (navigator.share) { await navigator.share({ title: "100억 건물주 만들기", text }); return; }
    await navigator.clipboard.writeText(text);
    toast("자랑 문구를 복사했어요 📋");
  } catch (e) {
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
  const wa = document.getElementById("winAsset");
  const wb = document.getElementById("winBest");
  if (wa) wa.textContent = fmtWon(S.asset);
  if (wb) wb.textContent = fmtWon(S.best);
  openModal(mdWin);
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
    else state.textContent = (t.price > 0 ? `${t.price}원` : "무료");

    btn.appendChild(thumb);
    btn.appendChild(meta);
    btn.appendChild(state);
    btn.addEventListener("click", () => {
      sfx.ui();
      if (t.locked) { toast("곧 만나요! 준비 중인 테마예요"); return; }
      themes.apply(t.id).then(() => {
        closeModal(mdTheme);
        toast(`${t.name || t.id} 테마 적용 완료`);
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
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

canvas.addEventListener("pointerdown", (e) => {
  if (e.preventDefault) e.preventDefault();
  sfx.unlock();
  if (world.gameOver) return;
  const p = localPoint(e);
  if (S.itemMode === "bomb") {
    if (useBomb(p.x, p.y)) {
      S.items.bomb = Math.max(0, S.items.bomb - 1);
      S.itemMode = null;
      refreshItemBadges();
    }
    return;
  }
  S.aiming = true;
  S.aim = clamp(p.x / W, 0, 1);
  if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
}, { passive: false });

canvas.addEventListener("pointermove", (e) => {
  if (!S.aiming || world.gameOver) return;
  if (e.preventDefault) e.preventDefault();
  const p = localPoint(e);
  S.aim = clamp(p.x / W, 0, 1);
}, { passive: false });

canvas.addEventListener("pointerup", (e) => {
  if (world.gameOver || !S.aiming) return;
  if (e.preventDefault) e.preventDefault();
  S.aiming = false;
  dropAt(S.aim);
}, { passive: false });

canvas.addEventListener("pointercancel", () => { S.aiming = false; });

window.addEventListener("keydown", (e) => {
  if (world.gameOver) return;
  if (e.key === "ArrowLeft") S.aim = clamp(S.aim - 0.04, 0, 1);
  else if (e.key === "ArrowRight") S.aim = clamp(S.aim + 0.04, 0, 1);
  else if (e.key === " " || e.key === "Enter") { e.preventDefault(); dropAt(S.aim); }
});

/* ------------------------------------------------------------
   렌더
   ------------------------------------------------------------ */
function drawDangerZone() {
  const dy = LOGIC.dangerPad;
  const warn = world.overTimer > 0.15;
  const palette = themes.palette;
  const color = palette.danger || "#c9452f";

  if (warn) {
    const a = 0.06 + Math.sin(performance.now() / 130) * 0.03;
    ctx.save();
    ctx.globalAlpha = Math.max(0.02, a);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, dy);
    ctx.restore();
  }

  ctx.save();
  ctx.setLineDash([7, 7]);
  ctx.lineWidth = 1.4;
  ctx.globalAlpha = warn ? 0.95 : 0.5;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(6, dy);
  ctx.lineTo(W - 6, dy);
  ctx.stroke();
  ctx.setLineDash([]);

  // 위험선 라벨(종이 테이프)
  ctx.globalAlpha = warn ? 1 : 0.7;
  ctx.font = "800 8.5px -apple-system, 'Apple SD Gothic Neo', sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const label = "DANGER";
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = palette.paper || "#fffaf0";
  roundRect(ctx, 6, dy - 8, tw + 12, 15, 4);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(label, 12, dy + 0.5);
  ctx.restore();
}

function drawDropGuide() {
  if (world.gameOver || S.itemMode) return;
  const L = LEVELS[S.current];
  const cx = clamp(S.aim * W, L.r + 4, W - L.r - 4);
  const accent = themes.palette.accent || "#e2703a";
  ctx.save();
  ctx.globalAlpha = S.aiming ? 0.34 : 0.16;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 7]);
  ctx.beginPath();
  ctx.moveTo(cx, dropY(S.current) + L.r);
  ctx.lineTo(cx, H - 8);
  ctx.stroke();
  ctx.restore();
}

/** 블록 하나 그리기 — 테마 그림이 있으면 종이 원판 위에 이미지를 얹는다 */
function drawBlock(b, alpha = 1) {
  const L = LEVELS[b.level];
  const meta = themes.levelMeta(b.level);
  const block = themes.block || {};
  const { sx, sy } = bounceScale(b);
  const r = b.r * (b.scale || 1);

  // 바닥 그림자(월드 좌표)
  ctx.save();
  ctx.globalAlpha = 0.14 * alpha;
  ctx.fillStyle = "#5a3c1e";
  ctx.beginPath();
  ctx.ellipse(b.x, b.y + r * 0.95, r * 0.92, r * 0.3, 0, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(b.x, b.y + r * (1 - sy));
  ctx.scale(sx, sy);

  // 종이 원판
  const ring = block.ring || "#fff8ec";
  const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.15, 0, 0, r * 1.12);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.55, ring);
  g.addColorStop(1, L.tint);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fill();

  // 그림
  if (meta.asset && meta.asset.src) {
    const s = meta.assetScale || block.assetScale || FX.assetScale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.995, 0, TAU);
    ctx.clip();
    const d = r * 2 * s;
    try {
      ctx.drawImage(meta.asset, -d / 2, -d / 2, d, d);
    } catch (e) { /* 이미지 로드 실패는 무시 */ }
    ctx.restore();
  } else {
    // 이모지 폴백
    const fg = ctx.createLinearGradient(0, -r, 0, r);
    fg.addColorStop(0, L.tint);
    fg.addColorStop(1, L.tint2);
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.86, 0, TAU);
    ctx.fill();
    const fs = Math.max(9, Math.min(r * 1.15, 30));
    ctx.font = `900 ${fs}px -apple-system, "Apple SD Gothic Neo", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = L.dark ? "rgba(255,255,255,.95)" : "rgba(48,28,0,.92)";
    ctx.fillText(L.emoji, 0, 0);
    if (r >= 20) {
      ctx.font = `800 ${Math.max(7, r * 0.34)}px -apple-system, "Apple SD Gothic Neo", sans-serif`;
      ctx.fillText(L.short, 0, r * 0.72);
    }
  }

  // 종이 테두리(두 겹)
  ctx.lineWidth = Math.max(1.2, r * 0.05);
  ctx.strokeStyle = "rgba(255,255,255,.75)";
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.985, 0, TAU);
  ctx.stroke();
  ctx.lineWidth = Math.max(1, r * 0.035);
  ctx.strokeStyle = "rgba(120,86,50,.30)";
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.stroke();

  // 합체 반짝임
  if (b.pop > 0) {
    ctx.globalAlpha = alpha * b.pop * 0.85;
    ctx.lineWidth = 3 * b.pop;
    ctx.strokeStyle = themes.palette.gold || "#e0a11c";
    ctx.beginPath();
    ctx.arc(0, 0, r * (1 + 0.12 * (1 - b.pop)), 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPreviewBlock() {
  if (world.gameOver || S.itemMode) return;
  const L = LEVELS[S.current];
  const cx = clamp(S.aim * W, L.r + 4, W - L.r - 4);
  const bob = S.aiming ? 0 : Math.sin(performance.now() / 420) * 2.4;
  const ghost = {
    level: S.current,
    x: cx,
    y: dropY(S.current) + bob,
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

function render() {
  ctx.clearRect(0, 0, W, H);
  drawDangerZone();
  drawDropGuide();
  for (const b of world.bodies) drawBlock(b);
  drawPreviewBlock();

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

  fx.draw(ctx);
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

  if (!world.gameOver) {
    acc += raw;
    let guard = 0;
    while (acc >= FIXED && guard++ < 12) {
      for (let s = 0; s < LOGIC.subSteps; s++) {
        const over = world.step(FIXED / LOGIC.subSteps, W, H);
        if (over) { endGame(); break; }
      }
      acc -= FIXED;
    }
    if (S.dropCool > 0) S.dropCool = Math.max(0, S.dropCool - raw);
  } else {
    acc = 0;
  }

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
bind("btnUndo", "click", () => itemPress("undo"));
bind("btnSwap", "click", () => itemPress("swap"));

bind("btnRescue", "click", () => {
  sfx.unlock();
  settle(requestPurchase(ECONOMY.rescue.product, ECONOMY.rescue.price), () => {
    if (ECONOMY.mock) toast("프로토타입: 실제 결제 없이 이어집니다");
    rescue();
  }, () => toast("결제를 불러오지 못했어요"));
});

bind("btnRevive", "click", () => {
  sfx.unlock();
  settle(requestRewardedAd(ECONOMY.rewardedAd.unit), () => {
    if (ECONOMY.mock) toast("프로토타입: 광고 없이 부활합니다");
    rescue();
  }, () => toast("광고를 불러오지 못했어요"));
});

bind("btnShare", "click", share);
bind("btnRestart", "click", startOver);
bind("btnWinShare", "click", share);
bind("btnWinClose", "click", () => closeModal(mdWin));

bind("btnShopAd", "click", () => {
  settle(requestRewardedAd(ECONOMY.rewardedAd.unit), () => {
    S.items[shopTarget] += ECONOMY.rewardedAd.amount;
    refreshItemBadges();
    closeModal(mdShop);
    toast("광고 시청 완료 (+1)");
  }, () => toast("광고를 불러오지 못했어요"));
});

bind("btnShopPay", "click", () => {
  settle(requestPurchase(ECONOMY.itemPack.product, ECONOMY.itemPack.price), () => {
    S.items[shopTarget] += ECONOMY.itemPack.amount;
    refreshItemBadges();
    closeModal(mdShop);
    toast("990원 결제 완료 (+3) · 모의 결제");
  }, () => toast("결제를 불러오지 못했어요"));
});

bind("btnShopClose", "click", () => closeModal(mdShop));

bind("btnTheme", "click", () => {
  sfx.ui();
  buildThemeList();
  openModal(mdTheme);
});
bind("btnThemeClose", "click", () => closeModal(mdTheme));

bind("btnSound", "click", () => {
  sfx.unlock();
  S.soundOn = !S.soundOn;
  sfx.setEnabled(S.soundOn);
  const b = document.getElementById("btnSound");
  if (b) b.textContent = S.soundOn ? "🔊" : "🔇";
  toast(S.soundOn ? "소리 켜짐" : "소리 꺼짐");
});

window.addEventListener("resize", resize);
window.addEventListener("orientationchange", () => setTimeout(resize, 220));
document.addEventListener("gesturestart", (e) => { if (e.preventDefault) e.preventDefault(); });
document.addEventListener("visibilitychange", () => { last = performance.now(); acc = 0; });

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
  loadBest();
  resize();
  refillQueue();
  takeNext();
  updateHUD();
  setTimeout(hideHintSoon, 6000);
  requestAnimationFrame((t) => { last = t; frame(t); });

  // 테마는 비동기로 — 실패/지연돼도 게임은 이미 돌아간다
  themes.init(THEME.default).then((res) => {
    if (!res || !res.ok) return;
    updateHUD();
    drawNextChip();
  }).catch(() => { /* 이모지 폴백으로 계속 */ });
}

/* 개발/테스트용 핸들 — test/headless_test.py 와 브라우저 콘솔에서 사용 */
window.__MERGE_GAME__ = {
  S, LEVELS, LOGIC, world, fx, themes, ECONOMY,
  drop: (x01) => dropAt(x01),
  step: (dt) => world.step(dt, W, H),
  newGame: startOver,
  endGame,
  rescue,
  useBomb,
  doUndo,
  doSwap,
  fmtWon,
  updateHUD,
  drawNextChip,
  size: () => ({ W, H, DPR }),
};

boot();
