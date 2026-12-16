// Node 22+: node test/perf.mjs [--baseline /path/to/old-checkout]
// JS 물리 + 효과 갱신 시간만 측정한다. Canvas/GPU·실기기 프레임 시간은 아니다.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const old = process.argv[2] === "--baseline";
const src = old ? pathToFileURL(resolve(process.argv[3], "src") + "/") : new URL("../src/", import.meta.url);
const { PhysicsWorld } = await import(new URL("physics.js", src));
const { Effects } = await import(new URL("effects.js", src));
const { LOGIC, LEVELS, MAXLV, FX } = await import(new URL("config.js", src));
const W = 390, H = 700, dt = 1 / 120 / LOGIC.subSteps;
const makeWorld = (opts = {}) => new PhysicsWorld({ levels: LEVELS, logic: LOGIC, maxLevel: MAXLV, ...opts });
const colors = ["#f90", "#fe0", "#fff"];
let seed = 1;
Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

function regressions() {
  // 두 쌍이 먼저 확정된 후 콜백이 호출되고, 새 몸체끼리는 다음 스텝에만 합쳐진다.
  const events = [];
  const w = makeWorld({onMerge: (b, lv, x) => events.push([lv, x, w.bodies.map(v => v.level)])});
  for (const x of [81, 99, 121, 139]) w.make(0, x, 150);
  w.step(dt, W, H);
  assert.deepEqual(events, [[1, 90, [1, 1]], [1, 130, [1, 1]]]);
  w.step(dt, W, H);
  assert.deepEqual(events[2], [2, 110, [2]]);
  w.reset();
  for (const x of [80, 86, 93]) w.make(0, x, 150);
  w.step(dt, W, H);
  assert.deepEqual(w.bodies.map(b => b.level), [0, 1]); // 한 몸체 중복 합체 방지

  const free = makeWorld({logic:{...LOGIC, gravity:0}});
  function drag(hz) {
    free.reset();
    const b = free.make(0, 100, 200, 100, 0);
    for (let f = 0; f < hz; f++) free.step(1 / hz, W, H);
    return b.vx;
  }
  assert.ok(Math.abs(drag(60) - drag(120)) < 1e-8);
  free.reset();
  const jitter = free.make(0, 120, 70);
  for (let i = 0; i < 2 / dt; i++) {
    jitter.vx = i % 2 ? 36 : -36;
    free.step(dt, W, H);
  }
  assert.ok(free.gameOver);
  free.reset();
  const fast = free.make(0, 190, 300, 8000, -9000);
  free.step(dt, W, H);
  assert.ok(Math.hypot(fast.vx, fast.vy) <= LOGIC.maxVelocity + 1e-8);

  // 고속·밀집·깊은 겹침에서도 후보 필터와 전수 검사 결과가 완전히 같아야 한다.
  const a = makeWorld(), brute = makeWorld();
  brute.preparePairs = () => false;
  for (let i = 0; i < 50; i++) {
    const args = [i % 4, 20 + (i % 7) * 50, 678 - Math.floor(i / 7) * 50, (i % 5 - 2) * 90, 100];
    a.make(...args);
    brute.make(...args);
  }
  const state = world => world.bodies.map(({ id, ...b }) => b);
  for (let i = 0; i < 120; i++) {
    const start = seed;
    a.step(dt, W, H);
    seed = start;
    brute.step(dt, W, H);
    assert.deepEqual(state(a), state(brute));
    for (const b of a.bodies) {
      assert.ok(b.x - b.r >= 2 && b.x + b.r <= W - 2 && b.y + b.r <= H - 3);
    }
  }
  const fx = new Effects();
  const lists = [fx.particles, fx.rays, fx.ripples, fx.floats, fx.banners];
  fx.confetti(0, 50, colors, 999);
  fx.cashBurst(0, 50);
  fx.dust(0, 50, "#fff", 250);
  fx.burst(0, 50, "#fff", 500);
  fx.feverDust(22, 50, "#fff");
  assert.equal(fx.particles.length, 240);
  assert.equal(fx.particles.at(-1).kind, "rise");
  assert.ok(fx.rays.length <= 60);
  fx.confetti(0, 50, colors, 9);
  fx.cashBurst(0, 50);
  // DPR/카메라 변환을 매 회 복원하며, 최신 Canvas에는 save/restore 한 쌍만 사용.
  const transform = {a:2, d:2, e:11, f:9};
  let saves = 0, restores = 0, rotations = 0;
  const ctx = {
    beginPath(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, arc(){}, fillRect(){}, translate(){}, rotate(){},
    save(){ saves++; }, restore(){ restores++; }, getTransform(){ return transform; },
    setTransform(m){ assert.equal(m, transform); rotations++; },
  };
  fx.draw(ctx);
  assert.deepEqual([saves, restores, rotations], [1, 1, 16]);
  fx.update(3, W, H);
  for (const [i, list] of [fx.particles, fx.rays, fx.ripples, fx.floats, fx.banners].entries()) {
    assert.equal(list, lists[i]);
    assert.equal(list.length, 0);
  }
  console.log("physics/effects checks passed");
}
if (!old) regressions();

// 매 회 50개 출발: 5곳에서 0+0 → 1, 1+1 → 2 연쇄. 피버 금가루 동시 발생.
// 60Hz 한 프레임 = 120Hz 고정 틱 2회 × subSteps + FX 갱신 1회.
function benchmark() {
  const first = [], all = [];
  let peak = 0;
  for (let trial = -100; trial < 500; trial++) {
    seed = trial + 101;
    const fx = new Effects();
    let merges = 0;
    const w = makeWorld({onMerge: (b, lv, x, y) => {
      merges++;
      fx.floatText(x, y, "+", "#fe0");
      fx.burst(x, y, "#fe0", 9);
      fx.confetti(x, y, colors, FX.confetti + lv * 2);
      fx.ripple(x, y, "#fe0");
      if (lv >= FX.cash.from) fx.cashBurst(x, y, 1, FX.cash.bills, FX.cash.coins + lv);
    }});
    for (let i = 0; i < 5; i++) {
      const x = 40 + 76 * i;
      w.make(0, x - 17, 160);
      w.make(0, x + 17, 160);
      w.make(1, x, 200);
    }
    for (let i = 0; i < 35; i++) w.make(i % 2, 33 + (i % 7) * 54, 280 + Math.floor(i / 7) * 49);
    assert.equal(w.bodies.length, 50);
    for (let i = 0; i < 10; i++) fx.feverDust(i * 38, H, "#fe0");
    for (let f = 0; f < 12; f++) {
      const start = performance.now();
      for (let j = 0; j < 2 * LOGIC.subSteps; j++) w.step(dt, W, H);
      if (f % 3 === 0) fx.feverDust(180, H, "#fe0");
      fx.update(1 / 60, W, H);
      const ms = performance.now() - start;
      if (!f) assert.equal(merges, 10);
      if (trial < 0) continue;
      if (!f) first.push(ms);
      all.push(ms);
      peak = Math.max(peak, fx.particles.length);
    }
    assert.equal(merges, 10);
  }
  if (!old) assert.ok(peak <= 240);
  console.log(process.version, old ? "baseline" : "current", "50 blocks/10 merges/fever; peak particles:", peak);
  for (const [label, times] of [["chain frame", first], ["all frames", all]]) {
    times.sort((x,y) => x-y);
    const q = p => times[Math.ceil(p * times.length) - 1].toFixed(4);
    console.log(label, "n=" + times.length, "p50/p95 (ms):", q(.5), q(.95));
  }
}
benchmark();
