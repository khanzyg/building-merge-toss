/* ============================================================
   src/physics.js — 원형 강체 물리 + 머지 엔진
   ------------------------------------------------------------
   DOM/캔버스/사운드를 전혀 모른다(순수 계산). 그래서 헤드리스 테스트와
   밸런스 시뮬레이션에 그대로 재사용된다.
   합체가 일어나면 onMerge(newBody, nextLevel, x, y) 콜백만 던진다.
   → 점수·이펙트·사운드는 main.js(=게임)가 처리한다.
   ============================================================ */

import { clamp, rand } from "./util.js?v=12";

let bodyIdSeed = 1;

export function makeBody(levels, level, x, y, vx, vy) {
  const L = levels[level];
  return {
    id: bodyIdSeed++,
    level,
    x, y,
    vx: vx || 0,
    vy: vy || 0,
    r: L.r,
    scale: 0.72,   // 스폰 시 살짝 작게 시작 → 커지며 나타난다
    pop: 0,        // 합체 직후 반짝임(0~1)
    bt: null,      // 스쿼시&스트레치 경과 시간(초)
    slow: 0,
    dead: false,
  };
}

export class PhysicsWorld {
  /**
   * @param {object} opts
   * @param {Array}  opts.levels    단계 정의(config.LEVELS)
   * @param {object} opts.logic     물리 상수(config.LOGIC)
   * @param {number} opts.maxLevel  최고 단계 인덱스
   * @param {Function} [opts.onMerge] (newBody, level, x, y) => void
   */
  constructor({ levels, logic, maxLevel, onMerge }) {
    this.levels = levels;
    this.logic = logic;
    this.maxLevel = maxLevel;
    this.onMerge = onMerge || (() => {});
    this.bodies = [];
    this.overTimer = 0;
    this.gameOver = false;
  }

  reset(bodies) {
    this.bodies = bodies || [];
    this.overTimer = 0;
    this.gameOver = false;
  }

  add(body) {
    this.bodies.push(body);
  }

  make(level, x, y, vx, vy) {
    const b = makeBody(this.levels, level, x, y, vx, vy);
    this.bodies.push(b);
    return b;
  }

  /** 특수 토큰(돌덩이/황금 딱지) — 합체 대상이 아닌 원형 몸체.
   *  level 을 -1 로 두어 어떤 블록과도 "같은 레벨"이 되지 않게 한다. */
  makeToken(kind, x, y, r, vx, vy) {
    const b = makeBody(this.levels, 0, x, y, vx, vy);
    b.level = -1;
    b.token = kind;          // "rock" | "gold"
    b.r = r;
    b.scale = 0.85;
    this.bodies.push(b);
    return b;
  }

  bounds(W, H) {
    return { left: 2, right: W - 2, floor: H - 3 };
  }

  /** 1 스텝 진행. 게임오버가 "이번 스텝에" 확정되면 true 를 돌려준다. */
  step(dt, W, H) {
    if (this.gameOver) return false;
    const L = this.logic;
    const B = this.bounds(W, H);
    const bs = this.bodies;      // 합체 시 this.bodies 는 새 배열로 교체되지만
                                 // 이 지역 변수는 그대로 두어 기존 루프 동작을 유지한다
    // --- 적분 ---
    for (const b of bs) {
      b.vy += L.gravity * dt;
      b.vx *= L.airDrag;
      b.vy = Math.min(b.vy, L.maxVelocity);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.scale < 1) b.scale = Math.min(1, b.scale + dt * 6.5);
      if (b.pop > 0) b.pop = Math.max(0, b.pop - dt * 3.5);
      if (b.bt !== null && b.bt !== undefined) b.bt += dt;
    }

    // --- 벽/바닥 ---
    for (const b of bs) {
      if (b.x - b.r < B.left) {
        b.x = B.left + b.r;
        if (b.vx < 0) b.vx = -b.vx * L.wallRestitution;
      } else if (b.x + b.r > B.right) {
        b.x = B.right - b.r;
        if (b.vx > 0) b.vx = -b.vx * L.wallRestitution;
      }
      if (b.y + b.r > B.floor) {
        b.y = B.floor - b.r;
        if (b.vy > 0) {
          b.vy = Math.abs(b.vy) > 90 ? -b.vy * L.wallRestitution : 0;
          b.vx *= 1 - L.friction * 0.5;
        }
      }
    }

    // --- 충돌 해소 + 합체 ---
    for (let it = 0; it < L.iter; it++) {
      for (let i = 0; i < bs.length; i++) {
        const a = bs[i];
        if (a.dead) continue;
        for (let j = i + 1; j < bs.length; j++) {
          const c = bs[j];
          if (c.dead) continue;
          let dx = c.x - a.x, dy = c.y - a.y;
          let d2 = dx * dx + dy * dy;
          const min = a.r + c.r;
          const lim = min + L.mergeSnap;
          if (d2 >= lim * lim) continue;
          if (d2 < 0.0001) { dx = rand(-1, 1); dy = -0.5; d2 = dx * dx + dy * dy; }
          const d = Math.sqrt(d2);

          // 특수 토큰은 절대 합쳐지지 않는다(돌덩이는 폭탄으로만 제거)
          if (a.token || c.token) {
            if (d >= min) continue;
          } else if (a.level === c.level && a.level < this.maxLevel) {
            // 같은 레벨 → 합치기 (딱 붙어 있어도 합쳐지도록 약간의 여유)
            this.merge(a, c);
            continue;
          }
          if (d >= min) continue;   // 레벨이 다르고 살짝 닿기만 한 경우

          const nx = dx / d, ny = dy / d;
          const overlap = min - d;
          const corr = overlap * 0.62;
          const massA = a.r * a.r, massC = c.r * c.r;
          const tot = massA + massC;
          a.x -= nx * corr * (massC / tot);
          a.y -= ny * corr * (massC / tot);
          c.x += nx * corr * (massA / tot);
          c.y += ny * corr * (massA / tot);

          // 상대 속도
          const rvx = c.vx - a.vx, rvy = c.vy - a.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const imp = -(1 + L.restitution) * vn / (1 / massA + 1 / massC);
            a.vx -= imp * nx / massA; a.vy -= imp * ny / massA;
            c.vx += imp * nx / massC; c.vy += imp * ny / massC;
            // 마찰(접선)
            const tx = -ny, ty = nx;
            const vt = rvx * tx + rvy * ty;
            const jt = -vt * L.friction / (1 / massA + 1 / massC);
            a.vx -= jt * tx / massA; a.vy -= jt * ty / massA;
            c.vx += jt * tx / massC; c.vy += jt * ty / massC;
          }
        }
      }
    }

    // --- 정지 판정 ---
    for (const b of bs) {
      const sp = Math.hypot(b.vx, b.vy);
      if (sp < 34) { b.slow += dt; } else { b.slow = 0; }
      if (b.slow > 0.55) {
        b.vx *= 0.72; b.vy *= 0.72;
        if (Math.abs(b.vy) < 22) b.vy = 0;
      }
    }

    // --- 위험선 판정 ---
    let over = false;
    for (const b of bs) {
      if (b.dead) continue;
      if (b.y - b.r < L.dangerPad && b.slow > 0.45) over = true;
    }
    if (over) this.overTimer += dt;
    else this.overTimer = Math.max(0, this.overTimer - dt * 2.4);
    if (this.overTimer > 1.05) {
      this.gameOver = true;
      return true;
    }
    return false;
  }

  merge(a, c) {
    a.dead = true; c.dead = true;
    const lv = a.level + 1;
    const nx = (a.x + c.x) / 2;
    const ny = (a.y + c.y) / 2;
    const nb = makeBody(this.levels, lv, nx, ny, (a.vx + c.vx) * 0.28, (a.vy + c.vy) * 0.28 - 60);
    nb.scale = 0.62;
    nb.pop = 1;
    nb.bt = 0;                 // 스쿼시&스트레치 시작
    this.bodies.push(nb);
    this.bodies = this.bodies.filter((b) => !b.dead);
    this.onMerge(nb, lv, nx, ny);
  }
}
