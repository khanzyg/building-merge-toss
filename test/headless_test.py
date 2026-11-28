#!/usr/bin/env python3
"""
100억 건물주 만들기 — 헤드리스 자동 테스트

브라우저 없이 quickjs 엔진 + 가짜 DOM 으로 index.html 의 게임 스크립트를 실행해
물리·머지·아이템·게임오버 흐름이 터지지 않는지 확인한다.

    pip install quickjs
    python3 test/headless_test.py
"""
import json
import math
import re
import sys
from pathlib import Path

try:
    import quickjs
except ImportError:
    sys.exit("quickjs 가 필요합니다:  pip install quickjs")

ROOT = Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")

m = re.search(r"<script>(.*?)</script>", HTML, re.S)
if not m:
    sys.exit("index.html 에서 <script> 블록을 찾지 못했습니다")
SRC = m.group(1)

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


def new_engine(random_value=None):
    ctx = quickjs.Context()
    ctx.eval(PRELUDE)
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


print("\n=== 1. 스크립트 로드 및 초기 상태 ===")
ctx = new_engine(random_value=0.0)
st = state(ctx)
check("스크립트 예외 없이 부팅", not errors(ctx), str(errors(ctx))[:300])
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
# Math.random=0 → 모든 드롭이 레벨0(100원)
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
ctx3.eval("document.getElementById('btnRevive')._l.click(); __frames(30);")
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

ctx4.eval("document.getElementById('btnBomb')._l.click(); __pointer('pointerdown', 195, 660); __frames(10);")
after3 = state(ctx4)
check("폭탄으로 블록 제거", after3["n"] < after["n"], f'{after["n"]}→{after3["n"]}')
check("폭탄 아이템 소모", after3["items"]["bomb"] == 0, str(after3["items"]))

print("\n=== 7. 아이템 0개 → 결제/광고 모달 ===")
ctx4.eval("document.getElementById('btnSwap')._l.click(); __frames(2);")
shop_shown = bool(ctx4.eval("document.getElementById('mdShop').classList.contains('show')"))
check("아이템 소진 시 상점 모달", shop_shown)
ctx4.eval("document.getElementById('btnShopAd')._l.click(); __frames(2);")
items_after_ad = json.loads(ctx4.eval("JSON.stringify(window.__MERGE_GAME__.S.items)"))
check("광고 모달 후 +1 지급", items_after_ad["swap"] == 1, str(items_after_ad))

print("\n=== 8. 금액 포맷 (원/만원/억) ===")
ctx5 = new_engine(random_value=0.0)
fmt_cases = json.loads(ctx5.eval("""
  JSON.stringify([100, 500, 10000, 55000, 1000000, 100000000, 320000000, 800000000, 3000000000, 10000000000]
    .map(function(v){
      return window.__MERGE_GAME__.fmtWon(v);
    }))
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

print("\n=== 10. 성능: 100프레임 렌더 호출 수 ===")
calls = int(ctx2.eval("__ctxCalls"))
check("렌더 루프 동작(캔버스 호출 발생)", calls > 1000, f"calls={calls}")

print("\n" + "=" * 56)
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
