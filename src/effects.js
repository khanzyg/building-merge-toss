/* ============================================================
   src/effects.js — 합체 연출 모음
   ------------------------------------------------------------
   · 스쿼시&스트레치 : 합체 직후 새 블록이 납작해졌다 통통 튀어오른다
   · 색종이 컨페티    : 테마 팔레트의 색종이가 사방으로 튄다
   · 금액 텍스트      : "+5만원!" 이 위로 떠오르며 사라진다
   · 물결 링          : 합체 지점에서 종이 링이 퍼진다
   ============================================================ */

import { TAU, rand } from "./util.js";

/** 합체 직후 스쿼시 정도. bt(경과 초)가 null 이면 1(변형 없음). */
export function bounceScale(body) {
  const t = body.bt;
  if (t === null || t === undefined || t > 0.8) return { sx: 1, sy: 1 };
  const damp = Math.exp(-t * 9);
  const f = 1 - 0.34 * damp * Math.cos(t * 26);
  return { sx: 1 / f, sy: f };
}

export class Effects {
  constructor({ floatRise = 52 } = {}) {
    this.particles = [];
    this.floats = [];
    this.ripples = [];
    this.floatRise = floatRise;
  }

  clear() {
    this.particles.length = 0;
    this.floats.length = 0;
    this.ripples.length = 0;
  }

  floatText(x, y, text, color) {
    this.floats.push({ x, y, text, color, life: 1 });
  }

  /** 색종이 파티클 — 종이 조각(사각형)이 회전하며 떨어진다 */
  confetti(x, y, colors, n = 16, power = 1) {
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * TAU;
      const sp = rand(70, 300) * power;
      this.particles.push({
        kind: "paper",
        x, y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 110 * power,
        rot: rand(0, TAU),
        vr: rand(-9, 9),
        w: rand(3, 7),
        h: rand(2, 4.5),
        color: colors[(Math.random() * colors.length) | 0],
        life: 1,
        fade: rand(1.1, 1.9),
      });
    }
  }

  /** 동그란 종이 부스러기(작은 합체용) */
  dust(x, y, color, n = 8) {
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

  ripple(x, y, color) {
    this.ripples.push({ x, y, r: 8, life: 1, color });
  }

  update(dt, W, H) {
    for (const p of this.particles) {
      p.vy += (p.kind === "paper" ? 780 : 520) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.985;
      if (p.kind === "paper") p.rot += p.vr * dt;
      p.life -= dt * p.fade;
    }
    this.particles = this.particles.filter((p) => p.life > 0 && p.y < H + 60);

    for (const f of this.floats) {
      f.y -= this.floatRise * dt;
      f.life -= dt * 1.05;
    }
    this.floats = this.floats.filter((f) => f.life > 0);

    for (const r of this.ripples) {
      r.r += 240 * dt;
      r.life -= dt * 1.8;
    }
    this.ripples = this.ripples.filter((r) => r.life > 0);
  }

  draw(ctx) {
    // 물결 링
    for (const r of this.ripples) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, r.life) * 0.5;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 2.5 * r.life;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // 파티클
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.5));
      ctx.fillStyle = p.color;
      if (p.kind === "paper") {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * p.life, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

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
  }
}
