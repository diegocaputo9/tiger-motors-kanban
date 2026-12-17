# Tiger Motors — Shared Digital Kanban

A buildless HTML/JavaScript version of the Tiger Motors training simulation.
GitHub Pages serves the interface; Supabase stores one permanent production session.
No Python installation or local server is needed to use the hosted site.

## Use the permanent links

1. Open and bookmark the permanent **Instructor** link on the main computer.
2. Expand **Permanent device links** on the Dashboard.
3. Send **Station 11**, **Station 6**, **Station 1**, and **Spare Tire** to their
   devices once, then bookmark each link. More devices can show Heijunka,
   Inventory, or History.
4. Keep each device online with the browser visible and the screen awake.
5. Select **Start timed run** on the instructor Dashboard.

Every device joins the same production state. Each shared link is restricted to
its assigned screen and its own station action, enforced by the database.
Station devices cannot navigate to other tabs, obtain other station links, or
control the instructor Dashboard. The instructor retains all eight tabs.
Opening a link or refreshing does **not** reset production. Between sessions,
select **Reset Run**, then **Start Timed Run**. Reset keeps the same session and
all existing access keys, so no links need to be resent. Room creation is disabled.
Each device remembers its last authorized screen locally; opening the base site
on that same browser returns to its saved screen. On a new browser, use its
permanent access link once. Links always point to the hosted site, including when
the instructor opened a local HTML preview.

## iPad station screens

The four operator screens prioritize 11-inch iPads in landscape and also support
portrait. The station shell fills Safari's dynamic visible viewport with safe-area
padding. Models sit inside a reserved image track; the action bar occupies its
own bottom track. A/T images, spare-tire labels, empty queues, and stopped states
cannot move the Next button. Images are contained without cropping.

Normal station use needs no vertical or horizontal page scrolling. All clocks,
the current task, queue count, and the large Next button remain visible. Repeated
background checks leave unchanged station DOM and loaded images intact.

Each operator screen shows a large **Completed models** counter (Spare Tire:
**Completed spares**) for that station, including starter jobs; the card ID is
shown small beside "Next Kanban". Station snapshots carry this as `stationDone`
(`db/station-completed-count.sql`). After a confirmed completion the screen washes
green with a check mark for about one second (taps are ignored meanwhile, which
also absorbs accidental double taps), then the next card slides in. Reduced-motion
and reduced-transparency settings get a simpler fade.

Station headers show the station name large (STATION 6 · Cell 2 replenishment);
the Chicago wall clock is hidden on operator screens and kept on instructor tabs.
Model A and Model T carry orange and turquoise badges matching the physical Kanban cards (Heijunka cards match), and a
required spare is a red banner. The Next button explains itself when unavailable
(SAVING…, RECONNECTING… PLEASE WAIT, WAITING FOR WORK / START) and is updated in
place, so busy/offline changes never rebuild the card or reload its image.
Operators see plain-language errors; raw messages go to the console.
When Station 11 finishes a batch before the next release, its screen shows a
large centered countdown to the next batch (orange and pulsing in the last 30
seconds); the digits update in place from the shared clock.

The run clock turns red once elapsed time passes the 40- or 20-minute target
(the run itself keeps going). Dashboard tiles include the Station 11 queue and
spares completed, and any queue above three is highlighted. Heijunka marks
released and completed orders and the next batch. History shows Chicago time in
a scrollable table (events are stored as UTC). Switching run length after editing
the mix asks before replacing the edits.

The page sets a Content-Security-Policy (scripts and styles from this site only;
network only to the Kanban Supabase project). There are no inline handlers or
inline styles: buttons carry `data-action` and one listener runs an allow-list.
All database values are escaped before rendering. Colors are CSS custom
properties in `:root`, and the scheduled keep-alive workflow re-enables itself
through the GitHub API so the 60-day inactivity rule does not switch it off.

Speed: realtime broadcasts trigger an immediate refresh (bursts are limited to one
per 300 ms with a trailing refresh); the 2-second poll is only a fallback. Polls
that change nothing read the room without the row lock (`db/sync-without-lock.sql`,
tested by `tests/sync-without-lock.sql`), so they never queue behind station
actions. Clocks are synced with monotonic timing, trust low-latency answers most
and blend small corrections, so displayed seconds do not skip or repeat.

The Dashboard separates run controls from disruptive actions (ransomware asks for
confirmation; reset explains what is cleared). During a run the locked settings
form becomes a one-line summary below the live numbers. Like station links, the
instructor link stays in the address bar and is remembered by the browser, so a
refresh or reopening the site never asks for it again (by request).

## Production and interruption

- Default **40-minute** run: **30 orders, 20 Model T and 10 Model A**, with
  **ATTATT** repeated in each six-vehicle batch (Model A leads: ATT, not TTA).
  Releases occur every **7.5 minutes** (450 seconds apart).
- Optional **20-minute** run: **15 orders, 10 Model T and 5 Model A**, with the
  same **ATTATT** pattern repeated (batches **ATTA · TTAT · TATT · ATT**). Releases occur at
  minutes **0, 5, 10 and 15** (300 seconds apart), in batches of **4, 4, 4 and 3**.
  The final three-card batch prevents an unintended sixteenth order.
- The Dashboard lets the instructor select the run length and edit both quantities
  and the repeating pattern before starting. Changing run length loads that mode's
  default mix; it does not save or start until Apply Settings or Start is pressed.
  Quantities must total the mode's 30 or 15 orders.
- Changing a quantity suggests a matching pattern. The instructor can enter
  another pattern of 1–30 or 1–15 T/A letters, including the full order sequence.
  Repeating it to the selected total must match the chosen quantities; both the
  browser and database validate that match. The preview separates the batches.
- **Apply Settings** saves without starting. **Start Timed Run** also applies
  valid unsaved settings before starting. Settings lock while production is active.
  Reset retains saved duration and mix. The defaults button restores the selected
  mode's default draft.
- Up to eight spare-tire options in the 40-minute run, or four in the 20-minute
  run, are distributed across Model T orders only. With fewer Model T vehicles
  than options, each T order gets one option.
- Run length is the production target, shown beside the elapsed clock. Reaching
  it does not automatically lock unfinished station work or erase the run.
- Station 11 withdraws from Supermarket 2 and creates a Station 6 Kanban.
- Station 6 withdraws from Supermarket 1, replenishes Supermarket 2, and creates
  a Station 1 Kanban. Station 1 replenishes Supermarket 1.
- At Start, Station 6 and Station 1 each receive one **Model T starter job**.
  Station 1's starter is paired with Station 6's initial withdrawal. Completing
  Station 6's starter does not create another Station 1 job. After each station
  finishes its starter, it waits for normal work originating at the pacemaker.
  This works in either starter-completion order and starts only once per run.
  These starters represent initial work in process, separate from the customer
  vehicles. Their completion leaves Supermarket 1 unchanged overall and adds the
  initial T work-in-process unit to Supermarket 2.
- **Ransomware drill** shows a visual training simulation on every station and blocks
  station transactions. The run clock keeps going (see "Physical kanban during the ransomware drill").
- The instructor Dashboard then shows **Physical kanban is running** and **Restore to digital**.
- **Reset run** resets production on all devices, without replacing their links.

The ransomware display is a simulation. It does not encrypt or delete files.

## Synchronization

Supabase is authoritative. Database transactions lock the room row, check the
room capability, and validate the current item before changing inventory.
Request UUIDs deduplicate retries, and a run generation prevents stale actions
after a reset. Station links cannot start, reset, interrupt, or restore a run.

Realtime Broadcast sends revision hints; clients fetch the authoritative snapshot.
A two-second refresh also catches missed events, advances scheduled batches, and
recovers from reconnects. The database anchors a monotonic clock on each device.
Every screen shows Chicago wall time, elapsed production time, and the next batch.
Elapsed production time freezes during the interruption; wall time keeps running.
Older tablets have duration-formatting fallbacks without requiring a polyfill.
Keep devices awake: sleeping/offline browsers catch up
when they reconnect. Delivery is near realtime, not an exact simultaneous frame
across devices. If the instructor browser closes, the remaining connected stations
continue the run. If every browser closes, the next connection catches up the schedule.

Disconnected screens disable production controls. A request whose response is lost
is retried with the **same** UUID, so it cannot complete another item accidentally.

## Access and deployment

Access keys are random UUIDs in URL fragments, separate from the public
Supabase publishable key. Keep the instructor URL private and share station URLs
only with the participants. Anyone with a room link has its granted access.
The public repository contains no instructor/station access keys or service-role key.

The active database lives in **diegocaputo9's Project**, Supabase project
`lnlswachpjrxoaealtpd`. All three original rooms were copied from `tiger-motors-lean`
with their state, history, instructor keys, revisions, receipts, and timestamps.
The source project was only read during this migration; nothing there was changed
or deleted. `config.js` connects the GitHub Pages site only to the destination.

`kanban_private.installation` selects one permanent production record. Older room
records are retained untouched, but public application actions accept only the
selected session. Its existing instructor/station keys remain unchanged.
`kanban_private.rooms`, `kanban_private.station_access`, and the installation table have RLS enabled,
no client table grants, and capability-checked RPC access. Each screen has an
independent key. Station snapshots contain only that screen's data and shared
clock/interruption fields. Cross-station RPC actions are rejected. Legacy broad
station keys are no longer accepted: existing instructor bookmarks still work,
but instructors must copy fresh assigned-screen links after refreshing the app.
Only SECURITY INVOKER wrappers are exposed by the Data API. Privileged helpers
are in a non-exposed schema with a fixed empty search path and explicit grants.
The unguessable broadcast topic carries only revision hints, never authoritative
state or instructor credentials. Receiving a forged hint cannot mutate a room.

`db/schema.sql` records the base schema; `db/station-access.sql` adds assigned-screen
permissions; `db/permanent-session.sql` selects one reusable line and disables room
creation. On a new Supabase project, apply these three files once **in that order**
with the SQL editor or migration tooling, then change `config.js`
to that project's URL and **publishable** key. Never use a secret/service-role key.
Realtime public Broadcast must be allowed in the project's Realtime settings.
No Auth configuration changes are required.

Apply `db/production-settings.sql` after those three files to add editable
production settings and starter jobs. It preserves already-running production;
the corrected default takes effect on its next Reset if no settings were saved.
`kanban_production_action` accepts a validated `p_config` for the instructor's
`configure` action. The old six-argument RPC remains compatible and delegates to
the same updated production logic. No private table permissions were broadened.

Apply `db/production-modes.sql` next to add the 20-minute mode and dynamic batch
timing. It changes functions only, preserving every existing room record and key.
Legacy configs without `runMinutes` retain the 40-minute schedule. Station snapshots
receive only shared schedule metadata, alongside their existing restricted data.

GitHub Pages publishes the root of the `main` branch. All runtime assets are local,
including the pinned Supabase JavaScript client **2.119.0** (MIT license in `vendor/`).
The original HTML's six model images are extracted into `assets/`.
The Spare Tire station shows `assets/spare-tire.png` only for a pending order.
It is a transparent cutout from the user-supplied tire photograph, displayed in
the same reserved image track as the other three stations. The image-edit prompt
and source provenance are recorded in `assets/spare-tire.source.md`.

For a local preview:

```sh
python3 -m http.server 8780 --bind 127.0.0.1
```

Open `http://127.0.0.1:8780/`. This preview still connects to the configured cloud database.

## Keep-alive

GitHub Actions runs **Kanban database keep-alive** every six hours at 01:37,
07:37, 13:37, and 19:37 UTC. It works while all classroom computers are off.
It calls the read-only `kanban_keepalive` database RPC with the public publishable
key, validates the database response, and retries transient connection failures.
It neither reads room data nor inserts, resets, deletes, or changes any records.
It targets only `lnlswachpjrxoaealtpd`; Tiger Motors Lean is not contacted.

The endpoint is installed by `db/keepalive.sql`. On a fresh database, apply it
after the other schema files. Update both the workflow and `config.js` if the
destination project or publishable key changes.

View runs or start a manual check from the repository's **Actions → Kanban
database keep-alive → Run workflow**. A failed check marks the workflow as failed;
GitHub notifications follow your account's Actions notification settings.

This generates database activity to reduce inactivity pausing; Supabase does not
guarantee that a particular request rate prevents pausing on the Free plan.
GitHub may delay scheduled runs and automatically disables public-repository
schedules after 60 days without repository activity. Make a normal repository
update before then, or re-enable the workflow in Actions if it becomes disabled.
This check does not resume an already paused project and is not a data backup.

## Verification

Browser checks cover four isolated sessions, Start, the station dependency chain,
simultaneous completion of the same item, invalid keys, instructor permissions,
Realtime-only interruption/restore, offline recovery, and a narrow mobile viewport.
Additional database checks cover timed batches, pause compensation, retry deduplication,
reset generations, and inventory conservation.
Migration checks use five isolated sessions to cover all four restricted stations,
URL tampering, cross-station RPC denial, minimal snapshots, all eight clock views,
Realtime interruption/restore, pause behavior, older-tablet formatting, and zero
requests to the source project.
Permanent-session checks confirm the same keys survive Reset, public creation is
denied, and production dependencies still work in a rolled-back database transaction.
Chromium and Safari's WebKit engine check all four stations at eight viewport sizes,
including iPad landscape/portrait with reduced browser-chrome height. A/T, spare,
waiting, and stopped fixtures require no page scrolling and use identical button
coordinates. These are browser-emulation checks; physical iPad hardware was not
available for verification.
`tests/production-settings.sql` checks all 31 possible model mixes, T-only spare
options, invalid patterns, configuration permissions/retries, reset persistence,
both starter-completion orders, the subsequent normal pull chain, and stable
links. It uses only a newly inserted fixture in a rolled-back transaction;
existing production records are never modified by that test. Dashboard browser
tests use mocked RPC responses to avoid mutating the active run.
`tests/production-modes.sql` checks all 47 possible mixes across both modes, exact
release boundaries, the short final batch, pause compensation, legacy timing,
station snapshot restrictions, a full 15-order pull chain and four spare completions,
reset persistence, and stable links. Its new random fixture is rolled back.
Chromium/WebKit browser checks cover both mode defaults, mode switching without
auto-submission, editable quantities/patterns, saved settings across reload/reset,
the 15-card Heijunka display, five-minute clocks on restricted station screens,
starter jobs, fixed Next button coordinates, both iPad orientations, and mobile fit.

## Device-link QR codes and Supermarkets

The "Permanent device links" dropdown (chevron, "Show links & QR codes") gives each
link a **QR code** button. Codes are drawn in the browser by `qr.js` (a small,
dependency-free encoder, error correction level M) from the live link, so nothing
is sent to another service; Print gives a full-page code. Generated codes were
checked by decoding them with Apple Core Image.

The Inventory view is labelled **Supermarkets** (its internal name and access key
stay `Inventory`, so existing links keep working). New runs start S1 and S2 with
**2 Model A and 5 Model T**; a **Finished goods** row counts vehicles completed at
Station 11 by model, starting at 0 (`db/supermarket-start-stock.sql`; tests in
`tests/supermarkets.sql` and `tests/full-runs-stock.sql`). The live room picks up
the new starting stock at its next Reset Run.

## Advanced settings (beta): takt-based runs

Under "Production run & demand mix", the quiet **Advanced settings (BETA)** link
expands a planner. With "Use advanced settings for this run" on, the instructor sets
run time (5–90 min), OEE (50–100 %) and Heijunka packet size (1–10 cards):

- Cycle time is fixed at **60 s** (not adjustable for now).
- **Takt time = cycle time ÷ OEE** (60 s at 80 % → 75 s).
- **Orders = run time ÷ takt time, rounded down**, so the line is never scheduled to
  overproduce; the T/A quantities must total that number.
- One packet is released every **packet size × takt time**; the last packet may be
  smaller and is always released inside the run.

A live mini Heijunka box shows each packet's release time and card order (spare-tire
orders marked) while fields are edited. The database computes the same plan
(`kanban_private.plan_for`, `db/custom-runs.sql`, tested by `tests/custom-runs.sql`);
the 40- and 20-minute presets are unchanged. Turning the switch off returns to them.

Advanced runs also set **special orders (spare tire)**: how many, and whether Model T,
Model A or both can carry one. They are spread evenly through the run and never
closer than **225 s** apart (the cell's capability), i.e. at least ceil(225 s / takt)
orders apart; the panel shows the spacing and the maximum that fits
(`db/special-orders.sql`, `tests/special-orders.sql`). Presets keep the Model T rule.

## Pause run

**Pause run** (instructor only, while running) stops the run timer, batch releases
and every station pad; stations show a calm "Production paused" screen (not the
ransomware display). **Resume production** restarts everything and paused time does
not count toward the run. History records PAUSE / RESUME. The ransomware drill is
unchanged and cannot be triggered while paused (`db/pause-resume.sql`,
`tests/pause-resume.sql`).

## Live OEE (beta)

The instructor-only **Live OEE** tab (`oee.js`) updates every second during a run:

- **Availability** = up time ÷ planned time. Instructor pauses are planned stops and are
  excluded; a ransomware drill is downtime until the physical kanban is running.
- **Performance** = vehicles completed at Station 11 ÷ vehicles that should have been
  completed at takt time during the up time (capped at 100%).
- **Quality** = Good ÷ inspected, from the **Station 15 check** log on the same tab
  (Model A/T, special order, Good/NG, with Undo last).
- **OEE** = A × P × Q, with gauges, a production-vs-target chart (downtime and pause bands),
  an uptime bar and Good/NG bars by model.

Server side (`db/quality-oee.sql`, applied 2026-12-01): instructor actions `quality` and
`qualityUndo` keep `state.quality`; `restore` appends `{kind,from,to}` to `state.stops`;
Station 11 completions get `doneAt`. Station snapshots never carry the quality log.
Test: `tests/quality-oee.sql` (random fixture, rolls back).

The instructor dashboard uses one toolbar line (Start run, Pause, Resume | Ransomware drill,
Reset run) and a single joined metrics strip.

## Skip to next release (demos and testing)

The Batch schedule chip has a fast-forward button (instructor only, while running and not
paused). After a confirmation it jumps the run clock to the next Heijunka release by reducing
the `paused` offset, so the batch is released on every screen at once. Real timestamps used by
Live OEE are not changed. Do not use it in a live production run with participants.
`db/skip-to-release.sql` (applied 2026-12-01), test `tests/skip-to-release.sql`.

Station cards no longer show the TM-/K- card numbers. The Supermarkets view is marked BETA:
counts are calculated, not scanned, so withdrawals at the start of a Station 6/11 cycle and
arrival in Finished goods are not observed.

## Conveyor fault (Live OEE)

The Availability card on Live OEE has a **Conveyor fault** button (instructor only, while
running). It simulates the conveyor breaking from lack of maintenance: the run clock and
Heijunka releases keep going, but every station shows a "Conveyor fault" hold screen and
cannot complete work until **Conveyor back up** is pressed. The time counts as unplanned
downtime (orange in the chart and uptime bar). Ransomware and Pause are refused during a fault.
`db/conveyor-fault.sql` (applied 2026-12-01), test `tests/conveyor-fault.sql`.

## Special orders optional; 7.5-minute releases

Standard runs (40 / 20 min) have **no special orders** unless "Add special orders (spare
tire) to this run" is ticked (config `specials: true` → 8 / 4 Model T spare-tire orders).
Advanced runs start at 0 special orders; the instructor sets the count. The 40-minute run
releases a packet of 6 every 7:30 (0:00, 7:30, 15:00, 22:30, 30:00). The instructor screen
recomputes the plan from the saved config. `db/specials-optional.sql` (applied 2026-12-01),
test `tests/specials-optional.sql`.

## Station cycle timer

Station 11, Station 6, Station 1 and Spare Tire show a timer on the job card: the cycle time
counts down (green, 60 s; Spare Tire 225 s), then the allowance to takt (amber; Spare Tire
takt 265 s), then it turns red and counts up past takt. Every station, Station 11 included,
says "Over takt · call Cell Leader (andon)". The server stamps when each station's
current job started (`state.cycle`, production-clock ms, `db/cycle-timer.sql`): every station
starts with the run, a completion restarts that station, and work reaching an idle station
starts it then (batch releases count from the release time). Pauses and drills freeze it.
Test: `tests/cycle-timer.sql`.

The instructor dashboard has a **Station cycle timers On/Off** switch (on by default). It hides
or shows the timer on every station screen at once, is kept through Reset run and saved
settings, and is logged in the event history (`db/station-timer-toggle.sql`,
`tests/station-timer-toggle.sql`). The skip-ahead button appears only on the instructor's
non-station tabs; station links never show it and the server refuses it from them.

## Run history (2026-12-02)

- **Label the run** on the Dashboard: run type (**Mass**, **Lean**, **Kaizen**, **Training**) and
  group (**Tigers** Mon, **Jungle** Tue, **Eagles** Wed, **Industry** guests). The choice is kept
  across Reset run and saved settings, so consecutive runs of the same group keep it.
- **Mass production**: students do not use the Kanban screens. Log every vehicle at Station 15
  (Live OEE); Performance then counts those checks instead of Station 11 completions.
- **Saving**: from 80 % of the run time the Dashboard shows *Finish & save run*; when the run time
  is reached it asks once; Reset run past 80 % offers *Save & reset* / *Reset without saving*.
  The server computes OEE, A, P and Q exactly like Live OEE and stores them with the date, start and
  end time, the Station 15 tags and the full event log. Saving again updates the same entry.
- **History tab**: every saved run (kept until deleted there or in Supabase), filters by group and
  type, Station 15 tags per run, *Edit* (fix the type or group) and *Delete*. **OEE by group**
  compares Tigers, Jungle and Eagles per semester (Spring Jan–May, Summer Jun–Jul, Fall Aug–Dec);
  Industry runs are listed but left out. *Download CSV* exports every run for analysis.
- Storage: `kanban_private.run_history` (instructor link only, through `public.kanban_run_history`).
  A 40-minute run is roughly 10–40 kB including its event log, so years of runs stay well under 5 MB.
- Database: `db/run-history.sql`; fixture test `tests/run-history.sql`.

## Group logos (2026-12-03)

- `assets/teams/{tigers,jungle,eagles}.png`: background removed, cropped to the mark (Jungle is the
  "The Jungle" wordmark only). CSS heights are matched by area so the three read as the same size.
- Dashboard (and the save dialog): each group button shows its logo left of the name; button size unchanged.
- Live OEE: the selected group's logo in a small frosted badge at the top right of the header, plus
  one large, very faint watermark over the screen (multiply blend, clicks pass through, not tiled).
- Stations: a group card (logo + name) at the end of the time row, the same height as the Run time
  and Batch schedule cards, so the no-scroll iPad layouts and the Next button do not move
  (chosen from five iPad mock-ups on 2026-12-03). Stations receive just the group (`team`), never the run type
  (`db/station-team-logo.sql`, fixture test `tests/station-team-logo.sql`). Industry has no logo.
- Live OEE gauge subtitles wrap to a second line instead of being cut off; two lines are reserved so
  the cards keep a fixed height.

## Fast-forward counts in Live OEE (2026-12-03)

- The instructor skip-ahead (fast-forward) now counts as run time that passed in Live OEE and in
  saved runs: Availability's planned/up time and Performance's takt target move with the run clock,
  and the chart jumps forward (nothing is built during the skipped time).
- The server records each skip in `state.skips` [{at, ms}] (cleared by Reset; never sent to
  stations); `run_metrics` adds it to the elapsed time and reports `skippedMs`.
- Database: `db/skip-oee.sql`; fixture test `tests/skip-oee.sql`.
- A fast-forward made while a stop is open (conveyor fault; ransomware and pause block skipping)
  counts as that stop's time, so Availability goes down for the skipped minutes, matching the chart
  (`db/manual-runs.sql`, also for skips already recorded).

## Manual saved runs and station messages (2026-12-03)

- History → Saved production runs has a **+** button (top right) to add a run by hand: date and start
  time (Chicago), length, run type, group, Availability / Performance / Quality and OEE (fills in as
  A × P × Q unless typed), plus an optional note. Manual runs show "Entered manually", count in the
  OEE-by-group comparison, can be edited/deleted, and export with `source=manual` in the CSV.
  Server: `run_history_action` 'add' (instructor key only), stored with `metrics.manual = true`
  (`db/manual-runs.sql`, test `tests/manual-runs.sql`).
- Station messages such as "Supermarket 2 is out of Model A" float over the right side of the
  station header instead of pushing the screen down.
- Short laptop/desktop windows: when the left station column does not fit next to the picture it
  compacts in up to three steps (`fitStation()` in render.js); the Next row is never touched.
  iPad 11-inch layouts need no step and are unchanged.


## Physical kanban during the ransomware drill (2026-12-04)

The drill stops the digital system, not production: the Cell Leader sets up the physical kanban
(paper Heijunka cards, posts at Stations 6 and 1) and the line carries on.

- **Ransomware drill**: every station locks; the run clock and the 40/20-minute deadline keep going.
  Digital batch releases wait; the physical Heijunka keeps the same release times.
- **Physical kanban is running** (instructor, when the Cell Leader confirms): downtime ends here. In
  Live OEE the time from the attack to this press is ransomware downtime; after it the line counts as
  up (blue "Physical kanban" band on the chart and uptime bar).
- **Restore to digital**: asks for the cars Station 11 completed on paper. They close the oldest
  released orders in Heijunka sequence (with their spare tires), batch releases catch up to the run
  clock, every station's cycle timer restarts, and stations unlock. Supermarket counts are left as they
  were. The server rejects more cars than were released. Restoring without pressing Physical kanban
  is running counts the whole drill as downtime.
- Pause / Resume is unchanged: it still stops the clock and does not count against Availability.

Server: `production_action` 'manual' (state.manualAt) and 'restore' with `p_config.built`; stops gain
kind `manual` (up time); `run_metrics` ends an open drill's downtime at manualAt (`db/physical-kanban.sql`,
test `tests/physical-kanban.sql`). The over-takt message on every station now says "call Cell Leader".

## Ransomware drill screen and steady clocks (2026-12-16)

- Station links: during the ransomware drill a full-screen ransom note covers the whole iPad
  (header, clocks and work area). It reads like a real note: made-up gang "KILNLOCK", victim ID
  from the run, "your network has been breached" (production system, ERP and backups encrypted), 418 GB stolen-data threat, $100,000 in Monero
  (XMR), Tor contact steps and a 24-hour countdown that ticks in sync on every
  screen, plus the usual "do not" rules. The Tor address is fake (it fails Tor's checksum).
  Above the headline the attacker "types" live: "hello tiger motors", then a new line every 7-16 s
  ("your line just stopped. that was us", ...) and short pings later; older lines scroll up and fade.
  Timing is human (uneven keystrokes, pauses, typos that get backspaced) and is worked out from the
  drill's start time, so every screen types the same thing at the same moment (`termPlan()` in render.js).
  The note uses the VT323 terminal font, self-hosted in `assets/fonts` (SIL Open Font License 1.1,
  Copyright 2011 The VT323 Project Authors; licence in `assets/fonts/VT323-OFL.txt`). The instructor sees the same
  note inside the station tab, so the tabs stay usable. Pause still shows the paused screen.
- No scrolling on any station screen (2026-12-17), iPad or phone, upright or sideways. Phones get a
  compact layout (sideways: the clocks sit beside the station name); `fitStation()` then compacts in
  steps (fit-1..3) and, only if still needed, scales the work card down (`phone-zoom`). It measures
  with the card's entry animation paused and fits again after the picture loads. The ransom note
  gets smaller type on phones and `fitRansom()` scales it until the whole note fits.
- Clocks: every clock, countdown and station timer reads one shared server second (`beatNow()` /
  `onBeat()` in app.js) and the tick is scheduled on that beat, so they all flip together exactly
  once a second. Text is only rewritten when it changes. The Live OEE watermark no longer uses a
  blend mode (it forced a full-screen recomposite every tick on large high-resolution displays).
