// One-off cleanup: remove duplicate daily-step workouts (keep the one the sync state points at),
// then re-score every race so altitude-as-climb is ignored. Deletions re-score races through onWorkoutDeleted.
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'raceyah' });
const db = admin.firestore();
(async () => {
  const users = await db.collection('users').get();
  let removed = 0;
  for (const u of users.docs) {
    const st = (await db.doc(`users/${u.id}/private/hcsteps`).get()).data() || {};
    const keep = new Set(Object.values(st).map((v) => v.doc));
    const ws = await db.collection('workouts').where('uid', '==', u.id).get();
    for (const w of ws.docs) {
      if (w.id.startsWith('hcs_') && !keep.has(w.id)) { await w.ref.delete(); removed++; console.log('removed duplicate', w.id, w.data().steps); }
    }
  }
  const races = await db.collection('races').get();
  for (const r of races.docs) await r.ref.update({ 'rules._rescore': Date.now() });
  console.log('removed', removed, 'rescored races', races.size, 'CLEAN_DONE');
})().catch((e) => { console.error(e.message); process.exit(1); });
