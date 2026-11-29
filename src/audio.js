/* ============================================================
   src/audio.js — WebAudio 합성 사운드 (오디오 파일 0개)
   ------------------------------------------------------------
   V2: 합체음을 단계별로 갈랐다 — 손맛 차별화가 목적.
     · lv0~1  코인        : 맑은 금속 핑 + 짧은 종이 튕김
     · lv2~4  지폐/금괴   : 찰진 스냅(짧은 사각파 + 노이즈)
     · lv5~9  건물        : 묵직한 서브베이스 쿵 + 화음
   · 드롭: 낮은 "툭" (종이가 바닥에 닿는 느낌)
   · 콤보가 이어지면 음계가 한 칸씩 올라간다(도레미솔라도…)
   · 진동(navigator.vibrate)은 지원 기기에서만 (src/util.js)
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
  _crinkle(t, gain = 0.10, freq = 2600, dur = 0.16, q = 0.9) {
    if (!this.ctx) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf || this._makeNoise(0.3);
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(freq, t);
    bp.frequency.exponentialRampToValueAtTime(Math.max(120, freq * 0.45), t + dur);
    bp.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0004, t + dur);
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start(t); src.stop(t + dur + 0.02);
  }

  /** 종이 팝(합체음) — 사인+삼각 짧은 톤 */
  _pop(t, freq, gain = 0.15, dur = 0.2) {
    if (!this.ctx) return;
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
    if (!this.ctx) return;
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
    const step = SCALE[Math.min(Math.max(0, combo), SCALE.length - 1)] || 0;
    return 392 * this.basePitch * Math.pow(2, step / 12);
  }

  /* ---------------- 단계별 합체음 ---------------- */

  /** 코인 — 맑은 금속 핑 + 종이 튕김 */
  _coinSound(t, f) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(f * 3.2, t);
    o.frequency.exponentialRampToValueAtTime(f * 3.6, t + 0.05);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0004, t + 0.18);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.2);
    this._pop(t, f * 1.6, 0.07, 0.14);
    this._crinkle(t, 0.05, 5200, 0.07, 1.6);   // 쨍한 종이 튕김
  }

  /** 지폐/금괴 — 찰진 스냅 */
  _snapSound(t, f) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = "square";
    o.frequency.setValueAtTime(f * 2.1, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.75, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.075, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0004, t + 0.11);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.13);
    this._crinkle(t, 0.13, 2400, 0.1, 1.1);    // 찰칵
    this._pop(t + 0.02, f * 1.2, 0.07, 0.16);
  }

  /** 건물 — 묵직한 서브베이스 쿵 + 화음 */
  _thudSound(t, level) {
    // 서브 베이스
    this._tone(t, "sine", 105, 40, 0.30, 0.42);
    // 화음(장3화음) — 낮게 깔린 종소리
    const root = 196 * Math.pow(2, (level - 5) * 2 / 12);
    [1, 1.26, 1.5].forEach((m, i) => {
      this._tone(t + i * 0.012, "triangle", root * m, root * m * 0.985, 0.055, 0.5);
    });
    this._crinkle(t, 0.10, 1400, 0.22, 0.7);
  }

  drop() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._tone(t, "sine", 190, 92, 0.09, 0.13);
    this._crinkle(t, 0.05, 1500, 0.09);
  }

  /** 합체음. combo 는 이번 합체가 몇 연속인지(1부터). level 은 합체 후 단계. */
  merge(level, combo) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const f = this.comboFreq(Math.max(0, combo - 1));
    if (level <= 1) this._coinSound(t, f);
    else if (level <= 4) this._snapSound(t, f);
    else this._thudSound(t, level);
  }

  /** 계급 승급 — 밝은 아르페지오 */
  rankUp() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    [0, 4, 7, 12, 19].forEach((semi, i) => {
      this._pop(t + i * 0.075, 523 * Math.pow(2, semi / 12), 0.11, 0.34);
    });
    this._crinkle(t + 0.1, 0.07, 4600, 0.3, 1.4);
  }

  /** 시간 보너스 — 위로 올라가는 경쾌한 3음 차임 (+15초 배너) */
  bonus() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    [0, 5, 9, 12].forEach((semi, i) => {
      this._pop(t + i * 0.065, 784 * Math.pow(2, semi / 12), 0.10, 0.24);
    });
    this._crinkle(t + 0.05, 0.05, 5400, 0.2, 1.5);
  }

  /** 심박수 — "쿵-쿵" 두 번 울리는 낮은 박동 (남은 시간 5초 이하 경고) */
  heartbeat() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._tone(t, "sine", 66, 42, 0.26, 0.16);
    this._tone(t + 0.17, "sine", 58, 36, 0.17, 0.2);
  }

  /** 마지막 초 카운트 — 짧은 고음 틱 */
  tick() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._pop(t, 1244 * this.basePitch, 0.07, 0.09);
  }

  /** 시간 종료 — 아래로 떨어지는 두 음 */
  timeUp() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._tone(t, "triangle", 520, 440, 0.11, 0.22);
    this._tone(t + 0.2, "triangle", 392, 262, 0.11, 0.5);
    this._crinkle(t + 0.1, 0.05, 900, 0.35);
  }

  /** 피버 발동 — 상승 스윕 + 반짝임 */
  fever() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._tone(t, "sawtooth", 220, 880, 0.09, 0.5);
    this._tone(t + 0.02, "sine", 440, 1320, 0.07, 0.45);
    [0, 7, 12, 16, 24].forEach((semi, i) => {
      this._pop(t + 0.18 + i * 0.055, 660 * Math.pow(2, semi / 12), 0.09, 0.22);
    });
  }

  /** 미션 달성 — 두 음 차임 */
  mission() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._pop(t, 880, 0.12, 0.18);
    this._pop(t + 0.1, 1320, 0.12, 0.3);
  }

  /** 돌덩이 예고 — 낮은 두 번 울림 */
  warn() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._tone(t, "sine", 150, 96, 0.14, 0.22);
    this._tone(t + 0.2, "sine", 150, 96, 0.14, 0.22);
  }

  /** 황금 딱지 — 반짝이는 글리산도 */
  gold() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 5; i++) {
      this._pop(t + i * 0.045, 1046 * Math.pow(2, i / 6), 0.08, 0.22);
    }
    this._crinkle(t, 0.06, 6400, 0.18, 1.8);
  }

  /** 돌덩이 파괴 — 묵직한 크런치 */
  rockBreak() {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this._tone(t, "sawtooth", 180, 48, 0.16, 0.3);
    this._crinkle(t, 0.18, 1100, 0.26, 0.6);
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
