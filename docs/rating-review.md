# Surf rating and map review

## 29 December 2026

The hourly forecast and ranking publisher now call `rateFrame` in
`public/js/ratings.js`. The overall score is the weighted geometric mean of
the 0–10 wave and wind scores, with exponents 0.6 and 0.4. This preserves
the relative weights while giving zero incoming swell a score of zero.
Absent data stays unrated. Speed and relative wind angle vary continuously
between the offshore, cross-shore and onshore profiles. These profiles are
judgment calls. Testing against independent surf observations remains open.

| Test input with swell on axis | Previous | Revised |
| --- | ---: | ---: |
| 0.4 ft at 10 s, calm | 4.00 | 0.00 |
| 3 ft at 10 s, 7 mph offshore | 5.91 | 5.48 |
| 4 ft at 12 s, 5 mph offshore | 6.64 | 6.52 |
| 4 ft at 12 s, 34 mph offshore | 5.04 | 3.94 |
| 4 ft at 12 s, 65 mph offshore | 5.04 | 2.01 |
| 9 ft at 9 s, 32 mph onshore | 4.59 | 2.58 |

The four saved 20261228_12z forecast hours below contained 1,880 usable
named spot samples. The 10th, 50th and 90th percentiles were 2.05, 4.16
and 9.91 ft in offshore waves and 2.75, 8.67 and 19.76 mph in wind.
The revised 0–10 quality scores ranged from 0 to 8.43. The 25th, 50th
and 75th percentiles were 0.78, 3.15 and 4.70. The updated top 100 at
each hour produced 400 matches between ranking and panel scores when
supplied identical inputs. To repeat the score comparison, run
`node verify/ratings.mjs <grid-directory> 009 018 027 036`.

A published ranking file is immutable. For older cycles, the client reorders
the existing top 100 for each window using rounded preview data. The next
cycle ranks the complete set from the full grids and includes offshore
bearings. Rankings use native forecast hours. A spot's best hour may fall
between those samples, and exact point data can change a rounded preview.

The geometry check still found differences of at least 90° at 111 of 464
spots with a usable nearby shoreline. The inset flags these and shows
both compass directions. No stored bearing changed. To inspect the flags,
set `SPOT_REVIEW_FILE` to a new output JSON path when running the comparison.
A reef and the closest shoreline may have different exposures.

### Map interactions

The old map rebuilt clickable spot buttons as the viewport moved. They
could take pointer events intended for the map. The map now uses a single
noninteractive dot, a fixed frame for pointer coordinates and a padded
canvas that moves with the drag. Headless Chrome at 1366 × 880 and 2×
pixel density needed two full canvas redraws during a 235 px drag with
22 mouse moves, down from 22. Median update spacing was 17 ms versus
34 ms. This measures local rendering in a controlled run with animation
paused. Uncached downloads, device GPU and refresh rate affect real use.

## 28 December 2026 · Previous model and comparison

The rest of this document records the earlier model, its limitations
and the original comparison with public forecasts.

## How often did the forecasts agree?

I compared hourly GFS spot ratings against the public Surfline LOTUS forecast for the December 28, 2026 12 UTC cycle. I sampled 8 am, noon, 4 pm and 8 pm local time on December 28–30 at four breaks. The two New York reports displayed “Now” shortly after 4 pm on December 28, so I paired those with 4 pm. The spot coordinates and beach sections can differ slightly.

The table counts hours at or above Fair (4.5/10 here). Agreement means both forecasts fell on the same side of that threshold. Each row contains 12 hours. The last column compares the same model inputs before and after correcting the stored offshore wind bearings.

| Surfline report | Offshore wind from, old → new | Surfline Fair+ | App before | App after | Agreement before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Rockaway, Beach 90th](https://www.surfline.com/surf-report/beach-90th/5842041f4e65fad6a7708852) | 0° → 344° | 9 | 2 | 3 | 5 → 6 |
| [Central Long Beach](https://www.surfline.com/surf-report/central-long-beach/5842041f4e65fad6a7708850) | 0° → 355° | 4 | 2 | 2 | 10 → 10 |
| [Huntington Pier Northside](https://www.surfline.com/surf-report/huntington-beach-pier-northside/5842041f4e65fad6a7708827) | 8° → 46° | 8 | 0 | 0 | 4 → 4 |
| [Pipeline](https://www.surfline.com/surf-report/pipeline/5842041f4e65fad6a7708890) | 335° → 136° | 9 | 0 | 12 | 3 → 9 |
| **Total out of 48** | | **30** | **4** | **17** | **22 → 29** |

These reports change with each model run. [Surfline distinguishes model forecasts from observations](https://support.surfline.com/hc/en-us/articles/35995874238491-Observation-Clarity). One forecast cycle measures agreement only. The 48 samples are correlated and the same four spots were used for diagnosis and review. The app continues to compute its own ratings without a Surfline feed.

Pipeline accounted for six of the seven additional matches. The old bearing implied a 155° swell window, which rejected northwest swell and left every sampled hour at 1.2/10. The revised bearing puts the center at 316°, consistent with the [Pipeline guide](https://www.surfline.com/surf-report/pipeline/5842041f4e65fad6a7708890/spot-guide). The new scores still overshoot the Fair threshold three times.

All 16 remaining undercalls are at the other three breaks, including all eight Fair-or-better calls at Huntington. The [Huntington guide](https://www.surfline.com/surf-report/huntington-beach-pier-northside/5842041f4e65fad6a7708827/spot-guide) describes a range of swell exposures. A single offshore wave measurement does not resolve mixed swells or predict breaking surf height. The updated bearings are shoreline estimates, subject to shelter and reef orientation. Keep the global weights unchanged until we can test separate swell exposure and breaking-height estimates across independent cycles and spots.

## What shipped

Each spot day takes the highest available hourly score on its local calendar date, including night hours and elapsed times covered by the model. The time of a night peak is marked. The three shorter summaries select the best hour from 05:00–10:59, 11:00–14:59 and 15:00–20:59 local time. Tapping any of them selects its wind and wave conditions together. Partial days only show available hours.

An asterisk marks an interpolated hour. The app interpolates wind components, wave height, period and the shortest circular change of wave direction, then scores the resulting conditions. There are 57 native times through hour 168 and 28 further times through hour 336. The hourly series is an estimate. A wind reversal could produce an unrealistically calm intermediate hour. The current algorithm has no penalty for that uncertainty.

The map and week use the existing spot formula. The ranked lists still use their existing ranking formula and model times. Classic tools are available separately. A missing wave field or coast direction results in an unavailable rating. If every wave sample at a named spot is masked, the spot view can use the nearest wet model cell within 50 km and reports its distance. The wind stays at the spot. This fallback is excluded from the ranking calculation.

## Where the scoring breaks down

I held the weather, coordinates and stored coast direction fixed for each top 100 named result at four times from the 20261228_12z GFS run. I compared the global ranking score in `public/js/pumping.js` to the spot formula in `public/js/ratings.js` using the same label thresholds. These are repeated spot and time pairs from a single cycle, selected by the existing ranker. They measure internal disagreement. Judging accuracy requires surf observations.

| Forecast hour | Label changes out of 100 | Differences of at least 2/10 |
| --- | ---: | ---: |
| 009 | 72 | 17 |
| 018 | 88 | 29 |
| 027 | 88 | 28 |
| 036 | 76 | 23 |
| **Total** | **324** | **97** |

The average absolute difference was 1.61 points. At hour 018, Barbados Soup Bowl scored 7.12 in the rankings and 2.80 in the spot view. The ranking formula adds discrete height and period points even when direction is poor. The spot formula discounts the wave contribution based on its angle to the coast. Both formulas add 40% of the wind score independently, so perfect wind can earn four points without incoming swell.

Before the corrections, the stored offshore direction differed by at least 90° from the high-resolution shoreline estimate for [114 of 464 checked locations](spot-bearing-review.csv). The check required a stored direction and a reliable estimated shoreline within 5 km using the hour 009 swell grid. Montauk was 78° stored versus 339° estimated, Pipeline 335° versus 136°, and Rockaway 0° versus 344°. A point or reef can face away from its nearest beach. Review these cases individually before editing bearings.

## A candidate to test

Use one shared hourly calculation everywhere. Start with incoming swell energy and directional exposure, then let wind modify that base. In `verify/ratings.mjs` the trial modifier is (0.38 + 0.083 × wind score) multiplied by exp(−max(wind mph − 15, 0) / 27). Its constants are illustrative. This version is isolated from production while we test it.

| Controlled conditions, wave direction on axis | Current spot score | Trial |
| --- | ---: | ---: |
| 0.4 ft at 10 s, calm | 4.00 | 0.00 |
| 3 ft at 10 s, 7 mph offshore | 5.91 | 4.34 |
| 4 ft at 12 s, 5 mph offshore | 6.64 | 5.71 |
| 4 ft at 12 s, 34 mph offshore | 5.04 | 1.99 |
| 4 ft at 12 s, 65 mph offshore | 5.04 | 0.63 |
| 9 ft at 9 s, 32 mph onshore | 4.59 | 1.64 |

The trial handles flat water and strong wind more intuitively but may underrate ordinary clean days. It still treats a combined offshore wave field as a single train, ignores tide and shelter, and keeps rewarding larger waves up to a cap. A single scalar cannot infer local breaking height from the offshore grid alone.

## Recommended next test

1. Check the seaward and offshore directions at Rockaway, Montauk and a small set of reef and point breaks against observed sessions. Keep a separate exposed swell sector where the ideal swell direction differs from the wind axis.
2. Compare both formulas against time-stamped observations of surfable size, surface quality and whether a session was worth it. Use held-out swells to avoid tuning and testing on adjacent hours from the same event. Track false Good calls and whether the observed best hour is within one hour of the pick.
3. Separate wind sea from ground swell using the existing partition grids and test whether this improves predictions on mixed days. Calibrate the high-wind penalty and the useful size range by break. Show a lower-confidence marker when the peak depends on interpolated calm or a distant sea cell.
4. Once calibrated, compute the same hourly ratings in the publishing job and spot page. Compare both outputs on identical inputs and publish new rankings with the same model version and cycle.

Run `node verify/ratings.mjs data/gfs/20261228_12z` with the four wind and swell grid pairs present. Set `BEARING_REVIEW` to a CSV output path to reproduce the orientation list. Another cycle will give different results.
