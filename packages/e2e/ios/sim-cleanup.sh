#!/usr/bin/env bash
# Removes what an iOS harness (sim-server.ts) killed with SIGKILL leaves behind:
#   [DATABASE_URL=<admin url>] bash packages/e2e/ios/sim-cleanup.sh [--env-path <p>] [--dry-run]
# Removes: the stale pid file, the pid temp file and the control files. When the stale
# pid file's run record names a database and DATABASE_URL is the record's admin server:
# the run's one orphan server, that database, and the env file with the record's port
# whose token that database holds; the pid file stays until that server and database
# are gone. Otherwise, when the env file is the harness's: its orphan server process,
# the database holding its token, and the env file (last, only once that server and
# database are gone).
# Never touches: anything while a harness or another cleanup runs, an env file it did
# not write, a database or process it cannot tie to the record or, without one, to the
# env file's token (it then keeps an env file whose token no database holds). To find
# a token it connects only to databases the admin role owns, and reads only a table of
# that role's own there.
# Residual race: a process of the same user that swaps the env file between the last
# identity check and the unlink can lose its file; the harness has the same window.
# It prints fixed lines only: no given path, token, URL or error message.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd -P)"

WAW_ROOT="$root" exec node --input-type=module - "$@" <<'NODE'
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const root = process.env.WAW_ROOT;
const OWN_NAME = /^waw_e2e_[0-9a-f]{12}$/;
const SERVER_ENTRIES = [
	"apps/core-server/dist/index.js",
	"packages/e2e/tests/support/capability-server.mjs",
];
const PID_PATH = join(root, "packages/e2e/ios/sim-server.pid");
const PID_TMP = `${PID_PATH}.tmp`;
const RECORD_KEYS = "admin,database,pid,port,serverPid";
const RECORD_ADMIN = /^127\.0\.0\.1:([0-9]{1,5})$/;
const NO_WAIT = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
const ENV_CONTENT =
	/^EXPO_PUBLIC_WAW_DEV_SERVER_URL=http:\/\/127\.0\.0\.1:([0-9]{1,5})\nEXPO_PUBLIC_WAW_DEV_SERVER_TOKEN=(waw_dev_[A-Za-z0-9_-]{43})\nEXPO_PUBLIC_WAW_DEV_ACTIONS=1\n$/;

let dryRun = false;
let failed = false;

const println = (line) => process.stdout.write(`${line}\n`);
const action = (done, would) => println(dryRun ? `would ${would}` : done);

function fail(line) {
	println(line);
	failed = true;
}

function stepFailed(step, error) {
	const code = error?.code;
	const known = typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code);
	fail(`error the ${step} step failed${known ? ` (${code})` : ""}`);
}

/** The command's output; "" when it exits 1, which means it found nothing. */
function output(command, args) {
	try {
		return execFileSync(command, args, {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
			maxBuffer: 4 * 1024 * 1024,
		}).trim();
	} catch (error) {
		if (error.status === 1) return "";
		throw error;
	}
}

function lstat(path) {
	return fs.lstatSync(path, { throwIfNoEntry: false });
}

const sameFile = (a, b) => a !== undefined && a.dev === b.dev && a.ino === b.ino;

/** The error line when the pid is a live holder of the pid file; else null. */
function lockHolder(pid) {
	const command = output("ps", ["-o", "command=", "-p", pid]);
	if (command.includes("packages/e2e/ios/sim-server.ts")) {
		return "error a harness is running; write exit to packages/e2e/ios/sim-server.control";
	}
	if (command === "") return null;
	// A cleanup of this checkout: its wrapper sets WAW_ROOT. The environment is never printed.
	const withEnv = `${output("ps", ["eww", "-o", "command=", "-p", pid])} `;
	return withEnv.includes(" --input-type=module -") && withEnv.includes(` WAW_ROOT=${root} `)
		? "error a cleanup is running"
		: null;
}

const isPid = (value) => Number.isSafeInteger(value) && value > 0;
const isPort = (value) => Number.isInteger(value) && value >= 1 && value <= 65_535;

/** The run record of a pid file in the exact form the harness writes; else null. */
function parseRecord(text, stats) {
	if (
		!stats.isFile() ||
		stats.nlink !== 1 ||
		stats.uid !== process.getuid() ||
		(stats.mode & 0o777) !== 0o600 ||
		stats.size > 4096 ||
		!/^[^\n]*\n$/.test(text)
	) {
		return null;
	}
	let value;
	try {
		value = JSON.parse(text);
	} catch {
		return null;
	}
	if (
		typeof value !== "object" ||
		value === null ||
		Array.isArray(value) ||
		Object.keys(value).sort().join() !== RECORD_KEYS
	) {
		return null;
	}
	const { pid, serverPid, database, admin, port } = value;
	const valid =
		isPid(pid) &&
		(serverPid === null || isPid(serverPid)) &&
		(database === null || (typeof database === "string" && OWN_NAME.test(database))) &&
		(admin === null ||
			(typeof admin === "string" && isPort(Number(RECORD_ADMIN.exec(admin)?.[1])))) &&
		isPort(port);
	return valid ? { pid, serverPid, database, admin, port } : null;
}

/**
 * Moves the stale pid file that was inspected aside and returns that path; null when
 * another one took its place meanwhile, which is then put back.
 */
function removeStaleLock(found, text) {
	const aside = `${PID_PATH}.stale-${process.pid}`;
	try {
		fs.renameSync(PID_PATH, aside);
	} catch (error) {
		if (error.code === "ENOENT") return null;
		throw error;
	}
	if (sameFile(fs.lstatSync(aside), found) && fs.readFileSync(aside, "utf8") === text) {
		return aside;
	}
	try {
		// A link never replaces: with a still newer pid file in place, the one aside stays.
		fs.linkSync(aside, PID_PATH);
		fs.unlinkSync(aside);
	} catch (error) {
		if (error.code !== "EEXIST") throw error;
	}
	return null;
}

/** Takes the pid file, so no harness starts meanwhile; null after an error line. */
function takeLock() {
	const found = lstat(PID_PATH);
	let text;
	let record = null;
	if (found !== undefined) {
		if (!found.isFile()) {
			fail("error the pid file is not a regular file; left in place");
			return null;
		}
		text = fs.readFileSync(PID_PATH, "utf8");
		record = parseRecord(text, found);
		const pid = record ? String(record.pid) : text.trim();
		if (record !== null || /^[0-9]+$/.test(pid)) {
			let refusal;
			try {
				refusal = lockHolder(pid);
			} catch (error) {
				stepFailed("server", error);
				return null;
			}
			if (refusal !== null) {
				fail(refusal);
				return null;
			}
		}
	}
	const stale = found !== undefined;
	if (dryRun) return { record, release() {
		if (stale) println("would remove pid file");
	} };
	const aside = stale ? removeStaleLock(found, text) : null;
	if (stale && aside === null) {
		fail("error a harness started meanwhile");
		return null;
	}
	let handle;
	try {
		handle = fs.openSync(PID_PATH, "wx", 0o600);
	} catch (error) {
		if (error.code !== "EEXIST") throw error;
		// The newer pid file stays. A record aside is never deleted; anything else is of no use.
		if (record !== null) println("left pid file: its record kept aside");
		else if (aside !== null) fs.unlinkSync(aside);
		fail("error a harness started meanwhile");
		return null;
	}
	const created = fs.fstatSync(handle);
	fs.writeFileSync(handle, `${process.pid}\n`);
	fs.closeSync(handle);
	return {
		record,
		/** `keep` puts the stale pid file, with its record, back for another cleanup. */
		release(keep) {
			const own = sameFile(lstat(PID_PATH), created);
			if (keep) {
				if (!own) {
					println("left pid file: its record kept aside");
					return;
				}
				fs.renameSync(aside, PID_PATH);
				println("left pid file: kept until the server and database are gone");
				return;
			}
			if (aside !== null) fs.unlinkSync(aside);
			if (!own) return;
			fs.unlinkSync(PID_PATH);
			if (stale) println("removed pid file");
		},
	};
}

/** The port, token and identity of an env file the harness wrote; else null. */
function readEnvFile(path) {
	let handle;
	try {
		handle = fs.openSync(path, NO_WAIT);
		const stats = fs.fstatSync(handle);
		if (
			stats.isFile() &&
			stats.nlink === 1 &&
			stats.uid === process.getuid() &&
			(stats.mode & 0o777) === 0o600 &&
			stats.size <= 4096
		) {
			const match = ENV_CONTENT.exec(fs.readFileSync(handle, "utf8"));
			const port = Number(match?.[1]);
			if (port >= 1 && port <= 65_535) {
				return { port, token: match[2], dev: stats.dev, ino: stats.ino };
			}
		}
	} catch (error) {
		if (error.code === "ENOENT") {
			println("left env file: not found");
			return null;
		}
	} finally {
		if (handle !== undefined) fs.closeSync(handle);
	}
	println("left env file: not written by the harness");
	return null;
}

function parseArguments(args) {
	let envPath;
	for (let i = 0; i < args.length; i += 1) {
		if (args[i] === "--dry-run") {
			dryRun = true;
		} else if (args[i] === "--env-path" && envPath === undefined && args[i + 1]) {
			i += 1;
			envPath = resolve(args[i]);
		} else {
			return null;
		}
	}
	return { envPath: envPath ?? join(root, "apps/mobile/.env.development.local") };
}

function isLocalAdminUrl(text) {
	try {
		const url = new URL(text);
		return (
			["postgres:", "postgresql:"].includes(url.protocol) &&
			["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
			url.search === "" &&
			url.hash === ""
		);
	} catch {
		return false;
	}
}

/** Runs `run` on a short-lived connection. */
async function withClient(connectionString, run) {
	const { Client } = createRequire(join(root, "packages/e2e/package.json"))("pg");
	const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
	// A broken connection must not end the process; the awaited call reports it.
	client.on("error", () => {});
	await client.connect();
	try {
		return await run(client);
	} finally {
		await client.end();
	}
}

/**
 * Whether the database's device_tokens holds the hash. The admin role may be a
 * superuser, so only an ordinary table it owns is read: a view or another role's
 * table could run that role's code as the admin. Throws for such a table.
 */
async function holdsToken(client, hash) {
	await client.query("set search_path = pg_catalog");
	const { rows } = await client.query(
		"select c.relkind, pg_catalog.pg_get_userbyid(c.relowner) = current_user as own from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'device_tokens'",
	);
	// No such table, so not the database of a server that issued a token.
	if (rows.length === 0) return false;
	if (rows.length !== 1 || rows[0].relkind !== "r" || rows[0].own !== true) {
		throw new Error("not an ordinary table of the admin role");
	}
	const found = await client.query(
		"select 1 from public.device_tokens where token_hash = $1 limit 1",
		[hash],
	);
	return found.rows.length > 0;
}

const tokenHash = (token) => createHash("sha256").update(token).digest("hex");

/** holdsToken for the named database of the admin URL's server. */
function databaseHoldsToken(adminUrl, name, hash) {
	const url = new URL(adminUrl);
	url.pathname = `/${name}`;
	return withClient(url.href, (client) => holdsToken(client, hash));
}

/** The harness-named databases of the server: all of them, and the admin role's own. */
function listDatabases(adminUrl) {
	return withClient(adminUrl, async (client) => {
		const names = async (query) =>
			(await client.query(query)).rows
				.map((row) => row.datname)
				.filter((name) => OWN_NAME.test(name));
		return {
			all: await names("select datname from pg_catalog.pg_database order by datname"),
			owned: await names(
				"select datname from pg_catalog.pg_database where datdba = (select oid from pg_catalog.pg_roles where rolname = current_user)",
			),
		};
	});
}

/**
 * Looks for the database that holds the env file's token and lists the others.
 * `searched` says whether the lookup ran to its end.
 */
async function findDatabases(adminUrl, env) {
	const notSearched = { target: null, searched: false };
	if (!adminUrl) {
		println("left databases: DATABASE_URL is not set");
		return notSearched;
	}
	if (!isLocalAdminUrl(adminUrl)) {
		fail("error DATABASE_URL is not a local server without options; databases left");
		return notSearched;
	}
	try {
		const { all, owned } = await listDatabases(adminUrl);
		const hash = env && tokenHash(env.token);
		const matches = [];
		let unread = false;
		for (const name of env ? owned : []) {
			try {
				if (await databaseHoldsToken(adminUrl, name, hash)) matches.push(name);
			} catch {
				unread = true;
			}
		}
		// An unread candidate may hold the token too, but only one match is proven.
		const target = matches.length === 1 ? matches[0] : null;
		for (const name of all) {
			if (name !== target) println(`left database ${name}: not identified as this harness's`);
		}
		return { target, searched: true };
	} catch (error) {
		stepFailed("database", error);
		return notSearched;
	}
}

/** The pid's start time and parent: unchanged only while it is the same orphan or child. */
const stampOf = (pid) => output("ps", ["-o", "lstart=,ppid=", "-p", String(pid)]);

/** Whether the text is a URL of this database on a loopback host and the admin URL's port. */
function isDatabaseOf(text, adminUrl, database) {
	if (!URL.canParse(text)) return false;
	const url = new URL(text);
	const admin = new URL(adminUrl);
	return (
		// Both are loopback: one Postgres per port, however the host is spelled.
		["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
		(url.port || "5432") === (admin.port || "5432") &&
		url.pathname === `/${database}`
	);
}

/** Whether the process is the orphan server this harness left; its environment is never printed. */
function isRunServer(pid, stamp, port, adminUrl, database) {
	if (!/\s1$/.test(stamp)) return false;
	const command = output("ps", ["-o", "command=", "-p", String(pid)]);
	if (!SERVER_ENTRIES.some((entry) => command.endsWith(` ${entry}`))) return false;
	const cwd = output("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"])
		.split("\n")
		.find((line) => line.startsWith("n"));
	if (cwd?.slice(1) !== root) return false;
	const words = output("ps", ["eww", "-o", "command=", "-p", String(pid)]).split(/\s+/);
	return (
		words.includes(`PORT=${port}`) &&
		words.some(
			(word) =>
				word.startsWith("DATABASE_URL=") &&
				isDatabaseOf(word.slice("DATABASE_URL=".length), adminUrl, database),
		)
	);
}

async function exited(pid, timeoutMs) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		try {
			process.kill(pid, 0);
		} catch (error) {
			if (error.code === "ESRCH") return true;
			throw error;
		}
		if (Date.now() >= deadline) return false;
		await sleep(200);
	}
}

async function killServer(pid, stamp) {
	if (dryRun) {
		println(`would kill server pid=${pid}`);
		return;
	}
	// A changed stamp: the server is gone, and its pid may be another process now.
	if (stampOf(pid) !== stamp) return;
	process.kill(pid, "SIGTERM");
	if (!(await exited(pid, 10_000)) && stampOf(pid) === stamp) {
		process.kill(pid, "SIGKILL");
		if (!(await exited(pid, 10_000))) throw new Error("the server did not exit");
	}
	println(`killed server pid=${pid}`);
}

/** The pids whose command line names a server entry; not yet tied to any run. */
function serverCandidates() {
	return [
		...new Set(
			SERVER_ENTRIES.flatMap((entry) => output("pgrep", ["-f", entry]).split("\n"))
				.filter(Boolean)
				.map(Number),
		),
	];
}

/** Kills every orphan server of this run and returns their pids; null when that failed. */
async function killServers(port, adminUrl, database) {
	const killed = new Set();
	try {
		for (const pid of serverCandidates()) {
			const stamp = stampOf(pid);
			if (stamp !== "" && isRunServer(pid, stamp, port, adminUrl, database)) {
				await killServer(pid, stamp);
				killed.add(pid);
			}
		}
		return killed;
	} catch (error) {
		stepFailed("server", error);
		return null;
	}
}

/**
 * Kills the record's one server: its serverPid when that is confirmed, else the only
 * confirmed candidate. Returns the killed pids; null when a server may be left.
 */
async function killRecordedServer({ serverPid, port, database }, adminUrl) {
	try {
		const confirm = (pid) => {
			const stamp = stampOf(pid);
			return stamp !== "" && isRunServer(pid, stamp, port, adminUrl, database)
				? { pid, stamp }
				: null;
		};
		let server = serverPid === null ? null : confirm(serverPid);
		if (server === null) {
			const confirmed = serverCandidates().map(confirm).filter(Boolean);
			if (confirmed.length > 1) {
				fail("left servers: more than one candidate for the run");
				return null;
			}
			server = confirmed[0] ?? null;
		}
		if (server === null) return new Set();
		await killServer(server.pid, server.stamp);
		return new Set([server.pid]);
	} catch (error) {
		stepFailed("server", error);
		return null;
	}
}

/** Names every process that still listens on the run's port and was not killed. */
function reportListeners(port, killed) {
	try {
		const listening = output("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"]);
		for (const pid of listening.split("\n").filter(Boolean).map(Number)) {
			if (!killed.has(pid)) println(`left server pid=${pid}: not this harness's server`);
		}
	} catch (error) {
		stepFailed("server", error);
	}
}

async function dropDatabase(adminUrl, name) {
	if (dryRun) {
		println(`would drop database ${name}`);
		return true;
	}
	try {
		if (!OWN_NAME.test(name)) throw new Error("not a harness database name");
		await withClient(adminUrl, (client) => client.query(`DROP DATABASE "${name}" WITH (FORCE)`));
		println(`dropped database ${name}`);
		return true;
	} catch (error) {
		stepFailed("database", error);
		return false;
	}
}

function removeControlFiles() {
	for (const name of ["sim-server.control", "sim-server.control.taking"]) {
		const path = join(root, "packages/e2e/ios", name);
		try {
			if (lstat(path) === undefined) continue;
			// unlink removes a symlink, never its target, and refuses a directory.
			if (!dryRun) fs.unlinkSync(path);
			action("removed control file", "remove control file");
		} catch {
			failed = true;
		}
	}
	try {
		if (lstat(PID_TMP)?.isFile()) {
			if (!dryRun) fs.unlinkSync(PID_TMP);
			action("removed pid temp file", "remove pid temp file");
		}
	} catch {
		failed = true;
	}
}

/** Removes the env file, unless another file has taken its path since it was read. */
function removeEnvFile(envPath, env) {
	if (!sameFile(lstat(envPath), env)) {
		println("left env file: replaced during cleanup");
	} else {
		if (!dryRun) fs.unlinkSync(envPath);
		action("removed env file", "remove env file");
	}
}

/**
 * Cleans up the run the record names; true once its server and database are gone.
 * It acts only on the record's admin server.
 */
async function cleanByRecord(record, env, envPath, adminUrl) {
	const samePort = env !== null && env.port === record.port;
	if (env !== null && !samePort) println("left env file: not this run's");
	if (!adminUrl) {
		println("left databases: DATABASE_URL is not set");
		return false;
	}
	if (!isLocalAdminUrl(adminUrl)) {
		fail("error DATABASE_URL is not a local server without options; databases left");
		return false;
	}
	// The port pg connects to: without one in the URL it takes PGPORT.
	if (record.admin !== `127.0.0.1:${new URL(adminUrl).port || process.env.PGPORT || "5432"}`) {
		fail("error DATABASE_URL is not the run's server; databases left");
		return false;
	}
	let names;
	try {
		names = await listDatabases(adminUrl);
	} catch (error) {
		stepFailed("database", error);
		return false;
	}
	const { database } = record;
	// The port alone also fits an older run's env file; asked before the drop.
	let envMatches = false;
	if (samePort) {
		try {
			envMatches =
				names.owned.includes(database) &&
				(await databaseHoldsToken(adminUrl, database, tokenHash(env.token)));
		} catch {
			// Unread: not proven to be this run's.
		}
		if (!envMatches) println("left env file: not this run's");
	}
	const killed = await killRecordedServer(record, adminUrl);
	// The database stays while the run's server may run.
	if (killed === null) return false;
	reportListeners(record.port, killed);
	// Absent from the server: already gone.
	let gone = true;
	if (names.owned.includes(database)) {
		gone = await dropDatabase(adminUrl, database);
	} else if (names.all.includes(database)) {
		fail(`left database ${database}: not owned by the admin role`);
		gone = false;
	}
	for (const name of names.all) {
		if (name !== database) println(`left database ${name}: not identified as this harness's`);
	}
	if (envMatches && gone) removeEnvFile(envPath, env);
	return gone;
}

/** False while the record is still needed: what it names may remain. */
async function clean(envPath, record) {
	const adminUrl = process.env.DATABASE_URL;
	const env = readEnvFile(envPath);
	if (record?.database) {
		const done = await cleanByRecord(record, env, envPath, adminUrl);
		removeControlFiles();
		return done;
	}
	const { target, searched } = await findDatabases(adminUrl, env);
	let gone = false;
	if (env !== null && searched) {
		const killed = target === null ? new Set() : await killServers(env.port, adminUrl, target);
		if (killed !== null) {
			reportListeners(env.port, killed);
			// The database stays while a server may run: it is what identifies that server.
			gone = target !== null && (await dropDatabase(adminUrl, target));
		}
	}
	removeControlFiles();
	if (env === null) return true;
	// Last: the env file is the only proof of what is this harness's, so a re-run can retry.
	if (!gone) {
		// No match proves nothing: DATABASE_URL may name another Postgres.
		println(
			searched && target === null
				? "left env file: no database holds its token; check DATABASE_URL"
				: "left env file: kept until the server and database are gone",
		);
		if (!dryRun) failed = true;
	} else {
		removeEnvFile(envPath, env);
	}
	return true;
}

async function main() {
	// A closed pipe must not stop the cleanup halfway.
	process.stdout.on("error", () => {});
	const options = parseArguments(process.argv.slice(2));
	if (options === null) {
		println("usage: [DATABASE_URL=<admin url>] bash packages/e2e/ios/sim-cleanup.sh [--env-path <p>] [--dry-run]");
		process.exitCode = 2;
		return;
	}
	let lock = null;
	try {
		lock = takeLock();
		if (lock === null) {
			process.exitCode = 1;
			return;
		}
		let done = false;
		try {
			done = await clean(options.envPath, lock.record);
		} finally {
			// A clean that threw is not done either; only a record with a database is kept.
			const keep = !done && !dryRun && Boolean(lock.record?.database);
			if (keep) failed = true;
			lock.release(keep);
		}
	} catch {
		// No message: it can carry a path or a URL. "incomplete" reports it.
		failed = true;
	}
	println(failed ? "incomplete" : dryRun ? "dry run: nothing changed" : "clean");
	process.exitCode = failed ? 1 : 0;
}

await main();
NODE
