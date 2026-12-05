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

Tables (the set is Decided; column names are Proposed):

| Table | Holds |
| --- | --- |
| `projects` | id, name, color, parent_id, position, pinned, archived_at |
| `sections` | id, project_id, name, position |
| `tasks` | id, title, description, project_id (null means Inbox), section_id, parent_id (subtask), priority (1 to 4), due_date, due_time, recurrence, position, completed_at, deleted_at, next_occurrence_id, recurrence_anchor, created_by |
| `labels` | id, name (unique ignoring case), color (green, blue, amber or violet) |
| `task_labels` | task_id, label_id |
| `reminders` | id, task_id, kind (at time, minutes before, days before, absolute), value |
| `filters` | id, name, conditions (JSON) |
| `changes` | sequence, entity, entity_id, operation, payload, created_at. The log clients sync from |

Every synced row also needs `updated_at` and a soft-delete marker. (Proposed) Tasks have had `deleted_at` since M7.

Task columns added in M7:

- `description`: plain text, or null.
- `parent_id`: the task a subtask belongs to; null for a top-level task.
- `position`: the order of a task's subtasks.
- `deleted_at`: when the task was deleted; a deleted task is hidden everywhere.
- `next_occurrence_id`: the next occurrence that completing this recurring task created.
- `recurrence_anchor`: the date the recurrence pattern is anchored on, so the 31st and 29 February do not drift.

`created_by` records who made the task: the user or a named bot. The Inbox design shows "Added by Accountant in WAW Bot". (Decided that this is shown; the column is Proposed.)

## 5. Behaviour details

The confirmed behaviour is in [requirements](requirements.md). What remains here is proposed, except where an item is marked Decided.

### 5.1 Tasks

Proposed:

- Store recurrence as an RRULE subset: daily, weekly on given weekdays, monthly on a day, yearly, every N.
- Completed tasks stay searchable and appear in a "Completed" group.

Decided (M7):

- Recurrence needs a due date.
- Completing a recurring task completes that row and creates a new row for the next occurrence, in the same transaction ([ADR 0008](decisions/0008-recurring-task-next-occurrence.md)). The new row copies the title, description, priority, time, recurrence and labels, and the subtasks unchecked.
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

## 6. API sketch (Proposed)

REST, JSON, token in the `Authorization` header. The task routes also accept the browser session cookie ([ADR 0006](decisions/0006-web-session-on-task-routes.md)).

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
- `GET|POST /projects`, `PATCH|DELETE /projects/:id`
- `GET|POST /sections`, `PATCH|DELETE /sections/:id`
- `GET|POST /labels`, `PATCH|DELETE /labels/:id`. `GET|POST /labels` come in M7: `GET` lists labels with their number of open tasks, sorted ignoring case; `POST` takes `{ name }` and answers 201 for a new label, 200 with the existing label (first spelling) for a name that exists ignoring case, 409 `too_many_labels` for the 501st. `PATCH|DELETE /labels/:id` stay in M8.
- `GET|POST /filters`, `PATCH|DELETE /filters/:id`, `GET /filters/:id/tasks`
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
- How are deleted projects handled: delete their tasks or move them to Inbox?

The tech stack is settled in [the stack decision](decisions/0001-project-stack.md).
