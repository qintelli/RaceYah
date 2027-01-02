'use strict';
// Race Yah Cloud Functions (2nd gen), deployed to Johannesburg (africa-south1).
const crypto = require('node:crypto');
const { setGlobalOptions } = require('firebase-functions/v2');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated, onDocumentDeleted, onDocumentUpdated } = require('firebase-functions/v2/firestore');
const logger = require('firebase-functions/logger');
const admin = require('firebase-admin');
const S = require('./scoring');

admin.initializeApp();
const db = admin.firestore();
const { FieldValue, Timestamp } = admin.firestore;

const REGION = 'africa-south1';
const TZ = 'Africa/Johannesburg';
setGlobalOptions({ region: REGION, maxInstances: 10 });

const COLOURS = ['#ff5b2e', '#00b39b', '#ffb800', '#8a5cff', '#ff4fa3', '#4fc3ff', '#1fa855', '#e10600', '#2d6cdf', '#b07a00'];
const MAX_MEMBERS = 50;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const needAuth = (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  return req.auth.uid;
};
const newCode = () => Array.from({ length: 6 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');

async function profileOf(uid) {
  const snap = await db.doc(`users/${uid}`).get();
  const u = snap.exists ? snap.data() : {};
  return { name: u.name || 'Racer', photo: u.photo || '', country: u.country || '' };
}

// A workout as stored on a race: only what scoring and the race screens need.
function entryFrom(uid, w, race) {
  const e = {
    uid, sport: w.sport, km: +w.km || 0, steps: +w.steps || 0, up: +w.up || 0, dn: +w.dn || 0,
    min: +w.min || 0, manual: !!w.manual, source: w.source || 'Manual', startAt: w.startAt,
    ...(w.device ? { device: w.device } : {}), // Garmin asks for its device model wherever its data shows
  };
  e.credit = S.score(e, race.challenge, race.rules);
  return e;
}

// Re-score one person's day in one race so a step total never double counts that day's runs and walks.
async function rescoreDay(raceRef, race, uid, startAt) {
  const { from, to } = S.dayBounds(startAt.toDate());
  const snap = await raceRef.collection('entries').where('uid', '==', uid)
    .where('startAt', '>=', Timestamp.fromDate(from)).where('startAt', '<=', Timestamp.fromDate(to)).get();
  const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const net = S.dedupeSteps(list, () => 'day');
  const batch = db.batch();
  let delta = 0;
  net.forEach((e, i) => {
    const credit = S.score(e, race.challenge, race.rules), old = list[i].credit || 0;
    if (Math.abs(credit - old) > 1e-9 || (list[i].stepsDeducted || 0) !== (e.stepsDeducted || 0)) {
      delta += credit - old;
      batch.update(raceRef.collection('entries').doc(e.id), { credit, stepsDeducted: e.stepsDeducted || 0 });
    }
  });
  if (delta) batch.set(raceRef.collection('participants').doc(uid), { total: FieldValue.increment(delta) }, { merge: true });
  await batch.commit();
}

const counts = (race, w) => {
  const t = w.startAt.toMillis();
  return ['open', 'live'].includes(race.status) && t >= race.startAt.toMillis() && (!race.endAt || t <= race.endAt.toMillis());
};

// Copy a user's workouts since the race start into the race and set their total.
async function backfill(raceRef, race, uid) {
  const ws = await db.collection('workouts').where('uid', '==', uid).where('startAt', '>=', race.startAt).get();
  const batch = db.batch();
  let total = 0;
  ws.forEach((d) => {
    const w = d.data();
    if (!counts(race, w)) return;
    const e = entryFrom(uid, w, race);
    total += e.credit;
    batch.set(raceRef.collection('entries').doc(d.id), e);
  });
  batch.set(raceRef.collection('participants').doc(uid), { total }, { merge: true });
  await batch.commit();
  const days = new Map();
  ws.forEach((d) => { const w = d.data(); if (counts(race, w)) days.set(S.dayKey(w.startAt.toDate()), w.startAt); });
  for (const t of days.values()) await rescoreDay(raceRef, race, uid, t);
}

// ---------- Races and invites ----------

exports.createRace = onCall(async (req) => {
  const uid = needAuth(req);
  const challenge = S.cleanChallenge(req.data && req.data.challenge);
  if (!challenge) throw new HttpsError('invalid-argument', 'That challenge is not valid.');
  const rules = S.cleanRules(req.data.rules);
  const name = String(req.data.name || challenge.name).slice(0, 60);
  const p = await profileOf(uid);
  const raceRef = db.collection('races').doc();

  let code;
  for (let i = 0; i < 6 && !code; i++) {
    const c = newCode();
    const ok = await db.runTransaction(async (tx) => {
      const inv = db.doc(`invites/${c}`);
      if ((await tx.get(inv)).exists) return false;
      const now = Timestamp.now();
      tx.set(inv, { raceId: raceRef.id, createdAt: now });
      tx.set(raceRef, {
        name, challenge, rules, hc: null, ownerUid: uid, memberUids: [uid], inviteCode: c,
        status: 'open', startAt: dayStart(rules.start || todayYmd()), endAt: rules.end ? endOfDay(rules.end) : null, createdAt: now,
      });
      tx.set(raceRef.collection('participants').doc(uid), {
        name: p.name, photo: p.photo, country: p.country, col: COLOURS[0], total: 0, jerseys: {}, joinedAt: now,
      });
      return true;
    });
    if (ok) code = c;
  }
  if (!code) throw new HttpsError('resource-exhausted', 'Could not make an invite code. Try again.');
  // Count the organiser's workouts from the start of the start day, including any done before they set the race up.
  const race = (await raceRef.get()).data();
  await backfill(raceRef, race, uid);
  await updateJerseys(raceRef);
  return { raceId: raceRef.id, inviteCode: code };
});

exports.joinRace = onCall(async (req) => {
  const uid = needAuth(req);
  const code = String((req.data && req.data.code) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) throw new HttpsError('invalid-argument', 'That invite code is not valid.');
  const inv = await db.doc(`invites/${code}`).get();
  if (!inv.exists) throw new HttpsError('not-found', 'That invite has expired or does not exist.');
  const raceRef = db.doc(`races/${inv.data().raceId}`);
  const p = await profileOf(uid);

  const race = await db.runTransaction(async (tx) => {
    const snap = await tx.get(raceRef);
    if (!snap.exists) throw new HttpsError('not-found', 'That race no longer exists.');
    const r = snap.data();
    if (r.memberUids.includes(uid)) return { ...r, already: true };
    if (r.memberUids.length >= MAX_MEMBERS) throw new HttpsError('resource-exhausted', 'This race is full.');
    tx.update(raceRef, { memberUids: FieldValue.arrayUnion(uid) });
    tx.set(raceRef.collection('participants').doc(uid), {
      name: p.name, photo: p.photo, country: p.country, col: COLOURS[r.memberUids.length % COLOURS.length],
      total: 0, jerseys: {}, joinedAt: Timestamp.now(),
    });
    return r;
  });
  if (!race.already) { await backfill(raceRef, race, uid); await updateJerseys(raceRef); }
  return { raceId: raceRef.id, name: race.name };
});

// Owner suggests handicaps from each member's last 3 weeks (any sport, scored in this race's currency).
// Race days run midnight to midnight, South African time.
const endOfDay = (ymd) => Timestamp.fromDate(new Date(ymd + 'T23:59:59+02:00'));
const dayStart = (ymd) => Timestamp.fromDate(new Date(ymd + 'T00:00:00+02:00'));
const todayYmd = () => new Date(Date.now() + 2 * 36e5).toISOString().slice(0, 10);

// The organiser changed the race settings: re-score every entry so standings follow the new rules,
// and turn the start and end dates into the race's window.
exports.onRaceUpdated = onDocumentUpdated('races/{raceId}', async (event) => {
  const before = event.data.before.data(), after = event.data.after.data(), ref = event.data.after.ref;
  const fix = {};
  const want = after.rules && after.rules.end ? endOfDay(after.rules.end) : null;
  if (String(want && want.toMillis()) !== String(after.endAt && after.endAt.toMillis())) fix.endAt = want;
  const wantStart = after.rules && after.rules.start ? dayStart(after.rules.start) : null;
  if (wantStart && wantStart.toMillis() !== after.startAt.toMillis()) fix.startAt = wantStart;
  // A new start or end date changes which workouts count: rebuild everyone's entries from their workouts.
  if (fix.startAt || fix.endAt !== undefined) {
    const race = { ...after, rules: S.cleanRules(after.rules), startAt: fix.startAt || after.startAt, endAt: fix.endAt !== undefined ? fix.endAt : after.endAt };
    await ref.update(fix);
    const old = await ref.collection('entries').get();
    let batch = db.batch(), n = 0;
    for (const d of old.docs) { batch.delete(d.ref); if (++n % 400 === 0) { await batch.commit(); batch = db.batch(); } }
    await batch.commit();
    for (const m of race.memberUids) await backfill(ref, race, m);
    await updateJerseys(ref);
    logger.info('Race window changed: entries rebuilt', { raceId: event.params.raceId });
    return;
  }
  if (JSON.stringify(before.rules || {}) !== JSON.stringify(after.rules || {})) {
    const clean = S.cleanRules(after.rules);
    if (JSON.stringify(clean) !== JSON.stringify(after.rules || {})) fix.rules = clean;
    const race = { ...after, rules: clean };
    const snap = await ref.collection('entries').get();
    const byUser = new Map();
    snap.docs.forEach((d) => { const e = { id: d.id, ...d.data() }; if (!byUser.has(e.uid)) byUser.set(e.uid, []); byUser.get(e.uid).push(e); });
    let batch = db.batch(), n = 0;
    for (const [uid, list] of byUser) {
      list.sort((a, b) => a.startAt.toMillis() - b.startAt.toMillis());
      const net = S.dedupeSteps(list, (e) => S.dayKey(e.startAt.toDate()));
      let total = 0;
      for (const e of net) {
        const credit = S.score(e, race.challenge, race.rules);
        total += credit;
        batch.update(ref.collection('entries').doc(e.id), { credit, stepsDeducted: e.stepsDeducted || 0 });
        if (++n % 400 === 0) { await batch.commit(); batch = db.batch(); }
      }
      batch.set(ref.collection('participants').doc(uid), { total }, { merge: true });
    }
    await batch.commit();
    logger.info('Race re-scored after a rules change', { raceId: event.params.raceId, entries: snap.size });
  }
  if (Object.keys(fix).length) await ref.update(fix);
  if (JSON.stringify(before.rules || {}) !== JSON.stringify(after.rules || {}) || JSON.stringify(before.hc) !== JSON.stringify(after.hc)) await updateJerseys(ref);
});

// The organiser removes someone from the race.
exports.removeMember = onCall(async (req) => {
  const uid = needAuth(req);
  const raceId = String((req.data && req.data.raceId) || ''), who = String((req.data && req.data.uid) || '');
  const ref = db.doc(`races/${raceId}`), snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'That race is gone.');
  const race = snap.data();
  if (race.ownerUid !== uid) throw new HttpsError('permission-denied', 'Only the organiser can remove people.');
  if (who === uid) throw new HttpsError('invalid-argument', 'The organiser can\u2019t remove themselves.');
  if (!race.memberUids.includes(who)) return { ok: true };
  await ref.update({ memberUids: FieldValue.arrayRemove(who) });
  const es = await ref.collection('entries').where('uid', '==', who).get();
  let batch = db.batch(), n = 0;
  for (const d of es.docs) { batch.delete(d.ref); if (++n % 400 === 0) { await batch.commit(); batch = db.batch(); } }
  batch.delete(ref.collection('participants').doc(who));
  await batch.commit();
  await updateJerseys(ref);
  return { ok: true };
});

exports.suggestHandicaps = onCall(async (req) => {
  const uid = needAuth(req);
  const raceRef = db.doc(`races/${String(req.data && req.data.raceId)}`);
  const snap = await raceRef.get();
  if (!snap.exists || !snap.data().memberUids.includes(uid)) throw new HttpsError('permission-denied', 'Not your race.');
  const race = snap.data(), since = Timestamp.fromMillis(Date.now() - 21 * 864e5), base = {};
  await Promise.all(race.memberUids.map(async (m) => {
    const ws = await db.collection('workouts').where('uid', '==', m).where('startAt', '>=', since).get();
    base[m] = (ws.docs.reduce((x, d) => x + S.score(d.data(), race.challenge, race.rules), 0) / 21) * 7;
  }));
  return { baselines: base, f: S.suggestHandicaps(base) };
});

// ---------- Workouts: fan out to every race the user is in ----------

exports.onWorkoutCreated = onDocumentCreated('workouts/{wid}', async (event) => {
  const snap = event.data;
  if (!snap) return;
  const w = snap.data();
  if (!S.SP[w.sport] || !w.uid || !w.startAt) return;
  const races = await db.collection('races').where('memberUids', 'array-contains', w.uid).where('status', 'in', ['open', 'live']).get();
  const touched = races.docs.filter((r) => counts(r.data(), w)).map((r) => [r.ref, r.data()]);
  // A step total can be replaced before this runs. Checking inside a transaction stops a deleted workout being added back.
  const live = await db.runTransaction(async (tx) => {
    if (!(await tx.get(snap.ref)).exists) return false;
    for (const [ref, race] of touched) {
      const e = entryFrom(w.uid, w, race);
      tx.set(ref.collection('entries').doc(event.params.wid), e);
      tx.set(ref.collection('participants').doc(w.uid), { total: FieldValue.increment(e.credit), lastActivityAt: w.startAt }, { merge: true });
    }
    return true;
  });
  if (!live) return;
  for (const [ref, race] of touched) { await rescoreDay(ref, race, w.uid, w.startAt); await updateJerseys(ref); }
});

exports.onWorkoutDeleted = onDocumentDeleted('workouts/{wid}', async (event) => {
  const w = event.data && event.data.data();
  if (!w) return;
  const races = await db.collection('races').where('memberUids', 'array-contains', w.uid).get();
  const batch = db.batch(), touched = [];
  for (const r of races.docs) {
    const eRef = r.ref.collection('entries').doc(event.params.wid);
    const e = await eRef.get();
    if (!e.exists) continue;
    batch.delete(eRef);
    batch.set(r.ref.collection('participants').doc(w.uid), { total: FieldValue.increment(-(e.data().credit || 0)) }, { merge: true });
    touched.push([r.ref, r.data()]);
  }
  await batch.commit();
  for (const [ref, race] of touched) {
    await rescoreDay(ref, race, w.uid, w.startAt);
    if (!(await replacementPending(ref, event.params.wid))) await updateJerseys(ref);
  }
});

// Keep racers' names and photos on every race up to date when they edit their profile.
exports.onProfileUpdated = onDocumentUpdated('users/{uid}', async (event) => {
  const before = event.data.before.data(), after = event.data.after.data(), uid = event.params.uid;
  if (before.name === after.name && before.photo === after.photo && before.country === after.country) return;
  const races = await db.collection('races').where('memberUids', 'array-contains', uid).get();
  const batch = db.batch();
  races.forEach((r) => batch.set(r.ref.collection('participants').doc(uid),
    { name: after.name || 'Racer', photo: after.photo || '', country: after.country || '' }, { merge: true }));
  await batch.commit();
});

// ---------- Live badges: change hands the moment someone overtakes ----------

// A phone sync swaps a day's step total for a new document. Between the delete and the add that day is missing,
// so badges wait for the new total (its own trigger updates them) instead of changing hands for a moment.
async function replacementPending(raceRef, wid) {
  const key = S.stepKey(wid);
  if (!key) return false;
  const id = admin.firestore.FieldPath.documentId();
  const ws = await db.collection('workouts').where(id, '>=', key + '_').where(id, '<', key + '_~').get();
  if (ws.empty) return false;
  const es = await db.getAll(...ws.docs.map((d) => raceRef.collection('entries').doc(d.id)));
  return es.some((e) => !e.exists);
}

// Runs in a transaction: two workouts landing together must not overwrite each other's badge changes.
async function updateJerseys(raceRef) {
  const changes = await db.runTransaction((tx) => awardBadges(tx, raceRef), { maxAttempts: 10 });
  if (changes.length) logger.info('Badges changed hands', { race: raceRef.id, changes });
}

async function awardBadges(tx, raceRef) {
  const race = (await tx.get(raceRef)).data();
  if (!race) return [];
  const ps = await tx.get(raceRef.collection('participants')), es = await tx.get(raceRef.collection('entries'));
  const members = ps.docs.map((d) => ({ uid: d.id, name: d.data().name }));
  const entries = S.newestSteps(es.docs).filter((d) => d.data().startAt).map((d) => ({ ...d.data(), startAt: d.data().startAt.toDate() }));
  const rows = S.raceRows({ entries, members, challenge: race.challenge, rules: race.rules, hc: race.hc, now: new Date() });
  const { next, changes } = S.liveAward(rows, race.jerseys || {}, Date.now());
  tx.update(raceRef, { jerseys: next });
  for (const c of changes) {
    tx.set(raceRef.collection('events').doc(), { type: 'badge', k: c.k, from: c.from, to: c.to, at: Timestamp.fromMillis(c.at) });
    tx.set(raceRef.collection('participants').doc(c.to), { jerseys: { [c.k]: FieldValue.increment(1) } }, { merge: true });
  }
  return changes;
}

// ---------- Phone sync (Race Yah Sync app reading Health Connect) ----------
// The web app, signed in with Google, mints a long-lived device token; the phone app keeps it and
// posts new workouts and daily step totals in the background. Only a hash of the token is stored.

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const HC_SOURCES = new Set(['Garmin', 'Samsung Health', 'Coros', 'Polar', 'Suunto', 'Google Fit', 'Fitbit', 'Strava', 'Health Connect', 'Wahoo', 'Zepp', 'Huawei Health', 'Honor Health', 'Apple Health', 'Apple Watch']);
// The iPhone app runs the web app from capacitor://localhost and posts here straight from the page.
const SYNC_ORIGINS = ['capacitor://localhost', 'https://raceyah.web.app', 'https://raceyah.firebaseapp.com'];

exports.createSyncToken = onCall(async (req) => {
  const uid = needAuth(req);
  const token = crypto.randomBytes(32).toString('base64url');
  await db.doc(`syncTokens/${sha(token)}`).set({ uid, createdAt: Timestamp.now(), label: String((req.data && req.data.label) || 'Android phone').slice(0, 40) });
  return { token };
});

// Daily steps: a day's total grows through the day, so replace that day's document when it changes.
// Done in a transaction so two syncs arriving together can't both save the same day.
// A phone and Garmin can both report the same day: the higher total counts, never both.
async function saveDays(uid, days, source) {
  if (!days.length) return 0;
  const stateRef = db.doc(`users/${uid}/private/hcsteps`);
  return db.runTransaction(async (tx) => {
    const state = (await tx.get(stateRef)).data() || {};
    let changed = 0;
    for (const d of days) {
      const prev = state[d.day];
      if (prev && Math.abs(prev.steps - d.steps) < 100) continue;
      if (prev && prev.src && prev.src !== source && d.steps < prev.steps) continue;
      if (prev && prev.doc) tx.delete(db.doc(`workouts/${prev.doc}`));
      const docId = `hcs_${sha(uid + ':' + d.day).slice(0, 24)}_${Date.now().toString(36)}${changed}`;
      tx.set(db.doc(`workouts/${docId}`), {
        uid, sport: 'steps', km: 0, steps: d.steps, up: 0, dn: 0, min: 0,
        startAt: Timestamp.fromMillis(d.startAt), source, manual: false, createdAt: Timestamp.now(),
      });
      state[d.day] = { steps: d.steps, doc: docId, src: source };
      changed++;
    }
    const keep = Object.keys(state).sort().slice(-45);
    tx.set(stateRef, Object.fromEntries(keep.map((k) => [k, state[k]])));
    return changed;
  });
}

// The same run can arrive straight from Garmin and through the phone (Garmin or Strava writing to Health Connect
// or Apple Health). A start within 3 minutes means it is the same one, and Garmin's own copy stays.
const SAME_START = 3 * 60e3;
async function around(uid, times) {
  const snap = await db.collection('workouts').where('uid', '==', uid)
    .where('startAt', '>=', Timestamp.fromMillis(Math.min(...times) - SAME_START))
    .where('startAt', '<=', Timestamp.fromMillis(Math.max(...times) + SAME_START)).get();
  const of = (p) => snap.docs.filter((d) => d.id.startsWith(p));
  return { phone: of('hc_'), garmin: of('garmin_').map((d) => d.data().startAt.toMillis()) };
}
async function dropPhoneCopies(uid, times) {
  if (!times.length) return;
  const { phone, garmin: direct } = await around(uid, times);
  await Promise.all(phone.filter((d) => direct.some((t) => Math.abs(t - d.data().startAt.toMillis()) <= SAME_START)).map((d) => d.ref.delete()));
}

exports.ingestWorkouts = onRequest({ cors: SYNC_ORIGINS }, async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (token.length < 20) { res.status(401).json({ error: 'Not linked' }); return; }
  const tok = await db.doc(`syncTokens/${sha(token)}`).get();
  if (!tok.exists) { res.status(401).json({ error: 'This phone is not linked. Link it again from Race Yah.' }); return; }
  const uid = tok.data().uid, now = Date.now(), day = 864e5;
  const body = req.body || {};
  const fallback = body.platform === 'ios' ? 'Apple Health' : 'Health Connect';
  const okTime = (t) => Number.isFinite(t) && t > now - 35 * day && t < now + 10 * 60e3;
  const num = (v, hi) => Math.min(hi, Math.max(0, Number(v) || 0));

  // Workouts: one document per Health Connect session id, never written twice.
  const list = (Array.isArray(body.workouts) ? body.workouts : []).slice(0, 300).filter((w) =>
    w && typeof w.id === 'string' && w.id.length <= 200 && S.SP[w.sport] && w.sport !== 'steps' && okTime(+w.startAt));
  const refs = list.map((w) => db.doc(`workouts/hc_${sha(uid + ':' + w.id).slice(0, 32)}`));
  const existing = refs.length ? await db.getAll(...refs) : [];
  const direct = list.length ? (await around(uid, list.map((w) => +w.startAt))).garmin : [];
  const fresh = [];
  let added = 0;
  const batch = db.batch();
  list.forEach((w, i) => {
    if (existing[i].exists || direct.some((t) => Math.abs(t - w.startAt) <= SAME_START)) return;
    fresh.push(+w.startAt);
    batch.set(refs[i], {
      uid, sport: w.sport,
      km: num(w.km, 400), steps: Math.round(num(w.steps, 150000)),
      up: Math.round(num(w.up, 10000)), dn: Math.round(num(w.dn, 10000)), min: Math.round(num(w.min, 1440)),
      startAt: Timestamp.fromMillis(+w.startAt),
      source: HC_SOURCES.has(w.source) ? w.source : fallback, manual: false, createdAt: Timestamp.now(),
    });
    added++;
  });

  batch.set(db.doc(`users/${uid}/private/sync`), { phone: {
    lastSync: Timestamp.now(), added: FieldValue.increment(added), label: tok.data().label,
    ...(typeof body.background === 'boolean' ? { background: body.background } : {}), // can this phone sync while the app is closed?
  } }, { merge: true });
  await batch.commit();

  if (added) await dropPhoneCopies(uid, fresh);
  const updatedDays = await saveDays(uid, (Array.isArray(body.days) ? body.days : []).slice(0, 40)
    .filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d.day) && okTime(+d.startAt) && num(d.steps, 150000) > 0)
    .map((d) => ({ day: d.day, startAt: +d.startAt, steps: Math.round(num(d.steps, 150000)) })), fallback);
  res.json({ added, updatedDays });
});

// Takes one person out of one race: their entries and standing go, and if they organised it the next
// racer takes over. A race left with nobody in it is deleted. Banter stays unless dropBanter is set.
async function leaveRaceDoc(ref, race, uid, dropBanter) {
  const others = (race.memberUids || []).filter((m) => m !== uid);
  if (!others.length) {
    if (race.inviteCode) await db.doc(`invites/${race.inviteCode}`).delete().catch(() => {});
    await db.recursiveDelete(ref);
    return { deleted: true };
  }
  const upd = { memberUids: FieldValue.arrayRemove(uid) };
  if (race.ownerUid === uid) upd.ownerUid = others[0];
  await ref.update(upd);
  const [es, bs] = await Promise.all([
    ref.collection('entries').where('uid', '==', uid).get(),
    dropBanter ? ref.collection('banter').where('uid', '==', uid).get() : Promise.resolve({ docs: [] }),
  ]);
  const writer = db.bulkWriter();
  es.docs.forEach((d) => writer.delete(d.ref));
  bs.docs.forEach((d) => writer.delete(d.ref));
  writer.delete(ref.collection('participants').doc(uid));
  await writer.close();
  await updateJerseys(ref);
  return { deleted: false, newOwner: race.ownerUid === uid ? others[0] : null };
}

// ---------- Leave a race ----------
exports.leaveRace = onCall({ invoker: 'public' }, async (req) => {
  const uid = needAuth(req);
  const raceId = String((req.data || {}).raceId || '');
  if (!raceId) throw new HttpsError('invalid-argument', 'Which race?');
  const ref = db.doc(`races/${raceId}`);
  const snap = await ref.get();
  if (!snap.exists || !(snap.data().memberUids || []).includes(uid)) throw new HttpsError('not-found', 'You are not in that race');
  const out = await leaveRaceDoc(ref, snap.data(), uid, false);
  logger.info('Left race', { uid, raceId, ...out });
  return { ok: true, ...out };
});

// ---------- Delete account (required by the App Store and Google Play) ----------
// Takes the person out of every race (handing organiser to the next racer, or deleting a race they
// were alone in), then deletes their workouts, phone links, profile and sign-in.
exports.deleteAccount = onCall(async (req) => {
  const uid = needAuth(req);
  await garmin.disconnect(uid);
  const races = await db.collection('races').where('memberUids', 'array-contains', uid).get();
  for (const r of races.docs) await leaveRaceDoc(r.ref, r.data(), uid, true);
  const [ws, toks] = await Promise.all([
    db.collection('workouts').where('uid', '==', uid).get(),
    db.collection('syncTokens').where('uid', '==', uid).get(),
  ]);
  const writer = db.bulkWriter();
  ws.docs.forEach((d) => writer.delete(d.ref));
  toks.docs.forEach((d) => writer.delete(d.ref));
  await writer.close();
  await db.recursiveDelete(db.doc(`users/${uid}`));
  await admin.auth().deleteUser(uid).catch((e) => { if (e.code !== 'auth/user-not-found') throw e; });
  logger.info('Account deleted', { uid, races: races.size, workouts: ws.size });
  return { ok: true };
});

// ---------- Garmin Connect (functions/garmin.js) ----------
// The client ID and secret come from functions/.env, which the deploy writes from GitHub secrets.
const garmin = require('./garmin').make({
  db, FieldValue, Timestamp, logger, saveDays, dropPhoneCopies,
  clientId: process.env.GARMIN_CLIENT_ID, clientSecret: process.env.GARMIN_CLIENT_SECRET,
  redirectUri: `https://${REGION}-raceyah.cloudfunctions.net/garminCallback`, appUrl: 'https://raceyah.web.app',
});
// Trial: only these sign-in emails can connect Garmin. Set to null (and GARMIN_TRIAL in public/backend.js) to open it to everyone.
const GARMIN_TRIAL = ['gordonza@gmail.com'];
const inTrial = (req) => !GARMIN_TRIAL || (req.auth.token && req.auth.token.email_verified === true && GARMIN_TRIAL.includes(String(req.auth.token.email).toLowerCase()));
exports.garminStart = onCall({ invoker: 'public' }, async (req) => {
  const uid = needAuth(req);
  if (!inTrial(req)) throw new HttpsError('permission-denied', 'Garmin sync is still being tested.');
  if (!garmin.ready()) throw new HttpsError('failed-precondition', 'Garmin sync is not switched on yet.');
  return { url: await garmin.start(uid) };
});
exports.garminDisconnect = onCall({ invoker: 'public' }, async (req) => { await garmin.disconnect(needAuth(req)); return { ok: true }; });
exports.garminCallback = onRequest({ invoker: 'public' }, (req, res) => garmin.callback(req, res));
// Garmin does not sign its pushes. What protects this is the Garmin user id: a random id that only Garmin and
// this server know. Anything for an id that isn't linked is ignored.
exports.garminWebhook = onRequest({ invoker: 'public', timeoutSeconds: 120 }, async (req, res) => {
  if (!garmin.ready()) { res.status(503).send('Garmin sync is not configured'); return; }
  if (req.method !== 'POST') { res.status(405).send('POST only'); return; }
  try { res.status(200).json({ added: await garmin.receive(req.body) }); }
  catch (e) { logger.error('Garmin push failed', { error: e.message }); res.status(500).send('Try again'); } // Garmin retries
});
