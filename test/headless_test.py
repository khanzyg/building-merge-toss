#!/usr/bin/env python3
"""
100억 건물주 만들기 — 헤드리스 자동 테스트

브라우저 없이 quickjs 엔진 + 가짜 DOM 으로 src/ 모듈들을 그대로 실행해
물리·머지·아이템·게임오버·테마 스키마가 깨지지 않았는지 확인한다.

    pip install quickjs pillow
    python3 test/headless_test.py

■ 동작 방식
  ES Module 은 quickjs 가 직접 못 읽으므로, `import ...` 줄을 지우고
  `export ` 접두어만 떼어낸 뒤 의존성 순서대로 이어 붙여 한 스크립트로 만든다.
  → 모듈 간 전역 이름 충돌이 있으면 여기서 바로 SyntaxError 로 걸린다(의도된 안전장치).
"""
import json
import re
import sys
from pathlib import Path

try:
    import quickjs
except ImportError:
    sys.exit("quickjs 가 필요합니다:  pip install quickjs")

ROOT = Path(__file__).resolve().parent.parent

# 의존성 순서 (앞 → 뒤)
MODULES = [
    "src/util.js",
    "src/config.js",
    "src/analytics.js",
    "src/progress.js",
    "src/physics.js",
    "src/effects.js",
    "src/audio.js",
    "src/theme.js",
    "src/victory.js",
    "src/toss.js",
    "src/main.js",
    "test/debug.js",
]


def build_source() -> str:
    parts = []
    for rel in MODULES:
        p = ROOT / rel
        if not p.exists():
            sys.exit(f"모듈이 없습니다: {rel}")
        src = p.read_text(encoding="utf-8")
        # import 문 제거
        src = re.sub(r"^\s*import\s+[^;\n]+;?\s*$", "", src, flags=re.M)
        # export 접두어 제거
        src = re.sub(r"^(\s*)export\s+(const|let|var|function|class|async)\b", r"\1\2", src, flags=re.M)
        # export { ... } / export default 제거
        src = re.sub(r"^\s*export\s*\{[^}]*\};?\s*$", "", src, flags=re.M)
        parts.append(f"/* ===== {rel} ===== */\n{src}")
    return "\n".join(parts)


SRC = build_source()

PRELUDE = r"""
var __t = 0;
var __raf = null;
var __timers = [];
var __debug = {};
var __errors = [];

function El(id){
  var self = this;
  this.id = id; this.style = {}; this.textContent = ''; this.value = '';
  this.offsetWidth = 100; this._l = {};
  this.clientWidth = 390; this.clientHeight = 700;
  this.classList = {
    s: new Set(),
    add: function(c){ this.s.add(c); },
    remove: function(c){ this.s.delete(c); },
    toggle: function(c, v){
      if (v === undefined) { this.s.has(c) ? this.s.delete(c) : this.s.add(c); }
      else if (v) { this.s.add(c); } else { this.s.delete(c); }
    },
    contains: function(c){ return this.s.has(c); }
  };
  this.addEventListener = function(t, f){ self._l[t] = f; };
  this.removeEventListener = function(t){ delete self._l[t]; };
  this.setAttribute = function(){};
  this.appendChild = function(){};
  this.getBoundingClientRect = function(){ return {left:0, top:0, width:390, height:700, right:390, bottom:700}; };
}

var __els = {};
function __el(id){ if (!__els[id]) __els[id] = new El(id); return __els[id]; }

var __ctxCalls = 0;
function FakeCtx(){ this.__isFake = true; }
['clearRect','save','restore','translate','scale','rotate','beginPath','moveTo','lineTo',
 'arcTo','closePath','fill','stroke','arc','rect','fillRect','strokeRect','fillText',
 'strokeText','setLineDash','setTransform','resetTransform','clip','drawImage',
 'quadraticCurveTo','bezierCurveTo','ellipse','roundRect'].forEach(function(k){
  FakeCtx.prototype[k] = function(){ __ctxCalls++; };
});
FakeCtx.prototype.createLinearGradient = function(){
  return { addColorStop: function(){} };
};
FakeCtx.prototype.createRadialGradient = function(){
  return { addColorStop: function(){} };
};
FakeCtx.prototype.measureText = function(t){ return { width: (t||'').length * 8 }; };

var __gameEl = __el('game');
__gameEl.getContext = function(){ return new FakeCtx(); };

var __stageEl = __el('stage');

var document = {
  getElementById: function(id){ return id === 'game' ? __gameEl : __el(id); },
  createElement: function(t){ return new El(t); },
  addEventListener: function(t, f){ __debug['doc_' + t] = f; },
  body: new El('body'),
  documentElement: new El('html'),
  querySelector: function(){ return new El('q'); }
};

var window = this;
window.devicePixelRatio = 3;
window.innerWidth = 390;
window.innerHeight = 844;
window.addEventListener = function(t, f){ __debug['win_' + t] = f; };
window.requestAnimationFrame = function(cb){ __raf = cb; return 1; };
window.cancelAnimationFrame = function(){};
window.setTimeout = function(fn, ms){ __timers.push({ t: __t + (ms || 0), fn: fn }); return __timers.length; };
window.clearTimeout = function(){};
var performance = { now: function(){ return __t; } };
var localStorage = {
  store: {},
  getItem: function(k){ return this.store.hasOwnProperty(k) ? this.store[k] : null; },
  setItem: function(k, v){ this.store[k] = String(v); },
  removeItem: function(k){ delete this.store[k]; }
};
/* URL ?ab=60 / ?ab=90 강제 지정 테스트용 — new_engine(search=...) 가 __SEARCH 를 먼저 넣는다 */
var location = { search: __SEARCH, href: "https://khanzyg.github.io/building-merge-toss/" };
window.location = location;
var navigator = {};
window.navigator = navigator;
window.localStorage = localStorage;
window.performance = performance;

window.onerror = function(msg){ __errors.push(String(msg)); };
"""

DRIVER = r"""
function __runTimers(){
  var due = [], rest = [];
  for (var i = 0; i < __timers.length; i++){
    if (__timers[i].t <= __t) { due.push(__timers[i]); } else { rest.push(__timers[i]); }
  }
  __timers = rest;
  for (var j = 0; j < due.length; j++){
    try { due[j].fn(); } catch (e) { __errors.push('timer: ' + e); }
  }
}

function __frame(){
  __t += 16.6667;
  __runTimers();
  var cb = __raf;
  __raf = null;
  if (cb) { try { cb(__t); } catch (e) { __errors.push('frame: ' + e + ' | ' + (e && e.stack)); __raf = null; } }
}

function __frames(n){ for (var i = 0; i < n; i++) __frame(); }

function __pointer(type, x, y){
  var c = __els['game'];
  var f = c._l[type];
  if (!f) return false;
  try { f({ clientX: x, clientY: y, pointerId: 1, preventDefault: function(){}, pointerType: 'touch' }); }
  catch (e) { __errors.push(type + ': ' + e); }
  return true;
}

function __drop(x01, y){
  __pointer('pointerdown', x01 * 390, y || 300);
  __pointer('pointerup', x01 * 390, y || 300);
}

function __state(){
  var G = window.__MERGE_GAME__;
  var S = G.S;
  var bad = 0, maxY = 0, minY = 1e9, maxLv = 0;
  for (var i = 0; i < S.bodies.length; i++){
    var b = S.bodies[i];
    if (!isFinite(b.x) || !isFinite(b.y) || !isFinite(b.vx) || !isFinite(b.vy)) bad++;
    if (b.y > maxY) maxY = b.y;
    if (b.y < minY) minY = b.y;
    if (b.level > maxLv) maxLv = b.level;
  }
  return {
    n: S.bodies.length,
    asset: S.asset,
    assetText: document.getElementById('asset').textContent,
    bestText: document.getElementById('best').textContent,
    gameOver: S.gameOver,
    overTimer: S.overTimer,
    maxLv: maxLv,
    bad: bad,
    maxY: maxY,
    minY: minY,
    items: S.items,
    overShown: document.getElementById('mdOver').classList.contains('show'),
    won: S.won
  };
}
"""


def new_engine(random_value=None, search="", storage=None):
    ctx = quickjs.Context()
    ctx.eval(f"var __SEARCH = {json.dumps(search)};")
    ctx.eval(PRELUDE)
    if storage:
        for k, v in storage.items():
            ctx.eval(f"localStorage.setItem({json.dumps(k)}, {json.dumps(v)});")
    if random_value is not None:
        ctx.eval(f"Math.random = function(){{ return {random_value}; }};")
    ctx.eval(SRC)
    ctx.eval(DRIVER)
    return ctx


def state(ctx):
    return json.loads(ctx.eval("JSON.stringify(__state())"))


def errors(ctx):
    return json.loads(ctx.eval("JSON.stringify(__errors)"))


results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(("  ✅ " if ok else "  ❌ ") + name + (("  — " + detail) if detail else ""))


print("\n=== 0. 모듈 로드 ===")
print("    " + " → ".join(MODULES))
ctx = new_engine(random_value=0.0)
check(f"모듈 {len(MODULES)}개가 충돌 없이 로드", not errors(ctx), str(errors(ctx))[:300])

print("\n=== 1. 초기 상태 ===")
st = state(ctx)
check("보드 초기 블록 0개", st["n"] == 0, f'n={st["n"]}')
check("초기 자산 표기", st["assetText"] == "0원", st["assetText"])
check("JS 예외 없음(부팅)", st["bad"] == 0)

print("\n=== 2. 드롭 1회 → 블록 생성 ===")
ctx.eval("__drop(0.5); __frames(30);")
st = state(ctx)
check("블록 1개 생성", st["n"] == 1, f'n={st["n"]}')
check("자산 100원", st["asset"] == 100, f'asset={st["asset"]}')
check("자산 UI 갱신", st["assetText"] == "100원", st["assetText"])
check("NaN 없음", st["bad"] == 0)

print("\n=== 3. 같은 레벨 2개 → 머지 (레벨 상승) ===")
ctx.eval("__drop(0.3); __frames(40); __drop(0.3); __frames(90);")
st = state(ctx)
fmt = ctx.eval("window.__MERGE_GAME__.fmtWon(window.__MERGE_GAME__.S.asset)")
check("머지로 최고 레벨 상승", st["maxLv"] >= 1, f'maxLv={st["maxLv"]}')
check("머지 후 자산 500원 이상", st["asset"] >= 500, f'asset={st["asset"]}')
check("블록 수 감소(2→1~2)", st["n"] <= 2, f'n={st["n"]}')
check("UI 표기 = fmtWon(자산)", st["assetText"] == fmt, f'{st["assetText"]} vs {fmt}')

print("\n=== 4. 연속 드롭 → 물리 안정성 (NaN/이탈 없음) ===")
ctx2 = new_engine(random_value=0.37)
ctx2.eval("for (var i = 0; i < 25; i++){ __drop(0.15 + 0.7 * (i % 7) / 6); __frames(34); }")
st = state(ctx2)
check("예외 없음", not errors(ctx2), str(errors(ctx2))[:300])
check("NaN 없음", st["bad"] == 0, f'bad={st["bad"]}')
check("블록이 바닥 위(H=700)에 머묾", st["maxY"] <= 700, f'maxY={st["maxY"]:.1f}')
check("블록 수 25 이하", st["n"] <= 25, f'n={st["n"]}')
check("자산 증가", st["asset"] > 0, f'asset={st["asset"]}')
check("최고기록 저장", st["bestText"] not in ("", "0원"), st["bestText"])

print("\n=== 5. 게임오버 트리거 (위험선 위에 쌓임) ===")
ctx3 = new_engine(random_value=0.0)
ctx3.eval("""
  (function(){
    var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [];
    var lv = 0;
    for (var y = 668; y > 90; y -= 33){
      S.bodies.push({id: 500+y, level: (lv++ % 2), x: 195 + ((lv%3)-1)*3, y: y, vx:0, vy:0,
                     r: G.LEVELS[lv % 2].r, scale:1, pop:0, slow:1, dead:false});
    }
  })();
""")
ctx3.eval("__frames(180);")
st = state(ctx3)
check("게임오버 발생", st["gameOver"], f'overTimer={st["overTimer"]:.2f}')
check("게임오버 모달 표시", st["overShown"])
check("게임오버 후 NaN 없음", st["bad"] == 0)
ctx3.eval("document.getElementById('btnRevive')._l.click(); __frames(140);")   # 모의 광고 3·2·1 뒤 지급
st_r = state(ctx3)
check("부활 후 위쪽 블록 제거·계속 진행", not st_r["gameOver"] and st_r["n"] < st["n"],
      f'{st["n"]}→{st_r["n"]}')

print("\n=== 6. 아이템: 되돌리기 / 블록 교체 / 폭탄 ===")
ctx4 = new_engine(random_value=0.12)
ctx4.eval("__drop(0.5); __frames(30); __drop(0.2); __frames(30);")
before = state(ctx4)
ctx4.eval("document.getElementById('btnUndo')._l.click(); __frames(5);")
after = state(ctx4)
check("되돌리기 후 블록 1개 감소", after["n"] == before["n"] - 1, f'{before["n"]}→{after["n"]}')
check("되돌리기 아이템 소모", after["items"]["undo"] == 0, str(after["items"]))

ctx4.eval("document.getElementById('btnSwap')._l.click(); __frames(5);")
after2 = state(ctx4)
check("블록 교체 동작", after2["items"]["swap"] == 0, str(after2["items"]))

ctx4.eval("document.getElementById('btnBomb')._l.click(); __pointer('pointerdown', 195, 660); __pointer('pointerup', 195, 660); __frames(10);")
after3 = state(ctx4)
check("폭탄으로 블록 제거", after3["n"] < after["n"], f'{after["n"]}→{after3["n"]}')
check("폭탄 아이템 소모", after3["items"]["bomb"] == 0, str(after3["items"]))

print("\n=== 7. 아이템 0개 → 결제/광고 모달 ===")
ctx4.eval("document.getElementById('btnSwap')._l.click(); __frames(2);")
shop_shown = bool(ctx4.eval("document.getElementById('mdShop').classList.contains('show')"))
check("아이템 소진 시 상점 모달", shop_shown)
ctx4.eval("document.getElementById('btnShopAd')._l.click(); __frames(140);")   # 모의 광고 대기
items_after_ad = json.loads(ctx4.eval("JSON.stringify(window.__MERGE_GAME__.S.items)"))
check("광고 모달 후 +1 지급", items_after_ad["swap"] == 1, str(items_after_ad))

print("\n=== 7-1. 990원 충전 (모의결제) ===")
ctx4.eval("itemPress('swap'); itemPress('swap'); __frames(2);")   # 소진 후 상점을 다시 연 다음 결제
ctx4.eval("document.getElementById('btnShopPay')._l.click(); __frames(2);")
items_paid = json.loads(ctx4.eval("JSON.stringify(window.__MERGE_GAME__.S.items)"))
check("모의결제 +3 지급", items_paid["swap"] >= 2, str(items_paid))

print("\n=== 8. 금액 포맷 (원/만원/억) ===")
ctx5 = new_engine(random_value=0.0)
fmt_cases = json.loads(ctx5.eval("""
  JSON.stringify([100, 500, 10000, 55000, 1000000, 100000000, 320000000, 800000000, 3000000000, 10000000000]
    .map(function(v){ return window.__MERGE_GAME__.fmtWon(v); }))
"""))
print("    포맷:", " / ".join(fmt_cases))
check("100원 표기", fmt_cases[0] == "100원", fmt_cases[0])
check("5.5만원 표기", fmt_cases[3] == "5.5만원", fmt_cases[3])
check("1억 표기", fmt_cases[5] == "1억" or fmt_cases[5] == "1.00억", fmt_cases[5])
check("3.2억 표기", fmt_cases[6] == "3.2억", fmt_cases[6])
check("100억 표기", fmt_cases[9] == "100억", fmt_cases[9])
ctx5.eval("""
  (function(){
    var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id:901, level:5, x:120, y:600, vx:0, vy:0, r:G.LEVELS[5].r, scale:1, pop:0, slow:1, dead:false},
      {id:902, level:6, x:250, y:600, vx:0, vy:0, r:G.LEVELS[6].r, scale:1, pop:0, slow:1, dead:false}
    ];
    S.asset = S.bodies.reduce(function(s,b){ return s + G.LEVELS[b.level].value; }, 0);
    G.updateHUD();
  })();
""")
asset_txt = ctx5.eval("document.getElementById('asset').textContent")
check("보드 자산이 억 단위로 표기", "억" in asset_txt, asset_txt)

print("\n=== 9. 100억 달성(승리) 처리 ===")
ctx6 = new_engine(random_value=0.0)
ctx6.eval("""
  (function(){
    var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id:801, level:8, x:150, y:600, vx:0, vy:0, r:G.LEVELS[8].r, scale:1, pop:0, slow:1, dead:false},
      {id:802, level:8, x:190, y:600, vx:0, vy:0, r:G.LEVELS[8].r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctx6.eval("__frames(30); __frames(40);")
win_state = state(ctx6)
win_shown = bool(ctx6.eval("document.getElementById('mdWin').classList.contains('show')"))
check("타워 2개 → 강남 빌딩 1개", win_state["n"] == 1 and win_state["maxLv"] == 9, f'n={win_state["n"]} maxLv={win_state["maxLv"]}')
check("승리 상태 표시", win_state["won"] and win_shown, f'won={win_state["won"]} modal={win_shown}')
check("승리 시 예외 없음", not errors(ctx6), str(errors(ctx6))[:200])

print("\n=== 9-1. 최고 레벨끼리는 더 합쳐지지 않음 ===")
ctx6.eval("""
  (function(){
    var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id:811, level:9, x:150, y:600, vx:0, vy:0, r:G.LEVELS[9].r, scale:1, pop:0, slow:1, dead:false},
      {id:812, level:9, x:240, y:600, vx:0, vy:0, r:G.LEVELS[9].r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctx6.eval("__frames(30);")
st_max = state(ctx6)
check("강남 빌딩 2개 유지", st_max["n"] == 2, f'n={st_max["n"]}')
check("강남 빌딩끼리 겹치지 않음", st_max["bad"] == 0)

print("\n=== 9-2. 콤보/연출 모듈 동작 ===")
ctx7 = new_engine(random_value=0.0)
ctx7.eval("""
  (function(){
    var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id:701, level:0, x:180, y:600, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false},
      {id:702, level:0, x:190, y:600, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctx7.eval("__frames(4);")
fx_state = json.loads(ctx7.eval("""
  (function(){
    var f = window.__MERGE_GAME__.fx;
    var body = window.__MERGE_GAME__.S.bodies[0];
    return JSON.stringify({ particles: f.particles.length, floats: f.floats.length,
                            ripples: f.ripples.length, hasBt: !!(body && body.bt !== undefined && body.bt !== null) });
  })()
"""))
check("합체 시 색종이 파티클 생성", fx_state["particles"] > 0, str(fx_state))
check("합체 시 금액 텍스트 생성", fx_state["floats"] > 0, str(fx_state))
check("합체 물결 링 생성", fx_state["ripples"] > 0, str(fx_state))
check("새 블록에 스쿼시 애니메이션 부여", fx_state["hasBt"], str(fx_state))

print("\n=== 9-3. 테마 매니저 (그림 없이 폴백) ===")
ctx8 = new_engine(random_value=0.0)
ctx8.eval("__frames(3);")
theme_state = json.loads(ctx8.eval("""
  (function(){
    var t = window.__MERGE_GAME__.themes;
    return JSON.stringify({ id: t.installedId, hasAsset: !!t.asset(2), levels: t.themes.length });
  })()
"""))
check("테마 매니저가 폴백으로도 살아 있음", theme_state["levels"] >= 1, str(theme_state))

print("\n=== 10. 성능: 렌더 호출 수 ===")
calls = int(ctx2.eval("__ctxCalls"))
check("렌더 루프 동작(캔버스 호출 발생)", calls > 1000, f"calls={calls}")

# ---------------------------------------------------------------
# 11. 테마 파일 스키마 검사 (정적 검사)
# ---------------------------------------------------------------
print("\n=== 11. 테마 스키마 / 에셋 파일 검사 ===")
from PIL import Image  # noqa: E402

manifest_path = ROOT / "themes" / "index.json"
check("themes/index.json 존재", manifest_path.exists())
manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {"themes": []}
check("매니페스트에 테마 1개 이상", len(manifest.get("themes", [])) >= 1, str(len(manifest.get("themes", []))))

LEVEL_COUNT = 10
for entry in manifest.get("themes", []):
    tid = entry.get("id")
    tf = ROOT / "themes" / tid / "theme.json"
    if not tf.exists():
        check(f"[{tid}] theme.json 존재", False)
        continue
    theme = json.loads(tf.read_text(encoding="utf-8"))
    check(f"[{tid}] 필수 키(id/name/levels/palette)",
          all(k in theme for k in ("id", "name", "levels", "palette")))
    check(f"[{tid}] levels 10단계", len(theme.get("levels", [])) == LEVEL_COUNT,
          str(len(theme.get("levels", []))))
    check(f"[{tid}] id 일치", theme.get("id") == tid, f'{theme.get("id")} vs {tid}')
    missing, bad_png = [], []
    for i, lv in enumerate(theme.get("levels", [])):
        rel = lv.get("asset")
        f = ROOT / "themes" / tid / rel if rel else None
        if not f or not f.exists():
            missing.append(rel or f"levels[{i}].asset 없음")
            continue
        try:
            if f.suffix == ".svg":
                from xml.etree import ElementTree
                svg = ElementTree.parse(f).getroot()
                assert svg.get("width")==svg.get("height")=="256"
                assert all(e.tag.rsplit("}",1)[-1] in ["svg","g","rect","circle","path","text"] for e in svg.iter())
                assert all(not k.startswith("on") and "href" not in k for e in svg.iter() for k in e.attrib)
                continue
            im = Image.open(f)
            if im.mode not in ("RGBA", "LA", "P"): bad_png.append(f"{rel}:{im.mode}")
            elif im.size[0] != im.size[1]: bad_png.append(f"{rel}:{im.size}")
            elif im.size[0] > 512: bad_png.append(f"{rel}:{im.size[0]}px(>512)")
        except Exception as e:
            bad_png.append(f"{rel}:{e}")
    check(f"[{tid}] 10단계 에셋 파일 모두 존재", not missing, ", ".join(missing))
    check(f"[{tid}] 그림 규격(투명 PNG 또는 256px 정적 SVG)", not bad_png, ", ".join(bad_png))

# ---------------------------------------------------------------
# V2 신규 기능
# ---------------------------------------------------------------
print("\n=== 12. 부동산 계급 게이지 ===")
ctx9 = new_engine(random_value=0.0)
ranks = json.loads(ctx9.eval("""
  JSON.stringify([0, 9999999, 10000000, 1750000000, 5000000000, 35000000000]
    .map(function(v){ var i = window.__MERGE_GAME__.rankInfo(v);
      return { i: i.index, name: i.rank.name, pct: i.pct, to: i.toNext }; }))
"""))
print("    " + " / ".join(f'{r["name"]}({r["pct"]}%)' for r in ranks))
check("0원 = 반지하 월세", ranks[0]["name"] == "반지하 월세" and ranks[0]["pct"] == 0, str(ranks[0]))
check("999만원도 반지하 월세", ranks[1]["name"] == "반지하 월세", str(ranks[1]))
check("1천만원 = 전세 입성 0%", ranks[2]["name"] == "전세 입성" and ranks[2]["pct"] == 0, str(ranks[2]))
check("17.5억 = 수도권 자가 50%", ranks[3]["name"] == "수도권 자가" and abs(ranks[3]["pct"] - 50) <= 1, str(ranks[3]))
check("300억 = 대한민국 재벌", ranks[5]["name"] == "대한민국 재벌" and ranks[5]["pct"] == 100, str(ranks[5]))

ctx9.eval("""
  (function(){ var G = window.__MERGE_GAME__;
    G.S.bodies = [];
    G.S.asset = 500000000 + 1250000000;      // 17.5억
    G.updateHUD();
  })();
""")
check("HUD 계급 이름", ctx9.eval("document.getElementById('rankName').textContent") == "수도권 자가",
      ctx9.eval("document.getElementById('rankName').textContent"))
check("HUD 계급 진행률 50%", ctx9.eval("document.getElementById('rankPct').textContent") == "50%",
      ctx9.eval("document.getElementById('rankPct').textContent"))
check("게이지 바 폭 = 50%", ctx9.eval("document.getElementById('rankFill').style.width") == "50%",
      ctx9.eval("document.getElementById('rankFill').style.width"))
check("다음 계급 안내", "꼬마빌딩" in ctx9.eval("document.getElementById('rankNext').textContent"),
      ctx9.eval("document.getElementById('rankNext').textContent"))

ctx10 = new_engine(random_value=0.0)
ctx10.eval("window.__MERGE_GAME__.S.asset = 50000000; window.__MERGE_GAME__.updateHUD();")
banner_txt = ctx10.eval("document.getElementById('rankBannerText').textContent")
banner_on = bool(ctx10.eval("document.getElementById('rankBanner').classList.contains('show')"))
check("계급 승급 배너 표시", banner_on and "전세 입성" in banner_txt, banner_txt)

print("\n=== 13. 피버 타임 (콤보로 게이지 → 5초 ×2) ===")
ctx11 = new_engine(random_value=0.0)
ctx11.eval("""
  (function(){ var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [];
    var xs = [80, 80, 190, 190, 300, 300];
    for (var i = 0; i < 6; i++)
      S.bodies.push({id: 600+i, level: 0, x: xs[i], y: 620, vx:0, vy:0,
                     r: G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false});
  })();
""")
ctx11.eval("__frames(4);")
fever_left = float(ctx11.eval("window.__MERGE_GAME__.fever.left"))
combo = int(ctx11.eval("window.__MERGE_GAME__.S.combo"))
check("3연쇄 콤보 달성", combo >= 3, f"combo={combo}")
check("피버 발동(남은 4.5초 이상 = 5초 지속)", fever_left >= 4.5, f"left={fever_left:.2f}")
check("피버 중 게이지 100% 표시", ctx11.eval("document.getElementById('feverFill').style.width") == "100%",
      ctx11.eval("document.getElementById('feverFill').style.width"))
check("보드에 피버 글로우 클래스", bool(ctx11.eval("document.getElementById('stage').classList.contains('fever')")))
check("피버 배지 표시", bool(ctx11.eval("document.getElementById('feverBadge').classList.contains('show')")))

before_bonus = float(ctx11.eval("window.__MERGE_GAME__.S.feverBonus"))
ctx11.eval("""
  (function(){ var G = window.__MERGE_GAME__;
    G.S.bodies = [
      {id:701, level:3, x:150, y:600, vx:0, vy:0, r:G.LEVELS[3].r, scale:1, pop:0, slow:1, dead:false},
      {id:702, level:3, x:170, y:600, vx:0, vy:0, r:G.LEVELS[3].r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctx11.eval("__frames(4);")
after_bonus = float(ctx11.eval("window.__MERGE_GAME__.S.feverBonus"))
check("피버 중 점수 2배(5만원 합체 +90만 보너스)", after_bonus - before_bonus >= 900000,
      f"{before_bonus:.0f} → {after_bonus:.0f}")
check("피버 중 합체 예외 없음", not errors(ctx11), str(errors(ctx11))[:200])

ctx11.eval("__frames(340);")
check("5초 지나면 피버 종료", float(ctx11.eval("window.__MERGE_GAME__.fever.left")) == 0)
check("피버 종료 시 글로우 해제", not bool(ctx11.eval("document.getElementById('stage').classList.contains('fever')")))

print("\n=== 14. 순환 미션 ===")
ctx12 = new_engine(random_value=0.0)
bomb0 = int(ctx12.eval("window.__MERGE_GAME__.S.items.bomb"))
check("첫 미션 = 2콤보", ctx12.eval("window.__MERGE_GAME__.missions.current.id") == "combo2",
      ctx12.eval("window.__MERGE_GAME__.missions.current.id"))
ctx12.eval("""
  (function(){ var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id:601, level:0, x:100, y:620, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false},
      {id:602, level:0, x:110, y:620, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false},
      {id:603, level:0, x:280, y:620, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false},
      {id:604, level:0, x:290, y:620, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctx12.eval("__frames(4);")
bomb1 = int(ctx12.eval("window.__MERGE_GAME__.S.items.bomb"))
check("2콤보 미션 달성 → 폭탄 +1", bomb1 == bomb0 + 1, f"{bomb0} → {bomb1}")
check("다음 미션으로 순환", ctx12.eval("window.__MERGE_GAME__.missions.current.id") == "make2",
      ctx12.eval("window.__MERGE_GAME__.missions.current.id"))
check("미션 칩 문구 갱신", "만원권" in ctx12.eval("document.getElementById('missionText').textContent"),
      ctx12.eval("document.getElementById('missionText').textContent"))

print("\n=== 15. 돌발 특수 블록 ===")
ctx13 = new_engine(random_value=0.0)
ctx13.eval("(function(){ var G=window.__MERGE_GAME__; G.S.bodies=[]; G.S.asset=0; G.S.feverBonus=0; })();")
ctx13.eval("window.__MERGE_GAME__.spawnSpecial('rock', 200); __frames(3);")
rock_state = json.loads(ctx13.eval("""
  (function(){ var G = window.__MERGE_GAME__; var b = G.S.bodies[0];
    return JSON.stringify({ token: b && b.token, level: b && b.level, r: b && b.r, n: G.S.bodies.length }); })()
"""))
check("돌덩이 생성", rock_state["token"] == "rock" and rock_state["level"] == -1, str(rock_state))
ctx13.eval("window.__MERGE_GAME__.updateHUD();")
check("돌덩이는 자산에 포함 안 됨", ctx13.eval("document.getElementById('asset').textContent") == "0원",
      ctx13.eval("document.getElementById('asset').textContent"))

ctx13.eval("""
  (function(){ var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id:901, level:0, x:200, y:640, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false},
      {id:902, level:-1, token:'rock', x:200, y:600, vx:0, vy:0, r:G.SPECIAL.rock.r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctx13.eval("__frames(30);")
check("돌덩이는 일반 블록과 합체되지 않음", int(ctx13.eval("window.__MERGE_GAME__.S.bodies.length")) == 2,
      str(ctx13.eval("window.__MERGE_GAME__.S.bodies.length")))
ctx13.eval("(function(){ var G=window.__MERGE_GAME__; G.S.bodies=[{id:903, level:-1, token:'rock', x:200, y:640, vx:0, vy:0, r:G.SPECIAL.rock.r, scale:1, pop:0, slow:1, dead:false}]; })();")
ctx13.eval("window.__MERGE_GAME__.useBomb(200, 640); __frames(2);")
check("폭탄으로 돌덩이 파괴", int(ctx13.eval("window.__MERGE_GAME__.S.bodies.length")) == 0,
      str(ctx13.eval("window.__MERGE_GAME__.S.bodies.length")))

ctx14 = new_engine(random_value=0.0)
ctx14.eval("""
  (function(){ var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [{id:801, level:2, x:200, y:640, vx:0, vy:0, r:G.LEVELS[2].r, scale:1, pop:0, slow:1, dead:false}];
    G.spawnSpecial('gold', 200);
  })();
""")
ctx14.eval("__frames(90);")
gold_state = json.loads(ctx14.eval("""
  (function(){ var G = window.__MERGE_GAME__;
    var golds = 0, lv = 0, n = G.S.bodies.length;
    for (var i=0;i<G.S.bodies.length;i++){ if (G.S.bodies[i].token === 'gold') golds++; if (G.S.bodies[i].level > lv) lv = G.S.bodies[i].level; }
    return JSON.stringify({ golds: golds, lv: lv, n: n }); })()
"""))
check("황금 딱지가 닿은 블록을 1단계 승급", gold_state["lv"] == 3, str(gold_state))
check("황금 딱지는 승급 후 사라짐", gold_state["golds"] == 0, str(gold_state))

sched = json.loads(ctx14.eval("""
  (function(){ var G = window.__MERGE_GAME__;
    var s = new G.SpecialScheduler(G.SPECIAL, function(){ return 0; });
    var out = [];
    for (var i = 0; i < 9; i++) out.push(s.next(20000000));
    return JSON.stringify(out); })()
"""))
check("1,000만원 이상 · 7드롭마다 돌덩이 예고", sched[6] == "warn", str(sched))
check("예고 다음 드롭에 돌덩이 등장", sched[7] == "rock", str(sched))
check("돌덩이 직후엔 돌덩이가 또 나오지 않음", sched[8] != "rock", str(sched))

print("\n=== 16. 손맛 · 착지 예측 ===")
check("예고 폭과 돌 동시 상한", ctx14.eval("""(() => {
  const cfg={...SPECIAL,rock:{...SPECIAL.rock,everyDrops:1,warnDrops:2}}, s=new SpecialScheduler(cfg,()=>0);
  return s.next(2e7,1)!=='warn' && s.next(2e7)==='warn' && s.next(2e7)===null && s.next(2e7)==='rock';
})()"""))
check("구간마다 재료 상승", ctx14.eval("dropPool(0)===START_LV && Math.min(...dropPool(1e7))===1 && Math.min(...dropPool(1e8))===2"))

ctx15 = new_engine(random_value=0.0)
ctx15.eval("""
  (function(){ var G = window.__MERGE_GAME__;
    G.S.bodies = [
      {id:951, level:4, x:150, y:620, vx:0, vy:0, r:G.LEVELS[4].r, scale:1, pop:0, slow:1, dead:false},
      {id:952, level:4, x:170, y:620, vx:0, vy:0, r:G.LEVELS[4].r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctx15.eval("__frames(3);")
check("금괴 합체 시 히트스톱 발생", float(ctx15.eval("window.__MERGE_GAME__.S.hitstop")) > 0,
      f'hitstop={float(ctx15.eval("window.__MERGE_GAME__.S.hitstop")):.3f}')
check("금괴 합체 시 화면 흔들림", float(ctx15.eval("window.__MERGE_GAME__.S.shakeT")) > 0,
      f'shakeT={float(ctx15.eval("window.__MERGE_GAME__.S.shakeT")):.2f}')
ctx15.eval("""
  (function(){ var G = window.__MERGE_GAME__;
    G.S.bodies = [{id:960, level:4, x:200, y:600, vx:0, vy:0, r:G.LEVELS[4].r, scale:1, pop:0, slow:1, dead:false}]; })();
""")
land = float(ctx15.eval("window.__MERGE_GAME__.predictLanding(200, 40)"))
check("착지 예측 = 블록 위 표면", abs(land - 520) < 8, f"land={land:.1f}")
land_floor = float(ctx15.eval("window.__MERGE_GAME__.predictLanding(20, 40)"))
check("빈 곳은 바닥으로 예측", land_floor > 600, f"land={land_floor:.1f}")
check("V2 렌더 예외 없음", not errors(ctx15), str(errors(ctx15))[:200])

print("\n=== 17. 타임어택: 60초 카운트다운 ===")
ctxT = new_engine(random_value=0.0)
t_init = json.loads(ctxT.eval("""
  (function(){ var G = window.__MERGE_GAME__;
    return JSON.stringify({ left: G.timeAtk.left, running: G.timeAtk.running,
      text: document.getElementById('timeLeft').textContent,
      foot: document.getElementById('timeFoot').textContent }); })()
"""))
check("제한시간 60초", abs(t_init["left"] - 60) < 0.01, str(t_init))
check("드롭 전에는 멈춰 있음", t_init["running"] is False, str(t_init))
check("HUD 60.0초 표시", t_init["text"] == "60.0", t_init["text"])
check("안내 문구 = 드롭하면 시작", t_init["foot"] == "드롭하면 시작", t_init["foot"])
ctxT.eval("__drop(0.5); __frames(60);")          # 약 1초 경과
left1 = float(ctxT.eval("window.__MERGE_GAME__.timeAtk.left"))
check("첫 드롭에서 카운트다운 시작", float(ctxT.eval("window.__MERGE_GAME__.timeAtk.left")) < 60,
      f"left={left1:.2f}")
check("1초 뒤 58.9~59.4초", 58.8 <= left1 <= 59.4, f"left={left1:.2f}")
check("시간 바가 줄어듦", int(ctxT.eval("parseInt(document.getElementById('timeFill').style.width)")) < 100,
      ctxT.eval("document.getElementById('timeFill').style.width"))
text_now = ctxT.eval("document.getElementById('timeLeft').textContent")
check("HUD 숫자도 같이 줄어듦", text_now == f"{left1:.1f}", f"{text_now} vs {left1:.1f}")

print("\n=== 17-1. 모달이 떠 있으면 시간이 멈춤 ===")
ctxT.eval("document.getElementById('btnTheme')._l.click();")
left_before = float(ctxT.eval("window.__MERGE_GAME__.timeAtk.left"))
ctxT.eval("__frames(60);")
left_after = float(ctxT.eval("window.__MERGE_GAME__.timeAtk.left"))
check("테마 모달 중 시간 정지", abs(left_before - left_after) < 0.01, f"{left_before:.2f}→{left_after:.2f}")
ctxT.eval("document.getElementById('btnThemeClose')._l.click(); __frames(6);")
check("모달 닫으면 다시 흐름", float(ctxT.eval("window.__MERGE_GAME__.timeAtk.left")) < left_after,
      f"left={float(ctxT.eval('window.__MERGE_GAME__.timeAtk.left')):.2f}")

print("\n=== 18. 자산 구간 돌파 → +15초 보너스 ===")
ctxA = new_engine(random_value=0.0)
ctxA.eval("__drop(0.5); __frames(6);")
ctxA.eval("window.__MERGE_GAME__.timeAtk.left = 30; window.__MERGE_GAME__.S.asset = 100000000; awardTimeBonuses(); window.__MERGE_GAME__.updateHUD();")
bonus1 = float(ctxA.eval("window.__MERGE_GAME__.timeAtk.left"))
check("1억 돌파 → +15초", abs(bonus1 - 45) < 0.01, f"left={bonus1:.2f}")
check("보너스 배너/토스트 문구", "1억" in ctxA.eval("document.getElementById('toast').textContent"),
      ctxA.eval("document.getElementById('toast').textContent"))
check("1억 보너스 1회만 지급", bool(ctxA.eval("window.__MERGE_GAME__.timeAtk.crossed[0]")))
ctxA.eval("window.__MERGE_GAME__.updateHUD();")
check("같은 구간 재지급 없음", abs(float(ctxA.eval("window.__MERGE_GAME__.timeAtk.left")) - 45) < 0.01,
      f"left={float(ctxA.eval('window.__MERGE_GAME__.timeAtk.left')):.2f}")
ctxA.eval("window.__MERGE_GAME__.S.asset = 500000000; awardTimeBonuses(); window.__MERGE_GAME__.updateHUD();")
check("3억 돌파 → +15초", abs(float(ctxA.eval("window.__MERGE_GAME__.timeAtk.left")) - 60) < 0.01,
      f"left={float(ctxA.eval('window.__MERGE_GAME__.timeAtk.left')):.2f}")
check("보너스 구간 4개(1·3·8·30억)",
      len(json.loads(ctxA.eval("JSON.stringify(window.__MERGE_GAME__.TIME_ATTACK.bonuses)"))) == 4,
      str(len(json.loads(ctxA.eval("JSON.stringify(window.__MERGE_GAME__.TIME_ATTACK.bonuses)")))))

print("\n=== 19. 시간 종료 → 이어하기 모달 · 광고 +20초 ===")
ctxE = new_engine(random_value=0.0)
ctxE.eval("__drop(0.5); __frames(6); window.__MERGE_GAME__.timeAtk.left = 0.2; __frames(60);")
check("시간 0 → 종료 상태", bool(ctxE.eval("window.__MERGE_GAME__.S.timeUp")))
check("종료 모달 표시", bool(ctxE.eval("document.getElementById('mdTimeUp').classList.contains('show')")))
check("종료 시 드롭 잠금(world.gameOver)", bool(ctxE.eval("window.__MERGE_GAME__.world.gameOver")))
check("종료 모달에 자산 표시", ctxE.eval("document.getElementById('timeAsset').textContent") != "",
      ctxE.eval("document.getElementById('timeAsset').textContent"))
check("종료 모달에 계급 표시", ctxE.eval("document.getElementById('timeRank').textContent") != "",
      ctxE.eval("document.getElementById('timeRank').textContent"))
ctxE.eval("document.getElementById('btnTimeUpAd')._l.click(); __frames(150);")   # 모의 광고 3·2·1
left_ad = float(ctxE.eval("window.__MERGE_GAME__.timeAtk.left"))
check("광고 후 +20초 부활", 18 <= left_ad <= 20, f"left={left_ad:.2f}")
check("이어하기 후 모달 닫힘", not bool(ctxE.eval("document.getElementById('mdTimeUp').classList.contains('show')")))
check("이어하기 후 드롭 가능", not bool(ctxE.eval("window.__MERGE_GAME__.world.gameOver")))
check("이어하기 후 시간 재개", bool(ctxE.eval("window.__MERGE_GAME__.timeAtk.running")))
check("모의 광고 오버레이 닫힘", not bool(ctxE.eval("document.getElementById('mdAd').classList.contains('show')")))

print("\n=== 20. 시간 +15초 아이템 · 상점 연결 ===")
ctxI = new_engine(random_value=0.0)
ctxI.eval("__drop(0.5); __frames(6); window.__MERGE_GAME__.timeAtk.left = 10;")
it0 = int(ctxI.eval("window.__MERGE_GAME__.S.items.time"))
ctxI.eval("document.getElementById('btnTime')._l.click(); __frames(2);")
left_item = float(ctxI.eval("window.__MERGE_GAME__.timeAtk.left"))
it1 = int(ctxI.eval("window.__MERGE_GAME__.S.items.time"))
check("시간 아이템 기본 1개", it0 == 1, f"time={it0}")
check("아이템 사용 → +15초", 24.5 <= left_item <= 25.5, f"left={left_item:.2f}")
check("아이템 소모", it1 == 0, f"time={it1}")
ctxI.eval("document.getElementById('btnTime')._l.click(); __frames(2);")
check("아이템 0개 → 시간 상점 모달", bool(ctxI.eval("document.getElementById('mdShop').classList.contains('show')")))
check("상점 문구가 시간 연장", "시간" in ctxI.eval("document.getElementById('shopTitle').textContent"),
      ctxI.eval("document.getElementById('shopTitle').textContent"))

print("\n=== 21. 피버 게이지 (100% → 5초) ===")
ctxG = new_engine(random_value=0.0)
ctxG.eval("""
  (function(){ var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id:970, level:0, x:180, y:620, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false},
      {id:971, level:0, x:190, y:620, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctxG.eval("__frames(4);")
gauge1 = float(ctxG.eval("window.__MERGE_GAME__.fever.gauge"))
check("합체 1회에 게이지가 참", 0.1 < gauge1 < 1, f"gauge={gauge1:.2f}")
check("게이지 % 표시", ctxG.eval("document.getElementById('feverPct').textContent").endswith("%"),
      ctxG.eval("document.getElementById('feverPct').textContent"))
check("게이지 바 폭 = pct", ctxG.eval("document.getElementById('feverFill').style.width") ==
      str(int(ctxG.eval("window.__MERGE_GAME__.fever.pct"))) + "%",
      ctxG.eval("document.getElementById('feverFill').style.width"))
ctxG.eval("""
  (function(){ var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id:972, level:0, x:100, y:620, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false},
      {id:973, level:0, x:110, y:620, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false},
      {id:974, level:0, x:280, y:620, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false},
      {id:975, level:0, x:290, y:620, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctxG.eval("__frames(4);")
check("연속 합체로 100% → 피버 발동", float(ctxG.eval("window.__MERGE_GAME__.fever.left")) > 4,
      f"left={float(ctxG.eval('window.__MERGE_GAME__.fever.left')):.2f}")
check("발동 시 게이지 초기화", float(ctxG.eval("window.__MERGE_GAME__.fever.gauge")) == 0,
      f"gauge={float(ctxG.eval('window.__MERGE_GAME__.fever.gauge')):.2f}")
check("피버 중 게이지 바 100%", ctxG.eval("document.getElementById('feverFill').style.width") == "100%",
      ctxG.eval("document.getElementById('feverFill').style.width"))

print("\n=== 22. 남은 5초 경고 · 심박수 · 긴급 광고 버튼 ===")
ctxU = new_engine(random_value=0.0)
ctxU.eval("__drop(0.5); __frames(6); window.__MERGE_GAME__.timeAtk.left = 4.6; __frames(3);")
check("5초 이하 → 보드 붉은 점멸", bool(ctxU.eval("document.getElementById('stage').classList.contains('urgent')")))
check("5초 이하 → 시간 카드 점멸", bool(ctxU.eval("document.getElementById('timeCard').classList.contains('urgent')")))
check("5초 이하 → 긴급 광고 버튼 노출", bool(ctxU.eval("document.getElementById('btnQuickAd').classList.contains('show')")))
check("심박수 타이머 가동", float(ctxU.eval("window.__MERGE_GAME__.S.heartT")) >= 0)
ctxU.eval("window.__MERGE_GAME__.timeAtk.left = 40; __frames(3);")
check("시간이 남으면 경고 해제", not bool(ctxU.eval("document.getElementById('stage').classList.contains('urgent')")))
check("긴급 광고 버튼도 숨김", not bool(ctxU.eval("document.getElementById('btnQuickAd').classList.contains('show')")))

print("\n=== 23. 아이템 기본 지급 / 철거 폭탄 ===")
ctxB = new_engine(random_value=0.0)
items0 = json.loads(ctxB.eval("JSON.stringify(window.__MERGE_GAME__.S.items)"))
check("철거 폭탄 1개 기본 지급", items0.get("bomb") == 1, str(items0))
check("시간 아이템 1개 기본 지급", items0.get("time") == 1, str(items0))
check("폭탄 배지 = 보유 개수", ctxB.eval("document.getElementById('cntBomb').textContent") == "1",
      str(ctxB.eval("document.getElementById('cntBomb').textContent")))
ctxB.eval("""
  (function(){ var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id:980, level:0, x:200, y:640, vx:0, vy:0, r:G.LEVELS[0].r, scale:1, pop:0, slow:1, dead:false},
      {id:981, level:-1, token:'rock', x:205, y:600, vx:0, vy:0, r:G.SPECIAL.rock.r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctxB.eval("document.getElementById('btnBomb')._l.click(); __pointer('pointerdown', 200, 615); __pointer('pointerup', 200, 615); __frames(4);")
check("철거 폭탄으로 돌덩이까지 제거", int(ctxB.eval("window.__MERGE_GAME__.S.bodies.length")) == 0,
      str(ctxB.eval("window.__MERGE_GAME__.S.bodies.length")))

print("\n=== 24. 지폐·동전 파티클 ===")
ctxP = new_engine(random_value=0.0)
ctxP.eval("""
  (function(){ var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id:990, level:4, x:150, y:620, vx:0, vy:0, r:G.LEVELS[4].r, scale:1, pop:0, slow:1, dead:false},
      {id:991, level:4, x:170, y:620, vx:0, vy:0, r:G.LEVELS[4].r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctxP.eval("__frames(3);")
kinds = json.loads(ctxP.eval("JSON.stringify(window.__MERGE_GAME__.fx.particles.map(function(p){return p.kind;}))"))
check("지폐 파티클 생성", "bill" in kinds, str(kinds[:12]))
check("동전 파티클 생성", "coin" in kinds, str(kinds[:12]))
check("스케일 펀치 발생", float(ctxP.eval("window.__MERGE_GAME__.S.punch")) > 0,
      f"punch={float(ctxP.eval('window.__MERGE_GAME__.S.punch')):.2f}")
check("타임어택 렌더 예외 없음", not errors(ctxP), str(errors(ctxP))[:200])

# ---------------------------------------------------------------
# V3-1 신규 기능 — 첫 판 계측 · A/B · 시간권 재고 · 광고 상한 · 일일 보상 · 표준 랭킹
# ---------------------------------------------------------------
print("\n=== 25. 첫 판 A/B 배정 (60초 / 90초) ===")
ctx90 = new_engine(random_value=0.0, search="?ab=90")
ab90 = json.loads(ctx90.eval("""JSON.stringify({
  group: window.__MERGE_GAME__.ab.group,
  source: window.__MERGE_GAME__.ab.source,
  left: window.__MERGE_GAME__.timeAtk.left,
  text: document.getElementById('timeLeft').textContent,
  tag: document.getElementById('abTag').textContent,
  limit: window.__MERGE_GAME__.runLimitSec()
})"""))
check("?ab=90 → 90초 군(강제 지정)", ab90["group"] == 90 and ab90["source"] == "param", str(ab90))
check("90초 군 카운트다운 90.0초", abs(ab90["left"] - 90) < 0.01 and ab90["text"] == "90.0", f'{ab90["left"]} / {ab90["text"]}')
check("90초 군 HUD 표시", "90" in ab90["tag"], ab90["tag"])
check("90초 군 판 제한시간", ab90["limit"] == 90, str(ab90["limit"]))
ctx90.eval("__drop(0.5); __frames(60);")
left90 = float(ctx90.eval("window.__MERGE_GAME__.timeAtk.left"))
check("90초 군은 드롭 후 90초대에서 줄어든다", 88 < left90 < 90, f"left={left90:.2f}")

ctx60 = new_engine(random_value=0.99, search="?ab=60")
ab60 = json.loads(ctx60.eval("""JSON.stringify({
  group: window.__MERGE_GAME__.ab.group, source: window.__MERGE_GAME__.ab.source,
  left: window.__MERGE_GAME__.timeAtk.left, text: document.getElementById('timeLeft').textContent
})"""))
check("?ab=60 → 60초 군", ab60["group"] == 60 and ab60["source"] == "param" and ab60["text"] == "60.0", str(ab60))

ctxRand = new_engine(random_value=0.1)
ab_rand = json.loads(ctxRand.eval("""JSON.stringify({
  group: window.__MERGE_GAME__.ab.group, source: window.__MERGE_GAME__.ab.source,
  saved: JSON.parse(localStorage.getItem('buildingMergeToss.ab.v1')).group
})"""))
check("첫 방문은 무작위 1회 배정 + 저장",
      ab_rand["source"] == "random" and ab_rand["group"] == 60 and ab_rand["saved"] == 60, str(ab_rand))

persist = json.loads(ctxRand.eval("""(function(){
  localStorage.setItem('buildingMergeToss.ab.v1', JSON.stringify({ group: 90, source: 'random' }));
  var again = new window.__MERGE_GAME__.AbTest({ storage: localStorage, search: '' });
  var forced = new window.__MERGE_GAME__.AbTest({ storage: localStorage, search: '?ab=60' });
  var kept = JSON.parse(localStorage.getItem('buildingMergeToss.ab.v1'));
  return JSON.stringify({ again: again.group, againSource: again.source,
    forced: forced.group, forcedSource: forced.source, storedBefore: forced.savedGroup, stored: kept.group });
})()"""))
check("저장된 배정은 새로고침해도 유지", persist["again"] == 90 and persist["againSource"] == "saved", str(persist))
check("?ab 강제는 세션만 바꾸고 저장 배정은 덮어쓰지 않음",
      persist["forced"] == 60 and persist["forcedSource"] == "param"
      and persist["stored"] == 90 and persist["storedBefore"] == 90,
      str(persist))

print("\n=== 26. 첫 판 계측 이벤트 / 요약 API ===")
ctxTL = new_engine(random_value=0.0)
ctxTL.eval("__drop(0.3); __frames(40); __drop(0.3); __frames(90);")
names = json.loads(ctxTL.eval("JSON.stringify(window.__MERGE_GAME__.analytics.events().map(function(e){return e.e;}))"))
check("ab_assigned 기록", "ab_assigned" in names, str(names))
check("game_start 기록", names.count("game_start") == 1, str(names))
check("first_drop 기록", "first_drop" in names, str(names))
check("first_merge 기록", "first_merge" in names, str(names))
ctxTL.eval("window.__MERGE_GAME__.S.asset = 100000000; awardTimeBonuses(); window.__MERGE_GAME__.updateHUD();")
names2 = json.loads(ctxTL.eval("JSON.stringify(window.__MERGE_GAME__.analytics.events().map(function(e){return e.e;}))"))
check("1억 돌파(milestone_100m) 기록", "milestone_100m" in names2, str(names2))
ctxTL.eval("window.__MERGE_GAME__.timeAtk.left = 0.1; __frames(60);")
check("이어하기 선택 전에는 제출 보류", ctxTL.eval("!board.list().length && analytics.events('game_end').length === 0"))
ctxTL.eval("__frames(30); document.getElementById('btnTimeUpRestart')._l.click(); __drop(.4); __frames(6);")
end_ev = json.loads(ctxTL.eval("JSON.stringify(window.__MERGE_GAME__.analytics.events('game_end'))"))
check("game_end(시간 종료) 1회 기록", len(end_ev) == 1 and end_ev[0]["reason"] == "time", str(end_ev))
names3 = json.loads(ctxTL.eval("JSON.stringify(window.__MERGE_GAME__.analytics.events().map(function(e){return e.e;}))"))
check("두 번째 판 시작 → second_game_start",
      "second_game_start" in names3 and names3.count("game_start") == 2, str(names3))
summ = json.loads(ctxTL.eval("JSON.stringify(window.__MERGE_GAME__.analytics.summary())"))
check("요약: 2판째 시작률 100% · 종료 사유 집계",
      abs(summ["secondGameRate"] - 1.0) < 1e-9 and summ["ends"]["time"] == 1, str(summ))
check("계측 로그 localStorage 저장", "game_start" in ctxTL.eval("localStorage.getItem('buildingMergeToss.telemetry.v1')"))
check("디버그 조회 API(dump) · 예외 없음",
      "ab_assigned" in ctxTL.eval("window.__MERGE_GAME__.analytics.dump()") and not errors(ctxTL),
      str(errors(ctxTL))[:200])

ctxWIN = new_engine(random_value=0.0)
ctxWIN.eval("""
  (function(){ var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [
      {id: 880, level: 8, x: 150, y: 600, vx:0, vy:0, r:G.LEVELS[8].r, scale:1, pop:0, slow:1, dead:false},
      {id: 881, level: 8, x: 190, y: 600, vx:0, vy:0, r:G.LEVELS[8].r, scale:1, pop:0, slow:1, dead:false}
    ];
  })();
""")
ctxWIN.eval("__frames(40);")
win_ev = json.loads(ctxWIN.eval("JSON.stringify(window.__MERGE_GAME__.analytics.events('game_end'))"))
check("승리(100억) → game_end reason=win 1회",
      len(win_ev) == 1 and win_ev[0]["reason"] == "win" and win_ev[0]["won"] is True, str(win_ev))
ctxWIN.eval("closeModal(mdWin); __drop(0.5); __frames(6); window.__MERGE_GAME__.timeAtk.left = 0.1; __frames(60);")
win_ev2 = json.loads(ctxWIN.eval("JSON.stringify(window.__MERGE_GAME__.analytics.events('game_end'))"))
check("승리 후 시간 종료는 game_end 중복 기록 없음", len(win_ev2) == 1, str(win_ev2))

print("\n=== 27. 990원 시간팩 영구 재고 · 재시작 잔량 보존 ===")
ctxST = new_engine(random_value=0.0)
ctxST.eval("__drop(0.5); __frames(10); window.__MERGE_GAME__.S.runItems.time = 0; document.getElementById('btnTime')._l.click(); __frames(2);")
check("시간권 0 → 시간 상점", bool(ctxST.eval("document.getElementById('mdShop').classList.contains('show')")))
check("상점에 무료분/재고 구분 표시", "무료" in ctxST.eval("document.getElementById('shopOwned').textContent"),
      ctxST.eval("document.getElementById('shopOwned').textContent"))
check("시간팩 문구 = 시간권 3개", "시간권 3개" in ctxST.eval("document.getElementById('btnShopPay').textContent"),
      ctxST.eval("document.getElementById('btnShopPay').textContent"))
ctxST.eval("document.getElementById('btnShopPay')._l.click(); __frames(2);")
st = json.loads(ctxST.eval("""JSON.stringify({ purchased: window.__MERGE_GAME__.S.purchased.time,
  items: window.__MERGE_GAME__.S.items.time,
  save: JSON.parse(localStorage.getItem('buildingMergeToss.v3')).purchased.time })"""))
check("990원 결제 → 충전 3개 중 하나 즉시 사용", st["purchased"] == 2, str(st))
check("보유 표시 = 무료 0 + 재고 2", st["items"] == 2, str(st))
check("영구 재고 즉시 저장", st["save"] == 2, str(st))
ctxST.eval("document.getElementById('btnRestart')._l.click(); __frames(4); document.getElementById('btnRestart')._l.click(); __frames(4);")
st2 = json.loads(ctxST.eval("JSON.stringify({ purchased: window.__MERGE_GAME__.S.purchased.time, items: window.__MERGE_GAME__.S.items.time, index: window.__MERGE_GAME__.S.run.index })"))
check("새 판 2회 재시작해도 구매분 2 그대로", st2["purchased"] == 2 and st2["index"] == 3, str(st2))
check("새 판 보유 = 무료 1 + 구매 2", st2["items"] == 3, str(st2))
ctxST.eval("document.getElementById('btnTime')._l.click(); __frames(2);")
st3 = json.loads(ctxST.eval("JSON.stringify({ purchased: window.__MERGE_GAME__.S.purchased.time, items: window.__MERGE_GAME__.S.items.time })"))
check("무료분부터 1개만 차감", st3["items"] == 2 and st3["purchased"] == 2, str(st3))
ctxST.eval("document.getElementById('btnTime')._l.click(); __frames(2);")
st4 = json.loads(ctxST.eval("JSON.stringify({ purchased: window.__MERGE_GAME__.S.purchased.time, items: window.__MERGE_GAME__.S.items.time, left: window.__MERGE_GAME__.timeAtk.left })"))
check("구매분에서 1개만 차감(2→1)", st4["items"] == 1 and st4["purchased"] == 1, str(st4))
check("아이템 사용은 실제로 시간을 늘림", st4["left"] > 60, f'left={st4["left"]:.2f}')

ctxRL = new_engine(random_value=0.0, storage={"buildingMergeToss.v3": json.dumps({"best": 4321, "purchased": {"time": 5}})})
st5 = json.loads(ctxRL.eval("""JSON.stringify({ purchased: window.__MERGE_GAME__.S.purchased.time,
  items: window.__MERGE_GAME__.S.items.time, best: window.__MERGE_GAME__.S.best,
  bestText: document.getElementById('best').textContent })"""))
check("새로고침해도 영구 재고 5개 복원", st5["purchased"] == 5 and st5["items"] == 6, str(st5))
check("기존 최고 기록 유지", st5["best"] == 4321 and st5["bestText"] != "0원", str(st5))

print("\n=== 28. 보상형 광고 한 판 1회 상한 · 이중 탭/미준비 ===")
ctxAD = new_engine(random_value=0.0)
ctxAD.eval("__drop(0.5); __frames(10); window.__MERGE_GAME__.timeAtk.left = 0.12; __frames(60);")
check("시간 종료 모달 표시", bool(ctxAD.eval("document.getElementById('mdTimeUp').classList.contains('show')")))
ctxAD.eval("document.getElementById('btnTimeUpAd')._l.click(); __frames(150);")
a1 = json.loads(ctxAD.eval("JSON.stringify({ ads: window.__MERGE_GAME__.S.run.ads, left: window.__MERGE_GAME__.timeAtk.left, running: window.__MERGE_GAME__.timeAtk.running })"))
check("첫 광고 → 시간이 실제로 회복(+20초)", a1["ads"] == 1 and 18 <= a1["left"] <= 20 and a1["running"], str(a1))
check("광고 버튼 비활성 표시", bool(ctxAD.eval("document.getElementById('btnTimeUpAd').classList.contains('off')")))
check("1회 상한 안내 문구", "1회" in ctxAD.eval("document.getElementById('timeUpAdNote').textContent"),
      ctxAD.eval("document.getElementById('timeUpAdNote').textContent"))
left_before = a1["left"]
ctxAD.eval("document.getElementById('btnTimeUpAd')._l.click(); __frames(30);")
a2 = json.loads(ctxAD.eval("JSON.stringify({ ads: window.__MERGE_GAME__.S.run.ads, left: window.__MERGE_GAME__.timeAtk.left })"))
check("같은 판 두 번째 광고는 차단(보상 없음)", a2["ads"] == 1 and a2["left"] < left_before, str(a2))
ctxAD.eval("window.__MERGE_GAME__.S.runItems.time = 0; window.__MERGE_GAME__.timeAtk.left = 30; document.getElementById('btnTime')._l.click(); __frames(2); document.getElementById('btnShopAd')._l.click(); __frames(150);")
a3 = json.loads(ctxAD.eval("JSON.stringify({ ads: window.__MERGE_GAME__.S.run.ads, time: window.__MERGE_GAME__.S.items.time })"))
check("상점 광고도 같은 상한에 막힘", a3["ads"] == 1 and a3["time"] == 0, str(a3))

ctxDT = new_engine(random_value=0.0)
ctxDT.eval("__drop(0.5); __frames(6); window.__MERGE_GAME__.timeAtk.left = 4.5; __frames(3);")
check("긴급 광고 버튼 노출(1회 전)", bool(ctxDT.eval("document.getElementById('btnQuickAd').classList.contains('show')")))
ctxDT.eval("document.getElementById('btnQuickAd')._l.click(); document.getElementById('btnQuickAd')._l.click(); __frames(150);")
dt = json.loads(ctxDT.eval("JSON.stringify({ ads: window.__MERGE_GAME__.S.run.ads, busy: window.__MERGE_GAME__.adGate.busy })"))
check("광고 이중 탭 → 1회만 지급", dt["ads"] == 1, str(dt))
check("이중 탭 잠금이 풀린다", dt["busy"] is False, str(dt))

ctxNA = new_engine(random_value=0.0)
ctxNA.eval("""(function(){ var G = window.__MERGE_GAME__;
  G.ECONOMY.mock = false;                       // 실 SDK 미연동 상태
  window.__L0 = G.timeAtk.left;
  document.getElementById('btnQuickAd')._l.click();
})()""")
ctxNA.eval("__frames(8);")
na = json.loads(ctxNA.eval("JSON.stringify({ ads: window.__MERGE_GAME__.S.run.ads, busy: window.__MERGE_GAME__.adGate.busy, left0: window.__L0, left: window.__MERGE_GAME__.timeAtk.left })"))
check("광고 미준비 → 보상·횟수 차감 없음", na["ads"] == 0 and na["left"] <= na["left0"], str(na))
check("광고 미준비 → 잠금 해제·안내",
      na["busy"] is False and "불러오지" in ctxNA.eval("document.getElementById('toast').textContent"),
      ctxNA.eval("document.getElementById('toast').textContent"))

print("\n=== 29. 일일 보상 (하루 1회 · 한국시간) ===")
ctxDL = new_engine(random_value=0.0)
check("첫 방문은 보상 가능", bool(ctxDL.eval("window.__MERGE_GAME__.daily.status().canClaim")))
ctxDL.eval("document.getElementById('btnDaily')._l.click(); __frames(2);")
check("일일 보상 모달 열림", bool(ctxDL.eval("document.getElementById('mdDaily').classList.contains('show')")))
check("받기 버튼 활성", "받기" in ctxDL.eval("document.getElementById('btnDailyClaim').textContent"),
      ctxDL.eval("document.getElementById('btnDailyClaim').textContent"))
ctxDL.eval("document.getElementById('btnDailyClaim')._l.click(); __frames(2);")
d1 = json.loads(ctxDL.eval("""JSON.stringify({ last: window.__MERGE_GAME__.daily.export().lastClaim,
  streak: window.__MERGE_GAME__.daily.export().streak, time: window.__MERGE_GAME__.S.purchased.time,
  save: JSON.parse(localStorage.getItem('buildingMergeToss.v3')).daily.lastClaim,
  kst: new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10) })"""))
check("보상 수령 → 영구 재고 시간권 +1", d1["time"] == 1 and d1["streak"] == 1, str(d1))
check("오늘 날짜(KST)로 저장", d1["last"] == d1["kst"] and d1["save"] == d1["kst"], str(d1))
check("수령 후 버튼 잠금 표시", "이미" in ctxDL.eval("document.getElementById('btnDailyClaim').textContent"),
      ctxDL.eval("document.getElementById('btnDailyClaim').textContent"))
ctxDL.eval("document.getElementById('btnDailyClaim')._l.click(); __frames(2);")
d2 = json.loads(ctxDL.eval("JSON.stringify({ time: window.__MERGE_GAME__.S.purchased.time })"))
check("같은 날 두 번째 수령 거부", d2["time"] == 1, str(d2))
ctxDL.eval("window.__MERGE_GAME__.claimDaily(Date.now() + 86400000);")
d3 = json.loads(ctxDL.eval("JSON.stringify({ time: window.__MERGE_GAME__.S.purchased.time, streak: window.__MERGE_GAME__.daily.export().streak })"))
check("다음 날 수령 → 연속 2일", d3["time"] == 2 and d3["streak"] == 2, str(d3))

print("\n=== 30. 표준 랭킹 자격 판별 · 목업 리더보드 ===")
ctxSR = new_engine(random_value=0.0)
check("새 판은 표준 자격", bool(ctxSR.eval("window.__MERGE_GAME__.isStandardRun()")))
check("HUD 표준 표시", "도전" in ctxSR.eval("document.getElementById('stdFlag').textContent"),
      ctxSR.eval("document.getElementById('stdFlag').textContent"))
ctxSR.eval("__drop(0.5); __frames(6); window.__MERGE_GAME__.timeAtk.left = 12; document.getElementById('btnTime')._l.click(); __frames(2);")
check("무료 시간권 사용은 자격 유지",
      bool(ctxSR.eval("window.__MERGE_GAME__.isStandardRun()"))
      and ctxSR.eval("window.__MERGE_GAME__.standardReason()") == "",
      ctxSR.eval("window.__MERGE_GAME__.standardReason()"))
ctxSR.eval("window.__MERGE_GAME__.addPurchasedItem('time', 2); window.__MERGE_GAME__.timeAtk.left = 12; document.getElementById('btnTime')._l.click(); __frames(2);")
check("영구 재고 시간권 사용 → 자격 박탈",
      not bool(ctxSR.eval("window.__MERGE_GAME__.isStandardRun()"))
      and "시간권" in ctxSR.eval("window.__MERGE_GAME__.standardReason()"),
      ctxSR.eval("window.__MERGE_GAME__.standardReason()"))
check("HUD 제외 표시", "제외" in ctxSR.eval("document.getElementById('stdFlag').textContent"),
      ctxSR.eval("document.getElementById('stdFlag').textContent"))
ctxSR.eval("window.__MERGE_GAME__.timeAtk.left = 0.1; __frames(60);")
lb0 = json.loads(ctxSR.eval("JSON.stringify(window.__MERGE_GAME__.board.list())"))
check("비표준 판은 로컬 랭킹에 미기록", len(lb0) == 0, str(lb0))
check("결과 모달에 제외 사유 표시", "제외" in ctxSR.eval("document.getElementById('timeStd').textContent"),
      ctxSR.eval("document.getElementById('timeStd').textContent"))
ctxSR.eval("__frames(30); document.getElementById('btnTimeUpRestart')._l.click(); __frames(6);")
check("새 판은 다시 표준 자격", bool(ctxSR.eval("window.__MERGE_GAME__.isStandardRun()")))
ctxSR.eval("__drop(0.4); __frames(40); window.__MERGE_GAME__.timeAtk.left = 0.1; __frames(60);")
ctxSR.eval("startOver()")
lb1 = json.loads(ctxSR.eval("JSON.stringify(window.__MERGE_GAME__.board.list())"))
check("표준 판은 로컬 랭킹에 기록", len(lb1) == 1 and lb1[0]["asset"] > 0, str(lb1))
check("랭킹 기록에 A/B 군·계급 포함", lb1[0]["ab"] == 60 and lb1[0]["rank"] != "", str(lb1))
check("결과 모달 '제출 가능' 표시", ctxSR.eval("document.getElementById('timeStd').textContent") == "제출 가능",
      ctxSR.eval("document.getElementById('timeStd').textContent"))
ctxSR.eval("document.getElementById('btnRank')._l.click(); __frames(2);")
check("랭킹 모달 열림", bool(ctxSR.eval("document.getElementById('mdRank').classList.contains('show')")))
check("랭킹 안내에 현재 판 상태", "대상" in ctxSR.eval("document.getElementById('rankMine').textContent"),
      ctxSR.eval("document.getElementById('rankMine').textContent"))

# A fresh engine reads the same saved data, as when the browser reloads the game.
ctx_lb60 = new_engine(search="?ab=60")
ctx_lb60.eval("""
  board.submit({runId:"old60", asset:400, ab:60, at:1});
  const other = new LocalLeaderboard({storage:localStorage, group:90});
  other.submit({runId:"old90", asset:900, ab:90, at:2});
""")
lb_storage = json.loads(ctx_lb60.eval("JSON.stringify(localStorage.store)"))
lb60_key = ctx_lb60.eval("board.key")
lb90_key = ctx_lb60.eval("other.key")
ctx_reload60 = new_engine(search="?ab=60", storage=lb_storage)
ctx_reload90 = new_engine(search="?ab=90", storage=lb_storage)
check("새 게임 인스턴스에서 60초·90초 기존 순위 복원",
      ctx_reload60.eval("board.list().length===1 && board.best()?.runId==='old60' && board.best()?.asset===400")
      and ctx_reload90.eval("board.list().length===1 && board.best()?.runId==='old90' && board.best()?.asset===900"))

# A mixed saved list must still be filtered by the current cohort, not just by storage key.
lb_mixed = dict(lb_storage)
lb_mixed[lb60_key] = json.dumps({"entries": json.loads(lb_storage[lb60_key])["entries"]
                                         + json.loads(lb_storage[lb90_key])["entries"]})
ctx_mixed60 = new_engine(search="?ab=60", storage=lb_mixed)
check("복원 시 저장 목록에서 다른 시간군 제외",
      ctx_mixed60.eval("board.list().length===1 && board.best()?.ab===60"))

ctx_reload60.eval('board.submit({runId:"new60", asset:200, ab:60, at:3})')
lb_storage_after = json.loads(ctx_reload60.eval("JSON.stringify(localStorage.store)"))
check("새 기록 저장이 기존 순위와 다른 시간군 저장값을 보존",
      lb_storage_after[lb90_key] == lb_storage[lb90_key]
      and [(row["runId"], row["asset"], row["ab"]) for row in json.loads(lb_storage_after[lb60_key])["entries"]]
          == [("old60", 400, 60), ("new60", 200, 60)])
ctx_reload_again = new_engine(search="?ab=60", storage=lb_storage_after)
check("새 기록 등록 후 다시 로드해도 두 행 유지",
      ctx_reload_again.eval("board.list().map(e=>e.runId).join(',')==='old60,new60'"))

ctxADQ = new_engine(random_value=0.0)
ctxADQ.eval("__drop(0.5); __frames(6); window.__MERGE_GAME__.timeAtk.left = 4.5; __frames(3); document.getElementById('btnQuickAd')._l.click(); __frames(150);")
check("광고 사용 → 표준 자격 박탈",
      not bool(ctxADQ.eval("window.__MERGE_GAME__.isStandardRun()"))
      and "광고" in ctxADQ.eval("window.__MERGE_GAME__.standardReason()"),
      ctxADQ.eval("window.__MERGE_GAME__.standardReason()"))

print("\n=== 31. 위험선 종료 → 긴급 구제 시 보드 공간 회복 ===")
ctxRC = new_engine(random_value=0.0)
ctxRC.eval("""
  (function(){
    var G = window.__MERGE_GAME__; var S = G.S;
    S.bodies = [];
    var lv = 0;
    for (var y = 668; y > 90; y -= 33){
      S.bodies.push({id: 700+y, level: (lv++ % 2), x: 195 + ((lv%3)-1)*3, y: y, vx:0, vy:0,
                     r: G.LEVELS[lv % 2].r, scale:1, pop:0, slow:1, dead:false});
    }
  })();
""")
ctxRC.eval("__frames(180);")
rc0 = state(ctxRC)
check("위험선 종료 발생", rc0["gameOver"], f'overTimer={rc0["overTimer"]:.2f}')
ctxRC.eval("document.getElementById('btnRescue')._l.click(); __frames(30);")
rc1 = state(ctxRC)
check("구제 후 보드 공간 회복(블록 감소)", (not rc1["gameOver"]) and rc1["n"] < rc0["n"],
      f'{rc0["n"]}→{rc1["n"]}')
check("구제 사용 → 표준 자격 박탈",
      not bool(ctxRC.eval("window.__MERGE_GAME__.isStandardRun()"))
      and "구제" in ctxRC.eval("window.__MERGE_GAME__.standardReason()"),
      ctxRC.eval("window.__MERGE_GAME__.standardReason()"))

# ---------------------------------------------------------------
print("\n" + "=" * 60)
for kind in ("bomb", "swap", "undo"):
    tc = new_engine()
    tc.eval(f"__drop(.5); S.runItems.{kind}=0; addPurchasedItem('{kind}',1); spendItem('{kind}'); endByTime(); startOver();")
    check(kind+" 보관함 사용은 랭킹 미제출", tc.eval("board.list().length===0"))
check("광고 이어하기 기록 보류", ctxAD.eval("board.list().length===0"))
check("두 시간군은 별도 순위", ctxSR.eval("""(() => {
    const b90=new LocalLeaderboard({group:90,storage:localStorage});
    return !b90.list().length && !b90.submit({asset:99,ab:60}).ok && b90.submit({asset:99,ab:90}).ok && board.list().length===1;
})()"""))

tc=new_engine()
tc.eval("__drop(.5); __frames(3); fever.left=4; openModal(mdShop); var before=JSON.stringify([S.bodies,fever.left,S.dropCool,timeAtk.left]); __frames(90); __debug.win_keydown({key:'Enter', preventDefault(){}})")
check("상점에서 물리·피버·쿨다운·입력 정지",tc.eval("S.drops===1 && before===JSON.stringify([S.bodies,fever.left,S.dropCool,timeAtk.left])"))
tc.eval("closeModal(mdShop); S.asset=1e8; updateHUD()")
check("화면 갱신만으로 보너스 없음",tc.eval("!timeAtk.crossed[0]"))
tc.eval("endByTime(); extendTime(15); __frames(30)")
check("연장 후 종료 모달 재등장 없음",tc.eval("!modalOpen()"))
check("승리 후 추가 드롭 차단",ctxWIN.eval("S.won && S.drops===0"))

tc=new_engine()
tc.eval("__drop(.4); __frames(3); watchRewardedAd('time',()=>extendTime(20)); startOver(); __frames(150)")
check("재시작 후 모의 광고 보상 없음",tc.eval("S.run.ads===0 && !adGate.busy && timeAtk.left===ab.sec"))
tc.eval("requestRewardedAd=()=>{throw Error('cancelled')}; watchRewardedAd('time',()=>extendTime(20))")
check("광고 예외 후 잠금 해제",tc.eval("!adGate.busy && !pendingReward && !S.run.ads"))
tc.eval("var resolvePay, payCalls=0; requestPurchase=()=>({then(f){payCalls++;resolvePay=f;return {catch(){}}}});openShop('bomb');var pay=__el('btnShopPay')._l.click;pay();pay();openShop('swap');resolvePay({ok:true});resolvePay({ok:true});")
check("중복·교차 지급 차단",tc.eval("payCalls===1 && S.purchased.bomb===3 && !S.purchased.swap && !pendingReward"))
tc.eval("timeAtk.left=.1;endGame();extendTime(20)")
check("위험선은 시간 연장 불가",tc.eval("world.gameOver && timeAtk.left===.1"))
tc.eval("rescue()")
check("구제 후 최소 시간",tc.eval("!world.gameOver && timeAtk.left>=ECONOMY.rescue.minSec"))

tc = new_engine()
tc.eval("""
  function touch(t,id,x,button=0) { canvas._l[t]({pointerId:id,button,clientX:x,clientY:120,preventDefault(){}}) }
  touch("pointerdown",1,100);touch("pointerdown",2,200);touch("pointerup",2,90);
""")
check("첫 손가락 유지",tc.eval("S.pointer===1 && S.drops===0"))
tc.eval("touch('pointerup',1,280); __drop(.55); __drop(.45)")
check("마지막 릴리스 좌표 적용",tc.eval("S.bodies[0].x===280 && S.drops===1"))
tc.eval("__frames(22)")
check("연타 한 수만 예약",tc.eval("S.drops===2 && S.bufferedAim===null"))
tc.eval("touch('pointerdown',1,12);touch('pointerup',1,-3);touch('pointerdown',2,20,2);touch('pointerup',2,20);__frames(30)")
check("밖으로 드래그·우클릭은 취소",tc.eval("S.drops===2"))
tc.eval("canvas.getBoundingClientRect=()=>({left:5,top:0,width:195,height:350});touch('pointerdown',1,10);touch('pointerup',1,95)")
check("표시 배율 보정",tc.eval("S.bodies[S.bodies.length-1].x===180"))

tc=new_engine(storage={"buildingMergeToss.v3":"invalid","buildingMergeToss.v2":'{"best":23123}'})
check("구버전은 손상된 저장과 별도 복구",tc.eval("S.best===23123"))
check("드롭 전 시작 미집계",tc.eval("!analytics.countOf('game_start')"))
tc.eval("var attempts=0;requestPurchase=()=>{attempts++};S.purchased.time=98;openShop('time');__el('btnShopPay')._l.click()")
check("보관함 초과 시 결제 호출 없음",tc.eval("!attempts && S.purchased.time===98"))
tc.eval("closeModal(mdShop);var oldNext=S.next;doSwap()")
check("교체하면 다른 블록",tc.eval("oldNext!==S.next"))
tc.eval("ECONOMY.adPerRun=2;ECONOMY.timeAd.sec=12;S.run.ads=2;refreshAdUI()")
check("광고 안내와 설정 일치",tc.eval("__el('btnTimeUpAd').textContent.includes('12초') && __el('timeUpAdNote').textContent.includes('2회')"))
tc.eval("location.href+='?ab=90'; __drop(.4);var queueBefore=S.snapshot.queue.join();doUndo()")
check("되돌리기 큐 복원·공유 링크 분리",tc.eval("queueBefore===S.queue.join() && !shareText().includes('ab=')"))

tc = new_engine()
tc.eval("renderTime();renderFever()")
check("DPR 상한과 정적 HUD",tc.eval("DPR<=2 && hudNode('goal')===document.getElementById('goal')"))
tc.eval("__drop(.5);__frames(3);var simTime=S.playClock; openModal(mdRank);__frames(100)")
check("일시정지에서 콤보 시계도 정지", tc.eval("simTime>0 && S.playClock===simTime"))

tc = new_engine()
tc.eval("__drop(.4);__frames(5);fever.left=2;S.asset=3e8;updateHUD();__frames(4)")
check("피버 표시만 카운트업",tc.eval("assetRoll!==null && S.asset===3e8 && elAsset.textContent!==fmtWon(S.asset)"))
tc.eval("__frames(20)")
check("피버 금액 240ms 후 확정",tc.eval("assetRoll===null && elAsset.textContent===fmtWon(S.asset)"))

tc = new_engine()
tc.eval("""
 var sent=0; const local=new Telemetry({context:{ab:60},sessionId:"fixture",limit:20,sendBeacon(){sent++},endpoint:"/qa"});
 local.record("ab_assigned",{group:60}); local.record("game_start"); local.record("first_drop");
 local.setContext({ab:90});local.record("ab_assigned",{group:90});local.record("game_start");local.record("first_drop");local.record("first_merge");
 for(let i=0;i<35;i++) local.record("mission");
 local.record("game_end",{reason:"win",e:"other",s:"not-a-session",ab:60});local.flush();
 var by=local.summary().byGroup;
""")
check("60초/90초 분리 집계",tc.eval("by[60].starts===1 && !by[60].merges && by[90].merges===1 && by[90].wins===1"))
check("20건 제한 이후 배정 분모 보존",tc.eval("local.events().length===20 && by[60].assigned===1 && by[90].assigned===1"))
check("동의 없는 전송 차단·메타값 보호",tc.eval("!sent && local.events('game_end')[0].s==='fixture'"))
tc.eval("var tx=new Telemetry({context:{ab:60},endpoint:'/qa',consent:true,sendBeacon(){return ++sent>1}});tx.record('first_drop');tx.flush()")
check("모의 큐 실패 시 보관",tc.eval("sent===1 && tx.queue.length===1"))
tc.eval("tx.flush()")
check("모의 큐 수락 후 비움",tc.eval("sent===2 && tx.queue.length===0"))
tc.eval("AB_TEST.enabled=false")
check("실험 중지 시 기본군",tc.eval("new AbTest({search:'?ab=90'}).group===AB_TEST.default"))

tc=new_engine()
tc.eval("""var monday=Date.parse("2026-12-20T15:00:00Z");var log=new DailyReward({reward:ECONOMY.daily});log.claim(monday-2*MS_DAY);log.claim(monday-MS_DAY);var third=log.claim(monday);""")
check("KST 사흘 연속은 보너스", tc.eval("third.reward.time===2 && !log.claim(monday-1).ok"))
check("하루 건너 뛰면 재시작",tc.eval("log.claim(monday+2*MS_DAY).streak===1"))
tc.eval("for(let i=0;i<10;i++)log.complete(monday-1);var reloaded=new DailyReward({reward:ECONOMY.daily});reloaded.hydrate(log.export())")
check("주간 달성·재기동·중복 방지",tc.eval("reloaded.claimWeek(monday-1)===2 && reloaded.claimWeek(monday-1)===0"))
check("월요일 자정 초기화·누적 유지",tc.eval("reloaded.complete(monday)===1 && reloaded.missions===11 && !reloaded.weekPaid"))
tc.eval("S.purchased.time=99;var noRoom=claimDaily()")
check("보관함이 차면 출석권 보류",tc.eval("!noRoom && daily.claims===0"))

tc = new_engine()
tc.eval("__drop(.5);__frames(6);var savedTime=timeAtk.left, firstRun=S.run;handleBack();__frames(20)")
check("뒤로가기에서 확인·시간 정지", tc.eval("mdExit.classList.contains('show') && savedTime===timeAtk.left"))
tc.eval("handleBack()")
check("뒤로가기 취소·원래 판", tc.eval("!modalOpen() && S.run===firstRun && !toss.confirmExit()"))
tc.eval("__el('btnTheme')._l.click(); __el('btnExitAsk')._l.click(); __el('btnExitConfirm')._l.click()")
check("미리보기 종료 → 새 판", tc.eval("S.run!==firstRun && !modalOpen() && !S.run.firstDrop && !toss.confirmExit()"))
tc.eval("ECONOMY.mock=false;__drop(.5);__frames(4);timeAtk.left=.1;__frames(55);var calls=0, failureCode=1003; requestRewardedAd=()=>{calls++;return {ok:false,code:failureCode}}")
for n, code in enumerate(["1003", "'NO_AD'", "1005"],1):
    tc.eval("failureCode="+code+"; __el('btnTimeUpAd')._l.click(); __frames(10)")
    check("광고 "+code+" · 실패·보상·차감·자동 재호출 없음", tc.eval("calls==="+str(n)+" && !pendingReward && !adGate.busy && isStandardRun() && S.run.ads===0 && S.timeUp && mdTimeUp.classList.contains('show')"))
    check("광고 "+code+" · 네 진입점 상태", tc.eval("['btnTimeUpAd','btnQuickAd','btnShopAd','btnRevive'].every(id=>__el(id).hidden==="+("true" if n==3 else "false")+")"))
tc.eval("__el('btnTimeUpRestart')._l.click(); __frames(4)")
check("1005 후 재시작 동작·같은 세션 제한 유지", tc.eval("!S.timeUp && !modalOpen() && !canWatchAd() && adRemaining()===1"))

passed = sum(1 for _, ok, _ in results if ok)
total = len(results)
print(f"결과: {passed}/{total} 통과")
if passed != total:
    print("\n실패 항목:")
    for name, ok, d in results:
        if not ok:
            print(" -", name, d)
    sys.exit(1)
print("모든 테스트 통과 ✅")
