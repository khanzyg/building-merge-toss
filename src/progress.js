/* ============================================================
   src/progress.js — 진행/보상 규칙 (순수 계산 · DOM 모름)
   ------------------------------------------------------------
   V2 에서 추가된 "동기부여" 장치를 게임 본체에서 분리했다.
     · 계급(부동산 등급) 진행률        RankTracker / rankInfo
     · 순환 미션                      MissionCycle
     · 피버 타임                      FeverState
     · 돌발 특수 블록 스케줄           SpecialScheduler
   DOM·캔버스·사운드를 모르므로 헤드리스 테스트에서 그대로 검증한다.
   밸런스 값은 전부 src/config.js 에서 온다(RANKS / MISSIONS / FEVER / SPECIAL).
   ============================================================ */

import { clamp } from "./util.js?v=10";
import { RANKS, MISSIONS, FEVER, SPECIAL } from "./config.js?v=10";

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

/** 피버 타임 상태 머신 — 게임 루프에서 update(dt) 만 불러주면 된다. */
export class FeverState {
  constructor(cfg = FEVER) {
    this.cfg = cfg;
    this.left = 0;
    this.total = 0;
  }
  get active() {
    return this.left > 0;
  }
  /** 콤보 수로 발동 판정. 발동했으면 true. */
  check(combo) {
    if (this.active) return false;
    if (combo >= this.cfg.comboTrigger) {
      this.left = this.cfg.duration;
      this.total = this.cfg.duration;
      return true;
    }
    return false;
  }
  update(dt) {
    if (this.left > 0) this.left = Math.max(0, this.left - dt);
  }
  /** 지금 머지에 적용할 점수 배율 */
  get mult() {
    return this.active ? this.cfg.scoreMult : 1;
  }
  reset() {
    this.left = 0;
    this.total = 0;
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
  next(asset = 0) {
    this.drops += 1;
    const c = this.cfg;

    // 1) 예고해 둔 돌덩이 — 다음 드롭에서 확률 판정
    if (this.rockWarn) {
      this.rockWarn = false;
      this.lastRock = this.drops;
      if (this.rng() < c.rock.chance) {
        this.rocks += 1;
        return "rock";
      }
      // 불발이면 잠시 쉬었다가 다시
      this.lastRock = this.drops;
      return null;
    }

    // 2) 돌덩이 후보 → 예고만
    if (asset >= c.rock.minAsset && this.drops - this.lastRock >= c.rock.everyDrops) {
      this.rockWarn = true;
      return "warn";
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
