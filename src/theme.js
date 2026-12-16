/* ============================================================
   src/theme.js — 테마 매니저
   ------------------------------------------------------------
   테마 = "보드 색 + 블록 그림 10장 + 사운드 피치" 한 묶음.
   themes/<id>/theme.json 하나만 추가하면 새 테마가 등록된다.
   (등록 목록은 themes/index.json — 테마 추가 절차는 AI_HANDOFF.md 참고)

   쓰는 쪽:
     const themes = new ThemeManager({ onChange });
     await themes.init("paper-craft");
     themes.asset(3)        // 3단계 그림(HTMLImageElement) 또는 null
     themes.palette         // CSS 변수로도 주입됨
   ============================================================ */

import { THEME, LEVELS, FX } from "./config.js?v=14";
import { fetchJSON, loadImage } from "./util.js?v=14";

/** 테마 파일이 없어도 게임이 돌아가도록 하는 최소 기본값(이모지 블록) */const FALLBACK_THEME = {
  id: "fallback",
  name: "기본(이모지)",
  description: "그림 없이 이모지로 그리는 안전 모드",
  price: 0,
  currency: "KRW",
  palette: {
    "bg-1": "#fdf3e0", "bg-2": "#ecd8b6", "bg-3": "#dfc59c",
    "stage-1": "#e9d3ae", "stage-2": "#d9bd93",
    ink: "#4a3524", "ink-2": "#7a6047", muted: "#9a8163",
    paper: "#fffaf0", "paper-2": "#f6e9d2",
    kraft: "#c9a578", "kraft-2": "#a9834f",
    accent: "#e2703a", "accent-2": "#f2a95c",
    gold: "#e0a11c", danger: "#c9452f", ring: "#fff8ec",
  },
  block: { assetScale: FX.assetScale, ring: "#fff8ec", shadow: "rgba(90,60,30,.28)", label: false },
  sound: { basePitch: 1 },
  levels: LEVELS.map((l) => ({ asset: null, emoji: l.emoji, label: l.short })),
};

/** 매니페스트(themes/index.json)를 못 받았을 때 UI에 먼저 보여줄 기본 목록.
 *  새 테마를 배포할 때는 themes/index.json 과 이 배열을 함께 고치면 안전하다. */
export const DEFAULT_THEME_LIST = [
  {
    id: "paper-craft",
    name: "페이퍼 아트",
    description: "오리고 접은 종이 메달 블록 · 크라프트 보드",
    price: 0,
    preview: "themes/paper-craft/assets/lv9-gangnam.png",
  },
];

const safeThemeId = id => typeof id === "string" && /^[a-z][a-z0-9-]{0,48}$/.test(id);
const localArt = path => typeof path === "string" && /^assets\/[a-z0-9_-]+\.(png|webp|svg)$/.test(path);
const themeColor = v => typeof v === "string" && /^#[a-f0-9]{6}$/i.test(v);
const validScale = v => Number.isFinite(v) && v >= 0.5 && v <= 1;

/** theme.json 스키마 검사 — 콘솔 경고 + 테스트에서 사용 */
export function validateTheme(t) {
  const errs = [];
  if (!t || typeof t !== "object") return ["theme.json 이 객체가 아닙니다"];
  if (!safeThemeId(t.id)) errs.push("id 없음");
  if (!t.name) errs.push("name 없음");
  if (!t.levels || !Array.isArray(t.levels)) errs.push("levels 배열 없음");
  else if (t.levels.length !== LEVELS.length) errs.push(`levels 는 ${LEVELS.length}개여야 합니다(현재 ${t.levels.length})`);
  if (!t.palette || typeof t.palette !== "object") errs.push("palette 없음");
  else if (Object.entries(t.palette).some(([key, v]) =>
    !Object.prototype.hasOwnProperty.call(FALLBACK_THEME.palette, key) || !themeColor(v))) errs.push("palette");
  if (!t.block || !validScale(t.block.assetScale) || !themeColor(t.block.ring) ||
      typeof t.block.label !== "boolean" || !/^rgba\(\d{1,3},\d{1,3},\d{1,3},0?\.\d+\)$/.test(t.block.shadow)) errs.push("block");
  const pitch = t.sound?.basePitch;
  if (!Number.isFinite(pitch) || pitch < 0.5 || pitch > 2) errs.push("sound");
  if (Array.isArray(t.levels) && t.levels.some(l => !l || !localArt(l.asset) ||
      (l.assetScale !== undefined && !validScale(l.assetScale)) ||
      typeof l.label !== "string" || typeof l.emoji !== "string")) errs.push("levels");
  return errs;
}

export class ThemeManager {
  /**
   * @param {object} opts
   * @param {Function} [opts.onChange] 테마 적용 완료 시 (theme) => void
   * @param {string} [opts.base]       테마 루트(기본 "themes")
   */
  constructor({ onChange, owns = () => false, base = THEME.base, manifest = THEME.manifest } = {}) {
    this.base = base.replace(/\/$/, "");
    this.manifestPath = manifest;
    this.owns = owns;
    this.onChange = onChange || (() => {});
    // 매니페스트를 받기 전에도 UI가 비지 않도록 기본 목록을 먼저 채워둔다
    this.themes = DEFAULT_THEME_LIST.map((t) => ({ ...t }));
    this.current = null;       // 적용된 theme.json + images
    this.images = [];          // levels[i] 그림
    this.request = 0;
    this.loading = false;
    this.failed = false;
  }

  /** 목록 로드 + 기본 테마 적용. 실패해도 예외를 던지지 않는다. */
  async init(defaultId = THEME.default) {
    const initial = this.request;
    const manifest = await fetchJSON(this.manifestPath);
    const list = manifest && Array.isArray(manifest.themes) ? manifest.themes : [];
    const valid = list.filter(t => t && safeThemeId(t.id) && Number.isInteger(t.price) && t.price >= 0 &&
      t.preview?.startsWith(this.base + "/" + t.id + "/") &&
      localArt(t.preview.slice(this.base.length + t.id.length + 2)) &&
      list.filter(x => x?.id === t.id).length === 1);
    if (valid.length) this.themes = valid;
    if (this.request !== initial) return {ok:false, reason:"stale"};

    let id = defaultId;
    try {
      const saved = localStorage.getItem(THEME.storageKey);
      if (saved && this.themes.some((t) => t.id === saved && !t.locked && (!t.price || this.owns(t.id)))) id = saved;
    } catch (e) { /* 저장소 차단 환경 무시 */ }

    return this.apply(id, { persist: false });
  }

  /** 테마 적용: theme.json → CSS 변수 → 이미지 프리로드 */
  async apply(id, { persist = true } = {}) {
    const entry = this.themes.find(t => t.id === id);
    if (!entry || !safeThemeId(id)) return { ok: false, reason: "unknown" };
    if (entry.locked || (entry.price > 0 && !this.owns(id))) return { ok: false, reason: "locked" };
    const request = ++this.request;
    this.loading = true;
    try {
      const basePath = this.base + "/" + id;
      const theme = await fetchJSON(basePath + "/theme.json");
      if (request !== this.request) return {ok:false, reason:"stale"};
      if (!theme || theme.id !== id || validateTheme(theme).length ||
          theme.price !== entry.price || theme.locked) {
        this.failed = true;
        return {ok:false, reason:"invalid"};
      }
      const images = await Promise.all(theme.levels.map(l => loadImage(basePath + "/" + l.asset)));
      if (request !== this.request) return {ok:false, reason:"stale"};
      if (entry.price > 0 && !this.owns(id)) return {ok:false, reason:"locked"};
      theme.palette = { ...FALLBACK_THEME.palette, ...theme.palette };
      this.failed = false;
      this.current = theme;
      this.images = images;
      this.basePath = basePath;
      this.applyPalette(theme.palette);
      if (persist) {
        try { localStorage.setItem(THEME.storageKey, id); } catch (e) { /* 저장소 차단 */ }
      }
      this.onChange(theme, images);
      return { ok:true, theme, images, missing:images.filter(im => !im).length };
    } finally {
      if (request === this.request) this.loading = false;
    }
  }

  /** 팔레트 → :root CSS 변수 (UI 전체가 즉시 바뀐다) */
  applyPalette(palette) {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (!root || !root.style || !root.style.setProperty) return;   // 헤드리스/구형 환경
    for (const k in palette) root.style.setProperty(`--${k}`, palette[k]);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && palette["bg-2"]) meta.setAttribute("content", palette["bg-2"]);
  }

  asset(level) {
    return this.images[level] || null;
  }

  levelMeta(level) {
    const t = (this.current && this.current.levels && this.current.levels[level]) || {};
    return {
      asset: this.images[level],
      emoji: t.emoji || LEVELS[level].emoji,
      label: t.label || LEVELS[level].short,
      assetScale: t.assetScale || null,   // 단계별 확대(없으면 block.assetScale)
    };
  }

  get block() {
    return (this.current && this.current.block) || FALLBACK_THEME.block;
  }

  get palette() {
    return (this.current && this.current.palette) || FALLBACK_THEME.palette;
  }

  /** 보드 장식 색 묶음 — main.js 렌더에서 사용 */
  get fxColors() {
    const p = this.palette;
    return [p.accent, p["accent-2"], p.gold || "#e0a11c", p.ring || "#fff8ec", p.kraft || "#c9a578"];
  }

  previewOf(id) {
    const t = this.themes.find((x) => x.id === id);
    if (!t) return "";
    if (t.preview) return t.preview;
    return `${this.base}/${id}/assets/lv9-gangnam.png`;
  }

  get installedId() {
    return this.current ? this.current.id : null;
  }
}
