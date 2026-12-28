# Surf rating review · 28 December 2026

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

The stored offshore direction also differed by at least 90° from the high-resolution shoreline estimate for [114 of 464 checked locations](spot-bearing-review.csv). The check required a stored direction and a reliable estimated shoreline within 5 km using the hour 009 swell grid. Montauk was 78° stored versus 339° estimated, Pipeline 335° versus 136°, and Rockaway 0° versus 344°. A point or reef can face away from its nearest beach. Review these cases individually before editing bearings.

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
