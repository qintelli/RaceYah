// One-off: give races made before start dates existed a start date of their creation day (SAST),
// which makes the server rebuild them from midnight so same-day workouts count.
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'raceyah' });
const db = admin.firestore();
(async () => {
  const snap = await db.collection('races').get();
  for (const d of snap.docs) {
    const r = d.data();
    if (r.rules && r.rules.start) continue;
    const ymd = new Date(r.startAt.toMillis() + 2 * 36e5).toISOString().slice(0, 10);
    await d.ref.update({ 'rules.start': ymd });
    console.log('set start', d.id, r.name, ymd);
  }
  console.log('FIX_DONE');
})().catch((e) => { console.error(e.message); process.exit(1); });
