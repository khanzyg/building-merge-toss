/* ============================================================
   src/audio.js — WebAudio 합성 사운드 (오디오 파일 0개)
   ------------------------------------------------------------
   V3: 작은 합성 루프 1개 + 효과음 23개 이하. 외부 음원·다운로드·
       라이선스 의존 없이, 합체음보다 조용한 반주만 한 번 합성한다.
     · lv0~1  코인        : 맑은 금속 핑 + 짧은 종이 튕김
     · lv2~4  지폐/금괴   : 찰진 스냅(짧은 사각파 + 노이즈)
     · lv5~9  건물        : 묵직한 서브베이스 쿵 + 화음
   · 드롭: 낮은 "툭" (종이가 바닥에 닿는 느낌)
   · 콤보가 이어지면 음계가 한 칸씩 올라간다(도레미솔라도…)
   · 진동(navigator.vibrate)은 지원 기기에서만 (src/util.js)
   ============================================================ */

const SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 19, 21, 24]; // 장음계(반음 오프셋)

const AUDIO_HEADROOM = 8; // WaveShaper 입력(-1~1)에 합산 피크가 잘리지 않도록 축소 후 곡선에서 복원
const SFX_LIMIT = 23; // 음악 한 자리를 제외한 예약·재생 중 효과음 수

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.voices = new Set();
    this.playing = false;
    this.music = null;
    this.musicBuf = null;
    this.musicOffset = 0;
    this.noiseBuf = null;
    this.basePitch = 1;
  }

  /** 첫 사용자 제스처에서 호출(모바일 자동재생 정책) */
  unlock() {
    if (!this.ctx || this.ctx.state === "closed") {
      const AC = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
      if (!AC) return;
      let ctx;
      try {
        ctx = new AC();
        const master = ctx.createGain();
        master.gain.value = this.enabled ? 0.9 / AUDIO_HEADROOM : 0;
        // 평소에는 원음 그대로. 피크만 완만하게 눌러 합산 후에도 ±0.90 이하.
        const limiter = ctx.createWaveShaper();
        limiter.curve = Float32Array.from({ length: 2049 }, (_, i) => {
          const x = (i / 1024 - 1) * AUDIO_HEADROOM;
          const excess = Math.abs(x) - 0.55;
          return excess <= 0 ? x : Math.sign(x) * (0.55 + 0.35 * Math.tanh(excess / 0.35));
        });
        master.connect(limiter);
        limiter.connect(ctx.destination);
        this.ctx = ctx;
        this.master = master;
        this.music = this.musicBuf = null;
        this.musicOffset = 0;
        this.voices.clear();
        this.noiseBuf = this._makeNoise(0.5);
        ctx.onstatechange = () => {
          if (ctx !== this.ctx) return;
          if (ctx.state !== "running") this._stopVoices();
          this._syncMusic();
        };
      } catch {
        this.ctx = this.master = null;
        ctx?.close?.().catch(() => {});
        return; // WebAudio 미지원 기기에서도 게임은 계속
      }
    }
    const ctx = this.ctx;
    if (ctx.state === "suspended" || ctx.state === "interrupted") {
      // iOS 전화·앱 전환 뒤 실제 사용자 제스처에서만 재시도한다.
      try { ctx.resume().then(() => this._syncMusic()).catch(() => {}); } catch {}
    }
    this._syncMusic();
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (this.master) this.master.gain.value = this.enabled ? 0.9 / AUDIO_HEADROOM : 0;
    if (!this.enabled) this._stopVoices();
    this._syncMusic();
  }

  setBasePitch(v) {
    this.basePitch = Number.isFinite(v) && v >= 0.5 && v <= 2 ? v : 1;
  }

  /** 모달·일시정지·탭 숨김은 반주만 정지. UI와 결과음은 별도. */
  setPlaying(on) {
    if (this.playing === !!on) return;
    this.playing = !!on;
    this._syncMusic();
  }

  _syncMusic() {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.playing || !this.enabled || ctx.state !== "running") {
      if (!this.music) return;
      this.musicOffset = (this.musicOffset + ctx.currentTime - this.musicStart) % this.musicBuf.duration;
      this.music.stop();
      this.music.disconnect();
      this.music = null;
      return;
    }
    if (this.music) return;
    if (!this.musicBuf) this.musicBuf = this._makeMusic();
    const src = ctx.createBufferSource();
    src.buffer = this.musicBuf;
    src.loop = true;
    src.connect(this.master);
    this.musicStart = ctx.currentTime;
    src.start(this.musicStart, this.musicOffset);
    this.music = src;
  }

  /** 96 BPM, 4마디 G–Em–C–D. 후반부 여백과 짧은 어택으로 종이 소리를 가리지 않는다. */
  _makeMusic() {
    const sr = 16000;
    const beat = 60 / 96;
    const buf = this.ctx.createBuffer(1, sr * 16 * beat, sr);
    const data = buf.getChannelData(0);
    function pluck(at, midi, gain, beats) {
      const start = Math.round(sr * beat * at);
      const length = Math.round(sr * beat * beats);
      const w = 2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) / sr;
      for (let i = 0; i < length; i++) {
        const env = Math.min(1, i / 240) * (1 - i / length) ** 3;
        data[start + i] += gain * env * (Math.sin(w * i) + 0.16 * Math.sin(2 * w * i));
      }
    }
    [[43, 59, 62, 67], [40, 59, 64, 67], [48, 60, 64, 67], [50, 57, 62, 66]]
      .forEach(([bass, low, mid, high], bar) => {
        const t = bar * 4;
        pluck(t, bass, 0.035, 2.6);
        pluck(t + 0.5, mid, 0.019, 1.2);
        pluck(t + 1.5, high, 0.016, 1.1);
        pluck(t + 2.5, low, 0.018, 1.4);
      });
    return buf;
  }

  _stopVoices() {
    for (const src of this.voices) {
      src.stop();
      src.disconnect();
    }
    this.voices.clear();
  }

  _playVoice(src, t, dur) {
    this.voices.add(src);
    src.onended = () => { this.voices.delete(src); src.disconnect(); };
    src.start(t);
    src.stop(t + dur + 0.02);
  }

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
    if (this.voices.size >= SFX_LIMIT) return;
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
    this._playVoice(src, t, dur);
  }

  /** 종이 팝(합체음) — 사인+삼각 짧은 톤 */
  _pop(t, freq, gain = 0.15, dur = 0.2) {
    this._tone(t, "triangle", freq, freq * 1.55, gain, dur, 0.012, 0.075);
  }

  _tone(t, type, f0, f1, gain, dur, attack = 0, sweep = dur) {
    if (this.voices.size >= SFX_LIMIT) return;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + sweep);
    g.gain.setValueAtTime(attack ? 0.0001 : gain, t);
    if (attack) g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0004, t + dur);
    o.connect(g); g.connect(this.master);
    this._playVoice(o, t, dur);
  }

  /** 콤보 단계 → 주파수 */
  comboFreq(combo) {
    const step = SCALE[Math.min(Math.max(0, combo), SCALE.length - 1)] || 0;
    return 392 * this.basePitch * Math.pow(2, step / 12);
  }

  /* ---------------- 단계별 합체음 ---------------- */

  /** 코인 — 맑은 금속 핑 + 종이 튕김 */
  _coinSound(t, f) {
    this._tone(t, "sine", f * 3.2, f * 3.6, 0.12, 0.18, 0.006, 0.05);
    this._pop(t, f * 1.6, 0.07, 0.14);
    this._crinkle(t, 0.05, 5200, 0.07, 1.6);   // 쨍한 종이 튕김
  }

  /** 지폐/금괴 — 찰진 스냅 */
  _snapSound(t, f) {
    this._tone(t, "square", f * 2.1, f * 0.75, 0.075, 0.11, 0.005, 0.08);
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
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    this._tone(t, "sine", 190, 92, 0.09, 0.13);
    this._crinkle(t, 0.05, 1500, 0.09);
  }

  /** 합체음. combo 는 이번 합체가 몇 연속인지(1부터). level 은 합체 후 단계. */
  merge(level, combo) {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    const f = this.comboFreq(Math.max(0, combo - 1));
    if (level <= 1) this._coinSound(t, f);
    else if (level <= 4) this._snapSound(t, f);
    else this._thudSound(t, level);
  }

  /** 계급 승급 — 밝은 아르페지오 */
  rankUp() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    [0, 4, 7, 12, 19].forEach((semi, i) => {
      this._pop(t + i * 0.075, 523 * Math.pow(2, semi / 12), 0.11, 0.34);
    });
    this._crinkle(t + 0.1, 0.07, 4600, 0.3, 1.4);
  }

  /** 시간 보너스 — 위로 올라가는 경쾌한 3음 차임 (+15초 배너) */
  bonus() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    [0, 5, 9, 12].forEach((semi, i) => {
      this._pop(t + i * 0.065, 784 * Math.pow(2, semi / 12), 0.10, 0.24);
    });
    this._crinkle(t + 0.05, 0.05, 5400, 0.2, 1.5);
  }

  /** 심박수 — "쿵-쿵" 두 번 울리는 낮은 박동 (남은 시간 5초 이하 경고) */
  heartbeat() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    this._tone(t, "sine", 66, 42, 0.26, 0.16);
    this._tone(t + 0.17, "sine", 58, 36, 0.17, 0.2);
  }

  /** 마지막 초 카운트 — 짧은 고음 틱 */
  tick() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    this._pop(t, 1244 * this.basePitch, 0.07, 0.09);
  }

  /** 시간 종료 — 아래로 떨어지는 두 음 */
  timeUp() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    if (this.voices.size + 3 > SFX_LIMIT) this._stopVoices();
    const t = this.ctx.currentTime;
    this._tone(t, "triangle", 520, 440, 0.11, 0.22);
    this._tone(t + 0.2, "triangle", 392, 262, 0.11, 0.5);
    this._crinkle(t + 0.1, 0.05, 900, 0.35);
  }

  /** 피버 발동 — 상승 스윕 + 반짝임 */
  fever() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    this._tone(t, "sawtooth", 220, 880, 0.09, 0.5);
    this._tone(t + 0.02, "sine", 440, 1320, 0.07, 0.45);
    [0, 7, 12, 16, 24].forEach((semi, i) => {
      this._pop(t + 0.18 + i * 0.055, 660 * Math.pow(2, semi / 12), 0.09, 0.22);
    });
  }

  /** 미션 달성 — 두 음 차임 */
  mission() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    this._pop(t, 880, 0.12, 0.18);
    this._pop(t + 0.1, 1320, 0.12, 0.3);
  }

  /** 돌덩이 예고 — 낮은 두 번 울림 */
  warn() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    this._tone(t, "sine", 150, 96, 0.14, 0.22);
    this._tone(t + 0.2, "sine", 150, 96, 0.14, 0.22);
  }

  /** 황금 딱지 — 반짝이는 글리산도 */
  gold() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 5; i++) {
      this._pop(t + i * 0.045, 1046 * Math.pow(2, i / 6), 0.08, 0.22);
    }
    this._crinkle(t, 0.06, 6400, 0.18, 1.8);
  }

  /** 돌덩이 파괴 — 묵직한 크런치 */
  rockBreak() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    this._tone(t, "sawtooth", 180, 48, 0.16, 0.3);
    this._crinkle(t, 0.18, 1100, 0.26, 0.6);
  }

  boom() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    this._tone(t, "sawtooth", 150, 42, 0.15, 0.32);
    this._crinkle(t, 0.14, 1200, 0.3);
  }

  over() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    if (this.voices.size + 2 > SFX_LIMIT) this._stopVoices();
    const t = this.ctx.currentTime;
    this._tone(t, "sine", 430, 105, 0.17, 0.62);
    this._crinkle(t, 0.06, 900, 0.4);
  }

  win() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    if (this.voices.size + 5 > SFX_LIMIT) this._stopVoices();
    const t = this.ctx.currentTime;
    [0, 4, 7, 12, 16].forEach((semi, i) => {
      this._pop(t + i * 0.09, 523 * Math.pow(2, semi / 12), 0.12, 0.3);
    });
  }

  ui() {
    if (!this.enabled || this.ctx?.state !== "running") return;
    const t = this.ctx.currentTime;
    this._pop(t, 660 * this.basePitch, 0.06, 0.1);
  }
}
