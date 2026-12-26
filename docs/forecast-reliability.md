# Forecast reliability review · 26 December 2026

## Incident

The public GFS manifest still pointed to `20260928_06z` on December 26. GitHub
reported `disabled_inactivity` for workflow 262483925. The [final scheduled run](https://github.com/lancetdenes/isitgood-surf/actions/runs/36417049528)
on September 28 succeeded with all 228 files. The previous push was July 30.
[GitHub disables public schedules after 60 days without repository activity](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows).

Two earlier failures were separate incidents. The [September 17 job](https://github.com/lancetdenes/isitgood-surf/actions/runs/35207984478)
failed at the file-count and cube check. The [September 2 job](https://github.com/lancetdenes/isitgood-surf/actions/runs/33577641827)
failed during cleanup after publication. The available step history does not
identify the underlying errors. The September 17 log had expired.

After reactivation, the [recovery run](https://github.com/lancetdenes/isitgood-surf/actions/runs/51960533679)
published `20261226_06z` with all 85 forecast times and 57 partition grids.
The [revised pipeline](https://github.com/lancetdenes/isitgood-surf/actions/runs/51961501742)
downloaded 227 inputs, rebuilt and validated the entire run, recognized the
same published cycle, and checked its public URLs without rewriting it.

## Changes in this release

| Priority | Finding | Change and verification |
| --- | --- | --- |
| 1 | The schedule stopped silently. | Renew the enabled workflow through the [GitHub API](https://docs.github.com/en/rest/actions/workflows#enable-a-workflow) on its first daily schedule and manual runs. Isolate Actions write access in a job without checkout or R2 credentials. The API call succeeded. Its long-term effect remains to be observed. |
| 1 | The old download script returned success even when all 227 requests failed in a controlled test. | Share the Python timeline between acquisition and conversion. Validate GRIB2 framing, cycle and message counts, reject corrupt cache entries, retry four attempts total and exit with the failing filename. |
| 1 | Counting 210 files could accept missing hours, a short point cube or mismatched grids. | Validate filenames, grid geometry, parameter counts, sizes and the cube timeline. Require complete input. Missing data leaves the last good forecast in service. |
| 1 | Delivery could publish without checking the browser path. Cleanup sorted upload folders, including incomplete uploads. | Use R2 as the sole scheduled target. Check representative public grids and CORS, require HTTP 206 and SCUB, then replace and verify the manifest. Retain the prior published cycle. Simulations cover failed upload, failed public read and short cube responses. No Fly delivery token was configured. The local server and Fly files remain available. |
| 2 | Even expired forecasts could open as “Now”. | Open at the nearest valid time. Warn after 18 hours, block expired runs beyond 336 hours and offer refresh when a newer cycle is available. Check visible tabs every 15 minutes. |
| 2 | Opening the app queued the entire timeline, about 882 MB of raw grids before decoding. | Limit startup to the selected frame plus three neighbors, or only the frame for data saver and 2G. Cap caches, discard queued speculative requests and stop ranking downloads when the panel closes. Whole-week rankings still require loading the chosen window. |
| 2 | The browser used a vendored MapLibre build independent of npm installs. | Update the lockfile and shipped JS/CSS together to 5.24.2 and compare bytes in CI. See the [MapLibre advisory](https://github.com/advisories/GHSA-jrc7-96c5-q579). |

## Recovery

1. Check the [public manifest](https://pub-97a48e761d40405a9d6d905bb62e3452.r2.dev/manifest-gfs.json) and [workflow history](https://github.com/lancetdenes/isitgood-surf/actions/workflows/update-gfs.yml). Compare the model reference time with UTC. It normally trails the clock by five to eleven hours plus scheduling and processing delays.
2. In the checkout, inspect the workflow state with `gh api repos/lancetdenes/isitgood-surf/actions/workflows/update-gfs.yml --jq .state`. For `disabled_inactivity`, run `gh workflow enable update-gfs.yml`. Respect any deliberate manual pause.
3. Run `gh workflow run update-gfs.yml --ref main` and check the new run. The runner uses the latest nominally available NOAA cycle at start. On repeated failures, inspect the first failing input or publication phase. Avoid forcing a manifest switch.
4. From the repo root, substitute the expected cycle in `bash data/scripts/check-gfs.sh YYYYMMDD_HHz` and repeat with `--live`. Run `npm run test:forecast -- https://isitgood-surf.vercel.app` for a browser check.
5. A cleanup error after a successful live check can leave old objects. Check the live manifest first. The next new cycle retries obsolete prefixes. Same-cycle reruns only verify published data.

## Next refactors in order

1. **Independent monitoring.** A stopped scheduler cannot run its own recovery job. Add an external freshness check once an alert destination is chosen. Exercise it with a frozen manifest and confirm notification and recovery before relying on it. Evaluate a dedicated production data domain with the same CORS and range checks.
2. **Ranking bandwidth.** Generate a compact, versioned file for named spots at processing time. Compare the top 100 and peak hours against the current grid scorer across several cycles before switching clients. Keep grid fallback for arbitrary coast points.
3. **Separate map and panel state.** Move the remaining request coordination out of the controller. Test rapid spot changes, long background sessions, offline recovery and memory pressure on physical phones. Preserve current scoring formulas and coordinate conventions.
