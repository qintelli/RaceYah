# Race Yah


The app runs in two modes:

- **Demo mode** (no Firebase config): sample mates and workouts, everything stays in the browser.
- **Android app** (`android/`): one app. Race Yah opens full screen as a Trusted Web Activity (verified by `public/.well-known/assetlinks.json`, so Google sign-in works), and the built-in sync reads Health Connect (Garmin, Samsung Health, Coros and more) and posts new workouts and daily steps every hour. Download: https://github.com/qintelli/RaceYah/releases/latest/download/RaceYah.apk
- **Start:** new racers pick their first challenge; nothing is created by default.
- **Challenge library** (`public/library.js`): 41 challenges plus your own (KML or GPX route, set distance, or most km by a date): 4 running ultras, 10 walks and hikes, 10 cycling races, 10 iconic journeys, Cape to Cairo, North Pole to South Pole, Everest, Kilimanjaro, the Atlantic row, the equator lap, and Rack 'em and Stack 'em (open race: most km by an end date the organiser picks). Filter by type and by category (Sprint to 50 km, Adventure 50-150, Endurance 150-500, Epic 500-1,500, Legendary over 1,500). Routes, distances, climb and checkpoints are indicative and need verifying; race names, logos and photos need a trademark check before commercial use.
- **Share pictures to WhatsApp:** Send update (standings card), the badge report, your profile badges and every postcard go out as images through the phone's share menu, with the text as caption. Where the browser can't share files, the image is saved and WhatsApp opens with the text.
- **Race settings (organiser):** rename the race, set the target, start date and end date (optional for journeys), choose the sports, scoring rules and handicap, remove racers, copy the invite link. Rule changes re-score every entry on the server (`onRaceUpdated`); `removeMember` takes someone out of a race.
- **Terms and consent:** `public/terms.html` (health and safety, assumption of risk, liability limits, POPIA privacy). Sign-up has a step that can't be skipped: 18+, acceptance of the terms with the risk notice shown up front (CPA section 49), and consent to process workout data. The accepted version is stored on the profile (`termsV`); bump `TERMS_V` in `index.html` to ask everyone to accept a new version. Have a lawyer review before commercial launch.
- **Finisher certificate:** a shareable PNG once you reach the target.
- **Map:** satellite imagery (Sentinel-2 cloudless 2016 by EOX, CC BY 4.0) with real-world routes between checkpoints (`VIA` in `public/index.html`): the overland road and Everest trek, the Marangu route, the trade-wind crossing, Cape-to-Cairo roads and the Durban to Pietermaritzburg road.
- **Screens:** Home dashboard, Race (map and full board), Badges, Log, and More (challenges, rules and sharing, postcards, phone sync, scoring, sources), switched from a bottom menu.
- **Live mode** (Firebase config filled in): Google sign-in, real races with invite links, workouts saved to Firestore, and scoring and live badges run on Cloud Functions.

## Features

- **Google sign-in and onboarding:** profile (name, photo, country), watch connection, then straight into a race. Invite links (`/#join-ABC234`) drop new racers into their mate's race.
- **Challenges:** Everest, Kilimanjaro, Row the Atlantic, Cape Town to Cairo, around the world and the Durban to Pietermaritzburg ultra, each with an elevation profile and a map route.
- **AI challenge builder:** describe any epic and AI generates the route, target, metric and profile (inside Claude only for now).
- **Fair scoring:** published formulas, worked examples and race rules the organiser can toggle (see below).
- **Handicaps:** suggested at the start of a race from each racer's 3-week baseline. The organiser chooses to use them or not.
- **Live badges:** Race Leader (crown), King of the Mountains (most climb), Mr Consistent (most active days), Most Improved (last 7 days against own baseline), Iron Legs (longest workout), Hot Stepper (most steps, each step counted once) and Lanterne Rouge (last, 3+ racers). A badge changes hands the moment someone overtakes and is held until someone strictly beats the holder. One person can hold several. Your profile badge rings your avatar in your badges' colours with a count.
- **Postcards:** every checkpoint you pass unlocks a postcard with a fact about the place, ready to send on WhatsApp.
- **Leaderboards:** group (live) and global (sample data for now), with the gap to the racer ahead and an estimated finish date.
- **Sharing:** WhatsApp race updates, invites and stage reports.

## Scoring

**Distance races (credited km):**

```
V = F × ( D + min( E × H / 100 , C × D ) )
```

D is actual km, H is positive climb in metres, F is the sport multiplier, E is the km credited per 100 m climbed, and C caps the climb bonus (50% of D by default). Descents are never credited in distance races.

**Climb races (vertical metres):**

```
VM = ascent × climb + descent × down + km × flat
```

| Sport           | F           | E | Climb | Down | Flat /km |
|-----------------|-------------|---|-------|------|----------|
| Run / trail     | 1.2         | 1 | 1     | 0.25 | 10       |
| Walk / hike     | 1           | 1 | 1     | 0.25 | 10       |
| Road cycling    | 1/3         | 1 | 0.5   | 0    | 2        |
| Mountain biking | 0.5         | 1 | 0.6   | 0    | 3        |
| Swimming        | 4           | 0 | 0     | 0    | 40       |
| Paddle / row    | 1.5         | 0 | 0     | 0    | 8        |
| Steps           | 1 per 1,300 | 0 | 1     | 0.25 | 10       |

Steps taken inside a run, walk or hike are taken off that day's step total (Johannesburg calendar day), so they never count twice. The watch's own step count is used when it sends one, otherwise about 1,000 steps a km for running and 1,300 for walking. Cycling, swimming and paddling have no steps to take off.

Single-sport races skip the multipliers and count every km or metre 1:1. Manual entries are capped at 3,000 vertical metres a workout. The engine lives in `functions/scoring.js` (server, with tests) and is mirrored in `public/index.html` (client). Change both together.

## Backend

Firebase, in Johannesburg (`africa-south1`):

| Piece | What it does |
|---|---|
| Authentication | Google sign-in |
| Firestore | Profiles, races, participants, race entries, weekly awards, workouts |
| Cloud Functions (2nd gen) | `createRace`, `joinRace`, `suggestHandicaps`, `onWorkoutCreated` / `onWorkoutDeleted` (copy each workout into the user's races and update totals), `onProfileUpdated`, live badge hand-overs after every workout, `garminStart` / `garminCallback` / `garminWebhook` / `garminDisconnect` |
| Hosting | Serves `public/` |

### Data model

```
users/{uid}                         name, photo, country
users/{uid}/private/sync            source sync state (functions only)
races/{raceId}                      name, challenge, rules, hc, ownerUid, memberUids[], inviteCode, status, startAt, endAt
races/{raceId}/participants/{uid}   name, photo, col, total, jerseys{} (badge hand-over counts)
races/{raceId}/entries/{workoutId}  copy of a workout that counts in this race, with its credit
races/{raceId}.jerseys              {yellow|polka|green|white|red|steps|lantern: {id, since, val}} (badge holders)
races/{raceId}/events/{eventId}     badge hand-overs: k, from, to, at
workouts/{workoutId}                uid, sport, km, steps, up, dn, min, startAt, source, manual
invites/{code}                      raceId (functions only)
```

### Security

`firestore.rules`: users write only their own profile and their own manual workouts (validated sport, ranges and a 14-day backdating limit). Race organisers can change rules and handicaps while the race is `open`. Standings, entries, awards and invites are written only by Cloud Functions, so nobody can edit their own total. Race data is readable only by race members.

## Setup (one time, about 20 minutes)

1. **Create the project:** [console.firebase.google.com](https://console.firebase.google.com) → Add project → name it (for example `race-yah`).
2. **Upgrade to the Blaze plan** (pay as you go). Cloud Functions need it. A small group stays inside the free allowances; set a budget alert of a few dollars to be safe.
3. **Firestore:** Build → Firestore Database → Create database → location **africa-south1 (Johannesburg)** → production mode.
4. **Google sign-in:** Build → Authentication → Get started → Sign-in method → Google → Enable. Under Settings → Authorized domains, add any custom domain you use later.
5. **Web app config:** Project settings → Your apps → Web (`</>`) → register `Race Yah` → copy the `firebaseConfig` values into `public/firebase-config.js`. This config is not secret.
6. **Project id:** put it in `.firebaserc` in place of `YOUR-FIREBASE-PROJECT-ID`.
7. **Deploy**, either way:
   - From a computer: `npm install -g firebase-tools`, `firebase login`, `cd functions && npm ci && cd ..`, then `firebase deploy`.
   - From GitHub on every push to `main`: in Google Cloud console → IAM → Service accounts, create a key for a service account with the **Firebase Admin**, **Cloud Functions Admin**, **Cloud Scheduler Admin**, **Artifact Registry Administrator**, **Service Usage Consumer** and **Service Account User** roles. In this repo's Settings → Secrets and variables → Actions, add the secret `FIREBASE_SERVICE_ACCOUNT` (the whole key JSON) and the variable `FIREBASE_PROJECT_ID`. The workflow in `.github/workflows/deploy.yml` then tests and deploys.

The app is then live at `https://<project-id>.web.app`.

## Local development

```
npm install -g firebase-tools
cd functions && npm ci && npm test && cd ..
firebase emulators:start
```

Open http://localhost:5000. Without a Firebase config the page runs in demo mode with any static server, for example `python3 -m http.server -d public 8000`.

## Not live yet

- **Garmin:** approved for the Garmin Connect Developer Program (Starter access, push only). `functions/garmin.js` holds the OAuth 2.0 PKCE link, the webhook and disconnect. Keys: GitHub Actions secrets `GARMIN_CLIENT_ID` and `GARMIN_CLIENT_SECRET`, written to `functions/.env` at deploy. In the Garmin portal set the redirect URL to `https://africa-south1-raceyah.cloudfunctions.net/garminCallback` and the activities, dailies, deregistrations and user permission endpoints to `https://africa-south1-raceyah.cloudfunctions.net/garminWebhook` (push).
- **Apple Health and Samsung Health / Health Connect:** need native iOS and Android apps (Capacitor or React Native wrapping this page works).
- **Strava:** its API terms only allow an athlete's data to be shown to that athlete, so it can never feed shared leaderboards.
- **Global leaderboard:** sample data. Needs a public opt-in and a periodic aggregation function.
- **AI challenge builder and postcard image saving:** use Claude's page features, so they only work inside Claude. Hosted, they need a small function calling an AI API, and the Web Share API.
- **Satellite imagery and 3D terrain** on the map (Mapbox or Cesium).

## Files

- `public/index.html`: the app (HTML, CSS and JavaScript)
- `public/backend.js`: live mode (Firebase Auth, Firestore, Functions)
- `public/firebase-config.js`: your Firebase web config
- `public/land.json`, `public/borders.json`: simplified coastlines and borders from Natural Earth via [world-atlas](https://github.com/topojson/world-atlas)
- `functions/`: Cloud Functions and the scoring engine with tests
- `firestore.rules`, `firestore.indexes.json`, `firebase.json`, `.firebaserc`: Firebase configuration
- `.github/workflows/deploy.yml`: test and deploy on push
