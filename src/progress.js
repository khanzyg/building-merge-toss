/* ============================================================
   src/progress.js — 진행/보상 규칙 (순수 계산 · DOM 모름)
   ------------------------------------------------------------
   V2 에서 추가된 "동기부여" 장치를 게임 본체에서 분리했다.
     · 계급(부동산 등급) 진행률        RankTracker / rankInfo
     · 순환 미션                      MissionCycle
     · 피버 타임                      FeverState  (V3: 게이지 → 100% 발동)
     · 돌발 특수 블록 스케줄           SpecialScheduler
     · 타임어택(제한시간·구간 보너스)  TimeAttack  (V3)
   DOM·캔버스·사운드를 모르므로 헤드리스 테스트에서 그대로 검증한다.
   밸런스 값은 전부 src/config.js 에서 온다.
   ============================================================ */

import { clamp } from "./util.js?v=15";
import { RANKS, MISSIONS, FEVER, SPECIAL, TIME_ATTACK } from "./config.js?v=15";

/** 자산(원) → 계급 정보. 마지막 계급은 progress=1. */
export function rankInfo(asset) {
  const a = Math.max(0, Number(asset) || 0);
  let i = 0;
  for (let k = 0; k < RANKS.length; k++) if (a >= RANKS[k].min) i = k;
  const cur = RANKS[i];
  const next = RANKS[i + 1] || null;
  let progress = 1;
  let toNext = 0;
  if (next) {
    progress = clamp((a - cur.min) / (next.min - cur.min), 0, 1);
    toNext = Math.max(0, next.min - a);
  }
  return {
    index: i,
    rank: cur,
    next,
    progress,
    toNext,
    pct: Math.round(progress * 100),
  };
}

/** 계급 승급 감지 — 자산이 오를 때만 index 가 커진다. */
export class RankTracker {
  constructor(asset = 0) {
    this.index = rankInfo(asset).index;
    this.peak = this.index;
  }
  /** @returns {{info:object, up:boolean, from:number}} */
  update(asset) {
    const info = rankInfo(asset);
    const up = info.index > this.index;
    const from = this.index;
    if (up) this.index = info.index;
    if (info.index > this.peak) this.peak = info.index;
    return { info, up, from };
  }
  reset(asset = 0) {
    this.index = rankInfo(asset).index;
    this.peak = this.index;
  }
}

/** 순환 미션 — 이벤트(합체/피버)를 받아 진행도 판정. */
export class MissionCycle {
  constructor(missions = MISSIONS) {
    this.missions = missions && missions.length ? missions : MISSIONS;
    this.i = 0;
    this.count = 0;      // merges 미션용 누적
    this.done = 0;       // 총 달성 수
  }
  get current() {
    return this.missions[this.i % this.missions.length];
  }
  get label() {
    const m = this.current;
    if (!m) return "";
    if (m.kind === "merges") return `${m.text} (${Math.min(this.count, m.target)}/${m.target})`;
    return m.text;
  }
  reset() {
    this.i = 0;
    this.count = 0;
    this.done = 0;
  }
  /** 합체 1회 보고 → 완료면 미션 객체, 아니면 null */
  onMerge({ level = 0, combo = 0 } = {}) {
    const m = this.current;
    if (!m) return null;
    let ok = false;
    if (m.kind === "merges") {
      this.count += 1;
      ok = this.count >= m.target;
    } else if (m.kind === "combo") {
      ok = combo >= m.target;
    } else if (m.kind === "make") {
      ok = level >= m.target;
    }
    return ok ? this.complete() : null;
  }
  /** 피버 발동 보고 */
  onFever() {
    const m = this.current;
    if (!m || m.kind !== "fever") return null;
    return this.complete();
  }
  complete() {
    const m = this.current;
    this.i = (this.i + 1) % this.missions.length;
    this.count = 0;
    this.done += 1;
    return m;
  }
}

/** 피버 타임 상태 머신 — V3 는 "게이지" 방식.
 *  합체할 때마다 addMerge(combo) 로 게이지가 차오르고, 1(100%)이 되면
 *  duration 초 동안 발동한다. 게임 루프에서 update(dt) 만 불러주면 된다. */
export class FeverState {
  constructor(cfg = FEVER) {
    this.cfg = cfg;
    this.left = 0;
    this.total = 0;
    this.gauge = 0;          // 0~1
  }
  get active() {
    return this.left > 0;
  }
  get pct() {
    return Math.round(clamp(this.gauge, 0, 1) * 100);
  }
  /** 합체 1회 보고. 게이지가 100% 가 되어 이번에 발동했으면 true. */
  addMerge(combo = 1) {
    if (this.active) return false;
    const add = this.cfg.gaugePerMerge + Math.min(Math.max(combo, 1), 6) * this.cfg.gaugeComboBonus;
    this.gauge = clamp(this.gauge + add, 0, 1);
    if (this.gauge >= 1 - 1e-9) {
      this.gauge = 0;
      this.left = this.cfg.duration;
      this.total = this.cfg.duration;
      return true;
    }
    return false;
  }
  /** 하위 호환(예전 호출부) — addMerge 와 동일 */
  check(combo) {
    return this.addMerge(combo);
  }
  update(dt) {
    if (this.left > 0) {
      this.left = Math.max(0, this.left - dt);
      return;
    }
    /* 피버가 아닐 때는 게이지가 천천히 식는다 — 계속 합쳐야 터진다 */
    if (this.gauge > 0) this.gauge = Math.max(0, this.gauge - (this.cfg.decay || 0) * dt);
  }
  /** 지금 머지에 적용할 점수 배율 */
  get mult() {
    return this.active ? this.cfg.scoreMult : 1;
  }
  reset() {
    this.left = 0;
    this.total = 0;
    this.gauge = 0;
  }
}

/** 타임어택 — 제한시간 카운트다운 + 자산 구간 돌파 보너스(순수 계산).
 *  · start()  : 첫 드롭에서 호출하면 카운트다운 시작
 *  · update(dt) → "end" | null
 *  · add(sec) : 아이템/광고로 시간 연장
 *  · checkAsset(asset) → 이번에 새로 돌파한 보너스 배열 [{at, sec, label}] */
export class TimeAttack {
  constructor(cfg = TIME_ATTACK) {
    this.cfg = cfg;
    this.reset();
  }
  reset(startSec) {
    /* startSec — A/B 군(60초/90초)에 맞춘 판 시작 제한시간. 없으면 config 기본값 */
    const s = Number(startSec);
    const base = isFinite(s) && s > 0 ? s : this.cfg.start;
    this.left = base;
    this.total = base;
    this.running = false;
    this.ended = false;
    this.added = 0;                       // 보너스/아이템으로 더한 총 시간
    this.crossed = (this.cfg.bonuses || []).map(() => false);
  }
  start() {
    if (!this.running && !this.ended) this.running = true;
  }
  update(dt) {
    if (!this.running || this.ended) return null;
    this.left = Math.max(0, this.left - dt);
    if (this.left <= 0) {
      this.ended = true;
      this.running = false;
      return "end";
    }
    return null;
  }
  /** 초 단위 연장. 시간 종료(ended) 상태에서도 부를 수 있다(이어하기). */
  add(sec) {
    const s = Math.max(0, Number(sec) || 0);
    this.left += s;
    this.total = Math.max(this.total, this.left);
    this.added += s;
    if (this.left > 0) {
      this.ended = false;
      this.running = true;
    }
    return s;
  }
  checkAsset(asset) {
    const out = [];
    const list = this.cfg.bonuses || [];
    for (let i = 0; i < list.length; i++) {
      if (!this.crossed[i] && asset >= list[i].at) {
        this.crossed[i] = true;
        out.push(list[i]);
      }
    }
    return out;
  }
  get warn() {
    return this.running && this.left > 0 && this.left <= this.cfg.warnAt;
  }
  get rush() {
    return this.running && this.left > 0 && this.left <= this.cfg.rushAt;
  }
  get ratio() {
    return this.total > 0 ? clamp(this.left / this.total, 0, 1) : 0;
  }
}

/** 돌발 특수 블록 스케줄 — 드롭할 때마다 next(asset) 을 부른다.
 *  반환값: null | "warn" | "rock" | "gold"
 *  · "warn"  → 다음 드롭에서 돌덩이가 떨어진다고 예고
 *  · "rock"  → 이번 드롭에 돌덩이
 *  · "gold"  → 이번 드롭에 황금 딱지
 */
export class SpecialScheduler {
  constructor(cfg = SPECIAL, rng = Math.random) {
    this.cfg = cfg;
    this.rng = rng || Math.random;
    this.reset();
  }
  reset() {
    this.drops = 0;
    this.lastRock = 0;
    this.lastGold = 0;
    this.rockWarn = false;
    this.rocks = 0;
    this.golds = 0;
  }
  next(asset = 0, active = 0) {
    this.drops += 1;
    const c = this.cfg;

    // 예고 시 확률을 결정해 예고가 빗나가지 않게 한다.
    if (this.rockWarn) {
      if (--this.rockWarn > 0) return null;
      this.lastRock = this.drops;
      if (active >= c.rock.maxActive) return null;
      this.rocks++;
      return "rock";
    }
    if (asset >= c.rock.minAsset && active < c.rock.maxActive &&
        this.drops - this.lastRock >= c.rock.everyDrops) {
      this.lastRock = this.drops;
      if (this.rng() < c.rock.chance) {
        this.rockWarn = Math.max(1, c.rock.warnDrops);
        return "warn";
      }
    }

    // 3) 황금 딱지
    if (asset >= c.gold.minAsset && this.drops - this.lastGold >= c.gold.everyDrops) {
      if (this.rng() < c.gold.chance) {
        this.lastGold = this.drops;
        this.golds += 1;
        return "gold";
      }
      this.lastGold = this.drops;
    }
    return null;
  }
}
