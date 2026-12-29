# Is It Good? · Surf forecast

[Live app](https://isitgood-surf.vercel.app) · [GFS workflow](https://github.com/lancetdenes/isitgood-surf/actions/workflows/update-gfs.yml) · [Incident review, recovery and refactor plan](docs/forecast-reliability.md)

Vercel serves the app and API. GitHub Actions transforms NOAA forecasts and
publishes to Cloudflare R2. The public manifest selects the current cycle.

The world map opens without markers. Searching, tapping or opening a
ranking shows one dot for the selected forecast. Closing it clears the dot.
The `/world` and [New York](https://isitgood-surf.vercel.app/new-york) links
still work for existing bookmarks. Both maps show hourly spot ratings and
three daily summaries. A click on the map projects onto the nearest ocean
shoreline between GSHHG vertices. The marker is an unlabeled dot. The
forecast shows its coordinates and, when available, a nearby name.
Selecting a name or ranked row still opens that exact break. The world map
and New York share the same detailed coastline download and segment index.

The forecast stays beside the map on wider screens and below it on phones.
Day and week plots share a cursor with the map. Both axes start at zero and
use the same limits across the visible week. Quiet weeks can use 3 ft and
5 mph ceilings. The seven day bars keep a minimum ceiling of 12 ft so a
small day still looks small. The numbers under each day show height and
quality at its best-rated local hour. Bearings describe where waves or wind
come from. Arrows show travel. Calm hours have no wind arrow.
The inset describes offshore waves as Small under 3 ft, Medium from 3 to
under 6 ft, Large from 6 to under 12 ft and Very large from 12 ft up.
These are display bands for offshore height. Breaking surf heights can differ.
Spot views use local time.

Where it’s pumping keeps the list, map and forecast together. Select a row
or use the up and down arrow keys within the list to see the exact location
and model hour. The list keeps its filters, page and scroll position.
Closing the list leaves the chosen forecast open.
Weekly ranking tables label peaks in Eastern time. See the
[rating review](docs/rating-review.md) for the scoring comparison.
The [classic tools](https://isitgood-surf.vercel.app/classic) retain buoys
and swell partitions.

The wind and wave maps use separate color scales shared by the legend and
weekly charts. The world map holds adjacent frames in memory. At 32× or
higher zoom, after motion stops, it can read the visible cells for all
hours from `points.bin` (up to 1.8 MB). This optimization is skipped on
data-saver or 2G connections. The regular grids remain the fallback.

Regenerate the world overview from the shipped GSHHG binary with
`node data/scripts/build-world-coast.mjs`. Time zones and night labels use
vendored tz-lookup 6.1.25 and SunCalc 1.9.0 with ESM exports. Their licenses
are included alongside the sources under `public/vendor`.

Each cycle builds `bight.json` and `rankings.json` from the grids with
`data/scripts/build-outlook.mjs`. The publishing job checks both downloads
before updating the manifest. The homepage fetches rankings on first use.

## Development

Use a recent Node release (22.14+), Python 3, Bash, gzip and jq. From the repo root run
`npm ci`, then `npm test`. Tests generate demo fixtures on a fresh checkout. Two
offshore tests use a real local GFS grid and skip if none is available.

Run `npm start` to serve existing local grids or `npm run demo` to regenerate
demo data and start the app. With the local server running, `npm run test:forecast`
uses system Chrome to exercise delayed and expired forecasts, small screens,
the homepage and rankings, swell layers and a spot forecast. It loads the external base map.


To add the two homepage files to an existing local run without regenerating
it, run `node data/scripts/build-outlook.mjs data/gfs/YYYYMMDD_HHz` with
your cycle directory. Use `data/demo` for existing demo grids.

## Data sources

- **Coastline (high-res)**: GSHHG 2.3.7 (Wessel & Smith, 1996; continuously maintained) — distributed under LGPL v3. Source: https://www.soest.hawaii.edu/pwessel/gshhg/
- **Coastline (fallback)**: Natural Earth 10m physical coastline — public domain.
- **Weather data**: NOAA GFS / NCEP (public domain).

## Spot media uploads (v1)

Users can upload photos and ≤30s clips of spots, stamped with capture time +
location (EXIF-verified where possible). Design: `SPEC-spot-media-uploads.md`;
implementation plan: `PLAN-spot-media-uploads.md`.

- **Backend**: Vercel functions under `api/` (magic-link auth, presigned R2
  uploads, nearby-media list, reports, admin moderation). Metadata in Neon
  Postgres, media files in the existing R2 bucket under `media/`.
- **Setup**: copy `.env.example` → `.env`, fill values (Neon `DATABASE_URL`,
  Resend key, R2 credentials, `SESSION_SECRET` via `openssl rand -hex 32`,
  `ADMIN_EMAILS`), add the same vars to the Vercel project, allow `PUT` from
  the app origin in the R2 bucket's CORS settings, then run `npm run migrate`.
- **Feature gating**: the UI probes `/api/me` and hides all media features
  until the API responds, so the static site works unchanged before the
  backend is provisioned.
- **Quotas**: 10 uploads/day/user, 3 magic links/hour/email, 3 signups/day/IP,
  20 reports/day/IP; 3 distinct-IP reports flag media for review.
- **Admin**: `/admin.html` (requires a session whose email is in `ADMIN_EMAILS`).
- **Tests**: `npm run test:api` (27 unit tests, no external services needed).
