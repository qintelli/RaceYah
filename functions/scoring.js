// Race Yah scoring engine (server copy). Keep in step with the copy in public/index.html.
'use strict';

// F: distance multiplier, E: km credit per 100 m climbed (distance races).
// c, d, f: climb, descent and flat-km weights (vertical races).
const SP = {
  run:   { n: 'Run / trail',     F: 1.2,   E: 1, c: 1,   d: 0.25, f: 10 },
  walk:  { n: 'Walk / hike',     F: 1,     E: 1, c: 1,   d: 0.25, f: 10 },
  cycle: { n: 'Road cycling',    F: 1 / 3, E: 1, c: 0.5, d: 0,    f: 2 },
  mtb:   { n: 'Mountain biking', F: 0.5,   E: 1, c: 0.6, d: 0,    f: 3 },
  swim:  { n: 'Swimming',        F: 4,     E: 0, c: 0,   d: 0,    f: 40 },
  row:   { n: 'Paddle / row',    F: 1.5,   E: 0, c: 0,   d: 0,    f: 8 },
  steps: { n: 'Steps',           F: 1,     E: 0, c: 1,   d: 0.25, f: 10 },
};
const DEF = { climb: true, cap: true, capC: 0.5, down: true, flat: true, format: 'journey' };
const STEPS_PER_KM = 1300;
const MANUAL_VERT_CAP = 3000;

const n = (v, lo = 0, hi = Infinity) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : 0);
const kmOf = (w) => (w.sport === 'steps' ? n(w.steps) / STEPS_PER_KM : n(w.km));

// Steps taken inside a run, walk or hike are taken off that day's step total so they never count twice.
// Uses the workout's own step count when the watch sends one, otherwise an estimate per km.
const EST_STEPS_PER_KM = { run: 1000, walk: 1300 };
const workoutSteps = (w) => (w.sport === 'steps' ? 0 : n(w.steps) > 0 ? n(w.steps) : (EST_STEPS_PER_KM[w.sport] || 0) * n(w.km));
// Johannesburg calendar day (UTC+2, no daylight saving).
const dayKey = (d) => new Date(d.getTime() + 2 * 36e5).toISOString().slice(0, 10);
function dayBounds(d) {
  const k = dayKey(d), from = new Date(Date.parse(k + 'T00:00:00Z') - 2 * 36e5);
  return { from, to: new Date(from.getTime() + 864e5 - 1) };
}
// Returns copies with step entries reduced; key(w) groups workouts by person and day.
function dedupeSteps(list, key) {
  const used = {};
  for (const w of list) if (w.sport !== 'steps') used[key(w)] = (used[key(w)] || 0) + workoutSteps(w);
  return list.map((w) => {
    if (w.sport !== 'steps') return w;
    const k = key(w), take = Math.min(n(w.steps), used[k] || 0);
    used[k] = (used[k] || 0) - take;
    return take ? { ...w, steps: n(w.steps) - take, stepsDeducted: Math.round(take) } : w;
  });
}

function cleanRules(r) {
  r = r || {};
  return {
    climb: r.climb !== false, cap: r.cap !== false, capC: n(r.capC ?? 0.5, 0, 2),
    down: r.down !== false, flat: r.flat !== false,
    format: r.format === 'battle' ? 'battle' : 'journey',
    ...(typeof r.end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.end) ? { end: r.end } : {}),
    ...(typeof r.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.start) ? { start: r.start } : {}),
    // The organiser's own target, in the challenge's unit (km, or vertical metres). Without it the route's length applies.
    ...(+r.target >= 1 && +r.target <= 1e6 ? { target: Math.round(+r.target * 10) / 10 } : {}),
    ...(r.sport === 'any' || (SP[r.sport] && r.sport !== 'steps') ? { sport: r.sport } : {}),
  };
}

// Full breakdown of one workout's credit in one challenge.
// A sustained 40% average gradient is beyond any run, ride or hike route; vertical-km races average about 25-33%.
const MAX_CLIMB_PER_KM = 400, MIN_CLIMB_CHECK = 150;
function implausibleClimb(w) {
  if (w.sport === 'steps' || w.sport === 'swim') return false;
  const up = n(w.up), dn = n(w.dn), km = kmOf(w);
  return Math.max(up, dn) > Math.max(MIN_CLIMB_CHECK, km * MAX_CLIMB_PER_KM);
}

function parts(w, c, rules) {
  const s = SP[w.sport];
  if (!s) return { v: 0, no: 1 };
  // The organiser can set the race's sports in its rules; otherwise the challenge's own sport applies.
  const R = { ...DEF, ...(rules || {}) }, cs = (rules && rules.sport) || c.sport || 'any';
  const D = kmOf(w), nat = cs !== 'any';
  // Climb that can't be real (more than 400 m a km, over 150 m) is a watch reporting altitude, not ascent: ignore it.
  const badClimb = implausibleClimb(w), H = badClimb ? 0 : n(w.up), dn = badClimb ? 0 : n(w.dn);
  if (nat && !(cs === w.sport || (cs === 'walk' && w.sport === 'steps'))) return { v: 0, no: 1 };
  if (c.metric === 'vert') {
    const a = H * (nat ? 1 : s.c), b = R.down ? dn * s.d : 0, f = R.flat ? D * s.f : 0;
    let v = a + b + f;
    if (w.manual) v = Math.min(v, MANUAL_VERT_CAP);
    return { v, a, b, f, D, H, dn, nat };
  }
  const F = nat ? 1 : s.F;
  const E = R.climb && w.sport !== 'steps' ? (nat ? Math.min(1, s.E) : s.E) : 0;
  const raw = (E * H) / 100, B = R.cap ? Math.min(raw, R.capC * D) : raw;
  return { v: F * (D + B), F, E, raw, B, D, H, nat };
}
const score = (w, c, rules) => parts(w, c, rules).v;

// Weekly stats for every member between two dates (inclusive), plus a baseline from the 21 days before.
// entries: [{uid, sport, km, steps, up, dn, min, manual, startAt: Date}]
function weekRows({ entries, members, challenge, rules, hc, from, to }) {
  const day = 864e5, baseFrom = new Date(from.getTime() - 21 * day);
  entries = dedupeSteps(entries, (e) => e.uid + '|' + dayKey(e.startAt));
  return members.map((m) => {
    const mine = entries.filter((e) => e.uid === m.uid);
    const W = mine.filter((e) => e.startAt >= from && e.startAt <= to);
    const pre = mine.filter((e) => e.startAt >= baseFrom && e.startAt < from);
    const k = hc && hc.on && hc.f ? hc.f[m.uid] || 1 : 1;
    const raw = W.reduce((x, w) => x + score(w, challenge, rules), 0);
    const base = (pre.reduce((x, w) => x + score(w, challenge, rules), 0) / 21) * 7;
    return {
      uid: m.uid, name: m.name,
      credit: k * raw,
      climb: W.reduce((x, w) => x + (implausibleClimb(w) ? 0 : n(w.up)), 0),
      km: W.reduce((x, w) => x + kmOf(w), 0),
      min: W.reduce((x, w) => x + n(w.min), 0),
      days: new Set(W.map((w) => w.startAt.toISOString().slice(0, 10))).size,
      workouts: W.length,
      longest: Math.max(0, ...W.map((w) => n(w.min))),
      // Every step counts once: step totals are already net of runs and walks, workouts add their own steps.
      steps: Math.round(W.reduce((x, w) => x + (w.sport === 'steps' ? n(w.steps) : workoutSteps(w)), 0)),
      imp: base > 0 ? raw / base - 1 : raw > 0 ? 1 : 0,
    };
  });
}

// Legacy weekly award (badges stack: one rider can hold several).
function award(rows) {
  const pick = (f, t, list) => {
    const r = [...(list || rows)].sort((a, b) => f(b) - f(a) || (t ? t(b) - t(a) : 0))[0];
    if (r && f(r) > 0) return r.uid;
    return null;
  };
  const live = rows.filter((r) => r.workouts > 0), A = {};
  A.yellow = pick((r) => r.credit);
  A.polka = pick((r) => r.climb);
  A.green = pick((r) => r.days, (r) => r.workouts);
  A.white = pick((r) => r.imp + 5, null, live);
  A.red = pick((r) => r.longest);
  const low = [...rows].sort((a, b) => a.credit - b.credit)[0];
  A.lantern = rows.length > 2 && rows.some((r) => r.credit > 0) ? low.uid : null;
  return A;
}

// Handicap suggestion: scale everyone to the group's middle racer, between x0.6 and x1.8.
function suggestHandicaps(baselines) {
  const pos = Object.values(baselines).filter((b) => b > 0).sort((a, b) => a - b);
  const med = pos.length ? pos[Math.floor(pos.length / 2)] : 0, f = {};
  for (const [uid, b] of Object.entries(baselines)) {
    f[uid] = b > 0 && med > 0 ? Math.round(Math.min(1.8, Math.max(0.6, med / b)) * 20) / 20 : 1;
  }
  return f;
}

// Validate a challenge sent by a client (pre-built or AI-built) before it is stored on a race.
function cleanChallenge(c) {
  if (!c || typeof c !== 'object') return null;
  const metric = c.metric === 'vert' ? 'vert' : 'dist', target = +c.target;
  if (!(target > 0 && target <= 1e6)) return null;
  const pts = (Array.isArray(c.pts) ? c.pts : []).slice(0, 300).map((p) => ({
    p: n(p.p), e: n(p.e, -12000, 9000), l: String(p.l || '').slice(0, 24),
    lon: Number.isFinite(+p.lon) ? n(p.lon, -180, 180) : null, lat: Number.isFinite(+p.lat) ? n(p.lat, -90, 90) : null,
  }));
  if (pts.length < 2) return null;
  return {
    id: String(c.id || 'custom').slice(0, 40), name: String(c.name || 'Custom challenge').slice(0, 40),
    tag: String(c.tag || '').slice(0, 280), metric, target,
    sport: SP[c.sport] ? c.sport : 'any', kind: ['ocean', 'open'].includes(c.kind) ? c.kind : 'land', pts,
  };
}

// Monday 00:00 to Sunday 23:59:59 in Johannesburg (UTC+2, no daylight saving), with an ISO week id.
function weekBounds(now) {
  const offset = 2 * 36e5, local = new Date(now.getTime() + offset);
  const dow = (local.getUTCDay() + 6) % 7;
  const monLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - dow);
  const from = new Date(monLocal - offset), to = new Date(monLocal - offset + 7 * 864e5 - 1);
  const thu = new Date(monLocal + 3 * 864e5), jan1 = Date.UTC(thu.getUTCFullYear(), 0, 1);
  const wk = Math.ceil(((thu - jan1) / 864e5 + 1) / 7);
  return { from, to, id: `${thu.getUTCFullYear()}-W${String(wk).padStart(2, '0')}` };
}

// ---------- Live badges: held until someone takes them ----------
// Classifications run over the whole race. A holder keeps a badge until someone strictly beats them.
// Badges stack: one person can hold as many as they lead. (Keys kept from the jersey version so stored data still reads.)
const JORDER = ['yellow', 'polka', 'green', 'white', 'red', 'steps', 'lantern'];
const JVAL = {
  yellow: (r) => r.credit,
  polka: (r) => r.climb,
  green: (r) => r.days * 1000 + r.workouts,
  white: (r) => r.imp,
  red: (r) => r.longest,
  steps: (r) => r.steps,
  lantern: (r) => -r.credit,
};

// Race-to-date stats per member. entries: [{uid, sport, km, steps, up, dn, min, manual, startAt: Date}]
function raceRows({ entries, members, challenge, rules, hc, now }) {
  const day = 864e5, t = now.getTime();
  entries = dedupeSteps(entries, (e) => e.uid + '|' + dayKey(e.startAt));
  return members.map((m) => {
    const W = entries.filter((e) => e.uid === m.uid);
    const k = hc && hc.on && hc.f ? hc.f[m.uid] || 1 : 1;
    const sc = (w) => score(w, challenge, rules);
    const last = W.filter((w) => t - w.startAt.getTime() < 7 * day);
    const pre = W.filter((w) => t - w.startAt.getTime() >= 7 * day && t - w.startAt.getTime() < 28 * day);
    const raw7 = last.reduce((x, w) => x + sc(w), 0), base = (pre.reduce((x, w) => x + sc(w), 0) / 21) * 7;
    return {
      id: m.uid, name: m.name,
      credit: k * W.reduce((x, w) => x + sc(w), 0),
      climb: W.reduce((x, w) => x + (implausibleClimb(w) ? 0 : n(w.up)), 0),
      days: new Set(W.map((w) => dayKey(w.startAt))).size,
      workouts: W.length, workouts7: last.length,
      longest: Math.max(0, ...W.map((w) => n(w.min))),
      // Every step counts once: step totals are already net of runs and walks, workouts add their own steps.
      steps: Math.round(W.reduce((x, w) => x + (w.sport === 'steps' ? n(w.steps) : workoutSteps(w)), 0)),
      imp: base > 0 ? raw7 / base - 1 : raw7 > 0 ? 1 : 0,
    };
  });
}

// prev: {k: {id, since, val}}. Returns the new holders and the hand-overs since prev.
function liveAward(rows, prev, now) {
  prev = prev || {};
  const next = {}, changes = [], by = Object.fromEntries(rows.map((r) => [r.id, r]));
  for (const k of JORDER) {
    if (k === 'lantern' && rows.length < 3) continue;
    const f = JVAL[k];
    const cands = rows.filter((r) => (k === 'white' ? r.workouts7 > 0 : k === 'lantern' ? rows.some((x) => x.credit > 0) : f(r) > 0));
    if (!cands.length) continue;
    const best = cands.reduce((a, b) => (f(b) > f(a) ? b : a));
    const p = prev[k], inc = p && by[p.id] && cands.includes(by[p.id]) ? by[p.id] : null;
    const win = inc && f(inc) >= f(best) ? inc : best;
    next[k] = { id: win.id, since: p && p.id === win.id ? p.since : now, val: f(win) };
    if (!p || p.id !== win.id) changes.push({ k, from: p ? p.id : null, to: win.id, at: now });
  }
  return { next, changes };
}

// Synced step totals are saved as hcs_<person and day>_<time>. The same key means the same day, re-synced.
const stepKey = (id) => (/^(hcs_[0-9a-f]+)_/.exec(id) || [])[1] || null;
// While a day's total is being replaced both copies can exist: keep only the newest. docs: [{id}]
function newestSteps(docs) {
  const top = {};
  for (const d of docs) { const k = stepKey(d.id); if (k && (!top[k] || d.id > top[k])) top[k] = d.id; }
  return docs.filter((d) => { const k = stepKey(d.id); return !k || top[k] === d.id; });
}

const SPORTS = Object.keys(SP);
module.exports = {
  implausibleClimb, SP, DEF, SPORTS, kmOf, parts, score, cleanRules, weekRows, award, suggestHandicaps, cleanChallenge, weekBounds, dedupeSteps, workoutSteps, dayKey, dayBounds, raceRows, liveAward, stepKey, newestSteps, JORDER };
