// Run with: npm test (in functions/) or node --test functions/test/scoring.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../scoring');

const mixed = { metric: 'dist', target: 1, sport: 'any' };
const close = (a, b) => assert.ok(Math.abs(a - b) < 0.006, `${a} != ${b}`);

test('spec worked examples (run multiplier 1.2)', () => {
  close(S.score({ sport: 'walk', km: 8, up: 250 }, mixed), 10.5);
  close(S.score({ sport: 'run', km: 10, up: 200 }, mixed), 14.4);
  close(S.score({ sport: 'cycle', km: 30, up: 400 }, mixed), 11.33);
  close(S.score({ sport: 'mtb', km: 20, up: 600 }, mixed), 13);
  close(S.score({ sport: 'swim', km: 2 }, mixed), 8);
  close(S.score({ sport: 'row', km: 6 }, mixed), 9);
  close(S.score({ sport: 'steps', steps: 13000 }, mixed), 10);
  close(S.score({ sport: 'walk', km: 4, up: 500 }, mixed), 6); // climb bonus capped at 50% of distance
});

test('climb race counts descent and flat at lower rates, and caps manual entries', () => {
  const everest = { metric: 'vert', target: 8849, sport: 'any' };
  close(S.score({ sport: 'run', km: 10, up: 300, dn: 300 }, everest), 300 + 75 + 100);
  close(S.score({ sport: 'run', km: 10, up: 300, dn: 300 }, everest, { down: false, flat: false }), 300);
  close(S.score({ sport: 'walk', km: 30, up: 5000, dn: 0, manual: true }, everest), 3000);
});

test('single-sport races ignore other sports and skip multipliers', () => {
  const comrades = { metric: 'dist', target: 87, sport: 'run' };
  close(S.score({ sport: 'run', km: 10, up: 0 }, comrades), 10);
  close(S.score({ sport: 'cycle', km: 50 }, comrades), 0);
});

test('badges stack: one rider can hold several', () => {
  const rows = [
    { uid: 'a', credit: 100, climb: 900, days: 5, workouts: 6, longest: 200, imp: 0.5 },
    { uid: 'b', credit: 80, climb: 300, days: 3, workouts: 3, longest: 60, imp: 0.1 },
    { uid: 'c', credit: 20, climb: 100, days: 2, workouts: 2, longest: 40, imp: -0.2 },
  ];
  const A = S.award(rows);
  assert.strictEqual(A.yellow, 'a');
  assert.strictEqual(A.polka, 'a');
  assert.strictEqual(A.green, 'a');
  assert.strictEqual(A.lantern, 'c');
});

test('handicap suggestion scales to the middle racer within limits', () => {
  const f = S.suggestHandicaps({ a: 2000, b: 1000, c: 200, d: 0 });
  assert.strictEqual(f.b, 1);
  assert.strictEqual(f.a, 0.6);
  assert.strictEqual(f.c, 1.8);
  assert.strictEqual(f.d, 1);
});

test('challenge validation rejects bad input', () => {
  assert.strictEqual(S.cleanChallenge({ metric: 'dist', target: -5, pts: [] }), null);
  const c = S.cleanChallenge({ name: 'X', metric: 'vert', target: 100, pts: [{ p: 0, e: 0, l: 'A' }, { p: 1, e: 100, l: 'B' }] });
  assert.strictEqual(c.pts.length, 2);
});

test('week runs Monday to Sunday in Johannesburg', () => {
  const { from, to, id } = S.weekBounds(new Date('2026-12-19T15:00:00Z')); // Saturday
  assert.strictEqual(from.toISOString(), '2026-12-13T22:00:00.000Z'); // Mon 14 Dec 00:00 SAST
  assert.strictEqual(to.toISOString(), '2026-12-20T21:59:59.999Z');   // Sun 20 Dec 23:59:59 SAST
  assert.strictEqual(id, '2026-W51');
});

test('steps inside a run or walk are not counted twice', () => {
  const day = () => 'd';
  // 10 km run with no watch step count: about 10,000 steps estimated, taken off a 16,500-step day.
  const net = S.dedupeSteps([{ sport: 'run', km: 10 }, { sport: 'steps', steps: 16500 }], day);
  assert.strictEqual(net[1].steps, 6500);
  assert.strictEqual(net[1].stepsDeducted, 10000);
  // The watch's own count wins over the estimate, and a step total never goes below zero.
  const net2 = S.dedupeSteps([{ sport: 'walk', km: 5, steps: 7200 }, { sport: 'steps', steps: 6000 }], day);
  assert.strictEqual(net2[1].steps, 0);
  // Cycling and swimming have no steps to take off.
  const net3 = S.dedupeSteps([{ sport: 'cycle', km: 40 }, { sport: 'steps', steps: 9000 }], day);
  assert.strictEqual(net3[1].steps, 9000);
  // Credit in a mixed race: 6,500 net steps = 5 km.
  close(S.score(net[1], mixed), 5);
});

test('days split at midnight Johannesburg time', () => {
  assert.strictEqual(S.dayKey(new Date('2026-12-19T21:59:00Z')), '2026-12-19');
  assert.strictEqual(S.dayKey(new Date('2026-12-19T22:01:00Z')), '2026-12-20');
  assert.strictEqual(S.dayBounds(new Date('2026-12-19T10:00:00Z')).from.toISOString(), '2026-12-18T22:00:00.000Z');
});

test('live badges are held until someone strictly beats the holder', () => {
  const row = (id, credit, climb) => ({ id, credit, climb, days: 1, workouts: 1, workouts7: 1, longest: 30, steps: 0, imp: 0 });
  let r = S.liveAward([row('a', 100, 500), row('b', 90, 400), row('c', 10, 50)], {}, 1);
  assert.strictEqual(r.next.yellow.id, 'a');
  assert.strictEqual(r.next.polka.id, 'a'); // badges stack, so the leader holds both
  // b draws level on credit: a keeps yellow (a tie does not take it)
  r = S.liveAward([row('a', 100, 500), row('b', 100, 400), row('c', 10, 50)], r.next, 2);
  assert.strictEqual(r.next.yellow.id, 'a');
  assert.strictEqual(r.next.yellow.since, 1);
  // b goes ahead: b takes yellow now, and the change is recorded
  r = S.liveAward([row('a', 100, 500), row('b', 101, 400), row('c', 10, 50)], r.next, 3);
  assert.strictEqual(r.next.yellow.id, 'b');
  assert.strictEqual(r.next.yellow.since, 3);
  assert.ok(r.changes.some((c) => c.k === 'yellow' && c.from === 'a' && c.to === 'b'));
});

test('Hot Stepper goes to the most steps, counting each step once', () => {
  const day = new Date('2026-12-18T08:00:00Z');
  const members = [{ uid: 'a', name: 'A' }, { uid: 'b', name: 'B' }];
  const entries = [
    // a: 10 km run (about 10,000 steps) plus a 16,500-step day: 16,500 total, not 26,500
    { uid: 'a', sport: 'run', km: 10, up: 0, dn: 0, min: 50, startAt: day },
    { uid: 'a', sport: 'steps', steps: 16500, startAt: day },
    // b: 18,000 steps of walking around
    { uid: 'b', sport: 'steps', steps: 18000, startAt: day },
  ];
  const rows = S.raceRows({ entries, members, challenge: { metric: 'vert', target: 8849, sport: 'any' }, rules: {}, hc: null, now: new Date('2026-12-20T08:00:00Z') });
  assert.strictEqual(rows.find((r) => r.id === 'a').steps, 16500);
  assert.strictEqual(rows.find((r) => r.id === 'b').steps, 18000);
  const r = S.liveAward(rows, {}, 1);
  assert.strictEqual(r.next.steps.id, 'b');
});

test('open races keep their kind and end date', () => {
  const c = S.cleanChallenge({ id: 'stack', name: 'Rack em', metric: 'dist', target: 1000, kind: 'open', pts: [{ p: 0, e: 0, l: 'Start' }, { p: 1000, e: 0, l: 'Goal' }] });
  assert.strictEqual(c.kind, 'open');
  assert.strictEqual(S.cleanRules({ format: 'battle', end: '2027-01-31' }).end, '2027-01-31');
  assert.strictEqual(S.cleanRules({ end: 'soon' }).end, undefined);
});

test('organiser can set the sports in the race rules', () => {
  const c = { metric: 'dist', target: 100, sport: 'any' };
  const ride = { sport: 'cycle', km: 30, up: 0, dn: 0 };
  assert.ok(S.score(ride, c, {}) > 0);
  assert.strictEqual(S.score(ride, c, { sport: 'run' }), 0);
  assert.strictEqual(S.score({ sport: 'run', km: 10, up: 0, dn: 0 }, c, { sport: 'run' }), 10);
  assert.strictEqual(S.cleanRules({ sport: 'run' }).sport, 'run');
  assert.strictEqual(S.cleanRules({ sport: 'steps' }).sport, undefined);
});

test('organiser can change the target in the race rules', () => {
  assert.strictEqual(S.cleanRules({ target: 500 }).target, 500);
  assert.strictEqual(S.cleanRules({ target: '42.25' }).target, 42.3);
  for (const target of [0, -5, 'far', 2e6, undefined]) assert.ok(!('target' in S.cleanRules({ target })));
});

test('altitude reported as climb is ignored', () => {
  const c = { metric: 'dist', target: 100, sport: 'any' };
  const bogus = { sport: 'run', km: 1.5, up: 1887, dn: 1887 };
  assert.ok(S.implausibleClimb(bogus));
  assert.strictEqual(S.score(bogus, c, {}), 1.5 * 1.2); // distance only
  const hill = { sport: 'run', km: 10, up: 600, dn: 600 };
  assert.ok(!S.implausibleClimb(hill));
  assert.ok(S.score(hill, c, {}) > 12);
  const vk = { sport: 'walk', km: 3, up: 1000, dn: 0 }; // a vertical kilometre race
  assert.ok(!S.implausibleClimb(vk));
});

test('A re-synced step day counts once, using the newest total', () => {
  const ids = (l) => S.newestSteps(l.map((id) => ({ id }))).map((d) => d.id);
  assert.deepStrictEqual(ids(['hcs_ab12_mj1a0', 'hc_99', 'hcs_ab12_mj1b0', 'hcs_cd34_mj1a0', 'manual1']), ['hc_99', 'hcs_ab12_mj1b0', 'hcs_cd34_mj1a0', 'manual1']);
  assert.strictEqual(S.stepKey('hc_99'), null);
});
