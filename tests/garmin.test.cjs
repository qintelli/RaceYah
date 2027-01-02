// The Garmin link end to end against the Firestore emulator, with Garmin's own servers faked.
process.env.GARMIN_CLIENT_ID = 'cid'; process.env.GARMIN_CLIENT_SECRET = 'sec';
const path = require('node:path'), assert = require('node:assert'), crypto = require('node:crypto');
const F = (m) => require(path.join(__dirname, '../functions/node_modules', m));
if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run me in the emulator');
const real = globalThis.fetch, calls = [];
let garminId = 'garmin-user-1', perms = ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'];
globalThis.fetch = async (url, o = {}) => {
  const u = String(url);
  if (!u.includes('garmin.com')) return real(url, o);
  calls.push({ u, method: o.method || 'GET', body: o.body && new URLSearchParams(o.body) });
  const j = u.endsWith('/token') ? { access_token: 'acc', refresh_token: 'ref', expires_in: 86400 } : u.endsWith('/id') ? { userId: garminId } : perms;
  return { ok: true, status: 200, json: async () => j };
};
const fns = require('../functions/index.js');
const admin = F('firebase-admin'), db = admin.firestore(), { Timestamp } = admin.firestore;
const express = F('express');
const app = express(); app.use(express.json(), express.urlencoded({ extended: false }));
for (const n of ['garminCallback', 'garminWebhook', 'ingestWorkouts']) app.all('/' + n, (q, s) => fns[n](q, s));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

(async () => {
  const srv = app.listen(0); await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const push = async (b) => { const r = await real(base + 'garminWebhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); assert.strictEqual(r.status, 200); return r.json(); };
  const post = (f) => real(base + 'garminCallback', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(f).toString() });
  const workouts = async (uid) => (await db.collection('workouts').where('uid', '==', uid).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const link = async (uid) => {
    const url = new URL((await fns.garminStart.run({ auth: { uid, token: { email: 'gordonza@gmail.com', email_verified: true } }, data: {} })).url), state = url.searchParams.get('state');
    return { url, state };
  };
  await db.doc('users/gar1').set({ name: 'Bob <b>' });

  // Not signed in, expired and unknown links
  await assert.rejects(async () => fns.garminStart.run({ data: {} }));
  for (const token of [{ email: 'someone@else.com', email_verified: true }, { email: 'gordonza@gmail.com', email_verified: false }, undefined])
    await assert.rejects(async () => fns.garminStart.run({ auth: { uid: 'x', token }, data: {} }), /still being tested/);
  assert.strictEqual((await real(base + 'garminCallback?state=nope&code=x')).status, 400);

  // Link: GET only asks, POST links, and a second POST can't reuse it
  const { url, state } = await link('gar1');
  assert.strictEqual(url.origin + url.pathname, 'https://connect.garmin.com/oauth2Confirm');
  const ask = await real(base + `garminCallback?state=${state}&code=abc`), askText = await ask.text();
  assert.ok(askText.includes('Connect Garmin?') && askText.includes('Bob &#60;b&#62;') && !askText.includes('<b>'));
  assert.strictEqual(calls.length, 0);
  assert.ok((await (await post({ state, code: 'abc' })).text()).includes('Garmin connected'));
  const tok = calls.find((c) => c.u.endsWith('/token')).body;
  assert.strictEqual(crypto.createHash('sha256').update(tok.get('code_verifier')).digest('base64url'), url.searchParams.get('code_challenge'));
  assert.strictEqual((await post({ state, code: 'abc' })).status, 400);
  assert.strictEqual((await db.doc('garminLinks/garmin-user-1').get()).data().uid, 'gar1');

  // The phone's copy of a run is replaced by Garmin's, and does not come back
  const t = Math.floor(Date.now() / 1000) - 7200;
  await db.doc('syncTokens/' + sha('phone-token-phone-token')).set({ uid: 'gar1', label: 'x' });
  const phone = (b) => real(base + 'ingestWorkouts', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer phone-token-phone-token' }, body: JSON.stringify(b) }).then((r) => r.json());
  const hc = { id: 'hc1', sport: 'run', km: 10.1, min: 60, startAt: t * 1000 + 20e3, source: 'Garmin' };
  const other = { id: 'hc2', sport: 'walk', km: 3, min: 30, startAt: (t - 20000) * 1000, source: 'Samsung Health' };
  assert.strictEqual((await phone({ workouts: [hc, other] })).added, 2);
  const run = { userId: 'garmin-user-1', summaryId: 's1', deviceName: 'Garmin Forerunner 265', activityType: 'TRAIL_RUNNING', startTimeInSeconds: t, durationInSeconds: 3600, distanceInMeters: 10000, steps: 9000, totalElevationGainInMeters: 210.4, totalElevationLossInMeters: 190 };
  assert.strictEqual((await push({ activities: [run, { ...run, summaryId: 's2', activityType: 'E_BIKE_FITNESS' }, { ...run, userId: 'stranger-id' }] })).added, 1);
  assert.strictEqual((await push({ activities: [run] })).added, 0);
  assert.strictEqual((await phone({ workouts: [hc, other] })).added, 0);
  let ws = await workouts('gar1');
  assert.deepStrictEqual(ws.map((w) => w.source).sort(), ['Garmin', 'Samsung Health']);
  const g = ws.find((w) => w.source === 'Garmin');
  assert.ok(g.id === 'garmin_s1' && g.sport === 'run' && g.km === 10 && g.up === 210 && g.device === 'Garmin Forerunner 265' && g.min === 60);

  // Steps: one total a day, the higher of phone and Garmin
  const day = new Date(Date.now() - 864e5).toISOString().slice(0, 10), startAt = Date.now() - 864e5;
  const steps = async () => (await workouts('gar1')).filter((w) => w.sport === 'steps').map((w) => w.steps);
  await phone({ days: [{ day, startAt, steps: 5000 }] });
  await push({ dailies: [{ userId: 'garmin-user-1', calendarDate: day, startTimeInSeconds: startAt / 1000, steps: 8000 }] });
  assert.deepStrictEqual(await steps(), [8000]);
  await phone({ days: [{ day, startAt, steps: 6000 }] });
  assert.deepStrictEqual(await steps(), [8000]);

  // Permissions, then disconnecting from both sides
  await push({ userPermissionsChange: [{ userId: 'garmin-user-1', permissions: ['HEALTH_EXPORT'] }] });
  assert.strictEqual((await db.doc('users/gar1/private/sync').get()).data().garmin.activity, false);
  await fns.garminDisconnect.run({ auth: { uid: 'gar1' }, data: {} });
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.u.endsWith('/registration')));
  const gone = async () => { for (const p of ['garminLinks/garmin-user-1', 'garminTokens/gar1']) assert.ok(!(await db.doc(p).get()).exists); assert.ok(!(await db.doc('users/gar1/private/sync').get()).data().garmin); };
  await gone();
  assert.strictEqual((await push({ activities: [{ ...run, summaryId: 's3', startTimeInSeconds: t - 50000 }] })).added, 0);
  await post({ state: (await link('gar1')).state, code: 'x' });
  await push({ deregistrations: [{ userId: 'garmin-user-1' }] });
  await gone();

  // The same Garmin account linked by someone else moves over
  await post({ state: (await link('gar1')).state, code: 'x' });
  await post({ state: (await link('gar2')).state, code: 'x' });
  assert.strictEqual((await db.doc('garminLinks/garmin-user-1').get()).data().uid, 'gar2');
  assert.ok(!(await db.doc('garminTokens/gar1').get()).exists);
  console.log('Garmin: all checks passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
