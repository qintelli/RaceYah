'use strict';
// Garmin Connect link (Garmin Connect Developer Program, Starter access: Garmin pushes, we never pull).
//
//   1. start()      the signed-in racer asks for Garmin's sign-in address (OAuth 2.0 with PKCE)
//   2. page()       Garmin sends the browser back here; the page names the Race Yah account and asks to confirm
//   3. finish()     on confirm: swap the code for tokens and store garminLinks/{garminUserId} = { uid }
//   4. receive()    Garmin pushes finished activities, daily steps, permission changes and disconnects
//   5. disconnect() tells Garmin to stop and forgets the link
//
// garminAuth, garminLinks and garminTokens are closed to clients (no rule matches them).
const crypto = require('node:crypto');

const AUTH_URL = 'https://connect.garmin.com/oauth2Confirm';
const TOKEN_URL = 'https://connectapi.garmin.com/di-oauth2-service/oauth/token';
const API = 'https://apis.garmin.com/wellness-api/rest/user';
const DAY = 864e5;

// E-bikes, gym sessions and anything else without a fair place on a route are left out on purpose.
const SPORT = {};
const put = (sport, list) => list.split(' ').forEach((k) => { SPORT[k] = sport; });
put('run', 'RUNNING INDOOR_RUNNING OBSTACLE_RUN STREET_RUNNING TRACK_RUNNING TRAIL_RUNNING TREADMILL_RUNNING ULTRA_RUN VIRTUAL_RUN');
put('walk', 'WALKING CASUAL_WALKING SPEED_WALKING INDOOR_WALKING HIKING RUCKING');
put('cycle', 'CYCLING ROAD_BIKING INDOOR_CYCLING TRACK_CYCLING RECUMBENT_CYCLING VIRTUAL_RIDE');
put('mtb', 'MOUNTAIN_BIKING GRAVEL_CYCLING CYCLOCROSS DOWNHILL_BIKING BMX');
put('swim', 'SWIMMING LAP_SWIMMING OPEN_WATER_SWIMMING');
put('row', 'ROWING ROWING_V2 INDOOR_ROWING KAYAKING KAYAKING_V2 PADDLING PADDLING_V2 STAND_UP_PADDLEBOARDING STAND_UP_PADDLEBOARDING_V2');

const num = (v, hi) => Math.min(hi, Math.max(0, Number(v) || 0));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// One Garmin activity summary as a Race Yah workout, or null when it can't count.
function workoutFrom(a, now = Date.now()) {
  const sport = a && SPORT[a.activityType], t = a ? +a.startTimeInSeconds * 1000 : NaN;
  if (!sport || !a.summaryId || !(t > now - 35 * DAY && t < now + 600e3)) return null;
  const w = {
    sport, km: num(a.distanceInMeters / 1000, 400), steps: Math.round(num(a.steps, 150000)),
    up: Math.round(num(a.totalElevationGainInMeters, 10000)), dn: Math.round(num(a.totalElevationLossInMeters, 10000)),
    min: Math.round(num(a.durationInSeconds / 60, 1440)), at: t, manual: a.manual === true,
    device: String(a.deviceName || '').replace(/[^\w .+()/-]/g, '').trim().slice(0, 40),
  };
  return w.km || w.up || w.steps ? w : null;
}

// One Garmin daily summary as a step day, in the shape the phone apps send.
function dayFrom(d, now = Date.now()) {
  const t = d ? +d.startTimeInSeconds * 1000 : NaN;
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d.calendarDate || '') || !(t > now - 35 * DAY && t < now + 600e3)) return null;
  const steps = Math.round(num(d.steps, 150000));
  return steps > 0 ? { day: d.calendarDate, steps, startAt: t } : null;
}

function make({ db, FieldValue, Timestamp, logger, saveDays, dropPhoneCopies, clientId, clientSecret, redirectUri, appUrl, http = fetch }) {
  const ready = () => !!(clientId && clientSecret);
  const syncRef = (uid) => db.doc(`users/${uid}/private/sync`);

  async function start(uid) {
    const state = crypto.randomBytes(32).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url');
    await db.doc(`garminAuth/${state}`).set({ uid, verifier, exp: Timestamp.fromMillis(Date.now() + 15 * 60e3) });
    const q = new URLSearchParams({
      response_type: 'code', client_id: clientId, code_challenge_method: 'S256', redirect_uri: redirectUri, state,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    });
    return `${AUTH_URL}?${q}`;
  }

  async function token(params) {
    const r = await http(TOKEN_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }).toString(),
    });
    if (!r.ok) throw new Error('Garmin token request failed: ' + r.status);
    return r.json();
  }
  const saveToken = (uid, garminUserId, t) => db.doc(`garminTokens/${uid}`).set({
    garminUserId, access: t.access_token, refresh: t.refresh_token, at: Timestamp.now(),
    exp: Timestamp.fromMillis(Date.now() + (+t.expires_in || 3600) * 1000 - 600e3),
  });
  async function api(path, access, method = 'GET') {
    const r = await http(API + path, { method, headers: { Authorization: 'Bearer ' + access } });
    if (!r.ok) throw new Error(`Garmin ${method} ${path} failed: ${r.status}`);
    return method === 'GET' ? r.json() : null;
  }
  async function refresh(uid) {
    const ref = db.doc(`garminTokens/${uid}`), cur = (await ref.get()).data();
    if (!cur) return null;
    const t = await token({ grant_type: 'refresh_token', refresh_token: cur.refresh });
    await saveToken(uid, cur.garminUserId, t);
    return t.access_token;
  }

  const permsOf = (p) => {
    const l = Array.isArray(p) ? p : (p && p.permissions) || [];
    return { activity: l.includes('ACTIVITY_EXPORT'), steps: l.includes('HEALTH_EXPORT') };
  };

  // Who is this sign-in for? Shown before anything is linked, so nobody can be tricked into linking to someone else.
  async function pending(state) {
    if (!/^[\w-]{40,50}$/.test(state || '')) return null;
    const d = (await db.doc(`garminAuth/${state}`).get()).data();
    return d && d.exp.toMillis() > Date.now() ? d : null;
  }

  async function finish(state, code) {
    const ref = db.doc(`garminAuth/${state}`);
    const p = await pending(state);
    if (!p || !code) throw new Error('expired');
    // Single use, even if the button is pressed twice.
    const mine = await db.runTransaction(async (tx) => {
      if (!(await tx.get(ref)).exists) return false;
      tx.delete(ref);
      return true;
    });
    if (!mine) throw new Error('expired');
    const t = await token({ grant_type: 'authorization_code', code, code_verifier: p.verifier, redirect_uri: redirectUri });
    const garminUserId = String((await api('/id', t.access_token)).userId || '');
    if (!/^[\w-]{6,100}$/.test(garminUserId)) throw new Error('Garmin gave no user id');
    const perms = permsOf(await api('/permissions', t.access_token).catch((e) => {
      logger.warn('Garmin permissions unavailable', { error: e.message });
      return ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'];
    }));
    const linkRef = db.doc(`garminLinks/${garminUserId}`), old = (await linkRef.get()).data();
    const before = (await db.doc(`garminTokens/${p.uid}`).get()).data();
    // The same Garmin account can feed one racer, and a racer can have one Garmin account: the newest link wins.
    if (old && old.uid !== p.uid) await forget(old.uid, garminUserId);
    if (before && before.garminUserId !== garminUserId) await disconnect(p.uid);
    await linkRef.set({ uid: p.uid, linkedAt: Timestamp.now() });
    await saveToken(p.uid, garminUserId, t);
    await syncRef(p.uid).set({ garmin: { linked: true, linkedAt: Timestamp.now(), ...perms } }, { merge: true });
    logger.info('Garmin linked', { uid: p.uid, ...perms });
    return perms;
  }

  async function forget(uid, garminUserId) {
    const batch = db.batch();
    if (garminUserId) batch.delete(db.doc(`garminLinks/${garminUserId}`));
    batch.delete(db.doc(`garminTokens/${uid}`));
    batch.set(syncRef(uid), { garmin: FieldValue.delete() }, { merge: true });
    await batch.commit();
  }

  async function disconnect(uid) {
    const t = (await db.doc(`garminTokens/${uid}`).get()).data();
    if (!t) { await forget(uid); return; }
    try {
      const access = t.exp.toMillis() > Date.now() ? t.access : await refresh(uid);
      await api('/registration', access, 'DELETE');
    } catch (e) {
      // Without the link, anything Garmin still sends for this person is dropped.
      logger.warn('Garmin could not be told to stop', { uid, error: e.message });
    }
    await forget(uid, t.garminUserId);
  }

  async function receive(body) {
    const b = body || {}, arr = (k) => (Array.isArray(b[k]) ? b[k] : []).filter((x) => x && typeof x.userId === 'string' && /^[\w-]{6,100}$/.test(x.userId));
    const links = new Map();
    const uidOf = async (id) => {
      if (!links.has(id)) { const d = (await db.doc(`garminLinks/${id}`).get()).data(); links.set(id, d ? d.uid : null); }
      return links.get(id);
    };
    const seen = new Set();
    let added = 0;

    for (const a of [...arr('activities'), ...arr('manuallyUpdatedActivities')]) {
      const uid = await uidOf(a.userId), w = uid && workoutFrom(a);
      if (!uid) continue;
      seen.add(uid);
      if (!w) continue;
      const { at, ...rest } = w;
      try {
        await db.doc(`workouts/garmin_${String(a.summaryId).replace(/[^\w-]/g, '').slice(0, 80)}`).create({
          uid, ...rest, startAt: Timestamp.fromMillis(at), source: 'Garmin', createdAt: Timestamp.now(),
        });
        added++;
      } catch (e) { if (e.code !== 6) throw e; } // 6 = already have it: Garmin repeats pushes
      await dropPhoneCopies(uid, [at]);
    }

    const days = new Map();
    for (const d of arr('dailies')) {
      const uid = await uidOf(d.userId), day = uid && dayFrom(d);
      if (!uid) continue;
      seen.add(uid);
      if (!day) continue;
      if (!days.has(uid)) days.set(uid, new Map());
      const m = days.get(uid), prev = m.get(day.day);
      if (!prev || prev.steps < day.steps) m.set(day.day, day);
    }
    for (const [uid, m] of days) await saveDays(uid, [...m.values()], 'Garmin');

    for (const p of arr('userPermissionsChange')) {
      const uid = await uidOf(p.userId);
      if (uid) await syncRef(uid).set({ garmin: permsOf(p) }, { merge: true });
    }
    for (const d of arr('deregistrations')) {
      const uid = await uidOf(d.userId);
      if (uid) { await forget(uid, d.userId); seen.delete(uid); links.set(d.userId, null); }
    }

    for (const uid of seen) {
      await syncRef(uid).set({ garmin: { lastSync: Timestamp.now() } }, { merge: true });
      // Refresh tokens last about 3 months. Renew monthly so Disconnect can always tell Garmin to stop.
      const t = (await db.doc(`garminTokens/${uid}`).get()).data();
      if (t && Date.now() - t.at.toMillis() > 30 * DAY) await refresh(uid).catch((e) => logger.warn('Garmin token not renewed', { uid, error: e.message }));
    }
    return added;
  }

  const html = (title, text, form = '') => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Race Yah</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0c1220;color:#f0f3fa;font:17px/1.5 system-ui,sans-serif}main{max-width:400px;padding:24px}h1{font-size:28px;line-height:1.15;margin:0 0 10px}p{color:#c3cbdd}button,a.b{display:block;width:100%;box-sizing:border-box;min-height:52px;margin-top:12px;border:0;border-radius:14px;background:#d0f566;color:#0c1220;font:700 17px system-ui,sans-serif;text-align:center;line-height:52px;text-decoration:none;cursor:pointer}a.b.alt{background:#1b2438;color:#f0f3fa}</style></head><body><main><h1>${esc(title)}</h1><p>${esc(text)}</p>${form}</main></body></html>`;
  const back = `<a class="b" href="${esc(appUrl)}/#log">Back to Race Yah</a><p style="font-size:14px">On iPhone, just switch back to the Race Yah app.</p>`;

  // The address Garmin returns to. GET shows who is being linked, POST links them.
  async function callback(req, res) {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" });
    const src = req.method === 'POST' ? req.body || {} : req.query || {};
    const state = String(src.state || ''), code = String(src.code || '').slice(0, 2000);
    const p = ready() ? await pending(state) : null;
    if (!p) { res.status(400).send(html('That link has expired', 'Go back to Race Yah and tap Connect Garmin again.', back)); return; }
    if (!code) { res.status(200).send(html('Garmin not connected', 'Nothing was shared. You can connect any time from Phone sync.', back)); return; }
    if (req.method !== 'POST') {
      const name = ((await db.doc(`users/${p.uid}`).get()).data() || {}).name || 'Racer';
      res.status(200).send(html('Connect Garmin?', `Your Garmin activities and daily steps will count in ${name}'s races on Race Yah. Only continue if that is you.`,
        `<form method="post"><input type="hidden" name="state" value="${esc(state)}"><input type="hidden" name="code" value="${esc(code)}"><button>Yes, connect</button></form><a class="b alt" href="${esc(appUrl)}/#log">Cancel</a>`));
      return;
    }
    try {
      const perms = await finish(state, code);
      res.status(200).send(perms.activity
        ? html('Garmin connected', 'From now on your activities arrive by themselves after your watch syncs. Older ones are not included.', back)
        : html('Almost there', 'Garmin is connected, but sharing activities is switched off. In Garmin Connect, open Connected Apps, choose Race Yah and turn on Activities.', back));
    } catch (e) {
      logger.error('Garmin link failed', { uid: p.uid, error: e.message });
      res.status(502).send(html('Garmin did not connect', 'Something went wrong between Garmin and Race Yah. Please try again.', back));
    }
  }

  return { ready, start, callback, finish, receive, disconnect };
}

module.exports = { make, workoutFrom, dayFrom };
