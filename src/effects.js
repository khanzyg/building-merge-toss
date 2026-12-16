/* ============================================================
   src/effects.js — 합체 연출 모음
   ------------------------------------------------------------
   · 스쿼시&스트레치 : 합체 직후 새 블록이 납작해졌다 통통 튀어오른다
   · 색종이 컨페티    : 테마 팔레트의 색종이가 사방으로 크게 튄다
   · 방사형 스타버스트: 합체 지점에서 별빛 광선이 퍼진다 (V2)
   · 금액 텍스트      : "+5만원!" 이 위로 떠오르며 사라진다
   · 콤보 배너        : "2 COMBO!" / "GREAT!" / "FEVER!" 큰 글씨 (V2)
   · 지폐·동전 폭발   : 고레벨 합체 때 지폐(초록)와 동전(금색)이 사방으로 터진다 (V3)
   · 물결 링          : 합체 지점에서 종이 링이 퍼진다
   · 피버 금가루      : 화면 아래에서 금색 입자가 떠오른다 (V2)
   ============================================================ */

import { TAU, rand } from "./util.js?v=15";

/** 합체 직후 스쿼시 정도. bt(경과 초)가 null 이면 1(변형 없음). */
export function bounceScale(body) {
  const t = body.bt;
  if (t === null || t === undefined || t > 0.8) return { sx: 1, sy: 1 };
  const damp = Math.exp(-t * 9);
  const f = 1 - 0.34 * damp * Math.cos(t * 26);
  return { sx: 1 / f, sy: f };
}

// 큰 연쇄에도 최신 합체가 보이도록 오래된 것부터 비운다. 수명순 정렬은 하지 않는다.
const PARTICLE_LIMIT = 240;
function effectCount(n, limit = PARTICLE_LIMIT) {
  return Math.max(0, Math.min(Math.floor(n), limit));
}
function reserveEffects(list, n, limit) {
  const trim = Math.min(list.length, list.length + n - limit);
  if (trim > 0) {
    list.copyWithin(0, trim);
    list.length -= trim;
  }
}

export class Effects {
  constructor({ floatRise = 52 } = {}) {
    this.particles = [];
    this.floats = [];
    this.banners = [];
    this.ripples = [];
    this.rays = [];
    this.floatRise = floatRise;
  }

  clear() {
    this.particles.length = 0;
    this.floats.length = 0;
    this.banners.length = 0;
    this.ripples.length = 0;
    this.rays.length = 0;
  }

  floatText(x, y, text, color) {
    this.floats.push({ x, y, text, color, life: 1 });
  }

  /** 큰 콤보 팝업 텍스트 — 위로 살짝 떠오르며 톡 튀어나온다 */
  banner(x, y, text, color, size = 26) {
    this.banners.push({ x, y, text, color, size, age: 0, dur: 0.95 });
  }

  /** 색종이 파티클 — 종이 조각(사각형)이 회전하며 떨어진다 */
  confetti(x, y, colors, n = 16, power = 1) {
    n = effectCount(n);
    reserveEffects(this.particles, n, PARTICLE_LIMIT);
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * TAU;
      const sp = rand(90, 360) * power;
      this.particles.push({
        kind: "paper",
        x, y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 140 * power,
        rot: rand(0, TAU),
        vr: rand(-11, 11),
        w: rand(5.5, 13),
        h: rand(3.2, 7.5),
        color: colors[(Math.random() * colors.length) | 0],
        life: 1,
        fade: rand(1.0, 1.8),
      });
    }
  }

  /** 방사형 스타버스트 — 별빛 광선이 사방으로 뻗는다 */
  burst(x, y, color, n = 10, power = 1) {
    n = effectCount(n, PARTICLE_LIMIT / 4);
    reserveEffects(this.rays, n, PARTICLE_LIMIT / 4);
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * TAU + rand(-0.08, 0.08);
      this.rays.push({
        x, y,
        ang,
        len: rand(8, 20) * power,
        grow: rand(180, 340) * power,
        width: rand(1.8, 3.6) * power,
        color,
        life: 1,
        fade: rand(1.5, 2.3),
      });
    }
  }

  /** 동그란 종이 부스러기(작은 합체용) */
  dust(x, y, color, n = 8) {
    n = effectCount(n);
    reserveEffects(this.particles, n, PARTICLE_LIMIT);
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * TAU;
      const sp = rand(40, 160);
      this.particles.push({
        kind: "dot",
        x, y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 50,
        r: rand(1.4, 3.2),
        color,
        life: 1,
        fade: rand(1.4, 2.2),
      });
    }
  }

  /** 지폐·동전 폭발 — 고레벨 합체의 "돈이 터지는" 손맛 (V3) */
  cashBurst(x, y, power = 1, bills = 7, coins = 9) {
    bills = effectCount(bills);
    coins = effectCount(coins, PARTICLE_LIMIT - bills);
    reserveEffects(this.particles, bills + coins, PARTICLE_LIMIT);
    for (let i = 0; i < bills; i++) {
      const ang = rand(-Math.PI * 0.92, -Math.PI * 0.08);
      const sp = rand(110, 330) * power;
      this.particles.push({
        kind: "bill",
        x, y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp,
        rot: rand(0, TAU),
        vr: rand(-9, 9),
        w: rand(11, 17),
        h: rand(6, 9),
        color: Math.random() < 0.5 ? "#8ed6a8" : "#d8f0c8",
        life: 1,
        fade: rand(0.85, 1.35),
      });
    }
    for (let i = 0; i < coins; i++) {
      const ang = rand(-Math.PI * 0.98, -Math.PI * 0.02);
      const sp = rand(120, 380) * power;
      this.particles.push({
        kind: "coin",
        x, y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp,
        r: rand(2.6, 5.2),
        color: Math.random() < 0.5 ? "#ffd75e" : "#f0a91c",
        life: 1,
        fade: rand(0.9, 1.5),
      });
    }
  }

  /** 피버 금가루 — 아래에서 위로 떠오르는 금색 입자 */
  feverDust(x, y, color) {
    reserveEffects(this.particles, 1, PARTICLE_LIMIT);
    this.particles.push({
      kind: "rise",
      x, y,
      vx: rand(-16, 16),
      vy: rand(-120, -55),
      r: rand(1.2, 2.8),
      color,
      life: 1,
      fade: rand(0.55, 0.95),
    });
  }

  ripple(x, y, color, power = 1) {
    this.ripples.push({ x, y, r: 8 * power, life: 1, color, grow: 240 * power });
  }

  update(dt, W, H) {
    // 렌더 주기와 관계없이 60Hz 기준으로 감쇠. 각 배열을 그리기 순서대로 압축한다.
    const ticks = dt * 60;
    const billDrag = 0.955 ** ticks, paperDrag = 0.985 ** ticks, rayDrag = 0.90 ** ticks;
    let n = 0;
    for (const p of this.particles) {
      const g = p.kind === "paper" ? 780
        : p.kind === "bill" ? 620
        : p.kind === "coin" ? 980
        : p.kind === "rise" ? -30 : 520;
      p.vy += g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind !== "rise") p.vx *= p.kind === "bill" ? billDrag : paperDrag;
      else p.vx += Math.sin((p.y + p.r * 40) * 0.03) * 6 * dt;
      if (p.kind === "paper" || p.kind === "bill") p.rot += p.vr * dt;
      p.life -= dt * p.fade;
      if (p.life > 0 && p.y < H + 80 && p.y > -120) this.particles[n++] = p;
    }
    this.particles.length = n;

    n = 0;
    for (const f of this.floats) {
      f.y -= this.floatRise * dt;
      f.life -= dt * 1.05;
      if (f.life > 0) this.floats[n++] = f;
    }
    this.floats.length = n;

    n = 0;
    for (const b of this.banners) {
      b.age += dt;
      b.y -= 18 * dt;
      if (b.age < b.dur) this.banners[n++] = b;
    }
    this.banners.length = n;

    n = 0;
    for (const r of this.ripples) {
      r.r += r.grow * dt;
      r.life -= dt * 1.8;
      if (r.life > 0) this.ripples[n++] = r;
    }
    this.ripples.length = n;

    n = 0;
    for (const r of this.rays) {
      r.len += r.grow * dt;
      r.grow *= rayDrag;
      r.life -= dt * r.fade;
      if (r.life > 0) this.rays[n++] = r;
    }
    this.rays.length = n;
  }

  draw(ctx) {
    // 선/원은 상태를 공유하고, 돌려 그릴 종이만 좌표계를 복원한다.
    ctx.save();
    // 방사형 스타버스트
    for (const r of this.rays) {
      const a = Math.max(0, Math.min(1, r.life)) * 0.85;
      const c = Math.cos(r.ang), s = Math.sin(r.ang);
      const x0 = r.x + c * r.len * 0.35, y0 = r.y + s * r.len * 0.35;
      const x1 = r.x + c * r.len, y1 = r.y + s * r.len;
      ctx.globalAlpha = a;
      ctx.strokeStyle = r.color;
      ctx.lineCap = "round";
      ctx.lineWidth = r.width * Math.max(0.2, r.life);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }

    // 물결 링
    for (const r of this.ripples) {
      ctx.globalAlpha = Math.max(0, r.life) * 0.5;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 2.5 * r.life;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, TAU);
      ctx.stroke();
    }

    // 파티클 (이전 Canvas 구현에는 save/restore 폴백)
    const matrix = this.particles.length && ctx.getTransform ? ctx.getTransform() : null;
    for (const p of this.particles) {
      const rotate = p.kind === "paper" || p.kind === "bill";
      if (rotate && !matrix) ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.5));
      ctx.fillStyle = p.color;
      if (p.kind === "paper") {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      } else if (p.kind === "bill") {
        // 지폐 — 살짝 접힌 종이처럼 보이게 밝은 띠를 하나 긋는다
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.globalAlpha *= 0.55;
        ctx.fillStyle = "#3f7a55";
        ctx.fillRect(-p.w / 2 + 1.4, -p.h / 2 + 1.4, p.w - 2.8, 1.2);
      } else if (p.kind === "coin") {
        // 동전 — 금색 원 + 안쪽 하이라이트
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * Math.max(0.3, p.life), 0, TAU);
        ctx.fill();
        ctx.globalAlpha *= 0.7;
        ctx.fillStyle = "#fff6c9";
        ctx.beginPath();
        ctx.arc(p.x - p.r * 0.22, p.y - p.r * 0.22, p.r * 0.42 * Math.max(0.3, p.life), 0, TAU);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * Math.max(0.3, p.life), 0, TAU);
        ctx.fill();
      }
      if (rotate) {
        if (matrix) ctx.setTransform(matrix);
        else ctx.restore();
      }
    }
    ctx.restore();

    // 떠오르는 금액
    for (const f of this.floats) {
      const a = Math.max(0, Math.min(1, f.life * 1.5));
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = "900 15px -apple-system, 'Apple SD Gothic Neo', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(255,250,240,.92)";
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }

    // 콤보 배너
    for (const b of this.banners) {
      const t = Math.min(1, b.age * 11);
      const scale = 0.5 + 0.6 * t + 0.16 * Math.sin(t * Math.PI);
      const a = b.age > b.dur * 0.62 ? Math.max(0, (b.dur - b.age) / (b.dur * 0.38)) : 1;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(b.x, b.y);
      ctx.scale(scale, scale);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 ${b.size}px -apple-system, 'Apple SD Gothic Neo', sans-serif`;
      ctx.lineWidth = 6;
      ctx.strokeStyle = "rgba(255,250,240,.95)";
      ctx.strokeText(b.text, 0, 0);
      ctx.fillStyle = b.color;
      ctx.fillText(b.text, 0, 0);
      ctx.restore();
    }
  }
}
