// Drives the real iOS simulator harness (sim-server.ts) and checks what it and
// sim-cleanup.sh promise; run it from the repository root after the build:
//   DATABASE_URL=<admin url> node packages/e2e/ios/sim-selftest.ts
// It is a host run against a disposable Postgres on loopback. It prints one PASS, FAIL
// or SKIP line per case. Its output carries no credential and no error message.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { freePort } from "../tests/support/server.ts";
import { completedAtBeforeDue, localDate } from "./sim-seed.ts";

const beside = (name: string) => fileURLToPath(new URL(name, import.meta.url));

const PID_PATH = beside("sim-server.pid");
const CONTROL_PATH = beside("sim-server.control");
const PID_TMP_PATH = `${PID_PATH}.tmp`;
const HARNESS_FILES = [
	PID_PATH,
	CONTROL_PATH,
	`${CONTROL_PATH}.taking`,
	PID_TMP_PATH,
];
const ROOT = beside("../../..");
const ERROR_CODE = /^[A-Z0-9_]{2,40}$/;
const TOKEN = /^EXPO_PUBLIC_WAW_DEV_SERVER_TOKEN=(waw_dev_[A-Za-z0-9_-]{43})$/m;
const CREATE_ERROR =
	/^error the database could not be created( \([A-Z0-9_]{2,40}\))?$/;
const PREFIXES = ["waw_setup_", "waw_dev_", "waw_ses_", "waw_pair_"];
const adminUrl = process.env.DATABASE_URL ?? "";

/** Every line of every child, for the no-credential case. */
const kept: string[] = [];
const tokens: string[] = [];
const markers: string[] = [];
let failed = false;
let interrupted = false;
let tempDir = "";

function println(line: string): void {
	if (line.startsWith("FAIL ")) failed = true;
	process.stdout.write(`${line}\n`);
}

/** A failed assertion; its message is fixed text or a line that passed the scan. */
class CaseFailure extends Error {}

function check(condition: boolean, reason: string): asserts condition {
	if (!condition) throw new CaseFailure(reason);
}

/** Which kind of secret a line holds, or null. */
function leak(line: string): string | null {
	const holds = (secrets: string[]) => secrets.some((s) => line.includes(s));
	if (holds(PREFIXES)) return "a credential prefix";
	if (holds(tokens)) return "an env token";
	return holds(markers) ? "a password marker" : null;
}

const errorCode = (error: unknown) => (error as { code?: unknown }).code;

async function exists(path: string): Promise<boolean> {
	try {
		await fs.lstat(path);
		return true;
	} catch (error) {
		if (errorCode(error) === "ENOENT") return false;
		throw error;
	}
}

async function checkGone(...paths: string[]): Promise<void> {
	for (const path of paths) {
		check(!(await exists(path)), "a harness file is left");
	}
}

/** Runs `run` on a short-lived connection. */
async function withClient<T>(
	url: string,
	run: (client: Client) => Promise<T>,
): Promise<T> {
	const client = new Client({
		connectionString: url,
		connectionTimeoutMillis: 10_000,
	});
	// A broken connection must not end the process; the awaited call reports it.
	client.on("error", () => {});
	try {
		await client.connect();
		return await run(client);
	} finally {
		await client.end();
	}
}

/** The names of the databases a harness may have created: only the admin's own. */
function databases(): Promise<string[]> {
	return withClient(adminUrl, async (admin) => {
		const { rows } = await admin.query<{ datname: string }>(
			"select datname from pg_catalog.pg_database where datname ~ '^waw_e2e_[0-9a-f]{12}$' and datdba = (select oid from pg_catalog.pg_roles where rolname = current_user)",
		);
		return rows.map((row) => row.datname);
	});
}

/** How many device tokens have the hash. A view or another role's table is not read: it could run its owner's code as the admin. */
async function countTokens(client: Client, hash: string): Promise<number> {
	await client.query("set search_path = pg_catalog");
	const { rows } = await client.query<{ relkind: string; own: boolean }>(
		"select c.relkind, pg_catalog.pg_get_userbyid(c.relowner) = current_user as own from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'device_tokens'",
	);
	const [table] = rows;
	if (rows.length !== 1 || table?.relkind !== "r" || !table.own) return 0;
	const found = await client.query<{ n: number }>(
		"select count(*)::int as n from public.device_tokens where token_hash = $1",
		[hash],
	);
	return found.rows[0]?.n ?? 0;
}

/** The one database, new since `before`, that knows the run's device token. */
async function harnessDatabase(
	before: string[],
	token: string,
): Promise<string> {
	const hash = createHash("sha256").update(token).digest("hex");
	const matches: string[] = [];
	for (const name of await databases()) {
		if (before.includes(name)) continue;
		const url = new URL(adminUrl);
		url.pathname = `/${name}`;
		try {
			const found = await withClient(url.href, (client) =>
				countTokens(client, hash),
			);
			if (found === 1) matches.push(name);
		} catch {
			// Another run's database: it may be gone or not migrated yet.
		}
	}
	const [name = ""] = matches;
	check(
		matches.length === 1,
		"not exactly one database holds the env file's token",
	);
	return name;
}

interface Proc {
	child: ChildProcess;
	/** The lines of both streams, and those of stdout alone. */
	lines: string[];
	stdout: string[];
	/** Whether the child has exited and its output is complete. */
	closed(): boolean;
	/** The exit code, once closed. */
	exited(ms?: number): Promise<number | null>;
}

function start(command: string, args: string[], url: string): Proc {
	const env = { ...process.env, DATABASE_URL: url };
	const child = spawn(command, args, { cwd: ROOT, env, stdio: "pipe" });
	const lines: string[] = [];
	const stdout: string[] = [];
	for (const input of [child.stdout, child.stderr]) {
		createInterface({ input }).on("line", (line) => {
			if (input === child.stdout) stdout.push(line);
			lines.push(line);
			kept.push(line);
		});
	}
	let result: { code: number | null } | undefined;
	// A spawn failure also ends in "close"; this keeps its "error" event handled.
	child.on("error", () => {});
	child.on("close", (code) => {
		result = { code };
	});
	return {
		child,
		lines,
		stdout,
		closed: () => result !== undefined,
		async exited(ms = 60_000) {
			const deadline = Date.now() + ms;
			while (result === undefined) {
				check(Date.now() < deadline, "timed out waiting for the exit");
				await sleep(50);
			}
			return result.code;
		},
	};
}

interface Run extends Proc {
	envPath: string;
	/** False when the env path holds a file the harness must not touch. */
	ownsEnv: boolean;
	/** How many lines waitFor has read. */
	read: number;
	forced: boolean;
	cleaned: boolean;
	settled: boolean;
}

const runs: Run[] = [];

function startHarness(
	port: number,
	name: string,
	{ url = adminUrl, ownsEnv = true } = {},
): Run {
	check(!interrupted, "interrupted");
	const envPath = join(tempDir, name);
	const args = ["--port", String(port), "--env-path", envPath];
	const run: Run = {
		...start(process.execPath, [beside("sim-server.ts"), ...args], url),
		envPath,
		ownsEnv,
		read: 0,
		forced: false,
		cleaned: false,
		settled: false,
	};
	runs.push(run);
	return run;
}

/** The next line that matches; an error line that does not ends the wait. */
async function waitFor(
	run: Run,
	match: string | ((line: string) => boolean),
	ms = 60_000,
): Promise<string> {
	const matches =
		typeof match === "string" ? (line: string) => line === match : match;
	const deadline = Date.now() + ms;
	for (;;) {
		while (run.read < run.lines.length) {
			const line = run.lines[run.read++] ?? "";
			if (line.startsWith("server: ")) continue;
			if (matches(line)) return line;
			if (line.startsWith("error ")) {
				const quoted = leak(line) ? "" : `: ${line}`;
				throw new CaseFailure(`the harness printed an error line${quoted}`);
			}
		}
		check(!interrupted, "interrupted");
		check(!run.closed(), "the harness exited early");
		check(Date.now() < deadline, "timed out waiting for the harness");
		await sleep(50);
	}
}

/** Sends a command to the run's harness. The control file is shared, so only the pid file's owner gets one. It is written beside and renamed, so the harness never takes a half-written file. */
async function command(run: Run, text: string): Promise<void> {
	check(
		(await ownsPidFile(run)) && !run.closed(),
		"the harness is not this run's",
	);
	// A new name, created exclusively: nothing placed there beforehand is followed.
	const draft = `${CONTROL_PATH}.selftest-${randomBytes(8).toString("hex")}`;
	try {
		await fs.writeFile(draft, `${text}\n`, { flag: "wx", mode: 0o600 });
		await fs.rename(draft, CONTROL_PATH);
	} catch (error) {
		await fs.rm(draft, { force: true });
		throw error;
	}
}

/** Reads the env file's token into memory, for the database and the scan. */
async function readToken(run: Run): Promise<string> {
	const token = TOKEN.exec(await fs.readFile(run.envPath, "utf8"))?.[1];
	check(token !== undefined, "the env file has no token");
	tokens.push(token);
	return token;
}

async function ownsPidFile(run: Run): Promise<boolean> {
	const text = await fs.readFile(PID_PATH, "utf8").catch(() => "");
	if (text.trim() === String(run.child.pid)) return true;
	try {
		const record = JSON.parse(text) as { pid?: unknown } | null;
		return typeof record === "object" && record?.pid === run.child.pid;
	} catch {
		return false;
	}
}

interface RunRecord {
	pid: number;
	serverPid: number | null;
	database: string | null;
	admin: string | null;
	port: number;
}

/** The pid file's run record: a 0600 regular file with one JSON line of these keys. */
async function readRecord(): Promise<RunRecord> {
	const noRecord = "the pid file holds no run record";
	const stats = await fs.lstat(PID_PATH).catch(() => undefined);
	check(stats?.isFile() === true && (stats.mode & 0o777) === 0o600, noRecord);
	const text = await fs.readFile(PID_PATH, "utf8");
	check(text.indexOf("\n") === text.length - 1, noRecord);
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new CaseFailure(noRecord);
	}
	check(
		typeof value === "object" &&
			value !== null &&
			!Array.isArray(value) &&
			Object.keys(value).sort().join() === "admin,database,pid,port,serverPid",
		noRecord,
	);
	return value as RunRecord;
}

/** The pid of the one process that listens on the port. */
function listenerPid(port: number): number {
	const reason = "not exactly one process listens on the port";
	let output: string;
	try {
		output = execFileSync(
			"lsof",
			["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"],
			{ encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
		);
	} catch {
		throw new CaseFailure(reason);
	}
	check(/^[0-9]+\n?$/.test(output), reason);
	return Number(output);
}

/** Waits for the process to be gone. */
async function gone(pid: number): Promise<void> {
	const deadline = Date.now() + 5000;
	for (;;) {
		try {
			process.kill(pid, 0);
		} catch (error) {
			if (errorCode(error) === "ESRCH") return;
			throw error;
		}
		check(Date.now() < deadline, "the run's server is still alive");
		await sleep(200);
	}
}

/** Runs sim-cleanup.sh for the run's env file; ok when it ended with "clean". */
async function cleanup(run: Run, url = adminUrl) {
	const args = [beside("sim-cleanup.sh"), "--env-path", run.envPath];
	const proc = start("bash", args, url);
	const code = await proc.exited(120_000).catch(() => {
		proc.child.kill("SIGKILL");
		return null;
	});
	const ok = code === 0 && proc.stdout.at(-1) === "clean";
	run.cleaned ||= ok;
	return { ok, code, lines: proc.stdout };
}

/** Ends the run's child, then cleans up after it when it may have left something. */
async function settle(run: Run): Promise<void> {
	if (run.settled) return;
	if (!run.closed()) {
		// A harness without the pid file cannot be told to exit; the signals end it.
		if (await ownsPidFile(run)) await command(run, "exit");
		const kill = (signal: NodeJS.Signals) => () => {
			run.forced = true;
			run.child.kill(signal);
		};
		await run.exited(60_000).catch(kill("SIGTERM"));
		await run.exited(10_000).catch(kill("SIGKILL"));
		await run.exited(10_000).catch(() => {});
	}
	const mayHaveLeft =
		run.forced ||
		!run.closed() ||
		run.child.signalCode !== null ||
		(run.child.exitCode !== 0 && run.lines.includes("ready")) ||
		run.lines.some((line) =>
			/^error (a database query failed|the server did not stop)/.test(line),
		) ||
		(await ownsPidFile(run)) ||
		(run.ownsEnv && (await exists(run.envPath)));
	if (mayHaveLeft && !run.cleaned) await cleanup(run);
	if (mayHaveLeft && !run.cleaned) {
		println(
			`FAIL cleanup: leftovers remain; run bash packages/e2e/ios/sim-cleanup.sh --env-path ${run.envPath}`,
		);
	} else {
		run.cleaned = true;
	}
	run.settled = true;
}

/** A case resolves to a string, why it skipped, or to nothing when it passed. */
type Case = () => Promise<unknown>;

/** Prints the case's one line; false when it failed or did not run. */
async function runCase(name: string, body: Case): Promise<boolean> {
	if (interrupted) {
		failed = true;
		println(`SKIP ${name}: interrupted`);
		return false;
	}
	try {
		const skipped = await body();
		const skip = typeof skipped === "string";
		println(skip ? `SKIP ${name}: ${skipped}` : `PASS ${name}`);
		return true;
	} catch (error) {
		const known = error instanceof CaseFailure;
		println(`FAIL ${name}: ${known ? error.message : "unexpected error"}`);
		return false;
	}
}

async function checkCapabilities(port: number, expected: string[]) {
	const response = await fetch(`http://127.0.0.1:${port}/health`, {
		signal: AbortSignal.timeout(10_000),
	});
	const body = (await response.json()) as { capabilities?: unknown };
	check(
		JSON.stringify(body.capabilities) === JSON.stringify(expected),
		"/health lists unexpected capabilities",
	);
}

/** The cases that share one harness run, in order; a failure skips the rest. */
async function sharedCases(): Promise<void> {
	const port = await freePort();
	const before = await databases();
	let started: Run | undefined;
	let token = "";
	const harness = () => {
		check(started !== undefined, "the harness did not start");
		return started;
	};
	const send = async (text: string, ...replies: string[]) => {
		await command(harness(), text);
		for (const reply of replies) await waitFor(harness(), reply);
	};
	const counts = async (expected: string) => {
		await command(harness(), "tasks");
		const line = await waitFor(harness(), (l) => l.startsWith("tasks "));
		check(line === expected, "unexpected task counts");
	};
	const cases: Record<string, Case> = {
		ready: async () => {
			started = startHarness(port, "env");
			await waitFor(started, "ready", 120_000);
			token = await readToken(started);
			const stats = await fs.lstat(started.envPath);
			check(
				stats.isFile() && (stats.mode & 0o777) === 0o600,
				"the env file is not a regular file with mode 0600",
			);
			const expected = `EXPO_PUBLIC_WAW_DEV_SERVER_URL=http://127.0.0.1:${port}\nEXPO_PUBLIC_WAW_DEV_SERVER_TOKEN=${token}\nEXPO_PUBLIC_WAW_DEV_ACTIONS=1\n`;
			check(
				(await fs.readFile(started.envPath, "utf8")) === expected,
				"the env file does not hold the three expected lines",
			);
		},
		"health-switch": async () => {
			await checkCapabilities(port, [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			]);
			await send("up-no-today", "state up-no-today");
			await checkCapabilities(port, ["connect"]);
			await send("up-no-upcoming", "state up-no-upcoming");
			await checkCapabilities(port, [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
			]);
			await fetch(`http://127.0.0.1:${port}/upcoming?from=2026-12-07&days=3`, {
				signal: AbortSignal.timeout(10_000),
			});
			await send("requests", "request GET /upcoming keys=none at=-");
			await waitFor(harness(), "requests n=1");
			await send("up-no-filters", "state up-no-filters");
			await checkCapabilities(port, [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
			]);
			await fetch(`http://127.0.0.1:${port}/search`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ conditions: {}, date: "2026-12-07" }),
				signal: AbortSignal.timeout(10_000),
			});
			await fetch(`http://127.0.0.1:${port}/filters?date=2026-12-07`, {
				signal: AbortSignal.timeout(10_000),
			});
			await send("requests", "request POST /search keys=conditions,date at=-");
			await waitFor(harness(), "request GET /filters keys=none at=-");
			await waitFor(harness(), "requests n=2");
			await send("up", "state up");
			await checkCapabilities(port, [
				"connect",
				"today",
				"quick-add",
				"task-detail",
				"projects",
				"upcoming",
				"filters",
			]);
		},
		"seed-mixed": async () => {
			await send("reset", "reset tasks=0");
			await send(
				"seed mixed",
				"seeded mixed overdue=1 today=4 tomorrow=2 done=2",
			);
			await counts("tasks open=7 completed=2");
		},
		"reset-empty": async () => {
			await send("reset", "reset tasks=0");
			await counts("tasks open=0 completed=0");
		},
		"done-before-due": async () => {
			const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
			const today = localDate(new Date(), zone);
			await send("seed done-before-due");
			const prefix = "stored completed_at=";
			const stored = await waitFor(harness(), (l) => l.startsWith(prefix));
			await waitFor(
				harness(),
				"seeded done-before-due overdue=0 today=0 tomorrow=0 done=1",
			);
			if (localDate(new Date(), zone) !== today) {
				return "the local date changed during the case";
			}
			const iso = stored.slice(prefix.length);
			check(
				iso === completedAtBeforeDue(today, zone) &&
					localDate(new Date(iso), zone) < today,
				"the stored completion is not noon of the day before",
			);
		},
		"exit-cleans": async () => {
			const database = await harnessDatabase(before, token);
			await send("exit", "state exit", "stopped");
			check((await harness().exited()) === 0, "the exit code is not 0");
			await checkGone(harness().envPath, ...HARNESS_FILES);
			check(
				!(await databases()).includes(database),
				"the harness database is left",
			);
		},
	};
	let broken = false;
	for (const [name, body] of Object.entries(cases)) {
		if (broken && !interrupted) println(`SKIP ${name}: an earlier case failed`);
		else broken = !(await runCase(name, body));
	}
}

/** A harness that must stop at once: exit 1 and this one line beside the log. */
async function checkRefused(run: Run, expected: RegExp): Promise<void> {
	check((await run.exited()) === 1, "the exit code is not 1");
	const lines = run.lines.filter((line) => !line.startsWith("server: "));
	check(
		lines.length === 1 && expected.test(lines[0] ?? ""),
		"the output is not the one expected error line",
	);
	await checkGone(PID_PATH);
}

async function envExists(): Promise<void> {
	const path = join(tempDir, "existing");
	await fs.writeFile(path, randomBytes(64));
	await fs.chmod(path, 0o644);
	const identity = async () => {
		const { ino, mtimeMs } = await fs.lstat(path);
		const hash = createHash("sha256").update(await fs.readFile(path));
		return `${hash.digest("hex")} ${ino} ${mtimeMs}`;
	};
	const before = await identity();
	const run = startHarness(await freePort(), "existing", { ownsEnv: false });
	await checkRefused(
		run,
		/^error the env file exists; remove it or pass --env-path$/,
	);
	check((await identity()) === before, "the existing file changed");
}

type BadUrl = (password: string) => string | Promise<string>;

/** The admin URLs a harness cannot use; each gets a password to scan for. */
const BAD_URLS: [name: string, urlWith: BadUrl][] = [
	[
		"bad-url-password",
		(password) => Object.assign(new URL(adminUrl), { password }).href,
	],
	[
		"bad-url-unreachable",
		async (password) =>
			`postgres://postgres:${password}@127.0.0.1:${await freePort()}/postgres`,
	],
	["bad-url-malformed", (password) => `postgres://${password}@%zz`],
];

async function badUrl(name: string, urlWith: BadUrl) {
	const password = `pw${randomBytes(16).toString("hex")}`;
	markers.push(password);
	const url = await urlWith(password);
	const run = startHarness(await freePort(), name, { url });
	const first = await waitFor(
		run,
		(line) => line === "ready" || CREATE_ERROR.test(line),
		120_000,
	);
	if (first === "ready") {
		await readToken(run);
		await command(run, "exit");
		await run.exited();
		// Only the password can be accepted all the same (trust authentication).
		check(name === "bad-url-password", "the harness got ready");
		return "the server accepts any password";
	}
	await checkRefused(run, CREATE_ERROR);
	await checkGone(run.envPath);
}

/** "connected" when the port accepts a TCP connection, or else the error code. */
async function probe(port: number): Promise<unknown> {
	const socket = connect(port, "127.0.0.1");
	try {
		await once(socket, "connect", { signal: AbortSignal.timeout(1000) });
		return "connected";
	} catch (error) {
		return errorCode(error);
	} finally {
		socket.destroy();
	}
}

async function cleanupAfterKill(): Promise<void> {
	const port = await freePort();
	const before = await databases();
	const run = startHarness(port, "killed");
	await waitFor(run, "ready", 120_000);
	const database = await harnessDatabase(before, await readToken(run));
	const listening = (await probe(port)) === "connected";
	run.forced = true;
	run.child.kill("SIGKILL");
	await run.exited();
	const { ok, lines } = await cleanup(run);
	check(ok, "the cleanup did not exit 0 with the last line clean");
	check(
		!listening || lines.some((line) => /^killed server pid=\d+$/.test(line)),
		"the cleanup reported no killed server",
	);
	check(
		lines.includes(`dropped database ${database}`),
		"the cleanup did not report the dropped database",
	);
	await checkGone(run.envPath, ...HARNESS_FILES);
	check(!(await databases()).includes(database), "the database is left");
	await checkPortRefuses(port);
}

async function checkPortRefuses(port: number): Promise<void> {
	const deadline = Date.now() + 5000;
	while ((await probe(port)) !== "ECONNREFUSED") {
		check(Date.now() < deadline, "the port does not refuse connections");
		await sleep(200);
	}
}

/** A ready harness on its own port, and the database that holds its token. */
async function startRecorded(name: string) {
	const port = await freePort();
	const before = await databases();
	const run = startHarness(port, name);
	await waitFor(run, "ready", 120_000);
	const token = await readToken(run);
	const database = await harnessDatabase(before, token);
	return { port, run, token, database };
}

async function sigkill(run: Run): Promise<void> {
	run.forced = true;
	run.child.kill("SIGKILL");
	await run.exited();
}

/** A cleanup whose DATABASE_URL is not the record's admin server must act on nothing. */
async function checkOtherAdminRefused(
	run: Run,
	database: string,
	listener: number,
): Promise<void> {
	const other = new URL(adminUrl);
	other.port = String(await freePort());
	const { code, lines } = await cleanup(run, other.href);
	check(
		code === 1 && lines.at(-1) === "incomplete",
		"a cleanup with another admin server did not end incomplete",
	);
	check(
		lines.includes(
			"error DATABASE_URL is not the run's server; databases left",
		),
		"a cleanup with another admin server did not report it",
	);
	check(
		lines.includes(
			"left pid file: kept until the server and database are gone",
		),
		"a cleanup with another admin server did not report the kept pid file",
	);
	check(
		(await databases()).includes(database) &&
			(await exists(PID_PATH)) &&
			isAlive(listener),
		"a cleanup with another admin server acted on the run",
	);
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		if (errorCode(error) === "ESRCH") return false;
		throw error;
	}
}

async function killedWithoutEnv(): Promise<void> {
	const { port, run, database } = await startRecorded("killed-no-env");
	const listener = listenerPid(port);
	const record = await readRecord();
	check(record.pid === run.child.pid, "the record's pid is not the harness");
	check(
		record.serverPid === listener,
		"the record's serverPid is not the listener",
	);
	check(
		record.database === database,
		"the record does not name the run's database",
	);
	check(
		record.admin === `127.0.0.1:${new URL(adminUrl).port || "5432"}`,
		"the record's admin is not the admin server",
	);
	check(record.port === port, "the record's port is not the run's port");
	await sigkill(run);
	await fs.rm(run.envPath);
	await checkOtherAdminRefused(run, database, listener);
	// As a harness killed between the tmp file's write and its rename leaves it.
	await fs.writeFile(PID_TMP_PATH, "{}\n", { mode: 0o600, flag: "wx" });
	const { ok, lines } = await cleanup(run);
	check(ok, "the cleanup did not exit 0 with the last line clean");
	check(
		lines.includes("removed pid temp file"),
		"the cleanup did not report the removed pid temp file",
	);
	check(
		lines.includes(`dropped database ${database}`),
		"the cleanup did not report the dropped database",
	);
	check(
		lines.includes(`killed server pid=${listener}`),
		"the cleanup did not report the killed server",
	);
	await checkGone(run.envPath, ...HARNESS_FILES);
	check(!(await databases()).includes(database), "the database is left");
	await gone(listener);
	await checkPortRefuses(port);
}

/** A second database in the harness's name form holds the run's token, as a restored copy would. */
async function restoredCopy(): Promise<void> {
	const { run, token, database } = await startRecorded("restored-copy");
	const record = await readRecord();
	check(
		record.database === database,
		"the record does not name the run's database",
	);
	const copy = `waw_e2e_${randomBytes(6).toString("hex")}`;
	const asAdmin = (sql: string) =>
		withClient(adminUrl, (admin) => admin.query(sql));
	try {
		// Not from a template: Postgres refuses one with the live server's connections.
		await asAdmin(`CREATE DATABASE "${copy}"`);
		const url = new URL(adminUrl);
		url.pathname = `/${copy}`;
		await withClient(url.href, async (client) => {
			await client.query("CREATE TABLE public.device_tokens (token_hash text)");
			await client.query(
				"INSERT INTO public.device_tokens (token_hash) VALUES ($1)",
				[createHash("sha256").update(token).digest("hex")],
			);
		});
		await sigkill(run);
		// Without the env file's token, only the record can identify the run's database.
		await fs.rm(run.envPath);
		const { ok, lines } = await cleanup(run);
		check(ok, "the cleanup did not exit 0 with the last line clean");
		check(
			lines.includes(`left database ${copy}: not identified as this harness's`),
			"the cleanup did not list the copy as left",
		);
		check(
			lines.includes(`dropped database ${database}`),
			"the cleanup did not report the dropped database",
		);
		const after = await databases();
		check(after.includes(copy), "the copy is gone");
		check(!after.includes(database), "the database is left");
		await checkGone(run.envPath, ...HARNESS_FILES);
	} finally {
		await asAdmin(`DROP DATABASE IF EXISTS "${copy}" WITH (FORCE)`);
	}
}

/** Why no case can run, or null. */
async function preflight(): Promise<string | null> {
	if (!adminUrl) return "DATABASE_URL is not set";
	const url = URL.parse(adminUrl);
	if (
		url === null ||
		!["postgres:", "postgresql:"].includes(url.protocol) ||
		!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
		url.search !== "" ||
		url.hash !== ""
	) {
		return "DATABASE_URL is not a local server without options";
	}
	if (await exists(PID_PATH)) {
		return "a harness is running (packages/e2e/ios/sim-server.pid exists); send exit or run sim-cleanup.sh";
	}
	for (const built of ["core-server/dist/index.js", "web/dist/index.html"]) {
		if (!(await exists(join(ROOT, "apps", built)))) {
			return `apps/${built} is missing; build first`;
		}
	}
	try {
		await withClient(adminUrl, (client) => client.query("select 1"));
	} catch (error) {
		const code = errorCode(error);
		const known = typeof code === "string" && ERROR_CODE.test(code);
		return `the admin database cannot be reached${known ? ` (${code})` : ""}`;
	}
	return null;
}

/** Ends every run so far: the next harness needs the pid file. */
async function settleAll(): Promise<void> {
	for (const run of runs) {
		await settle(run).catch(() => println("FAIL cleanup: unexpected error"));
	}
}

async function allCases(): Promise<void> {
	await sharedCases();
	await settleAll();
	const alone: [string, Case][] = [
		["env-exists", envExists],
		...BAD_URLS.map(([name, urlWith]): [string, Case] => [
			name,
			() => badUrl(name, urlWith),
		]),
		["cleanup-after-kill", cleanupAfterKill],
		["a SIGKILLed run without its env file cleans up", killedWithoutEnv],
		["a restored database copy is not dropped", restoredCopy],
	];
	for (const [name, body] of alone) {
		await runCase(name, body);
		await settleAll();
	}
	await runCase("no-credential", async () => {
		const kind = kept.map(leak).find((found) => found !== null);
		check(kind === undefined, `a line holds ${kind}`);
	});
}

async function main(): Promise<void> {
	if (process.argv.length > 2) {
		println(
			"usage: DATABASE_URL=<admin url> node packages/e2e/ios/sim-selftest.ts",
		);
		process.exitCode = 2;
		return;
	}
	const refusal = await preflight();
	if (refusal !== null) {
		println(`FAIL preflight: ${refusal}`);
		process.exitCode = 1;
		return;
	}
	// A signal only sets the flag, so the teardown always runs.
	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		process.on(signal, () => {
			interrupted = true;
		});
	}
	process.stdout.on("error", () => {});
	tempDir = await fs.mkdtemp(join(tmpdir(), "sim-selftest-"));
	try {
		await allCases();
	} catch {
		println("FAIL selftest: unexpected error");
	} finally {
		await settleAll();
		// A run that is not cleaned needs its env file for another cleanup.
		if (runs.every((run) => run.cleaned)) {
			await fs.rm(tempDir, { recursive: true, force: true });
		}
		process.exitCode = failed ? 1 : 0;
	}
}

await main();
