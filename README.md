# Race Yah

Race your mates up Everest, across the Atlantic or the length of Africa. Pick an epic challenge, log or sync your workouts, and watch everyone move along the route on a 3D globe.

This is a working prototype: one self-contained web page with sample mates and workouts.

## Features

- **Sign-in and onboarding (demo):** Google, Apple or phone-number code, then profile (name, photo, country), watch connection and joining the race. Invite links (`#join-…`) drop new racers straight into a race. Nothing is sent anywhere yet; real auth comes with the Firebase backend.
- **Challenges:** Everest, Kilimanjaro, Row the Atlantic, Cape Town to Cairo, around the world and the Comrades up run. Each has its own elevation profile and map route.
- **AI challenge builder:** describe any epic and AI generates the route, target, metric and profile.
- **3D globe map:** fly to the route, follow yourself, or spin the globe. Every racer's marker is shown at their position.
- **Fair scoring:** published formulas, worked examples and race rules you can toggle (see below).
- **Handicaps:** suggested at the start of a race from each racer's 3-week baseline. The group chooses to use them or not.
- **Postcards:** every checkpoint you pass unlocks a postcard with a fact about the place, ready to send on WhatsApp or save as an image.
- **Weekly jerseys (Tour de France style):** Yellow (most credit), King of the Mountains polka dot (most climb), Green (most active days), White (most improved on own baseline), Most aggressive red bib (longest workout) and the Lanterne rouge (last, buys the coffees). One jersey per rider, as in the Tour. Jersey tags show next to names, with weekly group stats and a WhatsApp stage report.
- **Leaderboards:** group and global, with the gap to the racer ahead and an estimated finish date.
- **Sharing:** WhatsApp race updates and invites.
- **Sync status:** last-synced time for Garmin, Apple Health and Health Connect, with a 14-day backfill on connect (simulated in the prototype).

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

Single-sport races skip the multipliers and count every km or metre 1:1. Manual entries are capped at 3,000 vertical metres a day.

## Data sources

| Source                           | Status | Notes |
|----------------------------------|--------|-------|
| Garmin Connect                   | Primary | Activity API via the Garmin Connect Developer Program (approval needed). |
| Apple Health                     | Needs iOS app | HealthKit is on-device only. |
| Samsung Health / Health Connect  | Needs Android app | Read via Android Health Connect. |
| Strava                           | Own view only | Strava's API terms only allow an athlete's data to be shown to that athlete, so it can't feed shared leaderboards. |
| GPX / FIT / TCX upload           | Later phase | Checked and de-duplicated against synced activities. |

## Files

- `index.html`: the whole app (HTML, CSS and JavaScript)
- `land.json`, `borders.json`: simplified coastlines and borders from Natural Earth via [world-atlas](https://github.com/topojson/world-atlas), for the globe

## Run locally

Serve the folder with any static server, for example:

```
python3 -m http.server 8000
```

Then open http://localhost:8000. The AI builder and image saving only work inside Claude; everything else runs in any browser.

## Next steps

- Backend with accounts, invite links and real groups
- Garmin, HealthKit and Health Connect integrations
- Native iOS and Android apps (needed for Apple Health and Health Connect)
- Satellite imagery and 3D terrain on the map (Mapbox or Cesium)
