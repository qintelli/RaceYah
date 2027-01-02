// Race Yah live backend: Google sign-in, Firestore races and workouts, Cloud Functions.
// Loaded only when firebase-config.js has an apiKey. The page talks to it through window.RYapp.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import {
  getAuth, initializeAuth, indexedDBLocalPersistence, GoogleAuthProvider, OAuthProvider, signInWithPopup, signInWithRedirect,
  signInWithCredential, getRedirectResult, onAuthStateChanged, signOut,
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, addDoc, collection, query, where, orderBy, limit, onSnapshot,
  Timestamp, serverTimestamp, deleteDoc,
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-functions.js';

const A = window.RYapp;
const app = initializeApp(window.RY_FIREBASE);
// Inside the iPhone app (Capacitor) sign-in is native and the result is handed to Firebase here.
const CAP = window.Capacitor;
const NATIVE = !!(CAP && CAP.isNativePlatform && CAP.isNativePlatform());
const plugin = (n) => (NATIVE ? (CAP.registerPlugin ? CAP.registerPlugin(n) : CAP.Plugins[n]) : null);
const FA = plugin('FirebaseAuthentication'), HK = plugin('RaceYahHealth');
const auth = NATIVE ? initializeAuth(app, { persistence: indexedDBLocalPersistence }) : getAuth(app);
const db = getFirestore(app);
const fns = getFunctions(app, window.RY_REGION || 'africa-south1');
const call = (name, data) => httpsCallable(fns, name)(data).then((r) => r.data);
const $ = (id) => document.getElementById(id);
const DAY = 864e5;
const RACE_KEY = 'raceyah.race';

let uid = null, races = [], race = null, raceId = null, parts = [], entries = [], recent = [], sugRaw = null, events = [], seenEvent = null;
let unsubUser = [], unsubRace = [], joining = false, creating = false;

const idOf = (u) => (u === uid ? 'me' : u);
const uidOf = (id) => (id === 'me' ? uid : id);
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const daysAgo = (ts) => Math.max(0, Math.round((dayStart(Date.now()) - dayStart(ts.toDate())) / DAY));
const inviteCode = () => { const m = location.hash.match(/^#join-([A-Za-z0-9]{6})$/); return m ? m[1].toUpperCase() : null; };
const friendly = (e) => (e && e.message ? e.message.replace(/^.*?:\s*/, '') : 'Something went wrong');

// Challenges: the page keeps route points as [position, elevation, label, [lon, lat]];
// Firestore cannot hold nested arrays, so races store them as maps.
const toServer = (c) => ({
  id: c.id, name: c.name, tag: c.tag || '', metric: c.metric, target: c.target, sport: c.sport, kind: c.kind || 'land',
  pts: c.pts.map((p) => ({ p: p[0], e: p[1], l: p[2] || '', lon: p[3] ? p[3][0] : null, lat: p[3] ? p[3][1] : null })),
});
const toApp = (rid, r) => ({
  ...r.challenge, id: 'race_' + rid, baseId: r.challenge.id, live: true, name: r.name || r.challenge.name,
  pts: r.challenge.pts.map((p) => [p.p, p.e, p.l, p.lon != null && p.lat != null ? [p.lon, p.lat] : undefined]),
});

// ---------- Render the live race into the page ----------

function rebuild() {
  if (!race || !uid) return;
  const st = A.getSt(), cid = 'race_' + raceId;
  A.liveCh = toApp(raceId, race);
  st.cur = cid;
  st.rules[cid] = race.rules || {};
  if (race.hc) st.hc[cid] = { on: !!race.hc.on, f: Object.fromEntries(Object.entries(race.hc.f || {}).map(([u, k]) => [idOf(u), k])) };
  else delete st.hc[cid];

  const ordered = [...parts].sort((a, b) => (a.uid === uid ? -1 : b.uid === uid ? 1 : 0)
    || ((a.joinedAt?.toMillis?.() || 0) - (b.joinedAt?.toMillis?.() || 0)));
  A.MATES.length = 0;
  for (const p of ordered) {
    A.MATES.push({
      id: idOf(p.uid), uid: p.uid, n: p.name || 'Racer', col: p.col || '#888', photo: p.photo || '', mix: [],
      w: entries.filter((e) => e.uid === p.uid && e.startAt).map((e) => ({
        sport: e.sport, km: e.km, steps: e.steps, up: e.up, dn: e.dn, min: e.min, manual: e.manual, src: e.source, device: e.device, ago: daysAgo(e.startAt),
      })),
    });
  }
  if (!A.MATES.length || A.MATES[0].id !== 'me') A.MATES.unshift({ id: 'me', uid, n: st.user?.name || 'You', col: '#ff5b2e', w: [], mix: [] });

  const sug = sugRaw && {
    B: A.MATES.map((m) => ({ id: m.id, n: m.n, col: m.col, b: sugRaw.baselines[m.uid] || 0 })),
    f: Object.fromEntries(A.MATES.map((m) => [m.id, sugRaw.f[m.uid] || 1])),
  };
  const jerseys = Object.fromEntries(Object.entries(race.jerseys || {}).map(([k, h]) => [k, { id: idOf(h.id), since: h.since, val: h.val }]));
  // Skip badge messages that never stuck: ones the current holder contradicts, and repeats of the same hand-over.
  const newer = {};
  const real = events.filter((e, i) => {
    const h = (race.jerseys || {})[e.k];
    if (!newer[e.k] && h && h.id !== e.to) return false;
    newer[e.k] = true;
    const older = events.slice(i + 1).find((o) => o.k === e.k);
    return !(older && older.to === e.to && older.from === e.from);
  });
  const evs = real.map((e) => ({ k: e.k, from: e.from ? idOf(e.from) : null, to: idOf(e.to), at: e.at ? e.at.toMillis() : Date.now() }));
  A.live = { raceId, code: race.inviteCode, owner: race.ownerUid === uid, ownerUid: race.ownerUid, me: uid, startYmd: race.startAt ? new Date(race.startAt.toMillis() + 2 * 36e5).toISOString().slice(0, 10) : '', races, recent, sug, jerseys, events: evs, banter };

  $('grpName').textContent = `${race.name} · ${parts.length} ${parts.length === 1 ? 'racer' : 'racers'}`;
  $('sportSel').hidden = true;
  const sel = $('raceSel');
  sel.hidden = races.length < 2;
  sel.innerHTML = races.map((r) => `<option value="${r.id}" ${r.id === raceId ? 'selected' : ''}></option>`).join('');
  [...sel.options].forEach((o, i) => { o.textContent = races[i].name; });
  A.meUI();
  A.all3();
}

function stopRace() { unsubRace.forEach((u) => u()); unsubRace = []; banter = []; seenBanter = null; race = null; parts = []; entries = []; sugRaw = null; events = []; seenEvent = null; }
function stopAll() { stopRace(); unsubUser.forEach((u) => u()); unsubUser = []; Object.values(mineUnsub).forEach((u) => u()); mineUnsub = {}; A.mine = {}; A.place = {}; A.myRaces = []; races = []; raceId = null; A.live = null; A.liveCh = null; }

let banter = [], seenBanter = null;
// My credited total, position and badges in every race I'm in, for the Home and Races lists.
let mineUnsub = {}, racers = {};
A.mine = {};
A.place = {};
// Position uses the same handicapped totals as the leaderboard. No position until someone has scored.
function placeIn(r) {
  const list = racers[r.id] || [], f = r.hc && r.hc.on && r.hc.f ? r.hc.f : {};
  const val = (p) => (f[p.uid] || 1) * p.total, me = list.find((p) => p.uid === uid);
  const scored = me && list.some((p) => p.total > 0);
  return {
    pos: scored ? 1 + list.filter((p) => val(p) - val(me) > 1e-6).length : 0,
    n: list.length || (r.memberUids || []).length,
    badges: Object.entries(r.jerseys || {}).filter(([, h]) => h && h.id === uid).map(([k]) => k),
  };
}
function setPlaces() { A.place = Object.fromEntries(races.map((r) => [r.id, placeIn(r)])); }
function watchMyTotals() {
  const ids = new Set(races.map((r) => r.id));
  for (const id of Object.keys(mineUnsub)) if (!ids.has(id)) { mineUnsub[id](); delete mineUnsub[id]; delete A.mine[id]; delete racers[id]; }
  for (const r of races) {
    if (mineUnsub[r.id]) continue;
    mineUnsub[r.id] = onSnapshot(collection(db, 'races', r.id, 'participants'), (s) => {
      racers[r.id] = s.docs.map((d) => ({ uid: d.id, total: d.data().total || 0 }));
      A.mine[r.id] = (racers[r.id].find((p) => p.uid === uid) || { total: 0 }).total;
      setPlaces();
      A.homeUpd && A.homeUpd();
    }, () => {});
  }
  A.myRaces = races;
  setPlaces();
  A.homeUpd && A.homeUpd();
}
A.switchRace = (id) => { if (id && id !== raceId) watchRace(id); };
function watchRace(id) {
  if (id === raceId && race) return;
  stopRace();
  raceId = id;
  try { localStorage.setItem(RACE_KEY, id); } catch (_) {}
  const ref = doc(db, 'races', id);
  const fail = (e) => { console.error(e); A.toast('Lost connection to the race: ' + friendly(e)); };
  unsubRace.push(onSnapshot(ref, (s) => { race = s.exists() ? s.data() : null; rebuild(); }, fail));
  unsubRace.push(onSnapshot(collection(ref, 'participants'), (s) => { parts = s.docs.map((d) => ({ uid: d.id, ...d.data() })); rebuild(); }, fail));
  // Every entry, not a recent window: totals on the race page add these up, and journeys run for months.
  unsubRace.push(onSnapshot(collection(ref, 'entries'),
    (s) => { entries = s.docs.map((d) => d.data()); rebuild(); }, fail));
  unsubRace.push(onSnapshot(query(collection(ref, 'banter'), orderBy('at', 'desc'), limit(100)), (s) => {
    banter = s.docs.map((d) => {
      const b = d.data();
      return { id: d.id, uid: b.uid, who: b.uid === uid ? 'me' : idOf(b.uid), mine: b.uid === uid, n: b.name || 'Racer', text: b.text || '', at: b.at ? b.at.toMillis() : Date.now() };
    });
    const newest = banter[0];
    if (seenBanter && newest && newest.id !== seenBanter && !newest.mine && document.body.dataset.scr !== 'banter') {
      A.toast(newest.n.split(' ')[0] + ': ' + newest.text.slice(0, 80));
    }
    seenBanter = newest ? newest.id : '-';
    if (A.live) { A.live.banter = banter; A.btUpdate && A.btUpdate(); }
  }, fail));
  unsubRace.push(onSnapshot(query(collection(ref, 'events'), orderBy('at', 'desc'), limit(20)), (s) => {
    events = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    const newest = events[0];
    if (seenEvent && newest && newest.id !== seenEvent && (newest.to === uid || newest.from === uid)) {
      const name = ({ yellow: 'Race Leader', polka: 'King of the Mountains', green: 'Mr Consistent', white: 'Most Improved', red: 'Iron Legs', steps: 'Hot Stepper', lantern: 'Lanterne Rouge' }[newest.k] || 'a') + ' badge';
      const who = (u) => (parts.find((p) => p.uid === u) || { name: 'Someone' }).name.split(' ')[0];
      A.toast(newest.to === uid ? 'You took the ' + name + (newest.from ? ' from ' + who(newest.from) : '') + '!' : who(newest.to) + ' just took your ' + name);
    }
    if (newest) seenEvent = newest.id;
    rebuild();
  }, fail));
  call('suggestHandicaps', { raceId: id }).then((d) => { sugRaw = d; rebuild(); }).catch(() => {});
}

// ---------- Phone sync (Race Yah Sync Android app) ----------
const $id = (i) => document.getElementById(i);
let linking = false;
// Makes a one-time link that opens the Race Yah Android app's sync screen, signed in as this user.
async function syncDeepLink() {
  const { token } = await call('createSyncToken', { label: 'Android phone' });
  return 'raceyah://link?t=' + encodeURIComponent(token);
}
async function linkPhone() {
  if (!uid) { A.toast('Sign in first'); A.obOpen('welcome'); return; }
  if (linking) return;
  linking = true;
  try {
    const { token } = await call('createSyncToken', { label: 'Android phone' });
    const url = 'raceyah://link?t=' + encodeURIComponent(token);
    const btn = $id('phoneLink');
    btn.outerHTML = '<a class="pb alt" id="phoneLink" href="' + url + '">Open Race Yah Sync to finish</a>';
    $id('phoneState').textContent = 'Tap Open Race Yah Sync on the phone where the app is installed. The link only works on that phone.';
    if (/Android/i.test(navigator.userAgent)) location.href = url;
  } catch (e) { A.toast('Could not link: ' + friendly(e)); }
  linking = false;
  if (location.hash === '#link-device') history.replaceState(null, '', location.pathname + '#log');
}
// ---------- Apple Health (inside the iPhone app) ----------
// Reads new workouts and daily steps whenever the app is opened, and posts them like the Android app.
const INGEST_URL = 'https://africa-south1-raceyah.cloudfunctions.net/ingestWorkouts';
const HK_KEY = 'raceyah.hk';
let hkBusy = false;
const hkGet = () => { try { return JSON.parse(localStorage.getItem(HK_KEY) || '{}'); } catch (_) { return {}; } };
const hkSet = (v) => { try { localStorage.setItem(HK_KEY, JSON.stringify(v)); } catch (_) {} };
const hkSay = (t) => { const e = $id('phoneState'); if (e) e.textContent = t; };
// Signed out: this phone must stop sending workouts to the old account.
function hkStop() { if (HK) HK.background({ token: '' }).catch(() => {}); }
async function hkSync(manual) {
  if (!HK || !uid || hkBusy) return;
  let st = hkGet();
  if (st.uid !== uid) st = { uid };
  if (!manual && st.last && Date.now() - st.last < 10 * 60e3) return;
  hkBusy = true;
  try {
    const av = await HK.available();
    if (!av.available) { hkSay('Apple Health isn\u2019t available on this device.'); return; }
    if (!st.asked || manual) { await HK.authorize(); st.asked = true; hkSet(st); }
    if (!st.token) { st.token = (await call('createSyncToken', { label: 'iPhone' })).token; hkSet(st); }
    if (manual) hkSay('Reading Apple Health\u2026');
    const now = Date.now();
    const since = st.last ? st.last - 2 * DAY : now - 30 * DAY;
    const r = await HK.read({ since });
    const res = await fetch(INGEST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + st.token },
      body: JSON.stringify({ platform: 'ios', workouts: r.workouts || [], days: r.days || [] }),
    });
    if (res.status === 401) { delete st.token; hkSet(st); hkSay('Sync link expired. Tap Sync now to link again.'); return; }
    if (!res.ok) { hkSay('Sync failed (' + res.status + '). It will try again next time you open Race Yah.'); return; }
    const out = await res.json();
    st.last = now; hkSet(st); setSync(now);
    // From here the app keeps syncing by itself while it's closed (HealthSync in RaceYahHealth.swift).
    HK.background({ token: st.token }).catch(() => {});
    if (manual) A.toast('Synced: ' + (out.added || 0) + ' new workout' + (out.added === 1 ? '' : 's'));
  } catch (e) {
    hkSay('Apple Health sync failed: ' + friendly(e));
  } finally { hkBusy = false; }
}
if (NATIVE) document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') hkSync(false); });

// Sync status: 'none' (never synced), 'stale' (nothing for 2+ days) or 'ok'. Drives the red bar.
function setSync(last) {
  const age = last ? Date.now() - last : Infinity;
  A.sync = { state: !last ? 'none' : age > 2 * 864e5 ? 'stale' : 'ok', last };
  A.syncBar && A.syncBar();
}
// ---------- Garmin Connect ----------
// Sign-in happens on Garmin's own page; the server (functions/garmin.js) finishes the link and Garmin pushes from there.
async function garminConnect() {
  const b = $id('garminGo');
  if (b) b.disabled = true;
  try { location.href = (await call('garminStart', {})).url; }
  catch (e) { A.toast('Could not connect Garmin: ' + friendly(e)); }
  finally { if (b) b.disabled = false; }
}
async function garminDisconnect() {
  if (!confirm('Disconnect Garmin? New activities stop coming in directly. Workouts already in your races stay.')) return;
  try { await call('garminDisconnect', {}); A.toast('Garmin disconnected'); }
  catch (e) { A.toast('Could not disconnect: ' + friendly(e)); }
}
// Same list as GARMIN_TRIAL in functions/index.js, which is the one that enforces it.
const GARMIN_TRIAL = ['gordonza@gmail.com'];
function garminUI(g) {
  A.garminOk = !GARMIN_TRIAL || GARMIN_TRIAL.includes(String(auth.currentUser?.email || '').toLowerCase());
  const on = !!(g && g.linked), b = $id('garminGo'), t = $id('garminState');
  A.garmin = on;
  if (!b || !t) return;
  $id('garminCard').hidden = !(on || A.garminOk);
  b.textContent = on ? 'Disconnect' : 'Connect Garmin';
  b.classList.toggle('alt', on);
  b.onclick = on ? garminDisconnect : garminConnect;
  if (!on) { t.textContent = 'Have a Garmin watch? Connect it once and every activity arrives by itself, without your phone doing anything.'; return; }
  const off = g.activity === false ? ' Activities are switched OFF in Garmin Connect: open Connected Apps there, choose Race Yah and turn them on.' : '';
  const ms = g.lastSync ? Date.now() - g.lastSync.toMillis() : 0, mins = Math.round(ms / 60000);
  t.textContent = '\u2713 Connected. ' + (g.lastSync ? 'Last heard from Garmin ' + (mins < 2 ? 'just now' : mins < 90 ? mins + ' min ago' : mins < 2880 ? Math.round(mins / 60) + ' h ago' : Math.round(mins / 1440) + ' days ago') + '.'
    : 'Your next activity arrives after your watch syncs.') + off;
}

function watchPhone() {
  const card = $id('phoneCard');
  if (!card) return;
  card.hidden = false;
  $id('phoneLink').onclick = linkPhone;
  if (NATIVE) {
    $id('phoneGet').hidden = true;
    card.querySelector('b').textContent = 'Apple Health sync';
    hkSay('Workouts from your Apple Watch, Garmin, Strava and other apps that save to Apple Health come in by themselves through the day, and each time you open Race Yah.');
    $id('phoneLink').textContent = 'Sync now';
    $id('phoneLink').onclick = () => hkSync(true);
    hkSync(false);
  }
  unsubUser.push(onSnapshot(doc(db, 'users', uid, 'private', 'sync'), (s) => {
    const dd = s.exists() ? s.data() : {};
    garminUI(dd.garmin);
    const last = Math.max(dd.garmin && dd.garmin.linkedAt ? dd.garmin.linkedAt.toMillis() : 0, dd.phone && dd.phone.lastSync ? dd.phone.lastSync.toMillis() : 0, dd.garmin && dd.garmin.lastSync ? dd.garmin.lastSync.toMillis() : 0, NATIVE ? (hkGet().last || 0) : 0);
    setSync(last);
    const ph = dd.phone;
    if (!ph || !ph.lastSync || linking) return;
    const mins = Math.round((Date.now() - ph.lastSync.toMillis()) / 60000);
    const ago = mins < 2 ? 'just now' : mins < 90 ? mins + ' min ago' : Math.round(mins / 60) + ' h ago';
    $id('phoneState').textContent = '\u2713 Phone linked. Last sync ' + ago + ' \u00b7 ' + (ph.added || 0) + ' workouts sent so far.'
      + (ph.background === false ? ' Background sync is OFF, so it only syncs when you open the app. Tap Link this phone and allow background access.' : '');
  }, () => {}));
  if (location.hash === '#link-device') linkPhone();
}

// ---------- After sign-in: races, invites, own workouts ----------

async function afterSignIn(opts = {}) {
  unsubUser.forEach((u) => u());
  unsubUser = [];
  const code = inviteCode();
  if (code && !joining) {
    joining = true;
    try {
      const r = await call('joinRace', { code });
      A.toast('You\u2019re in: ' + r.name);
      history.replaceState(null, '', location.pathname + '#race');
      try { localStorage.setItem(RACE_KEY, r.raceId); } catch (_) {}
    } catch (e) { A.toast(friendly(e)); }
    joining = false;
  }
  watchPhone();
  unsubUser.push(onSnapshot(
    query(collection(db, 'races'), where('memberUids', 'array-contains', uid), orderBy('createdAt', 'desc')),
    async (s) => {
      races = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      watchMyTotals();
      if (!races.length) {
        // No race yet: only start one for the challenge the person picked. Otherwise show the challenge picker.
        const base = opts.pick && A.all().find((c) => c.id === opts.pick && !c.live);
        if (base && !creating) {
          creating = true;
          try { const r = await call('createRace', { challenge: toServer(base), rules: A.getSt().rules[base.id] || {} }); watchRace(r.raceId); location.hash = 'home'; }
          catch (e) { A.toast('Could not create your race: ' + friendly(e)); }
          creating = false;
          return;
        }
        if (creating) return;
        A.noRace = true; A.live = null; A.liveCh = null;
        $('grpName').textContent = 'No race yet';
        A.all3(); A.show && A.show();
        return;
      }
      A.noRace = false;
      let want = null;
      try { want = localStorage.getItem(RACE_KEY); } catch (_) {}
      watchRace(races.some((r) => r.id === want) ? want : races[0].id);
      rebuild();
    },
    (e) => { console.error(e); A.toast('Could not load your races: ' + friendly(e)); },
  ));
  unsubUser.push(onSnapshot(
    query(collection(db, 'workouts'), where('uid', '==', uid), orderBy('startAt', 'desc'), limit(40)),
    (s) => {
      recent = s.docs.map((d) => { const w = d.data(); return { sport: w.sport, km: w.km, steps: w.steps, up: w.up, dn: w.dn, min: w.min, manual: w.manual, src: w.source, device: w.device, ago: w.startAt ? daysAgo(w.startAt) : 0, at: w.startAt ? w.startAt.toMillis() : 0 }; });
      A.recent = recent;
      if (A.live) { A.live.recent = recent; A.all3(); } else A.homeUpd && A.homeUpd();
    },
    (e) => { console.error(e); A.toast('Could not load your workouts: ' + friendly(e)); },
  ));
}

// ---------- Auth ----------

if (!NATIVE) getRedirectResult(auth).catch((e) => A.toast('Google sign-in failed: ' + friendly(e)));

onAuthStateChanged(auth, async (u) => {
  if (!u) { uid = null; stopAll(); A.setUser(null); $('grpName').textContent = 'Race Yah'; A.obOpen('welcome'); return; }
  uid = u.uid;
  let snap;
  try { snap = await getDoc(doc(db, 'users', uid)); } catch (e) { A.bootDone && A.bootDone(); A.toast('Could not load your profile: ' + friendly(e)); return; }
  if (!snap.exists()) {
    A.OB.method = 'google';
    A.OB.draft = { ...A.OB.draft, name: u.displayName || '', photo: u.photoURL || '' };
    A.obOpen('profile');
    return;
  }
  A.setUser({ ...snap.data(), method: methodOf(u), email: u.email || '' });
  if (snap.data().termsV !== A.TERMS_V) { A.OB.gate = true; A.obOpen('terms'); return; }
  A.obClose();
  afterSignIn();
});

// ---------- Actions the page calls ----------

const methodOf = (u) => (u && u.providerData.some((p) => p.providerId === 'apple.com') ? 'apple' : 'google');
const cancelled = (e) => /cancel|1001|12501/i.test(String((e && (e.code || e.message)) || ''));

A.backend = {
  async google() {
    if (NATIVE) {
      try {
        const r = await FA.signInWithGoogle();
        await signInWithCredential(auth, GoogleAuthProvider.credential(r.credential.idToken, r.credential.accessToken));
      } catch (e) { if (!cancelled(e)) A.toast('Google sign-in failed: ' + friendly(e)); }
      return;
    }
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try { await signInWithPopup(auth, provider); }
    catch (e) {
      if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) {
        await signInWithRedirect(auth, provider);
      } else if (e.code !== 'auth/popup-closed-by-user') {
        A.toast('Google sign-in failed: ' + friendly(e));
      }
    }
  },

  async apple() {
    if (!NATIVE) { A.toast('Sign in with Apple works in the iPhone app. Use Google here.'); return; }
    try {
      const r = await FA.signInWithApple();
      const cred = new OAuthProvider('apple.com').credential({ idToken: r.credential.idToken, rawNonce: r.credential.nonce });
      // Apple shares the name only the first time, so keep it for the profile step.
      const nm = r.user && r.user.displayName;
      if (nm) A.OB.draft.name = nm;
      await signInWithCredential(auth, cred);
    } catch (e) { if (!cancelled(e)) A.toast('Apple sign-in failed: ' + friendly(e)); }
  },

  async deleteAccount() {
    if (!uid) return;
    A.toast('Deleting your account\u2026');
    try {
      await call('deleteAccount', {});
      try { localStorage.removeItem(RACE_KEY); localStorage.removeItem(HK_KEY); } catch (_) {}
      hkStop();
      if (NATIVE) FA.signOut().catch(() => {});
      await signOut(auth).catch(() => {});
      A.toast('Your account and workouts are deleted.');
      location.hash = 'home';
    } catch (e) { A.toast('Could not delete your account: ' + friendly(e)); }
  },

  syncHealth: (manual) => hkSync(manual),
  native: NATIVE,
  async connectSync() {
    if (NATIVE) { await hkSync(true); return 'ios'; }
    try { const url = await syncDeepLink(); location.href = url; return 'android'; }
    catch (e) { A.toast('Could not start sync: ' + friendly(e)); return ''; }
  },

  async sendBanter(text) {
    if (!uid || !raceId) throw new Error('Not in a race');
    const t = String(text).trim().slice(0, 500);
    if (!t) return;
    await addDoc(collection(db, 'races', raceId, 'banter'), { uid, name: (A.getSt().user?.name || 'Racer').slice(0, 60), text: t, at: serverTimestamp() });
  },
  async leaveRace() {
    if (!uid || !raceId) { alert('Could not leave: no challenge is open. Open the challenge and try again.'); return; }
    const id = raceId;
    stopRace(); raceId = null;
    try { localStorage.removeItem(RACE_KEY); } catch (_) {}
    A.toast('Leaving\u2026');
    try {
      const r = await Promise.race([
        call('leaveRace', { raceId: id }),
        new Promise((_, no) => setTimeout(() => no(new Error('No reply from the server after 25 seconds')), 25000)),
      ]);
      // Drop it from the lists straight away rather than waiting for the database to catch up.
      races = races.filter((x) => x.id !== id);
      if (mineUnsub[id]) { mineUnsub[id](); delete mineUnsub[id]; }
      delete A.mine[id];
      A.myRaces = races;
      A.toast(r.deleted ? 'You left, and the challenge was closed.' : 'You left the challenge.');
      location.hash = 'home';
      if (races.length) watchRace(races[0].id);
      else { A.noRace = true; A.live = null; A.liveCh = null; A.all3(); A.show && A.show(); }
      A.homeUpd && A.homeUpd();
    } catch (e) {
      console.error('leaveRace', e);
      alert('Could not leave the challenge: ' + friendly(e) + '\n\nPlease try again, and send this message to us if it keeps happening.');
      watchRace(id);
    }
  },
  async deleteBanter(id) { await deleteDoc(doc(db, 'races', raceId, 'banter', id)); },

  async finish({ name, country, photo, pick, terms }) {
    if (!uid) { A.toast('Sign in with Google first'); A.obOpen('welcome'); return; }
    if (terms !== A.TERMS_V) { A.toast('Please accept the terms first'); A.obOpen('terms'); return; }
    try {
      await setDoc(doc(db, 'users', uid), { name, country, photo: photo || '', termsV: terms, termsAt: serverTimestamp(), dataConsent: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } catch (e) { A.toast('Could not save your profile: ' + friendly(e)); return; }
    A.setUser({ name, country, photo, method: methodOf(auth.currentUser), email: auth.currentUser?.email || '' });
    A.obClose();
    A.toast('Welcome, ' + name.split(' ')[0] + '!');
    afterSignIn({ pick });
  },

  // Someone who signed up before the current terms accepts them.
  async acceptTerms(v) {
    try { await updateDoc(doc(db, 'users', uid), { termsV: v, termsAt: serverTimestamp(), dataConsent: true, updatedAt: serverTimestamp() }); }
    catch (e) { A.OB.gate = true; A.toast('Could not save that: ' + friendly(e)); return; }
    A.setUser({ ...A.getSt().user, termsV: v });
    A.obClose();
    A.toast('Thanks. Race on!');
    afterSignIn();
  },

  async saveProfile({ name, country, photo }) {
    try { await setDoc(doc(db, 'users', uid), { name, country, photo: photo || '', updatedAt: serverTimestamp() }, { merge: true }); }
    catch (e) { A.toast('Could not save your profile: ' + friendly(e)); }
  },

  async addWorkout(w) {
    const steps = w.sport === 'steps';
    try {
      await addDoc(collection(db, 'workouts'), {
        uid, sport: w.sport,
        km: steps ? 0 : Math.round((+w.km || 0) * 100) / 100,
        steps: steps ? Math.round(+w.steps || 0) : 0,
        up: Math.round(+w.up || 0), dn: Math.round(+w.dn || 0), min: Math.round(+w.min || 0),
        startAt: serverTimestamp(), source: 'Manual', manual: true, createdAt: serverTimestamp(),
      });
      A.toast('Logged. Scoring it now\u2026');
    } catch (e) { A.toast('Could not log that workout: ' + friendly(e)); }
  },

  async updateRace(patch) {
    if (!raceId) return;
    // Just switched races: the page still shows the previous one, so its rules must not land on this one.
    if (!A.live || A.live.raceId !== raceId) { A.toast('Still loading this race. Try again in a moment.'); return; }
    const p = { ...patch, updatedAt: serverTimestamp() };
    if (p.hc) p.hc = { on: !!p.hc.on, f: Object.fromEntries(Object.entries(p.hc.f || {}).map(([id, k]) => [uidOf(id), k])) };
    try { await updateDoc(doc(db, 'races', raceId), p); A.toast(patch.hc ? (patch.hc.on ? 'Handicaps on' : 'Straight race') : patch.name ? 'Race renamed' : 'Rules updated. Standings are being recalculated.'); }
    catch (e) { A.toast(race && race.status !== 'open' ? 'Rules are locked once the race is live' : 'Could not update the race: ' + friendly(e)); }
  },

  async removeMember(who) {
    if (!raceId) return;
    try { await call('removeMember', { raceId, uid: who }); A.toast('Removed from the race'); }
    catch (e) { A.toast('Could not remove them: ' + friendly(e)); }
  },

  async newRace(c) {
    A.toast('Setting up ' + c.name + '\u2026');
    try {
      const r = await call('createRace', { challenge: toServer(c), rules: A.getSt().rules[c.id] || {} });
      A.noRace = false;
      watchRace(r.raceId);
      A.rtSet && A.rtSet('over');
      location.hash = 'race';
      A.toast('Challenge ready. Tap Invite mates to send the link.');
    } catch (e) { A.toast('Could not create the race: ' + friendly(e)); }
  },

  garminConnect,
  signOut() { try { localStorage.removeItem(RACE_KEY); } catch (_) {} hkStop(); if (NATIVE) FA.signOut().catch(() => {}); signOut(auth); },
};

$('raceSel').addEventListener('change', (e) => watchRace(e.target.value));
window.addEventListener('hashchange', () => { if (uid && inviteCode()) afterSignIn(); else if (uid && location.hash === '#link-device') linkPhone(); });
