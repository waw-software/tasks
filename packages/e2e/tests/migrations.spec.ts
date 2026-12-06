import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { connect } from "node:net";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import {
	freePort,
	type ServerProcess,
	spawnServer,
	withDatabase,
	withRole,
} from "./support/server.ts";
import { setupCodeFrom } from "./support/setup.ts";

const MIGRATION_LOCK_KEY = 72_026_113; // apps/core-server/src/db/database.ts

const migrationsDir = new URL(
	"../../../apps/core-server/migrations/",
	import.meta.url,
);

// Longer than the helpers' own deadlines, so their errors (with the server output) surface.
test.describe.configure({ timeout: 90_000 });

async function withClient<T>(
	url: string,
	run: (client: Client) => Promise<T>,
): Promise<T> {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		return await run(client);
	} finally {
		await client.end();
	}
}

async function tableExists(client: Client, table: string): Promise<boolean> {
	const { rows } = await client.query<{ present: boolean }>(
		"SELECT to_regclass($1) IS NOT NULL AS present",
		[table],
	);
	return rows[0]?.present === true;
}

async function journalCount(client: Client): Promise<number> {
	const { rows } = await client.query<{ count: number }>(
		"SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations",
	);
	return rows[0]?.count ?? 0;
}

/** Applies the committed migrations up to and including `lastTag`, recorded as drizzle's migrator records them. */
async function migrateTo(client: Client, lastTag: string): Promise<void> {
	const journal = JSON.parse(
		await readFile(new URL("meta/_journal.json", migrationsDir), "utf8"),
	) as { entries: { tag: string; when: number }[] };
	const last = journal.entries.findIndex((entry) => entry.tag === lastTag);
	expect(last, `${lastTag} is in the journal`).toBeGreaterThanOrEqual(0);
	await client.query("CREATE SCHEMA drizzle");
	await client.query(
		"CREATE TABLE drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)",
	);
	for (const entry of journal.entries.slice(0, last + 1)) {
		const text = await readFile(
			new URL(`${entry.tag}.sql`, migrationsDir),
			"utf8",
		);
		for (const statement of text.split("--> statement-breakpoint")) {
			await client.query(statement);
		}
		await client.query(
			"INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
			[createHash("sha256").update(text).digest("hex"), entry.when],
		);
	}
}

async function expectHealthy(baseUrl: string): Promise<void> {
	const response = await fetch(`${baseUrl}/health`);
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({
		apiVersion: 1,
		capabilities: [
			"connect",
			"today",
			"quick-add",
			"task-detail",
			"projects",
			"upcoming",
			"filters",
		],
	});
}

/** "connected", or the error code of the failed TCP connect. */
async function tcpConnect(port: number): Promise<string | undefined> {
	const socket = connect({ host: "127.0.0.1", port });
	try {
		await once(socket, "connect");
		return "connected";
	} catch (error) {
		return (error as NodeJS.ErrnoException).code;
	} finally {
		socket.destroy();
	}
}

async function expectFailedStart(server: ServerProcess): Promise<void> {
	const code = await server.exited();
	// null means a signal killed the child: that is not the server failing its start.
	expect(typeof code === "number" && code !== 0, server.output()).toBe(true);
	expect(server.output()).not.toContain("Server listening");
}

test("REQ-011 AC-38 migrates a fresh database before /health and applies nothing twice on restart", async () => {
	await withDatabase(async (url) => {
		await withClient(url, async (client) => {
			let applied = 0;
			const first = spawnServer(url);
			try {
				await expectHealthy(await first.listening());
				expect(await tableExists(client, "public.device_tokens")).toBe(true);
				applied = await journalCount(client);
				expect(applied).toBeGreaterThanOrEqual(1);
				await client.query(
					"INSERT INTO public.device_tokens (id, token_hash) VALUES (gen_random_uuid(), 'sentinel')",
				);
			} finally {
				await first.stop();
			}

			const second = spawnServer(url);
			try {
				await expectHealthy(await second.listening());
				expect(await journalCount(client)).toBe(applied);
				const { rows } = await client.query(
					"SELECT token_hash FROM public.device_tokens",
				);
				expect(rows).toEqual([{ token_hash: "sentinel" }]);
			} finally {
				await second.stop();
			}
		});
	});
});

test("REQ-011 AC-38 0003_tasks applies on a database at 0002 and keeps its rows", async () => {
	await withDatabase(async (url) => {
		await withClient(url, async (client) => {
			await migrateTo(client, "0002_setup_claim");
			expect(await tableExists(client, "public.tasks")).toBe(false);
			expect(await journalCount(client)).toBe(3);
			await client.query(
				"INSERT INTO public.device_tokens (id, token_hash) VALUES (gen_random_uuid(), 'sentinel')",
			);
			await client.query(
				"INSERT INTO public.pairing_tokens (token_hash, expires_at) VALUES ('pairing-sentinel', now() + interval '1 hour')",
			);
			await client.query("INSERT INTO public.setup_claim (id) VALUES (1)");

			const server = spawnServer(url);
			try {
				await expectHealthy(await server.listening());
			} finally {
				await server.stop();
			}

			expect(await journalCount(client)).toBe(8);
			expect(await tableExists(client, "public.tasks")).toBe(true);
			const deviceTokens = await client.query(
				"SELECT token_hash FROM public.device_tokens",
			);
			expect(deviceTokens.rows).toEqual([{ token_hash: "sentinel" }]);
			const pairingTokens = await client.query(
				"SELECT token_hash FROM public.pairing_tokens",
			);
			expect(pairingTokens.rows).toEqual([{ token_hash: "pairing-sentinel" }]);
			const claims = await client.query("SELECT id FROM public.setup_claim");
			expect(claims.rows).toEqual([{ id: 1 }]);

			const inserted = await client.query(
				"INSERT INTO public.tasks (id, title) VALUES (gen_random_uuid(), 'Plan') RETURNING priority",
			);
			expect(inserted.rows).toEqual([{ priority: 4 }]);
			for (const [title, priority] of [
				["''", 4],
				["repeat('a', 501)", 4],
				["'Plan'", 0],
				["'Plan'", 5],
			] as const) {
				await expect(
					client.query(
						`INSERT INTO public.tasks (id, title, priority) VALUES (gen_random_uuid(), ${title}, ${priority})`,
					),
					`title ${title}, priority ${priority}`,
				).rejects.toMatchObject({ code: "23514" });
			}

			const indexes = await client.query<{
				indexname: string;
				indexdef: string;
			}>(
				"SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'tasks' AND indexname <> 'tasks_pkey' ORDER BY indexname",
			);
			expect(indexes.rows.map((index) => index.indexname)).toEqual([
				"tasks_completed_at",
				"tasks_open_due",
				"tasks_parent",
				"tasks_project",
			]);
			const [completedAt, openDue] = indexes.rows;
			expect(completedAt?.indexdef).toContain("(completed_at)");
			expect(completedAt?.indexdef).not.toContain("WHERE");
			expect(openDue?.indexdef).toContain("(due_date)");
			for (const predicate of [
				"(completed_at IS NULL)",
				"(deleted_at IS NULL)",
				"(parent_id IS NULL)",
			]) {
				expect(openDue?.indexdef).toContain(predicate);
			}
		});
	});
});

test("REQ-011 AC-38 0004 applies at 0003 and keeps rows", async () => {
	await withDatabase(async (url) => {
		await withClient(url, async (client) => {
			await migrateTo(client, "0003_tasks");
			expect(await journalCount(client)).toBe(4);
			await client.query(
				"INSERT INTO public.tasks (id, title, due_date, priority) VALUES (gen_random_uuid(), 'Kept', '2026-12-01', 2)",
			);

			const server = spawnServer(url);
			try {
				await expectHealthy(await server.listening());
			} finally {
				await server.stop();
			}

			expect(await journalCount(client)).toBe(8);
			const kept = await client.query(
				"SELECT title, priority, due_date::text AS due_date, due_time, recurrence FROM public.tasks",
			);
			expect(kept.rows).toEqual([
				{
					title: "Kept",
					priority: 2,
					due_date: "2026-12-01",
					due_time: null,
					recurrence: null,
				},
			]);

			const timed = await client.query(
				"INSERT INTO public.tasks (id, title, due_date, due_time) VALUES (gen_random_uuid(), 'Timed', '2026-12-01', '09:00') RETURNING due_time::text AS due_time",
			);
			expect(timed.rows).toEqual([{ due_time: "09:00:00" }]);
			await expect(
				client.query(
					"INSERT INTO public.tasks (id, title, due_time) VALUES (gen_random_uuid(), 'Plan', '09:00')",
				),
				"due_time without due_date",
			).rejects.toMatchObject({ code: "23514" });
			await expect(
				client.query(
					"INSERT INTO public.tasks (id, title, recurrence) VALUES (gen_random_uuid(), 'Plan', repeat('a', 201))",
				),
				"a recurrence of 201 characters",
			).rejects.toMatchObject({ code: "23514" });
			const longest = await client.query(
				"INSERT INTO public.tasks (id, title, recurrence) VALUES (gen_random_uuid(), 'Plan', repeat('a', 200)) RETURNING char_length(recurrence) AS n",
			);
			expect(longest.rows).toEqual([{ n: 200 }]);
			const untimed = await client.query(
				"INSERT INTO public.tasks (id, title) VALUES (gen_random_uuid(), 'Plan') RETURNING due_time, recurrence",
			);
			expect(untimed.rows).toEqual([{ due_time: null, recurrence: null }]);

			const constraints = await client.query<{ conname: string }>(
				"SELECT conname FROM pg_constraint WHERE conrelid = 'public.tasks'::regclass",
			);
			expect(constraints.rows.map((constraint) => constraint.conname)).toEqual(
				expect.arrayContaining([
					"tasks_due_time_needs_date",
					"tasks_recurrence_length",
				]),
			);
		});
	});
});

test("REQ-011 AC-38 0005_task_detail applies on a database at 0004 and keeps its rows", async () => {
	await withDatabase(async (url) => {
		await withClient(url, async (client) => {
			await migrateTo(client, "0004_task_time");
			expect(await journalCount(client)).toBe(5);
			const plainId = "00000000-0000-4000-8000-000000000001";
			const repeatId = "00000000-0000-4000-8000-000000000002";
			await client.query(
				"INSERT INTO public.tasks (id, title, due_date) VALUES ($1, 'Plain', '2026-12-01')",
				[plainId],
			);
			await client.query(
				"INSERT INTO public.tasks (id, title, due_date, recurrence, priority) VALUES ($1, 'Repeat', '2026-12-01', 'FREQ=DAILY', 2)",
				[repeatId],
			);

			const server = spawnServer(url, undefined, { PUBLIC_URL: undefined });
			try {
				const origin = await server.listening();
				const claim = await fetch(`${origin}/setup/claim`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ code: setupCodeFrom(server.output()) }),
				});
				expect(claim.status).toBe(201);
				const { accessToken } = (await claim.json()) as {
					accessToken: string;
				};
				const response = await fetch(`${origin}/today?date=2026-12-01&tz=UTC`, {
					headers: { authorization: `Bearer ${accessToken}` },
				});
				expect(response.status).toBe(200);
				const today = (await response.json()) as {
					today: { tasks: Record<string, unknown>[] };
				};

				expect(await journalCount(client)).toBe(8);
				const rows = await client.query(
					"SELECT title, description, parent_id, position, deleted_at, next_occurrence_id, recurrence, recurrence_anchor FROM public.tasks ORDER BY title",
				);
				expect(rows.rows).toEqual([
					{
						title: "Plain",
						description: null,
						parent_id: null,
						position: 0,
						deleted_at: null,
						next_occurrence_id: null,
						recurrence: null,
						recurrence_anchor: null,
					},
					{
						title: "Repeat",
						description: null,
						parent_id: null,
						position: 0,
						deleted_at: null,
						next_occurrence_id: null,
						recurrence: "FREQ=DAILY",
						recurrence_anchor: null,
					},
				]);
				expect(await tableExists(client, "public.labels")).toBe(true);
				expect(await tableExists(client, "public.task_labels")).toBe(true);

				const listed = [...today.today.tasks].sort((a, b) =>
					String(a.title).localeCompare(String(b.title)),
				);
				expect(listed.map((task) => task.title)).toEqual(["Plain", "Repeat"]);
				for (const task of listed) {
					expect(task).toMatchObject({
						labels: [],
						subtasks: { done: 0, total: 0 },
						parentId: null,
					});
					expect(task).not.toHaveProperty("description");
				}
			} finally {
				await server.stop();
			}

			// The database constraints of 0005, each by its SQLSTATE.
			await client.query(
				"INSERT INTO public.labels (id, name, color) VALUES (gen_random_uuid(), 'Money', 'green')",
			);
			await expect(
				client.query(
					"INSERT INTO public.labels (id, name, color) VALUES (gen_random_uuid(), 'money', 'blue')",
				),
				"a label whose name differs only in case",
			).rejects.toMatchObject({ code: "23505" });
			await expect(
				client.query(
					"UPDATE public.tasks SET recurrence_anchor = '2026-12-01' WHERE id = $1",
					[plainId],
				),
				"recurrence_anchor without recurrence",
			).rejects.toMatchObject({ code: "23514" });
			await expect(
				client.query("UPDATE public.tasks SET parent_id = id WHERE id = $1", [
					plainId,
				]),
				"a task that is its own parent",
			).rejects.toMatchObject({ code: "23514" });
		});
	});
});

test("REQ-011 AC-38 0006_projects keeps the tasks of 0005 and gives them null project and section", async () => {
	await withDatabase(async (url) => {
		await withClient(url, async (client) => {
			await migrateTo(client, "0005_task_detail");
			expect(await journalCount(client)).toBe(6);
			const parentId = "00000000-0000-4000-8000-000000000011";
			const childId = "00000000-0000-4000-8000-000000000012";
			const taggedId = "00000000-0000-4000-8000-000000000013";
			const labelId = "00000000-0000-4000-8000-000000000021";
			await client.query(
				"INSERT INTO public.tasks (id, title, due_date) VALUES ($1, 'Parent', '2026-12-01')",
				[parentId],
			);
			await client.query(
				"INSERT INTO public.tasks (id, title, parent_id) VALUES ($1, 'Child', $2)",
				[childId, parentId],
			);
			await client.query(
				"INSERT INTO public.tasks (id, title, due_date) VALUES ($1, 'Tagged', '2026-12-01')",
				[taggedId],
			);
			await client.query(
				"INSERT INTO public.labels (id, name, color) VALUES ($1, 'Money', 'green')",
				[labelId],
			);
			await client.query(
				"INSERT INTO public.task_labels (task_id, label_id) VALUES ($1, $2)",
				[taggedId, labelId],
			);

			const server = spawnServer(url, undefined, { PUBLIC_URL: undefined });
			try {
				const origin = await server.listening();
				const claim = await fetch(`${origin}/setup/claim`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ code: setupCodeFrom(server.output()) }),
				});
				expect(claim.status).toBe(201);
				const { accessToken } = (await claim.json()) as {
					accessToken: string;
				};
				const response = await fetch(`${origin}/today?date=2026-12-01&tz=UTC`, {
					headers: { authorization: `Bearer ${accessToken}` },
				});
				expect(response.status).toBe(200);
				const today = (await response.json()) as {
					today: { tasks: Record<string, unknown>[] };
				};

				expect(await journalCount(client)).toBe(8);
				expect(await tableExists(client, "public.projects")).toBe(true);
				expect(await tableExists(client, "public.sections")).toBe(true);
				const rows = await client.query(
					"SELECT title, parent_id, project_id, section_id, deleted_at FROM public.tasks ORDER BY title",
				);
				expect(rows.rows).toEqual([
					{
						title: "Child",
						parent_id: parentId,
						project_id: null,
						section_id: null,
						deleted_at: null,
					},
					{
						title: "Parent",
						parent_id: null,
						project_id: null,
						section_id: null,
						deleted_at: null,
					},
					{
						title: "Tagged",
						parent_id: null,
						project_id: null,
						section_id: null,
						deleted_at: null,
					},
				]);
				const links = await client.query(
					"SELECT task_id, label_id FROM public.task_labels",
				);
				expect(links.rows).toEqual([{ task_id: taggedId, label_id: labelId }]);

				const listed = [...today.today.tasks].sort((a, b) =>
					String(a.title).localeCompare(String(b.title)),
				);
				expect(listed.map((task) => task.title)).toEqual(["Parent", "Tagged"]);
				expect(listed[0]).toMatchObject({
					project: null,
					sectionId: null,
					labels: [],
					subtasks: { done: 0, total: 1 },
				});
				expect(listed[1]).toMatchObject({
					project: null,
					sectionId: null,
					labels: [{ id: labelId, name: "Money", color: "green" }],
				});
			} finally {
				await server.stop();
			}

			// The database constraints of 0006, each by its SQLSTATE.
			const homeId = "00000000-0000-4000-8000-000000000031";
			const workId = "00000000-0000-4000-8000-000000000032";
			const otherProjectId = "00000000-0000-4000-8000-000000000033";
			const sectionId = "00000000-0000-4000-8000-000000000041";
			await client.query(
				"INSERT INTO public.projects (id, name, color) VALUES ($1, 'Home', 'red')",
				[homeId],
			);
			await expect(
				client.query(
					"INSERT INTO public.projects (id, name, color) VALUES (gen_random_uuid(), 'home', 'blue')",
				),
				"a live project whose name differs only in case",
			).rejects.toMatchObject({ code: "23505" });
			await expect(
				client.query(
					"INSERT INTO public.projects (id, name, color) VALUES (gen_random_uuid(), 'Pink', 'pink')",
				),
				"a colour outside the palette",
			).rejects.toMatchObject({ code: "23514" });
			await expect(
				client.query(
					"INSERT INTO public.projects (id, name, color) VALUES (gen_random_uuid(), '', 'red')",
				),
				"a blank project name",
			).rejects.toMatchObject({ code: "23514" });
			await expect(
				client.query(
					"UPDATE public.projects SET parent_id = id WHERE id = $1",
					[homeId],
				),
				"a project that is its own parent",
			).rejects.toMatchObject({ code: "23514" });
			await client.query(
				"UPDATE public.projects SET deleted_at = now() WHERE id = $1",
				[homeId],
			);
			await client.query(
				"INSERT INTO public.projects (id, name, color) VALUES (gen_random_uuid(), 'HOME', 'red')",
			);

			await client.query(
				"INSERT INTO public.projects (id, name, color) VALUES ($1, 'Work', 'blue')",
				[workId],
			);
			await client.query(
				"INSERT INTO public.projects (id, name, color) VALUES ($1, 'Other', 'green')",
				[otherProjectId],
			);
			await client.query(
				"INSERT INTO public.sections (id, project_id, name) VALUES ($1, $2, 'Errands')",
				[sectionId, workId],
			);
			await expect(
				client.query("UPDATE public.tasks SET section_id = $1 WHERE id = $2", [
					sectionId,
					taggedId,
				]),
				"a task section without a project",
			).rejects.toMatchObject({ code: "23514" });
			await expect(
				client.query(
					"UPDATE public.tasks SET project_id = $1, section_id = $2 WHERE id = $3",
					[otherProjectId, sectionId, taggedId],
				),
				"a task section of another project",
			).rejects.toMatchObject({ code: "23503" });
			await client.query(
				"UPDATE public.tasks SET project_id = $1, section_id = $2 WHERE id = $3",
				[workId, sectionId, taggedId],
			);
		});
	});
});

test("REQ-011 AC-38 0007_filters keeps the data of 0006 and adds filters with its constraints", async () => {
	await withDatabase(async (url) => {
		await withClient(url, async (client) => {
			await migrateTo(client, "0006_projects");
			expect(await journalCount(client)).toBe(7);
			const projectId = "00000000-0000-4000-8000-000000000051";
			const taskId = "00000000-0000-4000-8000-000000000052";
			const labelId = "00000000-0000-4000-8000-000000000053";
			await client.query(
				"INSERT INTO public.projects (id, name, color) VALUES ($1, 'Home', 'red')",
				[projectId],
			);
			await client.query(
				"INSERT INTO public.tasks (id, title, project_id) VALUES ($1, 'Seeded', $2)",
				[taskId, projectId],
			);
			await client.query(
				"INSERT INTO public.labels (id, name, color) VALUES ($1, 'Money', 'green')",
				[labelId],
			);

			const server = spawnServer(url, undefined, { PUBLIC_URL: undefined });
			try {
				const origin = await server.listening();
				const claim = await fetch(`${origin}/setup/claim`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ code: setupCodeFrom(server.output()) }),
				});
				expect(claim.status).toBe(201);
				const { accessToken } = (await claim.json()) as {
					accessToken: string;
				};
				const response = await fetch(`${origin}/filters?date=2026-12-01`, {
					headers: { authorization: `Bearer ${accessToken}` },
				});
				expect(response.status).toBe(200);
				expect(await response.json()).toEqual({ filters: [] });
			} finally {
				await server.stop();
			}

			expect(await journalCount(client)).toBe(8);
			expect(await tableExists(client, "public.filters")).toBe(true);
			const projects = await client.query(
				"SELECT id, name, color, deleted_at FROM public.projects",
			);
			expect(projects.rows).toEqual([
				{ id: projectId, name: "Home", color: "red", deleted_at: null },
			]);
			const tasks = await client.query(
				"SELECT id, title, project_id FROM public.tasks",
			);
			expect(tasks.rows).toEqual([
				{ id: taskId, title: "Seeded", project_id: projectId },
			]);
			const labels = await client.query(
				"SELECT id, name, color FROM public.labels",
			);
			expect(labels.rows).toEqual([
				{ id: labelId, name: "Money", color: "green" },
			]);

			// The database constraints of 0007, each by its SQLSTATE.
			await expect(
				client.query(
					"INSERT INTO public.filters (id, name, conditions) VALUES (gen_random_uuid(), '', '{}'::jsonb)",
				),
				"a blank filter name",
			).rejects.toMatchObject({ code: "23514" });
			await expect(
				client.query(
					"INSERT INTO public.filters (id, name, conditions) VALUES (gen_random_uuid(), $1, '{}'::jsonb)",
					["x".repeat(121)],
				),
				"a filter name of 121 characters",
			).rejects.toMatchObject({ code: "23514" });
			await expect(
				client.query(
					"INSERT INTO public.filters (id, name, conditions) VALUES (gen_random_uuid(), 'Array', '[]'::jsonb)",
				),
				"conditions that are not an object",
			).rejects.toMatchObject({ code: "23514" });
			await client.query(
				"INSERT INTO public.filters (id, name, conditions) VALUES (gen_random_uuid(), 'Work', '{}'::jsonb)",
			);
			await expect(
				client.query(
					"INSERT INTO public.filters (id, name, conditions) VALUES (gen_random_uuid(), 'WORK', '{}'::jsonb)",
				),
				"a filter name that differs only in case",
			).rejects.toMatchObject({ code: "23505" });
		});
	});
});

test("REQ-011 AC-38 accepts no connection while another session holds the migration lock", async () => {
	await withDatabase(async (url) => {
		await withClient(url, async (client) => {
			await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
			const port = await freePort();
			const server = spawnServer(url, port);
			try {
				await expect
					.poll(
						async () => {
							const { rows } = await client.query<{ count: number }>(
								`SELECT count(*)::int AS count FROM pg_locks
								WHERE locktype = 'advisory' AND NOT granted
								AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
							);
							return rows[0]?.count;
						},
						{
							message: "the server waits for the migration lock",
							timeout: 15_000,
						},
					)
					.toBe(1);
				expect(await tcpConnect(port)).toBe("ECONNREFUSED");
				expect(await tableExists(client, "public.device_tokens")).toBe(false);

				await client.query("SELECT pg_advisory_unlock($1)", [
					MIGRATION_LOCK_KEY,
				]);

				await expectHealthy(await server.listening());
				expect(await tableExists(client, "public.device_tokens")).toBe(true);
				expect(await tableExists(client, "drizzle.__drizzle_migrations")).toBe(
					true,
				);
			} finally {
				await server.stop();
			}
		});
	});
});

test("REQ-011 AC-38 exits non-zero without listening when the database is unreachable", async () => {
	const url = `postgres://waw:e2e-unreachable-pw@127.0.0.1:${await freePort()}/waw`;
	const server = spawnServer(url);
	try {
		await expectFailedStart(server);
		expect(server.output()).not.toContain("e2e-unreachable-pw");
	} finally {
		await server.stop();
	}
});

test("REQ-011 AC-38 exits non-zero without listening when a migration fails", async () => {
	// The role outlives the database it owns, and its password matches nothing else in the output.
	await withRole(async (role) => {
		await withDatabase(async (adminUrl) => {
			const url = new URL(adminUrl);
			await withClient(adminUrl, (client) =>
				client.query(
					`ALTER DATABASE ${url.pathname.slice(1)} OWNER TO ${role.name}`,
				),
			);
			url.username = role.name;
			url.password = role.password;
			// The real migration creates this table, so it fails on the one already there.
			await withClient(url.href, (client) =>
				client.query("CREATE TABLE public.device_tokens (x int)"),
			);
			const server = spawnServer(url.href);
			try {
				await expectFailedStart(server);
				expect(server.output()).not.toContain(role.password);
				expect(server.output()).not.toContain(url.href);
			} finally {
				await server.stop();
			}
		});
	});
});
