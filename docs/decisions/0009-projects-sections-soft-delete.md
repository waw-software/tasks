---
status: accepted
date: 2026-12-05
decision-makers: oleksandrv (owner)
scope: data
summary: "In the context of projects, sections and Inbox, facing the need to delete a project with its contents and to keep tasks consistent under concurrent writes, we decided on tables of their own, a soft-delete cascade in one transaction, Inbox as a null project and a fixed lock order, and rejected an Inbox project row, moving a deleted project's tasks to Inbox and hard delete, to achieve one consistent model for every client, accepting that a delete cannot be undone."
supersedes: []
---

# Projects and sections are tables of their own, deleted softly with their tasks, and Inbox is a null project

## Context and Problem Statement

M8 adds projects, sections, Inbox and label edits ([REQ-002](../requirements.md), [REQ-004](../requirements.md) and the
owner's answers of 2026-12-05). The choice fixes the persistent format and the delete semantics, and is costly to
reverse. It also extends [ADR 0006](0006-web-session-on-task-routes.md): more routes read and write
task data. The columns are in [the SPEC](../SPEC.md), section 4; the rules are in section 5.7.

## Considered Options

* Tables `projects` and `sections`; Inbox is a task with a null project; deleting a project soft-deletes its sub-projects, sections and tasks in one transaction
* Inbox as a project row
* Move a deleted project's tasks to Inbox
* Delete projects and their tasks for good

## Decision Outcome

Chosen option: "Tables `projects` and `sections`, Inbox as a null project, a soft-delete cascade in one
transaction", because the owner chose that a deleted project takes its tasks with it, and one
transaction leaves no task in a deleted project.

- `projects` and `sections` are tables; `tasks` gains `project_id` and `section_id`. A composite foreign
  key keeps a section inside its project, and partial unique indexes make names unique among live rows.
  Existing tasks keep a null project, so they become Inbox tasks.
- Deleting a project sets `deleted_at` on it, its sub-projects, their sections and their tasks with
  subtasks. There is no undo.
- Locks are taken in one order: the advisory lock `PROJECTS_LOCK_KEY` (structural project writes), then
  project rows in ascending id order (`for update` by project and section writes, `for share` by task
  writes that touch a project), then the task locks of ADR 0008 and the labels lock. A task write reads
  its project without a lock, takes the project locks, locks the task and re-checks the project; a
  second concurrent project change answers 409 `{"error":"conflict"}`.
- A label is deleted for good, and `task_labels` cascades; its tasks stay.
- The session cookie of ADR 0006 is accepted on the project, section, Inbox and label routes, with the
  same own-Origin rule on writes.

Rejected: an Inbox project row, because it would need a rule to forbid renaming, deleting and sections
on it and a row to seed; moving the tasks to Inbox, because the owner chose to delete them with the
project; hard delete, because every synced row keeps a soft-delete marker ([SPEC](../SPEC.md), section 4).

### Consequences

* Good, because a project delete, a move and a next occurrence cannot leave a live task in a deleted project, and the locks cannot deadlock.
* Good, because existing tasks need no data migration.
* Bad, because a delete of a project with many tasks updates all its rows in one transaction.
* Bad, because a deleted project, section or task cannot be restored by the user.

### Confirmation

`apps/core-server/test/project-store.test.ts`, `apps/core-server/test/section-store.test.ts` and
`apps/core-server/test/labels-store.test.ts` check the stores, the cascade and the conflict;
`apps/core-server/test/projects-routes.test.ts`, `apps/core-server/test/sections-routes.test.ts` and
`apps/core-server/test/labels-routes.test.ts` check the routes and the cookie.
`packages/e2e/tests/projects-api.spec.ts` checks them against a real database, and
`packages/e2e/tests/migrations.spec.ts` checks the migration.
