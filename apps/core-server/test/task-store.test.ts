import { TaskIdParamsSchema } from "@waw/api-contract";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type { AppDb } from "../src/auth/device-store.js";
import { tasks } from "../src/db/schema.js";
import { createTask, setTaskCompleted } from "../src/tasks/task-store.js";

const taskId = "3f1c2a9e-5b7d-4c1a-9e2f-8a6b4d0c7e15";

const row = {
	id: taskId,
	title: "Buy milk",
	priority: 2,
	dueDate: "2026-11-30",
	completedAt: null,
	createdAt: new Date("2026-11-29T10:00:00.000Z"),
	updatedAt: new Date("2026-11-29T10:00:00.000Z"),
};

/** A database that records what is written and which rows are targeted; every query returns `result`. */
function fakeDb(result: () => Promise<unknown[]>) {
	const inserted: unknown[] = [];
	const updates: Record<string, unknown>[] = [];
	const conditions: unknown[] = [];
	const db = {
		insert: () => ({
			values: (values: unknown) => {
				inserted.push(values);
				return { returning: result };
			},
		}),
		update: () => ({
			set: (values: Record<string, unknown>) => {
				updates.push(values);
				return {
					where: (condition: unknown) => {
						conditions.push(condition);
						return { returning: result };
					},
				};
			},
		}),
	} as unknown as AppDb;
	return { db, inserted, updates, conditions };
}

function render(fragment: unknown) {
	return new PgDialect().sqlToQuery(fragment as SQL);
}

describe("task store", () => {
	it("REQ-004 createTask stores title, due date and priority 4 by default", async () => {
		const { db, inserted } = fakeDb(async () => [row]);

		const task = await createTask(db, {
			title: "Buy milk",
			dueDate: "2026-11-30",
			dueTime: null,
			recurrence: null,
			priority: 2,
		});

		expect(inserted).toStrictEqual([
			{
				id: expect.stringMatching(
					/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
				),
				title: "Buy milk",
				dueDate: "2026-11-30",
				dueTime: null,
				recurrence: null,
				priority: 2,
			},
		]);
		expect(task).toStrictEqual({
			id: taskId,
			title: "Buy milk",
			priority: 2,
			dueDate: "2026-11-30",
			dueTime: null,
			recurrence: null,
			completedAt: null,
			createdAt: "2026-11-29T10:00:00.000Z",
			description: null,
			parentId: null,
			labels: [],
			subtasks: { done: 0, total: 0 },
		});
		expect(tasks.priority.default).toBe(4);
		expect(tasks.priority.notNull).toBe(true);
	});

	it("REQ-005 createTask stores dueTime and recurrence", async () => {
		const timed = fakeDb(async () => [
			{ ...row, dueTime: "09:00:00", recurrence: "FREQ=DAILY" },
		]);

		const task = await createTask(timed.db, {
			title: "Buy milk",
			dueDate: "2026-11-30",
			dueTime: "09:00",
			recurrence: "FREQ=DAILY",
			priority: 2,
		});

		expect(timed.inserted).toStrictEqual([
			{
				id: expect.stringMatching(
					/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
				),
				title: "Buy milk",
				dueDate: "2026-11-30",
				dueTime: "09:00",
				recurrence: "FREQ=DAILY",
				priority: 2,
			},
		]);
		expect(task).toStrictEqual({
			id: taskId,
			title: "Buy milk",
			priority: 2,
			dueDate: "2026-11-30",
			dueTime: "09:00",
			recurrence: "FREQ=DAILY",
			completedAt: null,
			createdAt: "2026-11-29T10:00:00.000Z",
			description: null,
			parentId: null,
			labels: [],
			subtasks: { done: 0, total: 0 },
		});

		const untimed = fakeDb(async () => [
			{ ...row, dueTime: null, recurrence: null },
		]);

		const plain = await createTask(untimed.db, {
			title: "Buy milk",
			dueDate: "2026-11-30",
			dueTime: null,
			recurrence: null,
			priority: 2,
		});

		expect(plain.dueTime).toBeNull();
		expect(plain.recurrence).toBeNull();
	});

	it("REQ-004 setTaskCompleted on an unknown id returns null", async () => {
		const { db, updates, conditions } = fakeDb(async () => []);

		expect(await setTaskCompleted(db, taskId, true)).toBeNull();
		expect(updates).toHaveLength(1);
		expect(conditions.map(render)).toEqual([
			{ sql: '"tasks"."id" = $1', params: [taskId], typings: ["uuid"] },
		]);
	});

	it("REQ-004 setTaskCompleted keeps the first completion and reopening clears it", async () => {
		const completing = fakeDb(async () => [
			{ ...row, completedAt: new Date("2026-11-29T11:00:00.000Z") },
		]);

		const completed = await setTaskCompleted(completing.db, taskId, true);

		expect(render(completing.updates[0]?.completedAt)).toEqual({
			sql: 'coalesce("tasks"."completed_at", now())',
			params: [],
		});
		expect(render(completing.updates[0]?.updatedAt)).toEqual({
			sql: "now()",
			params: [],
		});
		expect(completing.conditions.map(render)).toEqual([
			{ sql: '"tasks"."id" = $1', params: [taskId], typings: ["uuid"] },
		]);
		expect(completed?.completedAt).toBe("2026-11-29T11:00:00.000Z");

		const reopening = fakeDb(async () => [row]);

		const reopened = await setTaskCompleted(reopening.db, taskId, false);

		expect(reopening.updates[0]?.completedAt).toBeNull();
		expect(render(reopening.updates[0]?.updatedAt)).toEqual({
			sql: "now()",
			params: [],
		});
		expect(reopening.conditions.map(render)).toEqual([
			{ sql: '"tasks"."id" = $1', params: [taskId], typings: ["uuid"] },
		]);
		expect(reopened?.completedAt).toBeNull();
	});

	it("a failing query throws a message without parameters", async () => {
		const { db } = fakeDb(async () => {
			throw Object.assign(
				new Error('Failed query: insert into "tasks"\nparams: Secret plan'),
				{ cause: { code: "23514" } },
			);
		});

		await expect(
			createTask(db, {
				title: "Secret plan",
				dueDate: null,
				dueTime: null,
				recurrence: null,
				priority: 1,
			}),
		).rejects.toThrow(/^task query failed \(23514\)$/);
		await expect(setTaskCompleted(db, taskId, true)).rejects.toThrow(
			/^task query failed \(23514\)$/,
		);
	});

	it("TaskIdParamsSchema refuses a urn:uuid: id and accepts a plain uuid", async () => {
		const server = Fastify();
		server.get(
			"/tasks/:id",
			{ schema: { params: TaskIdParamsSchema } },
			async (_request, reply) => reply.code(204).send(),
		);
		const status = async (id: string) =>
			(await server.inject({ method: "GET", url: `/tasks/${id}` })).statusCode;

		try {
			expect(await status(`urn:uuid:${taskId}`)).toBe(400);
			expect(await status(taskId)).toBe(204);
			expect(await status("abc")).toBe(400);
		} finally {
			await server.close();
		}
	});
});
