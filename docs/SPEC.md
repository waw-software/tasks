# WAW Tasks: technical reference

Confirmed product behaviour is in [requirements](requirements.md). This file holds the rest: what the product is, scope, architecture, data model, the details of behaviour that are only proposed, the API and MCP sketches, and the build order. [DESIGN](DESIGN.md) is the source of truth for look.

Every item below is marked one of two ways:

- **Decided**: agreed with the product owner. Do not change without asking.
- **Proposed**: a sensible default that was never explicitly confirmed. You may build on it, but flag it in your PR so it can be confirmed or changed.

## 1. What it is

WAW Tasks is a self-hosted task manager. It sits between Todoist and Google Tasks: Todoist's task model, Google Tasks' simplicity. (Decided)

It is one app in the WAW family (WAW Bot, WAW Notes, WAW Tasks). Each app is a client plus a server that the user deploys on their own machine. (Decided)

Principles (Decided):

- The server belongs to the user. They deploy it, for example on Coolify, and connect clients to it.
- The interface is minimal but not empty: few controls, but every screen says something useful.
- Task behaviour follows Todoist where it matters: projects, sections, subtasks, priorities, labels, filters, recurring tasks, natural-language entry.
- Bots are first-class users. WAW Bot reads and writes tasks through MCP.

## 2. Scope

In scope for v1 (Decided), with the requirements that state each behaviour:

- Tasks with title, description, due date and optional time, priority, labels, reminders, recurrence ([REQ-002](requirements.md), [REQ-003](requirements.md)).
- Subtasks, one level deep. Projects with sections and colours; labels with colours. Tasks without a project live in Inbox ([REQ-002](requirements.md)).
- Views: Today, Upcoming, Inbox, Project, Search ([REQ-004](requirements.md)).
- Quick add with natural-language parsing and inline highlighting ([REQ-005](requirements.md)).
- Saved filters built from simple conditions ([REQ-006](requirements.md)).
- Offline use with later sync; connect by server URL and token, or by scanning a QR code ([REQ-007](requirements.md)).
- MCP endpoint for bots, with its own token ([REQ-009](requirements.md)).
- Clients: iOS app, web client, Electron desktop app ([REQ-001](requirements.md)).

Explicitly out of scope (Decided). Do not build these, even if they seem natural:

- Comments on tasks.
- Board (kanban) view. Projects are lists only.
- Karma, statistics, productivity scores, templates.
- Sharing, collaboration, multiple users on one server.
- A hosted cloud version.

## 3. Architecture

```
iOS app / web client / Electron  --HTTPS-->  reverse proxy
                                                 |
                                                API  --queue-->  Worker
                                                 |                  |
WAW Bot and other bots  --MCP /mcp-->           Postgres  <---------+
```

Decided:

- The server is delivered as a ready Docker image plus a `docker-compose.yml` with two services: the server and Postgres.
- API and Worker live in the same image.
- The Worker handles reminders (M14). Recurrence: the server creates the next occurrence when a task is completed ([ADR 0008](decisions/0008-recurring-task-next-occurrence.md)).
- Postgres holds everything. The job queue lives in Postgres too; there is no Redis.
- The web client ships inside the server image and is served by it.
- Bots connect through an MCP endpoint at `/mcp`.

The stack and the layout of the repository are recorded in [the stack decision](decisions/0001-project-stack.md). The workspace holds five apps and one package:

- `apps/core-server`: the API server.
- `apps/core-worker`: the job worker for recurrence and reminders.
- `apps/web`: the web client.
- `apps/mobile`: the iOS app, built with Expo (React Native).
- `apps/desktop`: the Electron app; it has no interface of its own and loads the web client's build.
- `packages/api-contract`: request and response schemas shared by server and clients (`@waw/api-contract`).

Proposed:

- Local store on the client in SQLite (or IndexedDB on web).

### 3.1 Deployment and first run

Decided: the user starts the server with `docker compose up -d`, or deploys the same compose file from Coolify. Updating is `docker compose pull && docker compose up -d`; database migrations run automatically on start. The first-run setup page is described in [REQ-011](requirements.md).

Proposed:

- Minimal configuration: the public URL. Secrets are generated on first start.
- Take a database dump before running migrations.

### 3.2 Versioning between client and server

The client updates through app stores; the server updates when the user chooses. They drift. (Decided) The outcomes are in [REQ-010](requirements.md).

- `GET /health` returns the API version and a list of capabilities, for example `{"apiVersion": 1, "capabilities": ["filters", "reminders"]}`.
- The client turns a feature on when its capability is listed, not by comparing version numbers.
- Within one major API version, change only by adding. Never remove or rename fields.
- Deprecation is soft: warn first, block later.

When a server is too old is decided in [ADR 0003](decisions/0003-web-session-and-server-compatibility.md). These are the capabilities; within an API version, new capabilities are only ever added:

| Capability | Added in | Without it, clients hide |
| --- | --- | --- |
| `connect` | M4 | Nothing: an older server shows the update screen and the client continues with limited features |
| `today` | M5 | Today view |
| `quick-add` | M6 | quick add |
| `task-detail` | M7 | task detail and editing |
| `projects` | M8 | projects, sections, Inbox and Browse |
| `upcoming` | M9 | Upcoming |
| `filters` | M10 | search and saved filters |
| `sync` | M11 | offline changes and sync status |
| `mcp` | M12 | WAW Bot access |
| `reminders` | M14 | reminders |

### 3.3 Auth

Proposed:

- One user per server.
- Each client device holds its own access token. Tokens can be revoked individually.
- Bots use a separate token type, created in Settings under "WAW Bot access". (The separate bot token is Decided; its format is Proposed.)

## 4. Data model

Tables (the set is Decided; column names are Proposed, except those marked Decided):

| Table | Holds |
| --- | --- |
| `projects` | id, name, color, parent_id, position, pinned, archived_at, deleted_at, created_at, updated_at. Decided ([ADR 0009](decisions/0009-projects-sections-soft-delete.md)) |
| `sections` | id, project_id, name, position, deleted_at, created_at, updated_at. Decided ([ADR 0009](decisions/0009-projects-sections-soft-delete.md)) |
| `tasks` | id, title, description, project_id (null means Inbox), section_id, parent_id (subtask), priority (1 to 4), due_date, due_time, recurrence, position, completed_at, deleted_at, next_occurrence_id, recurrence_anchor, created_by |
| `labels` | id, name (unique ignoring case), color (green, blue, amber or violet) |
| `task_labels` | task_id, label_id |
| `reminders` | id, task_id, kind (at time, minutes before, days before, absolute), value |
| `filters` | id, name (unique ignoring case), conditions (JSON object, [ADR 0010](decisions/0010-saved-filter-conditions.md)), created_at, updated_at. Decided |
| `changes` | sequence, entity, entity_id, operation, payload, created_at. The log clients sync from |

Every synced row also needs `updated_at` and a soft-delete marker. (Proposed) Tasks have had `deleted_at` since M7.

Task columns added in M7:

- `description`: plain text, or null.
- `parent_id`: the task a subtask belongs to; null for a top-level task.
- `position`: the order of a task's subtasks.
- `deleted_at`: when the task was deleted; a deleted task is hidden everywhere.
- `next_occurrence_id`: the next occurrence that completing this recurring task created.
- `recurrence_anchor`: the date the recurrence pattern is anchored on, so the 31st and 29 February do not drift.

Task columns added in M8 (Decided, [ADR 0009](decisions/0009-projects-sections-soft-delete.md)):

- `project_id`: the project the task is in; null means Inbox.
- `section_id`: the section of that project, or null for "No section". A composite foreign key `(section_id, project_id)` to `sections` keeps a section inside its project, and the check `tasks_section_needs_project` refuses a section without a project.

Projects have a case-insensitive unique name among live rows (`projects_name_key`), and so do sections within a project (`sections_name_key`); a project name is 1 to 120 characters, one of six colours (red, blue, green, amber, violet, black), and `parent_id` never equals its own id. Existing tasks have a null project.

`created_by` records who made the task: the user or a named bot. The Inbox design shows "Added by Accountant in WAW Bot". (Decided that this is shown; the column is Proposed.)

## 5. Behaviour details

The confirmed behaviour is in [requirements](requirements.md). What remains here is proposed, except where an item is marked Decided.

### 5.1 Tasks

Proposed:

- Store recurrence as an RRULE subset: daily, weekly on given weekdays, monthly on a day, yearly, every N.

Decided (M7):

- Recurrence needs a due date.
- Completing a recurring task completes that row and creates a new row for the next occurrence, in the same transaction ([ADR 0008](decisions/0008-recurring-task-next-occurrence.md)). The new row copies the title, description, priority, time, recurrence, project, section and labels, and the subtasks unchecked (with the project and section too). When the project was archived meanwhile, the new row is created in it and stays hidden with it.
- The next date is the pattern's next date after the later of the due date and today. It is never in the past; missed occurrences are skipped. It is computed from `recurrence_anchor`, so the 31st and 29 February do not drift.
- Unchecking a task removes its next occurrence when nothing changed on it since it was created; otherwise both stay.
- Deleting the next occurrence stops the series: completing the already completed task again creates nothing. Unchecking and checking it again creates a new next occurrence.
- Subtasks are checklist items: a title and done only, one level deep, in creation order, never in Today. Completing a subtask or its parent does not change the other.
- Labels are created by typing a name. A name is 1 to 64 letters, digits, `_` or `-`, unique ignoring case; the first spelling is kept. A new label takes the next of the hues green, blue, amber, violet in turn. A task has at most 20 labels and a server at most 500. `@label` text in titles made before M7 stays as it is.
- The description is plain multi-line text of at most 10,000 characters, shown unformatted, with links not clickable.
- A time floats: "09:00" means 09:00 wherever the user is. No zone is stored.

### 5.2 Quick add

Proposed: the key combination of the desktop global shortcut.

### 5.3 Offline and sync

Proposed:

- The client keeps a full local copy and a queue of outgoing operations.
- The server assigns each change a sequence number. A client asks for everything after the last sequence it has seen.
- Conflicts resolve per field, last write wins.

### 5.4 Reminders

Proposed: in v1 the client schedules local notifications from the synced reminders, so no push service is needed. Server-sent push through a relay can come later.

### 5.5 Today

Decided:

- Order: TODAY by priority P1→P4, then creation order; OVERDUE oldest due date first, then priority.
- Progress: "Done = tasks completed today that were due today or earlier; total = done + open overdue + open today; left = open overdue + open today."
- A checked task leaves its list at once with a short animation and goes into the collapsed "N completed today · Show" group; undo is unchecking it there.
- Empty states: with no task at all, the card "Nothing planned for today" and no progress bar; when everything is done and tomorrow is empty, no "Tomorrow starts with…" sentence and no TOMORROW group.
- Chrome in M5: Today only, one column, under the current top bar; no tab bar or sidebar; "Show completed" stays; "Plan the week" stays hidden until the server lists `upcoming`.

Proposed:

- The day and the zone are the client's: it sends its local date and its IANA zone; "today" for a completion is that local day, computed in that zone.
- A task due on the day counts as done whenever it was completed, also before the day (so a task done early keeps the all-done state).
- Tasks without a due date are not on Today (Inbox, M8).
- Each group lists at most 500 overdue, 500 today, 200 completed and 20 tomorrow tasks; its count covers all of them, and a capped group ends with "and N more".

### 5.6 Task detail

Decided (M7). The fields and their behaviour are in [REQ-002](requirements.md) and [REQ-003](requirements.md).

- The detail opens from a task's title in Today and in "N completed today". On a wide window (1100 px and more) it is a panel at the right of Today. From 700 to 1100 px it is the same panel over the list with a scrim, closed by Escape or ✕. Under 700 px, and on iOS, it is a full screen with a back arrow. Pickers are sheets or screens.
- Each change saves at once: title and description on blur or Enter, a picker on its Done.
- Delete is in the "…" menu, with a confirm "Delete “<title>”?" that names the number of subtasks. A subtask is deleted without a confirm. Delete is soft and cannot be undone.
- A next occurrence is unchanged since it was created when it is open, not deleted, and its `updated_at` equals its `created_at`. Every edit, completion or label change of a task, and every change to one of its subtasks, sets the task's `updated_at`. Uncheck removes the next occurrence only when it is unchanged.

### 5.7 Projects, sections and Inbox (Decided, M8)

The data model and the delete cascade are in [ADR 0009](decisions/0009-projects-sections-soft-delete.md).

- Deleting a project deletes it, its tasks with their subtasks, its sections and its sub-projects softly, in one transaction. The confirm counts only what exists ("Its 5 tasks, 2 sections and 1 sub-project will be deleted."). There is no undo.
- Inbox is the tasks with no project. It cannot be renamed, coloured, archived or deleted and has no sections or sub-projects. It lists every open top-level task without a project, whatever its date, under "N to sort"; the reply lists at most 500 and counts them all.
- A project name is 1 to 120 characters without control characters, unique ignoring case among live projects (the first spelling is kept). A server has at most 500 projects, archived ones included. Colours rotate through the six. `#name` in quick add matches exactly, ignoring case.
- An unknown or archived `#name` stays in the title, unhighlighted. Quick add defaults to the project being viewed (no section), to Inbox from Inbox and from Today; a `#project` token wins. There is no section syntax.
- A project has one level of sub-projects: a sub-project has none, and a project that has some cannot become one. They are listed indented and expanded; a parent's view and count show only its own tasks; the parent picker lists live top-level projects except the project itself.
- Archiving hides a project from the lists, the Move picker, the parent picker and quick-add matching, and its open tasks from Today, Inbox and every count. Today hides them in every group, completed today, tomorrow and the progress included (D3). An archived project opens read-only with "Unarchive"; archiving a parent archives its sub-projects. A collapsed "Archived (N)" row ends Projects.
- Order: pinned projects first in the same list, then creation order within each group. There is no reorder in M8.
- A section exists only in a project; its name is 1 to 120 characters, unique ignoring case within the project; a project has at most 200. Sections are in creation order, with "No section" last and only when the project has sections. Deleting a section deletes its tasks softly after a confirm. Subtasks follow their parent.
- Move takes a top-level task with all its subtasks to Inbox, a live project or a section of one. Moving a recurring task moves only that row.
- A project view lists all open top-level tasks (the reply lists at most 500 and counts them all). Within a section, dated tasks come first by date and time, then undated ones, ties broken by priority and then creation. A collapsed "N completed · Show" lists at most 200 completed tasks, newest first; the header count is the open tasks. Today rows show the project name and colour square, and nothing for Inbox tasks.
- Navigation: under 700 px a tab bar with Today and Browse; from 700 px a sidebar with Add task, Inbox, Today, Projects, Labels and the server status. "Pair a phone" and "Sign out" sit in a menu on the status row. Web hash URLs are `#/inbox`, `#/today` and `#/project/<id>`, also in the desktop app.
- Counts are open, live, top-level tasks: Inbox its own, each project its own, Today overdue plus today. Labels show no count. Counts refresh after every change in the client. The status shows the host of the server URL with "connected" or "not reachable" from the last request.
- Edit label opens from a label chip: name, the four colours, Save and "Delete label". The confirm reads "Delete @money? It is removed from 6 tasks; the tasks stay." Renaming to an existing name ignoring case is refused; a change of case alone is allowed. There is no merge.
- D1: deleting a label deletes the row for good, and `task_labels` cascades; the tasks stay.
- D2: until the project views ship, `#/inbox` and `#/project/<id>` redirect to Today.
- D3: see archiving above.
- `GET /sections` pages by `after` and `limit`; its reply's `next` is the last id of the page when a further section exists, and null otherwise.
- A project change by a second concurrent write (a task PATCH, complete or uncomplete that touches the project) is a 409 `{ "error": "conflict" }`.

### 5.8 Upcoming (Decided, M9)

The server lists the capability `upcoming` in `GET /health`; a server without it is too old for a current client, which names "Upcoming" on its update screen.

- Q1: weeks run Monday to Sunday on every client; the first page is the week containing tomorrow. Days before tomorrow are dimmed with no tasks and no "Nothing planned"; today's and overdue tasks stay in Today. "This week" returns to the first page and "Previous week" is disabled there (no past weeks). Paging forward is unlimited; in the last partial week before 9999-12-31 the days past the range are disabled.
- Q2: only real rows are listed; a recurring task shows once, on its due date, with its recurrence text.
- Q3: on web and desktop, from 700 px with a pointer, a card is dragged to another day (PATCH `dueDate`, the time kept, the recurring snap rule; the optimistic move is reverted on an error). There is no drag on iOS or under 700 px; the date picker in the detail is the alternative, also for the keyboard.
- Q4: every row and card has a checkbox; a checked task stays struck through until a reload or a week change (unchecking undoes it). Completed tasks are not listed on a fresh load; a recurring task's new row appears on its date after the reply.
- Q5: a column's "Add task" opens quick add with that day as the due date (the date chip shows in "Understood as"); a date the user types or picks (the manual date button) wins over the day's default. On mobile the add button pre-sets the pressed day (by default the first shown day). The task is saved to Inbox unless it has a `#project`.
- Q6: on mobile the list shows the strip's seven days; tapping a day scrolls to it and presses it, and scrolling moves the pressed day. A swipe pages the weeks, and so do the accessible "Previous week" and "Next week" buttons. There are no markers. The month label is that of the week's first day, or "Nov – Dec" across two months.

### 5.9 Search and filters (Decided, M10)

The server lists the capability `filters` in `GET /health`; a server without it is too old for a current client, which names "Search and filters" on its update screen. Without it a client shows no Search, no filters and sends no search or filter request. The stored conditions are in [ADR 0010](decisions/0010-saved-filter-conditions.md).

- Q1: text matches the title or the description of a top-level task, or the title of one of its live subtasks (the parent is listed, not the subtask). It is a substring match, trimmed, ignoring case and accents ("cafe" finds "Café"); one character is enough. Several words must all appear, each anywhere in that set, in any order. `%`, `_` and `\` match themselves.
- Accents are folded by Unicode decomposition (NFD) with the combining diacritical marks U+0300 to U+036F removed: letters without such a decomposition (ø, ł, ß, æ, đ) are not folded. The database must use the UTF8 encoding; on another encoding a search with a text condition answers 500.
- Q2: five kinds, one value each, all of them must match: text; project (Inbox, or one live project, only its own tasks, not its sub-projects'); label (one label); priority (P1, "P1 or P2", "P1 to P3", P4 only); due (Today, Overdue, This week, No date). This week runs from today to the Sunday that ends the week holding tomorrow, without overdue tasks. There is no "Next 7 days", no OR within a kind and no date range.
- Q3: a chip opens its picker (a sheet on iOS and under 700 px, a popover from 700 px); its first option "Any" clears the chip, the chosen value is ticked, a set chip reads "<Kind>: <value>", and the results update on every change.
- Q4: results appear once the text has a non-space character or a chip is set, 250 ms after the last keystroke. With nothing set the screen shows "Type to search your tasks, or pick a condition."; without a match "No tasks match.", and the "Save as filter" card is offered whenever a search is active. On mobile the Search tab keeps its text and chips until the app restarts.
- Q5: a filter opens its own view: its name as the title, "N tasks" (open), the open matches, a collapsed "N completed · Show" and a checkbox on each row (a checked row stays struck through until a reload); a title opens the task. The pencil opens "Edit filter" (a screen on iOS and under 700 px, the right panel from 700 px) with the name, the conditions, the live count and Save. "Add task" there opens plain quick add. The web URL is `#/filter/<id>`.
- Q6: a filter name is 1 to 120 characters without control characters, unique ignoring case ("A filter with this name exists"); a server holds at most 200 filters. Saving needs at least one condition; "Save as filter" fills the name with the search text. Filters are listed in creation order, with no colour, favourite or reorder.
- Q7: a filter stores ids, so a rename follows. A condition on a deleted project or label matches no task and reads "Deleted project" or "Deleted label"; an archived project reads "Archived project" and matches no task until it is unarchived. The delete and archive confirms do not mention filters.
- Q8: from 700 px a "Search" row sits in the sidebar under Upcoming (no count) and a Search field in the Today header (Enter opens Search with that text); "/" focuses Search on web and desktop when no field has focus. Edit label gains "Show tasks", which opens Search with that label set. The web URL is `#/search`; the text and chips are not in the URL.
- Q9: open matches are listed in the Today order (due date, time, priority, creation), at most 500 with the full count; completed tasks stay searchable and are listed newest first under "Completed", at most 200 with the full count, expanded in Search and collapsed in a filter view. The editor preview shows the first 3 open matches, then "and N more", under "Matches now · N tasks". Counts are of open tasks only.
- Q10: the bot note in the filter editor shows only when the server lists `mcp`.
- Q11: a filter whose conditions hold a key or value this client does not know is shown read-only ("This filter was made by a newer version of the app. Edit it on a newer app."); the server keeps such conditions, matches no task with them when it does not know them itself, and refuses a change of them.

## 6. API sketch (Proposed)

REST, JSON, token in the `Authorization` header. The task, project, section, Inbox and label routes also accept the browser session cookie ([ADR 0006](decisions/0006-web-session-on-task-routes.md), [ADR 0009](decisions/0009-projects-sections-soft-delete.md)).

- `GET /health`
- `GET /sync?after=<sequence>` and `POST /sync` (batch of client operations)
- `GET|POST /tasks`, `GET|PATCH|DELETE /tasks/:id`, `POST /tasks/:id/complete`, `POST /tasks/:id/uncomplete`. From M7:
  - `POST /tasks` also takes `description`, `labels` (names; unknown ones are created) and `parentId` (a live top-level task; a subtask takes only `title`). A subtask of a subtask, or more than 20 labels, is a 400; the 101st subtask is a 409.
  - `GET /tasks/:id?date=<YYYY-MM-DD>` returns the task with its subtasks and the date its next occurrence would get; `date` is the client's local today, and without it the server's UTC date is used. A deleted or unknown task is a 404.
  - `PATCH /tasks/:id` changes the keys it carries and answers the same detail. `labels` replaces the whole set. Clearing `dueDate` clears the time and the recurrence. A rule on weekdays or a day of the month moves a date that is not on the pattern to the next one that is; past 9999-12-31 that is a 400. A subtask takes only `title`.
  - `DELETE /tasks/:id` deletes the task and its subtasks softly and answers 204.
  - `POST /tasks/:id/complete` and `/uncomplete` take an optional `{ date }` body (the client's local today) and answer the task with `nextOccurrence` (the next row or null).
  - Refusals on every task route: an unknown key in a `PATCH` body is a 400; an empty string for `dueDate`, `dueTime` or `recurrence` is a 400 (null clears); a `text/plain` body is a 415, `complete` and `uncomplete` included.
- `GET /today?date=<YYYY-MM-DD>&tz=<IANA zone>` returns the Today groups (overdue, today, completed today, tomorrow), each with its listed tasks and its full count, and the progress. Its tasks are top-level and live, and carry their labels and subtask counts but no `description` (the detail carries it). It lists at most 500, 500, 200 and 20 tasks in those groups. An impossible date, an unknown zone, or a date whose local day (its start and end in UTC) or next calendar day falls outside the years 0001 to 9999 is a 400 `invalid_query`.
- Projects (M8):
  - `GET /projects?date=<YYYY-MM-DD>` lists the live projects with their open task counts and the counts of Inbox and Today; without `date` the server's UTC date is used.
  - `POST /projects` takes `{ name, color?, parentId?, pinned? }` and answers 201; a missing `color` takes the next of the six in turn. 409 `too_many_projects` for the 501st, 409 `name_taken` for a name that exists ignoring case.
  - `PATCH /projects/:id` takes `name`, `color`, `parentId` (null moves it to the top level), `pinned` and `archived`, at least one. 409 `name_taken` or `parent_archived`. An archived project accepts only `archived`.
  - `DELETE /projects/:id` deletes the project, its sub-projects, sections and tasks softly and answers 204.
  - `GET /projects/:id/tasks` returns the project's open and completed tasks and its sections, an archived project included. `GET /projects/:id/cascade` returns the counts of tasks, sections and sub-projects a delete would remove. A deleted or unknown project is a 404.
  - `GET /inbox` lists the open top-level tasks without a project.
- Sections (M8):
  - `GET /sections?after=<id>&limit=<1..500>` pages the live sections of live, non-archived projects; `next` is null unless a further section exists.
  - `POST /sections` takes `{ projectId, name }`, 409 `too_many_sections` for the 201st in a project and `name_taken`.
  - `PATCH /sections/:id` takes `{ name }`. `DELETE /sections/:id` deletes the section and its tasks softly and answers 204.
- Task keys (M8): `POST /tasks` also takes `projectId` and `sectionId` (a section needs its project; a subtask takes neither and copies its parent's). `PATCH /tasks/:id` takes `projectId` (null moves the task to Inbox) and `sectionId`, and moves the task's subtasks with it. A project change that meets a concurrent one is a 409 `conflict`.
- `GET /upcoming?from=<YYYY-MM-DD>&days=<1..7>` (M9, additive within apiVersion 1; capability `upcoming`) returns, for each of the `days` days from `from`, the open top-level visible tasks due that day, at most 200 listed per day with the full count of the day. It accepts the device token or the browser session cookie, like `/today`. The reply is `{ from, days: [{ date, tasks, count }] }` with every requested day in order, empty days included. A `days` outside 1 to 7 or a malformed `from` is Fastify's validation 400; an impossible calendar date, or a range that ends past 9999-12-31, is a 400 `{ "error": "invalid_query" }`.
- Labels:
  - `GET|POST /labels` come in M7: `GET` lists labels with their number of open tasks, sorted ignoring case; `POST` takes `{ name }` and answers 201 for a new label, 200 with the existing label (first spelling) for a name that exists ignoring case, 409 `too_many_labels` for the 501st.
  - From M8 `GET /labels` also carries `tasks`, the number of live tasks with the label, completed ones and those of archived projects included. `PATCH /labels/:id` takes `name` and `color`, at least one; 409 `name_taken`. `DELETE /labels/:id` deletes the label for good and answers 204. A missing label is a 404.
- `POST /search` (M10, additive within apiVersion 1; capability `filters`) takes exactly `{ conditions, date, preview? }` and answers `{ open, completed }`, each `{ tasks, count }`: at most 500 open tasks and 200 completed ones with their full counts, or with `preview: true` at most 3 open tasks and `completed: null`. `conditions` is an object with at most the keys `text` (1 to 200 code points after trimming, no control characters), `project` (`"inbox"` or a project id), `label` (a label id), `priority` (`p1`, `p1-p2`, `p1-p3`, `p4`) and `due` (`today`, `overdue`, `this-week`, `no-date`); an empty object lists every visible top-level task. `date` is the client's local today, a real date from 0001-01-01 to 9999-12-31. An unknown key in the body or the conditions, or a value outside these, is a 400 `{ "error": "invalid_conditions" }`; a `date` that is not a real day (2026-02-30) a 400 `invalid_query`; a `date` not written as YYYY-MM-DD or a `preview` that is not a boolean a 400 in Fastify's validation shape; a body over 8192 bytes a 413; a `text/plain` body a 415. It accepts the device token or the browser session cookie, like the task routes.
- Filters (M10, capability `filters`): `GET /filters?date=<YYYY-MM-DD>` lists the filters in creation order with `count`, the open matches on that date. `POST /filters` takes exactly `{ name, conditions }` and answers 201; `PATCH /filters/:id` takes `name` and `conditions`, at least one, and `conditions` replaces the whole object. The conditions follow `POST /search`, and at least one is set (400 `empty_conditions`). 409 `name_taken` for a name that exists ignoring case, 409 `too_many_filters` for the 201st, 409 `conflict` for a change of conditions that this server cannot read. `GET /filters/:id/tasks?date=<YYYY-MM-DD>` answers `{ filter, open, completed }` with the limits of `POST /search`. A filter in a reply carries `id`, `name`, `conditions` as stored, `createdAt`, and `project` (`{ state: "live" | "archived", id, name, color }`, `{ state: "deleted", id }` or null) and `label` (`{ state: "live", id, name, color }`, `{ state: "deleted", id }` or null). A missing filter is a 404.
- `POST /parse` with `{ text, date }` (no other keys; `date` is the client's local today) returns the structured result of a quick-add string, so every client parses the same way: `text`, `title`, `dueDate`, `dueTime`, `recurrence` (`rule`, `text`), `priority`, `project`, `labels`, and `tokens` (`kind`, `start`, `end` as UTF-16 offsets into `text`). `text` is 1 to 1000 code points without control characters or lone surrogates and `date` a real calendar date; a body over 8192 bytes is a 413, a non-JSON body a 415, and every other refusal a 400 in Fastify's validation shape. It writes nothing.
- `POST /tokens` creates a device or bot token

Request and response schemas live in `packages/api-contract` (the `@waw/api-contract` package) and are imported on both sides.

## 7. MCP tools (Proposed names)

`list_tasks`, `get_task`, `create_task`, `update_task`, `complete_task`, `list_projects`, `list_labels`, `list_filters`, `run_filter`.

`create_task` accepts either structured fields or a quick-add string. Tasks created through MCP record the bot's name in `created_by`.

## 8. Build order (Proposed)

Work in vertical slices. Each slice includes the API, the screen and a test.

1. Design tokens and base components (see [DESIGN](DESIGN.md)).
2. Server skeleton: `/health`, auth, migrations, Docker image and compose file.
3. Connect flow: URL and token, connection check, QR pairing.
4. Today list, read only, then complete a task.
5. Quick add with parsing and highlighting.
6. Task detail: fields, subtasks, date, repeat, reminders, priority, labels.
7. Projects, sections, Inbox, Browse and the desktop sidebar.
8. Upcoming.
9. Search and filters.
10. Offline queue and sync, then the offline and old-server states.
11. MCP endpoint and bot token.
12. Electron shell: tray, launch at login, global shortcut.

## 9. Open questions

- Reminders: local notifications only in v1, or a push relay from the start? (To settle in M14.)

The tech stack is settled in [the stack decision](decisions/0001-project-stack.md).
