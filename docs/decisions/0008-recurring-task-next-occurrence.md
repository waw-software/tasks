---
status: accepted
date: 2026-12-03
decision-makers: oleksandrv (owner)
scope: data
summary: "In the context of recurring tasks, facing the need to show the next occurrence at once and to undo a completion, we decided to complete the row and insert the next occurrence as a new row in the same transaction, and rejected moving the row's date forward and a worker job, to achieve one transaction per completion that keeps the history, accepting one row per occurrence and that deleting the next occurrence stops the series."
supersedes: []
---

# Completing a recurring task completes the row and inserts the next occurrence in the same transaction

## Context and Problem Statement

When a recurring task is completed ([REQ-003](../requirements.md)), the next occurrence must appear.
The owner answered on 2026-12-03 that the completed row stays completed, the next occurrence is a
new row, and it is created inline when the task is completed. The choice fixes a persistent format
(one row per occurrence, how rows are linked) and is costly to reverse. It amends the
[architecture](../SPEC.md) statement that the Worker handles recurrence; the Worker keeps reminders.

## Considered Options

* Complete the row and insert the next occurrence as a new row in the same transaction
* Move the row's due date forward and leave it open
* Create the next occurrence in a worker job

## Decision Outcome

Chosen option: "Complete the row and insert the next occurrence as a new row in the same
transaction", because the complete reply can carry the next occurrence and one transaction can undo
both. The completed row links to the new one through `next_occurrence_id`, and the new row copies the
series' `recurrence_anchor`. Deletes are soft. The rules of the next date, the copied fields and
undo are in [the SPEC](../SPEC.md), section 5.1.

Rejected: moving the row's date forward, because it loses the completed occurrence and the
"N completed today" count; a worker job, because the complete reply could not carry the next
occurrence and an undo could race the job.

### Consequences

* Good, because a completion and its next occurrence commit or fail together, and a repeated completion creates one next row.
* Good, because the anchor keeps month ends and 29 February from drifting.
* Good, because every occurrence keeps its own completion time and history.
* Bad, because a series is one row per occurrence, so a task repeated daily for years has many rows.
* Bad, because deleting the next occurrence stops the series: completing the completed task again creates nothing, and only unchecking it and checking it again creates a new one.

### Confirmation

`apps/core-server/test/next-occurrence.test.ts` checks the next date, `apps/core-server/test/completion.test.ts`
checks the copies, the undo and the lock order, and `packages/e2e/tests/tasks-api.spec.ts` checks chains,
a double complete and a race against a real database. `packages/e2e/tests/task-detail-api.spec.ts`
checks a monthly task with subtasks and labels end to end.
