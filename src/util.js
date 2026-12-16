/* ============================================================
   src/util.js — 공용 유틸 (다른 모듈이 가져다 쓴다)
   ============================================================ */

export const TAU = Math.PI * 2;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const rand = (a, b) => a + Math.random() * (b - a);

/** 10000 → 1만, 100000000 → 1억 */
export function fmtNum(n) {
  let s = n >= 100 ? Math.round(n).toString() : n.toFixed(n >= 10 ? 1 : 2);
  if (s.indexOf(".") >= 0) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s;
}

/** 원 단위 → "1.2만원" / "3.2억" / "500원" */
export function fmtWon(v) {
  v = Math.round(v);
  if (v >= 100000000) return fmtNum(v / 100000000) + "억";
  if (v >= 10000) return fmtNum(v / 10000) + "만원";
  return v.toLocaleString("ko-KR") + "원";
}

/** 둥근 사각형 경로 */
export function roundRect(c, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

/** 이미지 1장 로드 (실패해도 게임은 계속: null 반환) */
export function loadImage(src) {
  return new Promise((resolve) => {
    if (typeof Image === "undefined") return resolve(null);
    const img = new Image();
    const timeout = setTimeout(() => finish(null), 6000);
    function finish(value) {
      clearTimeout(timeout);
      img.onload = img.onerror = null;
      resolve(value);
    }
    img.onload = async () => {
      try {
        if (img.decode) await img.decode();
        finish(img);
      } catch (e) { finish(null); }
    };
    img.onerror = () => finish(null);
    img.src = src;
  });
}

/** JSON fetch (실패하면 null) */
export async function fetchJSON(url) {
  if (typeof fetch === "undefined") return null;
  try {
    const res = await fetch(url, { cache: "no-cache" });
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

export function deviceVibration(ms) {
  try {
    if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(ms);
  } catch (e) { /* 무시 */ }
}
