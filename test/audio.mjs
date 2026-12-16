/** node test/audio.mjs — 마이크·스피커 없이 오디오 그래프와 예약을 검증한다. */
import { strict as assert } from "node:assert";
import { AudioEngine } from "../src/audio.js";

const param = () => ({
  setValueAtTime(value, t) {
    assert.ok(Number.isFinite(value) && Number.isFinite(t));
    this.first = value;
  },
  exponentialRampToValueAtTime(value, t) {
    assert.ok(Number.isFinite(value) && value > 0 && Number.isFinite(t));
  }
});
const node = () => ({
  connect(other) { this.next = other; },
  disconnect() { this.next = null; }
});
class MockContext {
  state = "running";
  currentTime = 0;
  sampleRate = 48000;
  resumes = 0;
  sources = [];
  destination = node();
  createGain() { return { ...node(), gain: param() }; }
  createWaveShaper() { return node(); }
  createBiquadFilter() { return { ...node(), Q: param(), frequency: param() }; }
  createBuffer(channels, n, sr) {
    assert.equal(channels, 1);
    const data = new Float32Array(n);
    return { duration: n / sr, getChannelData: () => data };
  }
  createBufferSource() {
    const src = {
      ...node(),
      start(at, offset = 0) {
        assert.ok(Number.isFinite(at) && offset >= 0);
        this.offset = offset;
      },
      stop(at = 0) { this.stopTime = at; }
    };
    this.sources.push(src);
    return src;
  }
  createOscillator() {
    const src = this.createBufferSource();
    src.frequency = param();
    return src;
  }
  async resume() {
    this.resumes++;
    if (this.reject) throw Error("await gesture");
    this.state = "running";
    this.onstatechange();
  }
}

const sfx = new AudioEngine();
sfx.unlock(); // WebAudio 미지원
assert.equal(sfx.ctx, null);
globalThis.window = { webkitAudioContext: MockContext };
sfx.setEnabled(false);
sfx.setPlaying(true);
sfx.unlock();
const ctx = sfx.ctx;
assert.equal(sfx.master.gain.value, 0);
sfx.merge(1, 1);
sfx.ui();
assert.equal(ctx.sources.length, 0);

sfx.setEnabled(true);
const loop = sfx.music;
assert.ok(loop.loop && loop.next === sfx.master);
const pcm = loop.buffer.getChannelData(0);
const musicPeak = pcm.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
assert.ok(musicPeak > 0 && musicPeak < 0.05);
assert.equal(pcm[0], 0);
assert.equal(pcm.at(-1), 0);
for (let i = 0; i < 120; i++) sfx.setPlaying(true);
assert.equal(ctx.sources.length, 1);
ctx.currentTime = loop.buffer.duration + 1.25;
sfx.setPlaying(false);
assert.ok(!loop.next && loop.stopTime === 0);
sfx.ui();
assert.equal(sfx.voices.size, 1); // 일시정지 중 UI 소리는 허용
ctx.currentTime += 3;
sfx.setPlaying(true);
assert.equal(sfx.music.buffer, loop.buffer);
assert.equal(sfx.music.offset, 1.25);
assert.notEqual(sfx.music, loop);
const drain = () => { for (const src of sfx.voices) src.onended(); };
drain();

for (const value of [null, {}, NaN, Infinity, -3, 0, 0.499, 2.1, "1.3"]) {
  sfx.setBasePitch(value);
  assert.equal(sfx.comboFreq(0), 392);
}
for (const value of [0.5, 1.2, 2]) {
  sfx.setBasePitch(value);
  assert.equal(sfx.comboFreq(0), 392 * value);
  assert.ok(sfx.comboFreq(1) > sfx.comboFreq(0));
}
sfx.setBasePitch(1);
for (const [lv, type, hz] of [[1, "sine", 392 * 3.2], [4, "square", 392 * 2.1], [7, "sine", 105]]) {
  sfx.merge(lv, 1);
  const first = [...sfx.voices][0];
  assert.equal(first.type, type);
  assert.equal(first.frequency.first, hz);
  drain();
}

const limiter = sfx.master.next;
assert.equal(limiter.next, ctx.destination);
const curve = limiter.curve;
assert.equal(curve[(curve.length - 1) / 2], 0);
assert.ok(curve.every((v, i) => Math.abs(v) <= 0.9 && (!i || v >= curve[i - 1])));
// 작은 입력에서 마스터 0.9 유지, 큰 입력에서 압축.
const output = input => curve[Math.round((1 + input * sfx.master.gain.value) * (curve.length - 1) / 2)];
assert.ok(Math.abs(output(0.2) - 0.18) < 0.004);
assert.ok(output(5) < 0.91 && output(5) > 0.85);
const before = ctx.sources.length;
for (let i = 0; i < 500; i++) sfx.merge(9, i + 1);
assert.equal(ctx.sources.length - before, 23);
assert.equal(sfx.voices.size, 23);
for (const source of [sfx.music, ...sfx.voices]) {
  let tail = source;
  for (let i = 0; i < 3 && tail !== sfx.master; i++) tail = tail.next;
  assert.equal(tail, sfx.master);
}
sfx.win();
assert.equal(sfx.voices.size, 5); // 폭주해도 결과음이 묻히지 않는다
sfx.setEnabled(false);
assert.equal(sfx.voices.size, 0);
assert.equal(sfx.master.gain.value, 0);
assert.ok(ctx.sources.every(src => !src.next));

sfx.setEnabled(true);
for (const state of ["interrupted", "suspended"]) {
  ctx.state = state;
  ctx.onstatechange();
  sfx.ui();
  assert.ok(!sfx.music && !sfx.voices.size);
  ctx.reject = true;
  sfx.unlock();
  await Promise.resolve();
  assert.equal(sfx.music, null);
  ctx.reject = false;
  sfx.unlock();
  await Promise.resolve();
  assert.ok(sfx.music && ctx.state === "running");
}
assert.equal(ctx.resumes, 4);
ctx.state = "closed";
ctx.onstatechange();
sfx.unlock();
assert.notEqual(sfx.ctx, ctx);
assert.ok(sfx.music);
console.log("audio checks passed: 500 merges, 23 SFX + 1 loop, BGM peak", musicPeak.toFixed(4));
