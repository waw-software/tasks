// A claimed WAW Tasks server on a disposable database, for the iOS simulator:
//   DATABASE_URL=<admin url> node packages/e2e/ios/sim-server.ts [--port 3100] [--env-path <p>]
// It runs the built server (build core-server, core-worker, web and api-contract first),
// writes the mobile env file and takes its commands from sim-server.control beside it.
// Its pid file holds the run record, which sim-cleanup.sh reads.
// Its output carries no credential and no error message.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { constants } from "node:fs";
import { type FileHandle, lstat, open, rename, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import {
	type RequestRecorder,
	startRequestRecorder,
} from "../src/request-recorder.ts";
import { type ServerProcess, spawnServer } from "../tests/support/server.ts";
import { setupCodeFrom } from "../tests/support/setup.ts";
import {
	type Command,
	completedAtBeforeDue,
	createRequestLog,
	devicesLine,
	type Failure,
	type FixtureName,
	failureLine,
	filtersFixture,
	filtersLine,
	fixtureTasks,
	isDisposableDatabaseUrl,
	isParseRequestLine,
	type LastTask,
	lastTaskLine,
	localDate,
	parseCommand,
	parseCountLine,
	projectsFixture,
	REQUESTS_OFF,
	RESET_SQL,
	requestLine,
	requestsDoneLine,
	type SeedTask,
	seededFiltersLine,
	seededLine,
	seededProjectsLine,
	seededUpcomingLine,
	storedLine,
	type TaskRecord,
	taskLine,
	tasksLine,
	upcomingFixture,
} from "./sim-seed.ts";

const beside = (name: string) => fileURLToPath(new URL(name, import.meta.url));

const PID_PATH = beside("sim-server.pid");
// The pid file is rewritten here and renamed over, so it is never half-written.
const PID_TMP_PATH = beside("sim-server.pid.tmp");
const CONTROL_PATH = beside("sim-server.control");
// A command file is renamed before it is read, so a new one cannot change it meanwhile.
const TAKING_PATH = beside("sim-server.control.taking");
const DEFAULT_ENV_PATH = beside("../../../apps/mobile/.env.development.local");
// The harness writes and deletes these, so none of them can be the env file.
const RESERVED_PATHS = [PID_PATH, PID_TMP_PATH, CONTROL_PATH, TAKING_PATH].map(
	(path) => resolve(path),
);
// The entries spawnServer runs; sim-cleanup.sh has the same list.
const SERVER_ENTRIES = [
	"apps/core-server/dist/index.js",
	"packages/e2e/tests/support/capability-server.mjs",
];
const MAX_CONTROL_BYTES = 4096;
const DEFAULT_PORT = 3100;
const POLL_MS = 200;
const REQUEST_TIMEOUT_MS = 30_000;

let stopping = false;

function println(line: string): void {
	process.stdout.write(`${line}\n`);
}

function fail(line: string): void {
	println(line);
	process.exitCode = 1;
}

function errorCode(error: unknown): unknown {
	return (error as { code?: unknown } | null)?.code;
}

/** Runs one cleanup step; a failing step must not stop the ones after it. */
async function cleanUp(
	failure: Failure,
	step: () => Promise<unknown>,
): Promise<void> {
	try {
		await step();
	} catch (error) {
		fail(failureLine(failure, error));
	}
}

interface Options {
	port: number;
	envPath: string;
}

function parseArguments(args: readonly string[]): Options | null {
	const options = { port: DEFAULT_PORT, envPath: DEFAULT_ENV_PATH };
	for (let i = 0; i < args.length; i += 2) {
		const name = args[i];
		const value = args[i + 1];
		if (value === undefined) return null;
		if (name === "--port" && /^\d{1,5}$/.test(value)) {
			options.port = Number(value);
			if (options.port < 1 || options.port > 65_535) return null;
		} else if (name === "--env-path" && value !== "") {
			options.envPath = resolve(value);
		} else {
			return null;
		}
	}
	return options;
}

/** What the pid file holds: enough for a cleanup to identify what this run left. */
interface RunRecord {
	pid: number;
	serverPid: number | null;
	database: string | null;
	admin: string | null;
	port: number;
}

// Set by main before it takes the pid file.
let record: RunRecord;

const recordText = () => `${JSON.stringify(record)}\n`;

/** The admin server as "127.0.0.1:<port>"; null unless the URL names Postgres on loopback. */
function adminOf(text: string | undefined): string | null {
	const url = URL.parse(text ?? "");
	if (
		url === null ||
		!["postgres:", "postgresql:"].includes(url.protocol) ||
		!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
	) {
		return null;
	}
	// The port pg connects to: without one in the URL it takes PGPORT.
	const port = url.port || process.env.PGPORT || "5432";
	return /^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65_535
		? `127.0.0.1:${port}`
		: null;
}

/** Replaces the pid file with the current record. */
async function saveRecord(): Promise<void> {
	try {
		await rm(PID_TMP_PATH, { force: true });
		const handle = await open(PID_TMP_PATH, "wx", 0o600);
		try {
			await handle.writeFile(recordText());
		} finally {
			await handle.close();
		}
		await rename(PID_TMP_PATH, PID_PATH);
	} catch (error) {
		await rm(PID_TMP_PATH, { force: true });
		throw error;
	}
}

/** The pid of this process's one child that runs a server entry; else null. */
function childServerPid(): number | null {
	const output = (command: string, args: string[]) =>
		execFileSync(command, args, {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
	try {
		// pgrep exits 1 when there is no child, which throws like any failure.
		const servers = output("pgrep", ["-P", String(process.pid)])
			.split("\n")
			.filter(Boolean)
			.filter((pid) => {
				const command = output("ps", ["-o", "command=", "-p", pid]).trimEnd();
				return SERVER_ENTRIES.some((entry) => command.endsWith(` ${entry}`));
			});
		return servers.length === 1 ? Number(servers[0]) : null;
	} catch {
		return null;
	}
}

/** Whether this run now owns the pid file, and with it the control files. */
async function takePidFile(): Promise<boolean> {
	try {
		const handle = await open(PID_PATH, "wx", 0o600);
		try {
			await handle.writeFile(recordText());
		} catch (error) {
			await rm(PID_PATH, { force: true });
			throw error;
		} finally {
			await handle.close();
		}
		return true;
	} catch (error) {
		fail(
			errorCode(error) === "EEXIST"
				? "error another harness owns packages/e2e/ios/sim-server.pid"
				: failureLine("the server did not start", error),
		);
		return false;
	}
}

async function removeControlFiles(): Promise<void> {
	await rm(CONTROL_PATH, { force: true });
	await rm(TAKING_PATH, { force: true });
}

async function isPortFree(port: number): Promise<boolean> {
	const probe = createServer();
	try {
		probe.listen(port, "127.0.0.1");
		await once(probe, "listening");
	} catch (error) {
		fail(
			errorCode(error) === "EADDRINUSE"
				? `error port ${port} is in use`
				: failureLine("the server did not start", error),
		);
		return false;
	}
	probe.close();
	await once(probe, "close");
	return true;
}

interface EnvFile {
	write(content: string): Promise<void>;
	/** Deletes the file this run created; later calls do nothing. */
	remove(): Promise<void>;
}

/** Creates the empty env file; null when it cannot, an existing file included. */
async function reserveEnvFile(path: string): Promise<EnvFile | null> {
	try {
		const handle = await open(path, "wx", 0o600);
		// The identity of the created file: another one may take its path later.
		const created = await handle.stat().catch(async (error: unknown) => {
			await handle.close();
			await rm(path, { force: true });
			throw error;
		});
		let present = true;
		return {
			async write(content) {
				await handle.writeFile(content);
				await handle.close();
			},
			async remove() {
				if (!present) return;
				await handle.close();
				const found = await lstat(path).catch((error: unknown) => {
					if (errorCode(error) === "ENOENT") return null;
					throw error;
				});
				if (
					found?.isFile() &&
					found.dev === created.dev &&
					found.ino === created.ino
				) {
					await rm(path, { force: true });
				} else {
					fail("error the env file was replaced; left in place");
				}
				present = false;
			},
		};
	} catch (error) {
		fail(
			errorCode(error) === "EEXIST"
				? "error the env file exists; remove it or pass --env-path"
				: failureLine("the env file could not be written", error),
		);
		return null;
	}
}

interface RunningServer {
	process: ServerProcess;
	/** Prints the requests the server has logged since the last call. */
	pump(): void;
}

type Capabilities = { capabilities: readonly string[] } | undefined;

// The POST /parse requests logged since the harness started; a restart does not reset it.
let parseRequests = 0;

async function startServer(
	databaseUrl: string,
	port: number,
	capabilities?: Capabilities,
): Promise<RunningServer> {
	// Without PUBLIC_URL the server derives its address from the request.
	const server = spawnServer(
		databaseUrl,
		port,
		{ PUBLIC_URL: undefined },
		capabilities,
	);
	try {
		await server.listening();
	} catch (error) {
		await cleanUp("the server did not stop", () => server.stop());
		throw error;
	}
	// A new process starts its reqIds again, so it gets its own log and offset.
	const log = createRequestLog();
	let offset = 0;
	return {
		process: server,
		pump() {
			const text = server.output().slice(offset);
			// The rest after the last newline waits for the next call.
			const complete = text.slice(0, text.lastIndexOf("\n") + 1);
			offset += complete.length;
			for (const line of log.push(complete)) {
				if (isParseRequestLine(line)) parseRequests += 1;
				println(line);
			}
		},
	};
}

/** Claims the fresh server and returns the owner's access token, or null. */
async function claim(
	origin: string,
	server: ServerProcess,
): Promise<string | null> {
	try {
		const response = await fetch(`${origin}/setup/claim`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ code: setupCodeFrom(server.output()) }),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
		if (response.status === 201) {
			const { accessToken } = (await response.json()) as {
				accessToken?: unknown;
			};
			if (typeof accessToken === "string") return accessToken;
		}
		fail(failureLine("the setup claim failed", { status: response.status }));
	} catch (error) {
		fail(failureLine("the setup claim failed", error));
	}
	return null;
}

interface Harness {
	databaseUrl: string;
	port: number;
	origin: string;
	token: string;
	database: Client;
	server: RunningServer | undefined;
	/** Only in "up-no-task-detail", "up-no-projects", "up-no-upcoming" and "up-no-filters": it holds `port` and forwards to the server. */
	recorder?: RequestRecorder | undefined;
}

async function stopServer(harness: Harness): Promise<void> {
	const recorder = harness.recorder;
	harness.recorder = undefined;
	// The recorder first: it forwards to the server.
	await recorder?.close();
	const running = harness.server;
	if (running === undefined) return;
	harness.server = undefined;
	await running.process.stop();
	running.pump();
}

type State =
	| "up"
	| "up-old"
	| "up-no-today"
	| "up-no-quick-add"
	| "up-no-task-detail"
	| "up-no-projects"
	| "up-no-upcoming"
	| "up-no-filters";

async function restart(harness: Harness, state: State): Promise<void> {
	try {
		await stopServer(harness);
	} catch (error) {
		println(failureLine("the server did not stop", error));
		return;
	}
	const capabilities = {
		up: undefined,
		"up-old": { capabilities: [] },
		"up-no-today": { capabilities: ["connect"] },
		"up-no-quick-add": { capabilities: ["connect", "today"] },
		"up-no-task-detail": {
			capabilities: ["connect", "today", "quick-add"],
		},
		"up-no-projects": {
			capabilities: ["connect", "today", "quick-add", "task-detail"],
		},
		"up-no-upcoming": {
			capabilities: [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
			],
		},
		"up-no-filters": {
			capabilities: [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
			],
		},
	}[state];
	try {
		if (
			state === "up-no-task-detail" ||
			state === "up-no-projects" ||
			state === "up-no-upcoming" ||
			state === "up-no-filters"
		) {
			// The app's port belongs to the recorder; the server takes any free one.
			harness.server = await startServer(harness.databaseUrl, 0, capabilities);
			harness.origin = await harness.server.process.listening();
			harness.recorder = await startRequestRecorder(harness.origin, {
				port: harness.port,
			});
		} else {
			harness.server = await startServer(
				harness.databaseUrl,
				harness.port,
				capabilities,
			);
			harness.origin = await harness.server.process.listening();
		}
	} catch (error) {
		try {
			await stopServer(harness);
		} catch {
			// The start error is the one to report.
		}
		println(failureLine("the server did not start", error));
		return;
	}
	record.serverPid = childServerPid();
	try {
		await saveRecord();
	} catch {
		println("error the pid file could not be written");
	}
	println(`state ${state}`);
}

/** The two counts of a query that returns one row with the columns a and b. */
async function counts(database: Client, query: string) {
	const { rows } = await database.query<{ a: number; b: number }>(query);
	const [row] = rows;
	if (row === undefined) throw new Error("The count query returned no row");
	return row;
}

function post(
	harness: Harness,
	path: string,
	body?: unknown,
): Promise<Response> {
	const authorization = `Bearer ${harness.token}`;
	const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
	return fetch(
		`${harness.origin}${path}`,
		body === undefined
			? { method: "POST", headers: { authorization }, signal }
			: {
					method: "POST",
					headers: { authorization, "content-type": "application/json" },
					body: JSON.stringify(body),
					signal,
				},
	);
}

function patch(
	harness: Harness,
	path: string,
	body: unknown,
): Promise<Response> {
	return fetch(`${harness.origin}${path}`, {
		method: "PATCH",
		headers: {
			authorization: `Bearer ${harness.token}`,
			"content-type": "application/json",
		},
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
}

/** Creates the projects fixture through the routes; says whether it finished, after printing why not. */
async function postProjects(harness: Harness, today: string): Promise<boolean> {
	const fixture = projectsFixture(today);
	const refused = (method: string, route: string, status: number) => {
		println(`error seed projects: ${method} ${route} -> ${status}`);
		return false;
	};
	const projectIds = new Map<string, string>();
	const sectionIds = new Map<string, string>();
	const completed: string[] = [];
	try {
		for (const project of fixture.projects) {
			const response = await post(harness, "/projects", {
				name: project.name,
				color: project.color,
				...(project.parent === undefined
					? {}
					: { parentId: projectIds.get(project.parent) }),
			});
			if (!response.ok) return refused("POST", "/projects", response.status);
			const { id } = (await response.json()) as { id: string };
			projectIds.set(project.key, id);
		}
		for (const section of fixture.sections) {
			const response = await post(harness, "/sections", {
				projectId: projectIds.get(section.project),
				name: section.name,
			});
			if (!response.ok) return refused("POST", "/sections", response.status);
			const { id } = (await response.json()) as { id: string };
			sectionIds.set(`${section.project}/${section.name}`, id);
		}
		for (const task of fixture.tasks) {
			const projectId =
				task.project === null ? undefined : projectIds.get(task.project);
			const sectionId =
				task.project === null || task.section === null
					? undefined
					: sectionIds.get(`${task.project}/${task.section}`);
			const response = await post(harness, "/tasks", {
				title: task.title,
				priority: task.priority,
				...(task.dueDate === null ? {} : { dueDate: task.dueDate }),
				...(projectId === undefined ? {} : { projectId }),
				...(sectionId === undefined ? {} : { sectionId }),
				...(task.labels === undefined ? {} : { labels: task.labels }),
			});
			if (!response.ok) return refused("POST", "/tasks", response.status);
			const { id } = (await response.json()) as { id: string };
			if (task.completed) completed.push(id);
		}
		for (const id of completed) {
			const response = await post(harness, `/tasks/${id}/complete`);
			if (!response.ok) {
				return refused("POST", "/tasks/:id/complete", response.status);
			}
			await response.arrayBuffer();
		}
		for (const project of fixture.projects) {
			if (project.archived !== true) continue;
			const response = await patch(
				harness,
				`/projects/${projectIds.get(project.key)}`,
				{ archived: true },
			);
			if (!response.ok) {
				return refused("PATCH", "/projects/:id", response.status);
			}
			await response.arrayBuffer();
		}
	} catch {
		// No answer at all: the process behind the port is gone or hangs.
		println("error the server is down");
		return false;
	}
	return true;
}

/** Creates the filters fixture through the routes; says whether it finished, after printing why not. */
async function postFilters(harness: Harness, today: string): Promise<boolean> {
	const fixture = filtersFixture(today);
	const refused = (method: string, route: string, status: number) => {
		println(`error seed filters: ${method} ${route} -> ${status}`);
		return false;
	};
	const projectIds = new Map<string, string>();
	const completed: string[] = [];
	try {
		for (const project of fixture.projects) {
			const response = await post(harness, "/projects", {
				name: project.name,
				color: project.color,
			});
			if (!response.ok) return refused("POST", "/projects", response.status);
			const { id } = (await response.json()) as { id: string };
			projectIds.set(project.key, id);
		}
		for (const task of fixture.tasks) {
			const projectId =
				task.project === null ? undefined : projectIds.get(task.project);
			const response = await post(harness, "/tasks", {
				title: task.title,
				priority: task.priority,
				...(task.dueDate === null ? {} : { dueDate: task.dueDate }),
				...(projectId === undefined ? {} : { projectId }),
				...(task.labels === undefined ? {} : { labels: task.labels }),
			});
			if (!response.ok) return refused("POST", "/tasks", response.status);
			const { id } = (await response.json()) as { id: string };
			if (task.completed) completed.push(id);
		}
		for (const id of completed) {
			const response = await post(harness, `/tasks/${id}/complete`);
			if (!response.ok) {
				return refused("POST", "/tasks/:id/complete", response.status);
			}
			await response.arrayBuffer();
		}
		for (const filter of fixture.filters) {
			const { project, ...rest } = filter.conditions;
			const response = await post(harness, "/filters", {
				name: filter.name,
				conditions: {
					...rest,
					...(project === undefined
						? {}
						: { project: projectIds.get(project) }),
				},
			});
			if (!response.ok) return refused("POST", "/filters", response.status);
			await response.arrayBuffer();
		}
	} catch {
		// No answer at all: the process behind the port is gone or hangs.
		println("error the server is down");
		return false;
	}
	return true;
}

/** Creates and completes the fixture's tasks through the routes; returns their ids, or null after printing why it stopped. */
async function postTasks(
	harness: Harness,
	fixture: FixtureName,
	tasks: readonly SeedTask[],
): Promise<string[] | null> {
	const refused = (route: string, status: number) => {
		println(`error seed ${fixture}: POST ${route} -> ${status}`);
		return null;
	};
	const ids: string[] = [];
	const completed: string[] = [];
	try {
		for (const task of tasks) {
			const { title, dueDate, priority } = task;
			const response = await post(harness, "/tasks", {
				title,
				dueDate,
				priority,
				...(task.dueTime === undefined ? {} : { dueTime: task.dueTime }),
				...(task.recurrence === undefined
					? {}
					: { recurrence: task.recurrence }),
				...(task.description === undefined
					? {}
					: { description: task.description }),
				...(task.labels === undefined ? {} : { labels: task.labels }),
			});
			if (!response.ok) return refused("/tasks", response.status);
			const { id } = (await response.json()) as { id: string };
			ids.push(id);
			if (task.completed) completed.push(id);
			for (const subtask of task.subtasks ?? []) {
				const child = await post(harness, "/tasks", {
					title: subtask,
					parentId: id,
				});
				if (!child.ok) return refused("/tasks", child.status);
				await child.arrayBuffer();
			}
		}
		for (const id of completed) {
			const response = await post(harness, `/tasks/${id}/complete`);
			if (!response.ok) {
				return refused("/tasks/:id/complete", response.status);
			}
			await response.arrayBuffer();
		}
	} catch {
		// No answer at all: the process behind the port is gone or hangs.
		println("error the server is down");
		return null;
	}
	return ids;
}

async function seed(harness: Harness, fixture: FixtureName): Promise<void> {
	if (harness.server === undefined) {
		println("error the server is down");
		return;
	}
	const { rows } = await harness.database.query<{ count: number }>(
		"select count(*)::int as count from tasks",
	);
	if (rows[0]?.count !== 0) {
		println("error tasks is not empty; run reset first");
		return;
	}
	// The simulator shares the host's time zone.
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const today = localDate(new Date(), zone);
	if (fixture === "projects") {
		const projects = await harness.database.query<{ count: number }>(
			"select count(*)::int as count from projects",
		);
		if (projects.rows[0]?.count !== 0) {
			println("error projects is not empty; run reset first");
			return;
		}
		if (await postProjects(harness, today)) {
			println(seededProjectsLine(projectsFixture(today)));
		}
		return;
	}
	if (fixture === "filters") {
		for (const table of ["projects", "filters"]) {
			const { rows: found } = await harness.database.query<{ count: number }>(
				`select count(*)::int as count from ${table}`,
			);
			if (found[0]?.count !== 0) {
				println(`error ${table} is not empty; run reset first`);
				return;
			}
		}
		if (await postFilters(harness, today)) {
			println(seededFiltersLine(filtersFixture(today)));
		}
		return;
	}
	if (fixture === "upcoming") {
		const upcoming = upcomingFixture(today);
		if ((await postTasks(harness, fixture, upcoming.tasks)) !== null) {
			println(seededUpcomingLine(upcoming));
		}
		return;
	}
	const ids = await postTasks(harness, fixture, fixtureTasks(fixture, today));
	if (ids === null) return;
	if (fixture === "done-before-due") {
		// No route sets a past completion, so the harness writes it itself.
		const [id] = ids;
		await harness.database.query(
			"update tasks set completed_at = $1 where id = $2",
			[completedAtBeforeDue(today, zone), id],
		);
		const stored = await harness.database.query<{ completed_at: Date }>(
			"select completed_at from tasks where id = $1",
			[id],
		);
		const [row] = stored.rows;
		if (row === undefined) throw new Error("The seeded task is gone");
		println(storedLine(row.completed_at.toISOString()));
	}
	println(seededLine(fixture, fixtureTasks(fixture, today), today));
}

/** The newest live top-level task with the title, with its label names and live subtasks; null when there is none. */
async function findTask(
	database: Client,
	title: string,
): Promise<TaskRecord | null> {
	const { rows } = await database.query<
		Omit<TaskRecord, "labels" | "subtasks" | "rows" | "project" | "section"> & {
			id: string;
			rows: number;
		}
	>(
		`select t.id, t.title, to_char(t.due_date, 'YYYY-MM-DD') as "dueDate", to_char(t.due_time, 'HH24:MI') as "dueTime", t.recurrence, t.priority, t.completed_at is not null as completed, t.description, (select count(*)::int from tasks where deleted_at is null and parent_id is null and title = $1) as rows, p.name as project, s.name as section from tasks t left join projects p on p.id = t.project_id left join sections s on s.id = t.section_id where t.deleted_at is null and t.parent_id is null and t.title = $1 order by t.created_at desc, t.id desc limit 1`,
		[title],
	);
	const [row] = rows;
	if (row === undefined) return null;
	const labels = await database.query<{ name: string }>(
		"select l.name from task_labels tl join labels l on l.id = tl.label_id where tl.task_id = $1 order by l.name",
		[row.id],
	);
	const subtasks = await database.query<{ title: string; done: boolean }>(
		"select title, completed_at is not null as done from tasks where parent_id = $1 and deleted_at is null order by position",
		[row.id],
	);
	const { id: _id, ...fields } = row;
	return {
		...fields,
		labels: labels.rows.map((label) => label.name),
		subtasks: subtasks.rows,
	};
}

async function runCommand(harness: Harness, command: Command): Promise<void> {
	switch (command.kind) {
		case "error":
			println(command.line);
			return;
		case "exit":
			println("state exit");
			return;
		case "down":
			try {
				await stopServer(harness);
				println("state down");
			} catch (error) {
				println(failureLine("the server did not stop", error));
			}
			return;
		case "up":
		case "up-old":
		case "up-no-today":
		case "up-no-quick-add":
		case "up-no-task-detail":
		case "up-no-projects":
		case "up-no-upcoming":
		case "up-no-filters":
			await restart(harness, command.kind);
			return;
		case "parse-count":
			harness.server?.pump();
			println(parseCountLine(parseRequests));
			return;
		case "requests": {
			if (harness.recorder === undefined) {
				println(REQUESTS_OFF);
				return;
			}
			const requests = harness.recorder.requests();
			for (const request of requests) println(requestLine(request));
			println(requestsDoneLine(requests.length));
			return;
		}
		case "requests-clear":
			if (harness.recorder === undefined) {
				println(REQUESTS_OFF);
				return;
			}
			harness.recorder.clear();
			println("requests cleared");
			return;
	}
	// The other commands use the database.
	try {
		if (command.kind === "seed") {
			await seed(harness, command.fixture);
		} else if (command.kind === "reset") {
			await harness.database.query(RESET_SQL);
			println("reset tasks=0");
		} else if (command.kind === "filters") {
			const { rows } = await harness.database.query<{ name: string }>(
				"select name from filters order by created_at, id",
			);
			println(filtersLine(rows.map((row) => row.name)));
		} else if (command.kind === "task") {
			println(taskLine(await findTask(harness.database, command.title)));
		} else if (command.kind === "tasks") {
			const { a, b } = await counts(
				harness.database,
				"select count(*) filter (where completed_at is null)::int as a, count(*) filter (where completed_at is not null)::int as b from tasks",
			);
			println(tasksLine(a, b));
		} else if (command.kind === "last-task") {
			const { rows } = await harness.database.query<LastTask>(
				`select title, to_char(due_date, 'YYYY-MM-DD') as "dueDate", to_char(due_time, 'HH24:MI') as "dueTime", recurrence, priority from tasks order by created_at desc, id desc limit 1`,
			);
			println(lastTaskLine(rows[0] ?? null));
		} else {
			const { a, b } = await counts(
				harness.database,
				"select count(*) filter (where revoked_at is null)::int as a, count(*) filter (where revoked_at is not null)::int as b from device_tokens",
			);
			println(devicesLine(a, b));
		}
	} catch (error) {
		println(failureLine("a database query failed", error));
	}
}

/** The text of the taken control file; null unless it is a regular file within the size limit. */
async function readTakenFile(): Promise<string | null> {
	let handle: FileHandle;
	try {
		// No following a symlink, and no waiting for the writer of a FIFO.
		handle = await open(
			TAKING_PATH,
			constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
		);
	} catch (error) {
		if (errorCode(error) === "ELOOP") return null;
		throw error;
	}
	try {
		const stats = await handle.stat();
		if (!stats.isFile() || stats.size > MAX_CONTROL_BYTES) return null;
		const buffer = Buffer.alloc(MAX_CONTROL_BYTES);
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
		return buffer.toString("utf8", 0, bytesRead);
	} finally {
		await handle.close();
	}
}

/** The lines of the control file, which is deleted; none when there is no file. */
async function takeCommands(): Promise<string[]> {
	try {
		await rename(CONTROL_PATH, TAKING_PATH);
	} catch (error) {
		if (errorCode(error) === "ENOENT") return [];
		throw error;
	}
	const text = await readTakenFile();
	if (text === null) println("error unknown command");
	await rm(TAKING_PATH);
	return (text ?? "").split("\n").filter((line) => line.trim() !== "");
}

/** Runs the control commands until `exit` or a signal. */
async function commandLoop(harness: Harness): Promise<void> {
	while (!stopping) {
		for (const line of await takeCommands()) {
			if (stopping) return;
			const command = parseCommand(line);
			await runCommand(harness, command);
			if (command.kind === "exit") return;
		}
		await sleep(POLL_MS);
	}
}

/** Starts and claims the server, writes the env file and serves commands; says whether it got ready. Leaves no server, env file or connection behind. */
async function serve(
	databaseUrl: string,
	port: number,
	envFile: EnvFile,
): Promise<boolean> {
	if (!isDisposableDatabaseUrl(databaseUrl)) {
		fail("error the database is not the harness's own");
		return false;
	}
	// The harness's only connection for queries: never the admin URL.
	const database = new Client({ connectionString: databaseUrl });
	// An idle connection that breaks must not end the process before the cleanup;
	// the next query reports it.
	database.on("error", () => {});
	let server: RunningServer | undefined;
	let harness: Harness | undefined;
	let pump: NodeJS.Timeout | undefined;
	let failure: Failure = "a database query failed";
	try {
		await database.connect();
		const { rows } = await database.query<{ name: string }>(
			"select current_database() as name",
		);
		if (`/${rows[0]?.name}` !== new URL(databaseUrl).pathname) {
			fail("error the database is not the harness's own");
			return false;
		}
		failure = "the server did not start";
		server = await startServer(databaseUrl, port);
		record.serverPid = childServerPid();
		await saveRecord();
		const origin = await server.process.listening();
		const token = await claim(origin, server.process);
		if (token === null) return false;
		failure = "the env file could not be written";
		await envFile.write(
			`EXPO_PUBLIC_WAW_DEV_SERVER_URL=http://127.0.0.1:${port}\nEXPO_PUBLIC_WAW_DEV_SERVER_TOKEN=${token}\nEXPO_PUBLIC_WAW_DEV_ACTIONS=1\n`,
		);
		const ready: Harness = {
			databaseUrl,
			port,
			origin,
			token,
			database,
			server,
		};
		harness = ready;
		println("ready");
		pump = setInterval(() => ready.server?.pump(), POLL_MS);
		// What is left to fail here is taking the control file.
		failure = "the server did not stop";
		await commandLoop(ready);
		return true;
	} catch (error) {
		// A signal reaches the server too (Ctrl-C), so a failing start is not an error then.
		if (!stopping || harness !== undefined) {
			fail(failureLine(failure, error));
		}
		return harness !== undefined;
	} finally {
		clearInterval(pump);
		await cleanUp("the server did not stop", async () => {
			if (harness) await stopServer(harness);
			else await server?.process.stop();
		});
		await cleanUp("the env file could not be written", () => envFile.remove());
		await cleanUp("a database query failed", () => database.end());
	}
}

/** Runs one statement on an admin connection of its own: one held for the whole run could break while idle. */
async function asAdmin(statement: string): Promise<void> {
	const admin = new Client({ connectionString: process.env.DATABASE_URL });
	// A broken connection must not end the process; the awaited call reports it.
	admin.on("error", () => {});
	await admin.connect();
	try {
		await admin.query(statement);
	} finally {
		await admin.end();
	}
}

/** Creates a database waw_e2e_<12 hex>, runs `run` with its URL, then drops it. Throws when it cannot create it. */
async function withOwnDatabase(
	run: (databaseUrl: string) => Promise<void>,
): Promise<void> {
	// The name form of withDatabase in tests/support/server.ts.
	const name = `waw_e2e_${randomBytes(6).toString("hex")}`;
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = `/${name}`;
	await asAdmin(`CREATE DATABASE ${name}`);
	try {
		await run(url.href);
	} finally {
		await cleanUp("a database query failed", () =>
			asAdmin(`DROP DATABASE ${name} WITH (FORCE)`),
		);
	}
}

async function main(): Promise<void> {
	// A signal only sets the flag, so the cleanup always runs; a second one is ignored.
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
		process.on(signal, () => {
			stopping = true;
		});
	}
	// A closed terminal or pipe must not end the process before the cleanup.
	process.stdout.on("error", () => {});

	const options = parseArguments(process.argv.slice(2));
	if (options === null || RESERVED_PATHS.includes(resolve(options.envPath))) {
		fail("error unknown argument");
		return;
	}
	if (!process.env.DATABASE_URL) {
		fail("error DATABASE_URL is not set");
		return;
	}
	record = {
		pid: process.pid,
		serverPid: null,
		database: null,
		admin: adminOf(process.env.DATABASE_URL),
		port: options.port,
	};
	if (!(await takePidFile())) return;

	let envFile: EnvFile | null = null;
	let ready = false;
	let created = false;
	try {
		// No other harness runs, so a command file here is stale and must not run.
		await removeControlFiles();
		if (!(await isPortFree(options.port))) return;
		envFile = await reserveEnvFile(options.envPath);
		if (envFile === null) return;
		const reserved = envFile;
		await withOwnDatabase(async (databaseUrl) => {
			created = true;
			record.database = new URL(databaseUrl).pathname.slice(1);
			try {
				await saveRecord();
			} catch {
				fail("error the pid file could not be written");
				return;
			}
			ready = await serve(databaseUrl, options.port, reserved);
		});
	} catch (error) {
		// serve and the drop report their own errors, so this is mostly the create.
		fail(
			failureLine(
				created
					? "a database query failed"
					: "the database could not be created",
				error,
			),
		);
	} finally {
		// Again here for a failure before or inside withOwnDatabase.
		await cleanUp("the env file could not be written", async () => {
			await envFile?.remove();
		});
		await cleanUp("the server did not stop", removeControlFiles);
		// Before the pid file: until that is gone, no other harness uses the tmp path.
		await cleanUp("the server did not stop", () =>
			rm(PID_TMP_PATH, { force: true }),
		);
		await cleanUp("the server did not stop", () =>
			rm(PID_PATH, { force: true }),
		);
		if (ready || stopping) println("stopped");
	}
}

await main();
