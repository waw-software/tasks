# iOS simulator harness

A claimed WAW Tasks server on a disposable database, for running the mobile app on the iOS
simulator on your Mac. Nothing here runs in CI. Run every command from the repository root.

- [sim-server.ts](sim-server.ts): the harness. Its output rules are in [sim-seed.ts](sim-seed.ts).
- [sim-selftest.ts](sim-selftest.ts): the harness's self-test.
- [sim-cleanup.sh](sim-cleanup.sh): removes what a killed harness leaves.

## Before you start

Start a disposable Postgres 17 on loopback, on a free `<port>`, then build the server:

    docker run --rm -d --name waw-sim-pg -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:<port>:5432 postgres:17
    scripts/project/pnpm.sh --filter @waw/api-contract --filter @waw/core-worker --filter @waw/core-server --filter @waw/web build

Start the harness and wait for `ready`:

    DATABASE_URL=postgres://postgres:postgres@127.0.0.1:<port>/postgres node packages/e2e/ios/sim-server.ts --port 3100

It writes `apps/mobile/.env.development.local` and refuses to start while that file exists.

## Self-test

With no harness running, after the build:

    DATABASE_URL=postgres://postgres:postgres@127.0.0.1:<port>/postgres node packages/e2e/ios/sim-selftest.ts

It runs the harness on a free port with a temporary env file. Each case prints `PASS <case>`,
`FAIL <case>: <reason>` or `SKIP <case>: <reason>`; `FAIL preflight: <reason>` means that no
case ran. It exits 0 without a `FAIL` line, 1 with one, and 2 on a usage error.

## Control commands

Write a command to the control file, then wait for its line:

    echo "seed mixed" > packages/e2e/ios/sim-server.control

| command                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | result line                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `up`, `up-no-today` (`["connect"]`), `up-no-quick-add` (`["connect","today"]`), `up-no-task-detail` (`["connect","today","quick-add"]`, behind the request recorder), `up-no-projects` (`["connect","today","quick-add","task-detail"]`, behind the request recorder), `up-no-upcoming` (`["connect","today","quick-add","task-detail","projects"]`, behind the request recorder), `up-no-filters` (`["connect","today","quick-add","task-detail","projects","upcoming"]`, behind the request recorder), `up-old` (`[]`), `down` (keeps the database) | `state <name>`                                                                                                                                                                                                                          |
| `reset` (`TRUNCATE task_labels, labels, tasks, sections, projects, filters`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `reset tasks=0`                                                                                                                                                                                                                         |
| `seed mixed\|all-done\|done-before-due\|empty\|detail` (refuses a non-empty table; `detail` adds time, rule, description, label and subtasks through the API)                                                                                                                                                                                                                                                                                                                                                                                         | `seeded <name> overdue=<n> today=<n> tomorrow=<n> done=<n>` (`done-before-due` first prints `stored completed_at=<ISO>`)                                                                                                                |
| `seed projects` (refuses when `tasks` or `projects` is not empty; creates Home (red) with Bills and Repairs, Work, an archived Old under Home with Boxes, ten tasks and two Inbox tasks through the API)                                                                                                                                                                                                                                                                                                                                              | `seeded projects projects=3 sections=3 inbox=2 open=9 done=1`                                                                                                                                                                           |
| `seed upcoming` (refuses a non-empty `tasks` table; creates 2 tasks tomorrow, 1 on day 2, 1 on day 4 and a weekly Monday task on the Monday after day 4, through the API; nothing is due today)                                                                                                                                                                                                                                                                                                                                                       | `seeded upcoming tomorrow=2 day2=1 day4=1 weekly=1`                                                                                                                                                                                     |
| `tasks`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `tasks open=<n> completed=<n>`                                                                                                                                                                                                          |
| `seed filters` (refuses when `tasks`, `projects` or `filters` is not empty; creates Home (red), Work (blue) and Personal (green), ten tasks (one completed; labels money, calls, waiting, errands) and the filters "Priority 1" and "This week at work" through the API; dates are today and tomorrow)                                                                                                                                                                                                                                                | `seeded filters tasks=10 filters=2`                                                                                                                                                                                                     |
| `filters` (the names of the saved filters in creation order)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `filters n=<n> names=["…",…]`                                                                                                                                                                                                           |
| `devices`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `devices active=<n> revoked=<n>`                                                                                                                                                                                                        |
| `parse-count` (the `POST /parse` requests the server logged since the harness started; an aborted request may not be logged: a lower bound)                                                                                                                                                                                                                                                                                                                                                                                                           | `parse-count n=<n>`                                                                                                                                                                                                                     |
| `last-task` (the newest task)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `last-task title="…" dueDate=… dueTime=… recurrence=… priority=<n>` or `last-task none`                                                                                                                                                 |
| `task <title>` (the newest live top-level task with that title, its label names, live subtasks and the count of live top-level rows with the title, and the names of its project and section)                                                                                                                                                                                                                                                                                                                                                         | `task {"title":…,"dueDate":…,"dueTime":…,"recurrence":…,"priority":<n>,"completed":<bool>,"description":…,"labels":[…],"subtasks":[{"title":…,"done":<bool>}],"rows":<n>,"project":<name\|null>,"section":<name\|null>}` or `task none` |
| `requests` (in `up-no-task-detail`, `up-no-projects`, `up-no-upcoming` and `up-no-filters` only: the `/tasks*`, `/labels*`, `/projects*`, `/sections*`, `/inbox`, `/upcoming*`, `/search`, `/filters*` and `/parse` requests since the state started or the last `requests-clear`; names only, no value)                                                                                                                                                                                                                                              | `request <METHOD> <path> keys=<names\|none> at=<yes\|no\|->` per request, then `requests n=<n>`; `requests off` in another state                                                                                                        |
| `requests-clear` (in `up-no-task-detail`, `up-no-projects`, `up-no-upcoming` and `up-no-filters` only)                                                                                                                                                                                                                                                                                                                                                                                                                                                | `requests cleared`; `requests off` in another state                                                                                                                                                                                     |
| `exit` (or SIGINT, SIGTERM, SIGHUP)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `state exit`, then `stopped` after the cleanup                                                                                                                                                                                          |

## Mobile journey

With the harness ready, start Metro in a second terminal:

    CI=1 pnpm --filter @waw/mobile start --localhost --port 8081

Check that `curl -s http://127.0.0.1:8081/status` answers and that the same request to the
Mac's LAN address does not.

For each app step, run the action, then take a screenshot:

    xcrun simctl openurl <udid> exp://127.0.0.1:8081/--/dev/do/<action>
    xcrun simctl io <udid> screenshot <file>

To terminate the app, run the first line below; to relaunch it, run both:

    xcrun simctl terminate <udid> host.exp.Exponent
    xcrun simctl openurl <udid> exp://127.0.0.1:8081

The actions are defined in [dev-routes.ts](../../../apps/mobile/src/dev/dev-routes.ts).
`today-complete-first`, `today-show-completed`, `today-reopen-first` and `today-refresh` are
added by P14. The quick-add actions are `quick-add-open`, `quick-add-type-sample` (types
"Pay rent every 1st at 9:00 p1 #Home @money", one character per 120 ms), `quick-add-tomorrow`,
`quick-add-p2` and `quick-add-submit`. The task-detail and quick-add carry-over actions are
`detail-open-first`, `detail-back`, `detail-subtask-add`, `detail-subtask-check-first`,
`detail-set-p2`, `detail-label-new`, `detail-repeat-monthly`, `detail-complete`,
`detail-delete-confirm`, `quick-add-set-label` and `quick-add-open-date`. In the steps, `reset`,
`seed …`, `tasks`, `task …`, `up`, `up-no-today`, `up-no-quick-add`, `up-no-task-detail`,
`parse-count`, `last-task`, `requests` and `requests-clear` are control commands; the other
names are actions.

- J1: `reset`, `seed mixed`; launch the app (`xcrun simctl openurl <udid> exp://127.0.0.1:8081`)
  → Connect; `connect-local` → Today.
- J2 (AC-15): screenshot: OVERDUE first, P1 first, "2 of 7 done", "<run date> · 5 tasks left".
- J3 (complete, AC-16): `today-complete-first` five times → the all-done card with "Tomorrow
  starts with two tasks." and TOMORROW. `tasks` shows completed 7. Terminate and relaunch the
  app → still all done.
- J4 (undo): `today-show-completed`, `today-reopen-first` → the task is back in its group.
  Relaunch → still back. `tasks` prints `open=3 completed=6` (the two tomorrow tasks are open).
- J5 (AC-34/35): `up-no-today`, then terminate and relaunch the app (`check-again` does nothing
  on a full shell) → the update screen lists "Today view"; `continue-limited` → the shell
  without Today; the server lines show no `GET /today` after the switch. `up`, `check-again`
  → Today again.
- J6 (AC-16 variants): `reset`, `seed done-before-due` (note the printed `stored completed_at`)
  → `today-refresh` → "Nothing left for today", no tomorrow sentence. `reset`, `seed empty` →
  `today-refresh` → "Nothing planned for today", no progress bar.

## Quick-add journey

Set `U=<udid>`, `C=packages/e2e/ios/sim-server.control` and `OUT=<a directory for the
screenshots>`. After each command, wait for its line in the harness output. Take a screenshot
with `xcrun simctl io $U screenshot $OUT/<name>.png`. Run an action with
`xcrun simctl openurl $U exp://127.0.0.1:8081/--/dev/do/<action>`.

- Q1: `echo reset > $C`; terminate and relaunch the app → Connect (`q1-connect`); `connect-local`
  → Today with "Add task" (`q1-today`).
- Q2: `echo parse-count > $C` → `n=0`; `quick-add-open` (`q2-open`); `quick-add-type-sample`; wait
  at least 8 s; screenshot `q2-highlights`; `parse-count` → `n` of at least 1.
- Q3: `quick-add-tomorrow`; `quick-add-p2` (`q3-manual`: chips Tomorrow, Every month on the 1st,
  09:00, Priority 2); `quick-add-submit`; screenshot within 4 s (`q3-added`: "Added “Pay rent
  #Home @money”.", with the capability `task-detail` "Added “Pay rent #Home”."); `last-task` →
  `title="Pay rent #Home @money"` (with the capability `task-detail`: `title="Pay rent #Home"`, and
  the label `money` is saved), `dueDate=<tomorrow>`,
  `dueTime=09:00`, `recurrence=FREQ=MONTHLY;BYMONTHDAY=1`, `priority=2`; the harness shows
  `server: POST /tasks -> 201`.
- Q4: `up-no-quick-add` → `state up-no-quick-add`; terminate and relaunch the app (`check-again`
  does nothing on a full shell) → the update screen lists "Quick add" (`q4-update`);
  `continue-limited` (`q4-limited`); `parse-count` → note `N`; `quick-add-open`;
  `quick-add-type-sample`; wait 8 s (`q4-plain`: no highlights or chips); `quick-add-submit`;
  `parse-count` → still `N`; `last-task` → `title="Pay rent every 1st at 9:00 p1 #Home @money"`,
  `dueDate=null`, `dueTime=null`, `recurrence=null`, `priority=4`.
- Cleanup: as in "End of the journey" below.

## Task-detail journey

Set `U`, `C`, `OUT` and the actions as in the quick-add journey. After each command, wait for its
line in the harness output. `A=exp://127.0.0.1:8081/--/dev/do` and `xcrun simctl openurl $U
$A/<action>` run an action. Steps in order; screenshot names in parentheses.

- D1: `echo reset > $C`; `echo "seed detail" > $C`; terminate and relaunch the app;
  `connect-local` (`d1-today`).
- D2: `detail-open-first` (`d2-detail`); then
  `pnpm --filter @waw/e2e visual --out out/visual/m7-p15 --screen task-detail.ios --ios-device $U`.
- D3: `detail-subtask-add`, `detail-subtask-check-first` (`d3-subtasks`); `detail-back`
  (`d3-progress`).
- D4: `detail-open-first`, `detail-set-p2`, `detail-label-new` (`d4-priority-labels`);
  `echo "task Pay rent" > $C`.
- D5: `detail-complete` (`d5-next`); `echo "task Pay rent" > $C`.
- D7: `detail-back`; `detail-open-first` (`d7-open`); `detail-delete-confirm` (`d7-deleted`);
  `echo "task <that title>" > $C`.
- Q5: `quick-add-open`, `quick-add-type-sample`; wait at least 8 s (`q5-labels`); visual with
  `--screen quick-add-labels.ios`; `quick-add-submit`; `echo "task Pay rent #Home" > $C`.
- Q6: `quick-add-open`, `quick-add-type-sample`, `quick-add-set-label`, `quick-add-open-date`
  (`q6-calendar`), `quick-add-submit`; `echo "task Pay rent #Home" > $C`.
- D6/Q7: `echo reset > $C`; `echo "seed detail" > $C`; `echo up-no-task-detail > $C`; terminate and
  relaunch the app (`q7-update`); `continue-limited`; `echo requests-clear > $C`;
  `detail-open-first` (`q7-u1`); `today-complete-first`; `quick-add-open`,
  `quick-add-type-sample`; wait 8 s (`q7-u2-u4-u7`); `quick-add-open-date` (`q7-u5-u6`);
  `quick-add-submit`; `echo requests > $C`.
- Cleanup: as in "End of the journey" below.

## Projects journey (P16)

Set `U`, `C`, `OUT` and `A` as in the task-detail journey; `OUT` is
`.ship/m8-p16-mobile-edit-journey/evidence/ios`. After each command, wait for its line in the
harness output. The actions of this journey are `browse-open`, `inbox-open`,
`inbox-move-first-home`, `project-open-home`, `project-open-work`, `section-add-bills`,
`project-archive`, `project-unarchive`, `project-delete-confirm`, `label-edit-money-rename`,
`label-delete-money` and `quick-add-project` (types "Fix the gate"). Steps in order; screenshot
names in parentheses.

- B2: `echo reset > $C`; relaunch the app; `connect-local` → Today with the tab bar (`b2-today`);
  `quick-add-open`, `quick-add-type-sample`; wait 8 s (`b2-plain`: `#Home` not highlighted, no Home
  chip); `quick-add-submit`; `echo "task Pay rent #Home" > $C` → `"project":null`; `browse-open`
  (`b2-browse`: "Inbox 1"); `inbox-open` (`b2-inbox`: "1 to sort", row "Pay rent #Home").
- Seed: `echo reset > $C`; `echo "seed projects" > $C` → `seeded projects projects=3 sections=3
  inbox=2 open=9 done=1`; `browse-open`.
- B1: (`b1-browse`: "127.0.0.1:3100 · connected", Inbox 2, Home and Work, "Archived (1)", the
  label chip money).
- B3: `inbox-open` (`b3-before`: 2 to sort); `inbox-move-first-home` (`b3-after`: 1 to sort);
  `echo "task Buy milk" > $C` → `"project":"Home","section":"Bills"`.
- B4: `project-open-work` (`b4-plain`: plain list, no "No section"); `section-add-bills`
  (`b4-sections`: "Bills 0" … "No section 2").
- B10: `detail-open-first` (Pay rent, the only task due today, in Home / Bills) (`b10-breadcrumb`:
  red marker, "Home / Bills"); `detail-back`. The move back through the breadcrumb is not driven on
  the device (no action reaches it); P15's unit tests prove it.
- B6: `project-open-home`; `quick-add-open`, `quick-add-project`, `quick-add-submit`;
  `echo "task Fix the gate" > $C` → `"project":"Home","section":null`; `quick-add-open`,
  `quick-add-type-sample`; wait 8 s (`b6-highlight`: `#Home` highlighted, chip Home with the red
  marker, hint names #project); `quick-add-submit`; `echo "task Pay rent" > $C` → title "Pay rent",
  project Home, `rows` 2.
- B8: `browse-open`; `label-edit-money-rename` (`b8-renamed`: chip "Money"); `label-delete-money`
  (`b8-confirm`: "Delete @Money? It is removed from 4 tasks; the tasks stay."); `label-delete-money`
  (`b8-deleted`: no label chips); `echo "task Pay rent" > $C` → `"labels":[]`.
- B5: `project-open-home`; `project-archive` (`b5-archived`: "This project is archived.",
  "Unarchive"); `browse-open` (`b5-browse`: Home under "Archived"); `project-open-home`;
  `project-unarchive` (`b5-unarchived`: sections again).
- B7: `project-delete-confirm` (`b7-confirm`: "Delete “Home”? Its N tasks, 3 sections and 1
  sub-project will be deleted."); `project-delete-confirm` (`b7-deleted`: Browse without Home);
  `echo "task Fix the gate" > $C` → `task none`.
- B9: `echo reset > $C`; `echo "seed detail" > $C`; `echo up-no-projects > $C`; terminate and
  relaunch the app → the update screen lists "Projects" (`b9-update`); `continue-limited`
  (`b9-m7`: no tab bar, header Add task / Sign out); `echo requests-clear > $C`; `browse-open`
  → the app log shows `waw-dev browse-open no-target`; `today-complete-first`; `detail-open-first`
  (`b9-detail`: no breadcrumb); `detail-back`; `quick-add-open`, `quick-add-type-sample`; wait 8 s
  (`b9-quick-add`: no #Home highlight or chip, hint without #project); `quick-add-submit`;
  `echo requests > $C` → no line with `/projects`, `/sections` or `/inbox`, no `PATCH /labels/` or
  `DELETE /labels/`, no `projectId` or `sectionId` in any `keys=`;
  `echo "task Pay rent #Home" > $C` → the title holds "#Home".
- Visual, after `xcrun simctl openurl $U exp://127.0.0.1:8081/--/gallery/<route>`:
  `pnpm --filter @waw/e2e visual --out out/visual/m8-p16 --screen <id> --ios-device $U` for
  `edit-project.ios`, `delete-project.ios`, `edit-label.ios` and `quick-add-project.ios`
  (routes `edit-project`, `delete-project`, `edit-label`, `quick-add-project`).
- Cleanup: as in "End of the journey" below.

## Upcoming journey (P9)

Set `U`, `C`, `A` as in the task-detail journey; `OUT` is
`.ship/m9-p9-mobile-journey/evidence/ios`. The script is `.ship/m9-p9-mobile-journey/e2e/journey.sh`
(run with `HARNESS_LOG=<the harness output file>` and `METRO_LOG=<the Metro output file>`; it stops
at the first failed check with `FAIL <step>: <reason>` and prints `journey done` only when every
check passed). After each command, wait for its line in the harness output. The actions of this
journey are `upcoming-open`, `upcoming-next-week`, `upcoming-this-week`, `upcoming-press-1` …
`upcoming-press-7` (the nth day of the strip), `upcoming-complete-first`, `upcoming-add` (opens
quick add and types "Call Anna") and `today-plan-week` (the Plan the week of Today), with
`detail-open-first` (on the Upcoming tab it opens the first task of the week). The first page is the
Monday-to-Sunday week that holds tomorrow; "day N" is N days after today, so day 4 is on that page
or on the next one, and the script presses the strip slot of its weekday (Monday = 1 … Sunday = 7),
after `upcoming-next-week` when day 4 is past that Sunday. Steps in order; screenshot names in
parentheses.

- U1: `echo reset > $C` → `reset tasks=0`; `echo "seed upcoming" > $C` → `seeded upcoming
  tomorrow=2 day2=1 day4=1 weekly=1`; terminate and relaunch the app.
- U2: `connect-local`; `upcoming-open` (`u2-week`: strip Mo…Su, list from tomorrow, "Nothing
  planned" on day 3, tab bar Today / Upcoming / Browse).
- U3: `upcoming-next-week` (`u3-next`: month label, Previous enabled); `upcoming-this-week`;
  `upcoming-press-<slot of day 4>` (`u3-pressed`: day 4 at the top of the list).
- U4: `upcoming-complete-first` (`u4-checked`: struck through); `echo "task Send the invoice" > $C` →
  `"completed":true`.
- U5: `upcoming-press-<slot of day 4>`; `upcoming-add` (`u5-chip`: "Call Anna" with the date chip of day 4);
  `quick-add-submit`; `echo "task Call Anna" > $C` → `dueDate` of day 4, `"project":null`.
- U6: `echo reset > $C`; `echo "seed mixed" > $C` → `seeded mixed …`; relaunch the app;
  `connect-local`; `today-complete-first` once per open task (5 times) (`u6-all-done`: "Plan the
  week"); `today-plan-week` (`u6-upcoming`).
- U7: `upcoming-open`; `detail-open-first` (`u7-detail`: the first task of the week); `detail-back`.
- U8: `echo up-no-upcoming > $C` → `state up-no-upcoming`; terminate and relaunch the app
  (`u8-update`: the update screen names "Upcoming"); `continue-limited` (`u8-m8`: tab bar Today /
  Browse); `echo requests-clear > $C`; `upcoming-open` → the app log shows `waw-dev upcoming-open
  no-target`; `echo requests > $C` → no line with `/upcoming`.
- Visual, after `xcrun simctl openurl $U exp://127.0.0.1:8081/--/gallery/quick-add-day`:
  `pnpm --filter @waw/e2e visual --out out/visual/m9-p9 --screen quick-add-day.ios --ios-device $U`
  (route `quick-add-day`).
- Cleanup: as in "End of the journey" below.

## Filters journey (P9)

Set `U`, `C`, `A` as in the task-detail journey; `OUT` is `.ship/m10-p9-mobile-filters/evidence/ios`.
An action is `xcrun simctl openurl $U exp://127.0.0.1:8081/--/dev/do/<action>`; a space in an action
is percent-encoded (`search-sheet-pick-Priority%201%20or%202`). Each action prints one line
`waw-dev <action> <done|no-target|not-here>` in the app log. After each command, wait for its line in
the harness output. The actions of this journey are `search-open`, `search-type-<text>`,
`search-chip-tap-<project|priority|label|due>`, `search-sheet-pick-<option label>`,
`search-sheet-state`, `search-state`, `search-save-as-<name>`, `filter-open-<name>`,
`filter-edit-open`, `filter-edit-save`, `filter-edit-save-<name>` (renames, then saves) and `label-show-tasks-<name>`, with `today-open`,
`today-complete-first`, `browse-open`, `detail-open-first` and `detail-back`. Steps in order;
screenshot names in parentheses.

- F1: `echo reset > $C` → `reset tasks=0`; `echo "seed filters" > $C` → `seeded filters tasks=10
  filters=2`; terminate and relaunch the app.
- F2: `connect-local`; `search-open`; `search-type-rent` → `waw-dev search-state … open=2
  completed=1` (`f2-results`: 2 open tasks, Completed).
- F3, each step asserted by its line and a screenshot:
  1. `search-chip-tap-project` (`f3-project-sheet`); `search-sheet-state` → `waw-dev
     search-sheet-state sheet=project ticked=none first=Any`.
  2. `search-sheet-pick-Home` → `search-state` → `waw-dev search-state
     chips=Project: Home|Priority|Label|Date open=1 completed=1` (`f3-project-set`).
  3. `search-chip-tap-project` → `search-sheet-state` → `sheet=project ticked=Home`
     (`f3-project-ticked`); `search-sheet-pick-Home` closes it, `search-state` is unchanged.
  4. `search-chip-tap-priority`; `search-sheet-pick-Priority%201%20or%202` → `search-state` →
     `chips=Project: Home|Priority: P1 or P2|Label|Date open=0 completed=1` (`f3-priority-set`).
  5. `search-chip-tap-due`; `search-sheet-pick-Today` → `search-state` →
     `chips=Project: Home|Priority: P1 or P2|Label|Date: Today open=0 completed=0`
     (`f3-due-set`: "No tasks match.").
  6. `search-chip-tap-priority`; `search-sheet-pick-Any` → `search-state` →
     `chips=Project: Home|Priority|Label|Date: Today open=1 completed=0` (`f3-priority-any`).
- F4: `today-open`, then `search-open` (`f4-kept`: text and chips kept); `today-open`;
  `today-complete-first`; read which task it completed with `echo "task Send the invoice to the
  client" > $C` (`"completed":true` when it is that one). With the invoice completed, the FILTERS
  counts of Browse in `f7-browse` are Priority 1 = 2 and This week at work = 4.
- F5: `search-open`; `search-type-rent`; `search-save-as-Rent` (`f5-editor`: MATCHES NOW · 1 TASK);
  `filter-edit-save` → the view of "Rent" (`f5-view`); `echo "filters" > $C` → `filters n=3
  names=["Priority 1","This week at work","Rent"]`.
- F6: `filter-edit-open`; `filter-edit-save-Rent%20bills` (rename and save; `f6-renamed`);
  `echo "filters" > $C` → `filters n=3 names=["Priority 1","This week at work","Rent bills"]`.
- F7: `browse-open` (`f7-browse`: FILTERS with counts); `label-show-tasks-money` opens Edit label
  (`f7-label-sheet`); `label-show-tasks-money` again presses Show tasks → Search with `Label: @money`
  → `search-state` → `chips=Project|Priority|Label: @money|Date open=2 completed=1` (`f7-label`).
- F8: `detail-open-first` (`f8-detail`: the first result, Pay rent); `detail-back`.
- F9: `echo up-no-filters > $C` → `state up-no-filters`; terminate and relaunch the app (`f9-update`:
  the update screen names "Search and filters"); `continue-limited` (`f9-m9`: tab bar Today,
  Upcoming, Browse); `echo requests-clear > $C`; `search-open` → `waw-dev search-open no-target`;
  `echo requests > $C` → no line with `/search` or `/filters`.
- Visual, after `xcrun simctl openurl $U exp://127.0.0.1:8081/--/gallery/<route>`:
  `pnpm --filter @waw/e2e visual --out out/visual/m10-p9 --screen <id> --ios-device $U` for
  `filter-edit.ios`, `filter-view.ios` and `edit-label.ios` (routes `filter-edit`, `filter-view`,
  `edit-label`).
- Cleanup: as in "End of the journey" below.

### End of the journey

1. Write `exit` to the control file; wait for `stopped` and for the harness process to end.
2. Stop Metro.
3.  Check for leftovers; the last line must be `clean`:

        DATABASE_URL=postgres://postgres:postgres@127.0.0.1:<port>/postgres bash packages/e2e/ios/sim-cleanup.sh

4. `pgrep -fl sim-server` and `pgrep -fl expo` print nothing.

## Simulator facts

- iPhone 17, `<udid>` = `105C1BA2-CF8B-4CBB-98B5-0DADF2B1B470`, iOS 27.2, Expo Go 58.0.7.
- The simulator runs headless, without taps.
- On iPhone 18 Pro, `openurl` stops at an "Open in Expo Go?" prompt.

## Cleanup after a killed run

    DATABASE_URL=postgres://postgres:postgres@127.0.0.1:<port>/postgres bash packages/e2e/ios/sim-cleanup.sh [--env-path <p>] [--dry-run]

Pass `--env-path` if the harness ran with one; `--dry-run` changes nothing. `DATABASE_URL`
must name a loopback host and have no query or fragment. The script refuses while a harness
or another cleanup runs. It exits 0 after `clean` (or a dry run), 1 after `incomplete` or a
refusal, and 2 on a usage error.

The pid file (mode 0600) holds the run record, one JSON line:

    {"pid":<harness pid>,"serverPid":<pid|null>,"database":"waw_e2e_<12 hex>"|null,"admin":"127.0.0.1:<port>"|null,"port":<server port>}

`admin` is `null` unless `DATABASE_URL` names Postgres on loopback; its port is the port of
`DATABASE_URL`, else `PGPORT`, else 5432. The harness rewrites the record, through
`sim-server.pid.tmp` and a rename, after it creates its database and after each server start.
The cleanup removes the control files, `sim-server.pid.tmp` and the stale pid file.

When the record names a database, the cleanup uses it, with or without the env file. It acts
only when `DATABASE_URL` is the record's admin server:

- It stops at most one server, and only one it confirms is the run's: orphaned, started from
  this checkout, with the record's port and database. If the recorded `serverPid` is not such
  a server and more than one other process is, it stops none.
- It drops only the record's database, and only when the admin role owns it. It lists every
  other `waw_e2e_*` database, a restored copy of the run's included, as `left`.
- It removes an env file in the harness's form with the record's port whose token the
  record's database holds, once that database is gone.

It keeps the pid file (last line `incomplete`) until that server and database are gone, so
you can run it again. The harness refuses to start while the pid file exists.

Without such a record (a record without a database, or an old pid file that holds only a
number, which the cleanup still accepts), it acts only through an env file in the exact form
the harness writes: it kills that run's orphan server, drops the database that holds the
file's token, and removes the env file last. While the server or the database may remain
(`DATABASE_URL` not set, for example), it keeps the env file, so you can run it again. It
also keeps an env file in that form whose token no database holds (`DATABASE_URL` names the
wrong server, or the database is already gone): once you are sure which, remove that file by
hand. A run killed after it created its database but before the first rewrite of the record
is therefore identified only through its env file.

It leaves, with a `left …` line, any env file it does not remove for the reasons above (the
empty one of a harness killed before `ready` included: remove that one by hand), any other
database, and a process on the run's port that is not that run's server. Without a record
that names them, a database or server whose env file is gone cannot be identified. To drop a
listed database by hand, first check that no e2e run is active: its databases have the same
name form.

    psql postgres://postgres:postgres@127.0.0.1:<port>/postgres -c 'DROP DATABASE "<name>" WITH (FORCE)'

A cleanup that was interrupted, or raced by another one, can leave
`sim-server.pid.stale-<pid>` holding the run record; that file is not git-ignored. When no
harness and no cleanup runs, rename it to `sim-server.pid` and run the cleanup again.

A process of the same user that replaces the env file between the script's last check and
the removal can lose its file; the harness has the same window.

## Files the harness writes

While it runs: `sim-server.pid` and `sim-server.control` (with `sim-server.control.taking`
while it reads a command) in this directory, `sim-server.pid.tmp` there while it rewrites the
pid file, and the env file. Never commit them. The pid and control files are listed in the
root `.gitignore`; they exist only while a run is active, or after a killed one until the
cleanup. `sim-server.pid.tmp` is not listed: a run killed during a rewrite can leave it as an
untracked file, and the cleanup removes it.
