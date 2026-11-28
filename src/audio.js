/* ============================================================
   src/audio.js — WebAudio 합성 사운드 (오디오 파일 0개)
   ------------------------------------------------------------
   · 드롭: 낮은 "툭" (종이가 바닥에 닿는 느낌)
   · 합체: 콤보가 이어지면 음계가 한 칸씩 올라간다(도레미솔라도…)
   · 합체에는 항상 "바스락" 종이 접히는 노이즈가 섞인다
   · 진동(navigator.vibrate)은 지원 기기에서만
   ★ 오디오 파일을 추가하려면 THEME.sound 에서 sample URL 을 받아 쓰게 확장하면 된다.
   ============================================================ */

const SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 19, 21, 24]; // 장음계(반음 오프셋)

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.combo = 0;
    this.lastMergeAt = 0;
    this.noiseBuf = null;
    this.basePitch = 1;
  }

  /** 첫 사용자 제스처에서 호출(모바일 자동재생 정책) */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
      this.noiseBuf = this._makeNoise(0.5);
    } catch (e) { this.ctx = null; }
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (this.master) this.master.gain.value = this.enabled ? 0.9 : 0;
  }

  setBasePitch(v) { this.basePitch = v || 1; }

  _makeNoise(sec) {
    const sr = this.ctx.sampleRate;
    const n = Math.floor(sr * sec);
    const buf = this.ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  /** 종이 바스락 — 짧은 노이즈 + 밴드패스 */
  _crinkle(t, gain = 0.10, freq = 2600, dur = 0.16) {
    if (!this.ctx) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf || this._makeNoise(0.3);
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(freq, t);
    bp.frequency.exponentialRampToValueAtTime(freq * 0.45, t + dur);
    bp.Q.value = 0.9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0004, t + dur);
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start(t); src.stop(t + dur + 0.02);
  }

  /** 종이 팝(합체음) — 사인+삼각 짧은 톤 */
  _pop(t, freq, gain = 0.15, dur = 0.2) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = "triangle";
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 1.55, t + 0.075);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0004, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  _tone(t, type, f0, f1, gain, dur) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0006, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  /** 콤보 단계 → 주파수 */
  comboFreq(combo) {
    const step = SCALE[Math.min(combo, SCALE.length - 1)] || 0;
    return 392 * this.basePitch * Math.pow(2, step / 12);
  }

  drop() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._tone(t, "sine", 190, 92, 0.09, 0.13);
    this._crinkle(t, 0.05, 1500, 0.09);
  }

  /** 합체음. combo 는 이번 합체가 몇 연속인지(0부터). */
  merge(level, combo) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const f = this.comboFreq(combo);
    this._pop(t, f, 0.13, 0.22);
    if (level >= 6) this._pop(t + 0.03, f * 1.5, 0.10, 0.28);
    this._crinkle(t, 0.075, 3000, 0.18);
  }

  boom() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._tone(t, "sawtooth", 150, 42, 0.15, 0.32);
    this._crinkle(t, 0.14, 1200, 0.3);
  }

  over() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._tone(t, "sine", 430, 105, 0.17, 0.62);
    this._crinkle(t, 0.06, 900, 0.4);
  }

  win() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    [0, 4, 7, 12, 16].forEach((semi, i) => {
      this._pop(t + i * 0.09, 523 * Math.pow(2, semi / 12), 0.12, 0.3);
    });
  }

  ui() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._pop(t, 660 * this.basePitch, 0.06, 0.1);
  }
}
