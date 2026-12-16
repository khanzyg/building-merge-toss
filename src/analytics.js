/* ============================================================
   src/analytics.js — V3-1 첫 판 계측 · 60/90 A/B · 일일 보상 · 로컬 랭킹
   ------------------------------------------------------------
   DOM·캔버스·사운드를 모른다(순수 계산). 저장소는 주입받는다.
     · AbTest           : 이용자 단위 60초/90초 1회 고정 배정
                          (?ab=60 / ?ab=90 으로 테스트 강제 지정)
     · Telemetry        : 계측 이벤트 로그(메모리 + localStorage, 최근 N개)
                          ab_assigned · game_start · first_drop · first_merge ·
                          milestone_100m · game_end(time/line/win) · second_game_start
     · DailyReward      : 하루 1회 출석 보상 상태(한국시간 기준 날짜로 판정)
     · LocalLeaderboard : 표준 랭킹 목업 기록(로컬 저장, 상위 N개)

   밸런스·키·한도는 전부 src/config.js 의 AB_TEST / ECONOMY 에서 온다.
   ============================================================ */

import { AB_TEST } from "./config.js?v=14";

export const AB_GROUPS = AB_TEST.groups;
export const AB_DEFAULT = AB_TEST.default;
export const MS_DAY = 86400000;

/** "?ab=60" / "?ab=90" → 60|90, 없으면 null (정규식만 써서 URLSearchParams 없이 동작) */
export function groupFromSearch(search) {
  const s = String(search || "");
  const m = /[?&]ab=(\d+)(?:&|$)/.exec(s);
  return m && AB_GROUPS.includes(Number(m[1])) ? Number(m[1]) : null;
}

/** 한국시간(UTC+9) 기준 'YYYY-MM-DD' — D1/D7 판정을 KST 로 통일한다. */
export function kstDate(ms) {
  const n = Number(ms);
  const t = (isFinite(n) ? n : Date.now()) + 9 * 3600000;
  return new Date(t).toISOString().slice(0, 10);
}

function makeSessionId() {
  const a = Date.now().toString(36);
  const b = Math.floor(Math.random() * 1679616).toString(36);
  return "s" + a + b;
}

/* ------------------------------------------------------------
   A/B 배정 — 한 번 정해지면 그 이용자는 계속 같은 군
   ------------------------------------------------------------ */
export class AbTest {
  constructor(opts) {
    const o = opts || {};
    this.storage = o.storage || null;
    this.search = o.search || "";
    this.rng = typeof o.rng === "function" ? o.rng : Math.random;
    this.key = o.key || AB_TEST.storeKey;
    this.group = AB_DEFAULT;
    this.source = "default";     // 'random' | 'saved' | 'param'
    this.savedGroup = null;      // ?ab= 강제 지정 때 기존 저장값(덮어쓰지 않는다)
    this.assignedAt = null;
    this.resolve();
  }

  read() {
    try {
      if (!this.storage) return null;
      const raw = this.storage.getItem(this.key);
      if (!raw) return null;
      const o = JSON.parse(raw);
      const g = o ? Number(o.group) : NaN;
      if (AB_GROUPS.indexOf(g) < 0) return null;
      return { group: g, at: o.at || null, source: o.source || "saved" };
    } catch (e) { return null; }
  }

  write(group, source) {
    try {
      if (!this.storage) return;
      this.assignedAt = new Date().toISOString();
      this.storage.setItem(this.key, JSON.stringify({ group: group, source: source, at: this.assignedAt }));
    } catch (e) { /* 저장 실패해도 이번 세션은 계속 */ }
  }

  resolve() {
    if (!AB_TEST.enabled) { this.group = AB_DEFAULT; this.source = "disabled"; return this; }
    const saved = this.read();
    this.savedGroup = saved ? saved.group : null;

    /* 1) URL 파라미터 — 테스트 강제 지정. 저장된 배정은 건드리지 않는다. */
    const forced = groupFromSearch(this.search);
    if (forced !== null) {
      this.group = forced;
      this.source = "param";
      this.assignedAt = saved ? saved.at : null;
      return this;
    }
    /* 2) 이미 배정된 이용자 */
    if (saved) {
      this.group = saved.group;
      this.source = "saved";
      this.assignedAt = saved.at;
      return this;
    }
    /* 3) 첫 방문 — 60/90 무작위 1회 배정 후 저장 */
    this.group = AB_GROUPS[Math.min(AB_GROUPS.length - 1, Math.floor(this.rng() * AB_GROUPS.length))];
    this.source = "random";
    this.write(this.group, "random");
    return this;
  }

  /** 이 판의 제한시간(초) */
  get sec() { return this.group; }
}

/* ------------------------------------------------------------
   계측 이벤트 로그
   ------------------------------------------------------------ */
export class Telemetry {
  constructor(opts) {
    const o = opts || {};
    this.storage = o.storage || null;
    this.key = o.key || AB_TEST.logKey;
    this.limit = Math.max(20, Number(o.limit) || AB_TEST.logLimit);
    this.now = typeof o.now === "function" ? o.now : function () { return Date.now(); };
    this.session = o.sessionId || makeSessionId();
    this.context = o.context || {};
    this.log = [];
    this.funnel = {};
    this.queue = [];
    this.beacon = o.consent === true && typeof o.sendBeacon === "function" ? o.sendBeacon : null;
    this.endpoint = this.beacon && /^\/[a-z0-9_/-]+$/i.test(o.endpoint || "") && !o.endpoint.startsWith("//") ? o.endpoint : null;
    this.timer = null;
    this.restore();
  }

  restore() {
    try {
      if (!this.storage) return;
      const raw = this.storage.getItem(this.key);
      if (!raw) return;
      const o = JSON.parse(raw);
      if (o && Array.isArray(o.events)) this.log = o.events.slice(-this.limit);
      if (o?.funnel && typeof o.funnel === "object") this.funnel = o.funnel;
      if (this.endpoint && Array.isArray(o?.pending)) this.queue = o.pending.slice(-this.limit);
    } catch (e) { this.log = []; }
  }

  persist() {
    try {
      if (!this.storage) return;
      this.storage.setItem(this.key, JSON.stringify({ session: this.session, events: this.log.slice(-this.limit), funnel: this.funnel, pending: this.queue }));
    } catch (e) { /* 용량 초과 등은 무시 — 메모리 버퍼로는 남는다 */ }
  }

  setContext(patch) {
    const p = patch || {};
    for (const k in p) if (Object.prototype.hasOwnProperty.call(p, k)) this.context[k] = p[k];
    return this.context;
  }

  record(name, data) {
    const e = { ...data, ...this.context, e:name, t:this.now(), s:this.session };
    this.log.push(e);
    if (this.log.length > this.limit) this.log.shift();
    // Stable counters are separate from the bounded debug log, no user identifiers.
    if (AB_GROUPS.includes(e.ab)) {
      const g = this.funnel[e.ab] ||= {assigned:0,starts:0,drops:0,merges:0,milestones:0,second:0,ends:0,wins:0};
      const key = {ab_assigned:"assigned",game_start:"starts",first_drop:"drops",first_merge:"merges",
        milestone_100m:"milestones",second_game_start:"second",game_end:"ends"}[name];
      if (key) g[key]++;
      if (name === "game_end" && e.reason === "win") g.wins++;
    }
    if (this.endpoint) {
      this.queue.push(e);
      if (this.queue.length > this.limit) this.queue.shift();
    }
    if (this.timer === null) this.timer = setTimeout(() => {
      this.timer = null;
      if (this.queue.length >= 20) this.flush();
      else this.persist();
    }, 350);
    return e;
  }

  flush() {
    // Local by default. Only an explicitly consented same-origin adapter may transmit.
    if (this.endpoint && this.queue.length) {
      const batch = this.queue.slice(0, 40);
      try {
        if (this.beacon(this.endpoint, JSON.stringify(batch))) this.queue.splice(0,batch.length);
      } catch (e) { /* keep for the next lifecycle flush */ }
    }
    this.persist();
  }

  events(name) {
    if (!name) return this.log.slice();
    return this.log.filter(function (e) { return e.e === name; });
  }

  countOf(name) { return this.events(name).length; }

  /** 퍼널 요약 — 발표/판정에 쓰는 숫자 */
  summary() {
    const ev = this.log || [];
    const groups = {};
    const started = {};
    const second = {};
    const ends = { time: 0, line: 0, win: 0 };
    const counts = {};
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      counts[e.e] = (counts[e.e] || 0) + 1;
      if (e.e === "ab_assigned") groups[e.group] = (groups[e.group] || 0) + 1;
      if (e.e === "game_start") started[e.s] = true;
      if (e.e === "second_game_start") second[e.s] = true;
      if (e.e === "game_end" && ends[e.reason] !== undefined) ends[e.reason] += 1;
    }
    const s1 = Object.keys(started).length;
    const s2 = Object.keys(second).length;
    return {
      events: ev.length,
      sessions: s1,
      groups: Object.fromEntries(Object.entries(this.funnel).map(([k,v]) => [k,v.assigned])),
      byGroup: JSON.parse(JSON.stringify(this.funnel)),
      gameStarts: counts.game_start || 0,
      firstDrops: counts.first_drop || 0,
      firstMerges: counts.first_merge || 0,
      milestones: counts.milestone_100m || 0,
      ends: ends,
      secondGameStarts: counts.second_game_start || 0,
      secondGameRate: s1 > 0 ? s2 / s1 : 0,
    };
  }

  dump() { return JSON.stringify({ session: this.session, events: this.log }); }

  clear() {
    this.log = [];
    this.queue = [];
    this.funnel = {};
    this.persist();
  }
}

/* ------------------------------------------------------------
   일일 보상 — 하루 1회(KST 날짜 기준). 연속 출석 일수만 센다.
   ------------------------------------------------------------ */
export class DailyReward {
  constructor(opts) {
    const o = opts || {};
    this.now = typeof o.now === "function" ? o.now : function () { return Date.now(); };
    this.reward = o.reward || { time: 1 };
    this.missions = 0;
    this.week = "";
    this.weekly = 0;
    this.weekPaid = false;
    this.lastClaim = null;   // 'YYYY-MM-DD'
    this.streak = 0;
    this.claims = 0;
  }

  hydrate(o) {
    if (!o || typeof o !== "object") return this;
    if (typeof o.lastClaim === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.lastClaim)) this.lastClaim = o.lastClaim;
    this.week = typeof o.week === "string" ? o.week : "";
    this.weekPaid = o.weekPaid === true;
    this.missions = Number.isSafeInteger(o.missions) && o.missions >= 0 ? o.missions : 0;
    this.weekly = Number.isSafeInteger(o.weekly) && o.weekly >= 0 ? o.weekly : 0;
    const s = Number(o.streak);
    if (isFinite(s) && s > 0) this.streak = Math.floor(s);
    const c = Number(o.claims);
    if (isFinite(c) && c > 0) this.claims = Math.floor(c);
    return this;
  }

  export() {
    const { lastClaim, streak, claims, week, weekPaid, missions, weekly } = this;
    return { lastClaim, streak, claims, week, weekPaid, missions, weekly };
  }
  rollWeek(ms) {
    const midnight = Date.parse(this.today(ms) + "T00:00:00Z");
    const day = (new Date(midnight).getUTCDay() + 6) % 7;
    const monday = new Date(midnight - day * MS_DAY).toISOString().slice(0, 10);
    if (!this.week || monday > this.week) {
      this.week = monday; this.weekPaid = false; this.weekly = 0;
    }
  }
  complete(ms) {
    this.rollWeek(ms);
    this.weekly++; this.missions++;
    return this.weekly;
  }
  claimWeek(ms) {
    this.rollWeek(ms);
    if (this.weekPaid || this.weekly < this.reward.weeklyGoal) return 0;
    this.weekPaid = true;
    return this.reward.weeklyExtra;
  }
  nextTime(ms) {
    const at = typeof ms === "number" ? ms : this.now();
    const next = this.lastClaim === kstDate(at - MS_DAY) ? this.streak + 1 : 1;
    return this.reward.time + (next % this.reward.every === 0 ? this.reward.extra : 0);
  }

  today(ms) { return kstDate(typeof ms === "number" ? ms : this.now()); }

  status(ms) {
    const t = this.today(ms);
    this.rollWeek(ms);
    return {
      today: t,
      canClaim: !this.lastClaim || this.lastClaim < t,
      weekly:this.weekly, missions:this.missions, weekPaid:this.weekPaid,
      lastClaim: this.lastClaim,
      streak: this.streak,
      claims: this.claims,
      reward: this.reward,
    };
  }

  claim(ms) {
    const base = typeof ms === "number" ? ms : this.now();
    const t = kstDate(base);
    if (this.lastClaim && this.lastClaim >= t) return { ok: false, reason: "already", today: t, streak: this.streak };
    const time = this.nextTime(base);
    const yesterday = kstDate(base - MS_DAY);
    this.streak = this.lastClaim === yesterday ? this.streak + 1 : 1;
    this.lastClaim = t;
    this.claims += 1;
    return { ok: true, today: t, streak: this.streak, reward: { time } };
  }
}

/* ------------------------------------------------------------
   표준 랭킹(목업) — 같은 판은 runId 로 한 번만, 자산이 더 크면 갱신
   ------------------------------------------------------------ */
export class LocalLeaderboard {
  constructor(opts) {
    const o = opts || {};
    this.storage = o.storage || null;
    this.group = o.group ?? AB_TEST.default;
    this.key = (o.key || AB_TEST.boardKey) + "." + this.group;
    this.limit = Math.max(3, Number(o.limit) || AB_TEST.boardLimit);
    this.now = typeof o.now === "function" ? o.now : function () { return Date.now(); };
    this.entries = [];
    this.restore();
  }

  restore() {
    try {
      if (!this.storage) return;
      const raw = this.storage.getItem(this.key);
      if (!raw) return;
      const o = JSON.parse(raw);
      const list = o && Array.isArray(o.entries) ? o.entries : [];
      this.entries = list
        .filter(function (e) { return e && e.ab === this.group && isFinite(Number(e.asset)); })
        .map(function (e) {
          return {
            runId: String(e.runId || ""), asset: Number(e.asset), rank: String(e.rank || ""),
            ab: e.ab === null || e.ab === undefined ? null : Number(e.ab),
            at: Number(e.at) || 0, reason: String(e.reason || ""),
          };
        })
        .sort(function (a, b) { return b.asset - a.asset || a.at - b.at; })
        .slice(0, this.limit);
    } catch (e) { this.entries = []; }
  }

  persist() {
    try {
      if (!this.storage) return;
      this.storage.setItem(this.key, JSON.stringify({ entries: this.entries, updatedAt: new Date().toISOString() }));
    } catch (e) {}
  }

  list() { return this.entries.slice(); }
  best() { return this.entries.length ? this.entries[0] : null; }

  /** 표준판만 제출한다(호출부가 자격을 판정해 부름). */
  submit(run) {
    const r = run || {};
    if (r.ab !== this.group) return {ok:false, reason:"group"};
    const asset = Math.round(Number(r.asset) || 0);
    if (asset <= 0) return { ok: false, reason: "empty" };
    const runId = String(r.runId || "run");
    const prev = this.entries.filter(function (e) { return e.runId === runId; })[0];
    if (prev && prev.asset >= asset) return { ok: false, reason: "duplicate" };
    this.entries = this.entries.filter(function (e) { return e.runId !== runId; });
    this.entries.push({
      runId: runId, asset: asset, rank: String(r.rank || ""),
      ab: r.ab === null || r.ab === undefined ? null : Number(r.ab),
      at: Number(r.at) || this.now(), reason: String(r.reason || ""),
    });
    this.entries.sort(function (a, b) { return b.asset - a.asset || a.at - b.at; });
    if (this.entries.length > this.limit) this.entries = this.entries.slice(0, this.limit);
    this.persist();
    let place = 0;
    for (let i = 0; i < this.entries.length; i++) if (this.entries[i].runId === runId) place = i + 1;
    return { ok: place > 0, place: place || null, entry: this.entries[place - 1] || null };
  }

  clear() {
    this.entries = [];
    this.persist();
  }
}
