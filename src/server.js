// Backend of Rclone for Dopame OS.
//
// It starts the bundled rclone (bin/<platform>/rclone, the official v1.76.0
// release) as `rclone rcd`, rclone's remote control server, listening on a Unix
// socket in ACDE_APP_SOCKETS, never on a TCP port and without the web UI rclone
// would download. The page talks only to this backend (/api/...); the backend
// passes on a fixed set of rc calls and keeps the transfer history in the app's
// data folder, so it survives closing the app.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = existsSync(join(here, "..", "bin")) ? join(here, "..") : here;
const DATA = resolve(process.env.ACDE_APP_DATA || join(tmpdir(), "rclone-app-data"));
const SOCKETS = process.env.ACDE_APP_SOCKETS || tmpdir();
const SOCKET = join(SOCKETS, `rclone-rc-${process.pid}.sock`);
const CONFIG = join(DATA, "rclone.conf");
const HISTORY = join(DATA, "history.json");
const FILES = join(DATA, "Files");
const PORT = Number(process.env.PORT || 3000);

const platform = process.platform === "win32" ? "win32-x64" : "linux-x64";
const RCLONE = join(projectRoot, "bin", platform, process.platform === "win32" ? "rclone.exe" : "rclone");

// ---- First start: folders to try the app with ------------------------------------

function firstStart() {
	mkdirSync(DATA, { recursive: true });
	if (existsSync(FILES)) return;
	const source = join(FILES, "Documents");
	mkdirSync(join(source, "Photos"), { recursive: true });
	mkdirSync(join(FILES, "Backup"), { recursive: true });
	writeFileSync(join(source, "Welcome.txt"), "This folder was made by the Rclone app on its first start.\nSync it to Backup to try the app.\n");
	writeFileSync(join(source, "Notes.md"), "# Notes\n\n- Rclone copies only what changed.\n- Sync makes the destination the same as the source.\n");
	const big = Buffer.alloc(2 * 1024 * 1024);
	for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
	for (let n = 1; n <= 6; n++) writeFileSync(join(source, "Photos", `photo-${n}.bin`), big);
}

// ---- rclone rcd ------------------------------------------------------------------

let rcloneProcess = null;
let ready = null;

function startRclone() {
	if (!existsSync(RCLONE)) throw new Error(`rclone is missing: ${RCLONE}`);
	try { chmodSync(RCLONE, 0o755); } catch {}
	const args = [
		"rcd",
		"--rc-addr", `unix://${SOCKET}`,
		"--rc-no-auth",
		"--config", CONFIG,
		"--cache-dir", join(DATA, "cache"),
		"--rc-job-expire-duration", "1h",
		"--log-level", "INFO",
	];
	rcloneProcess = spawn(RCLONE, args, { cwd: DATA, stdio: ["ignore", "inherit", "inherit"] });
	rcloneProcess.on("exit", (code, signal) => {
		console.error(`rclone rcd exited (${code ?? signal}); starting it again`);
		rcloneProcess = null;
		ready = null;
		setTimeout(() => { ready = waitReady(); }, 1000);
	});
	return waitReady();
}

async function waitReady() {
	if (!rcloneProcess) startRclone();
	for (let i = 0; i < 100; i++) {
		try {
			await rawRc("rc/noop", {});
			return true;
		} catch {
			await new Promise((r) => setTimeout(r, 100));
		}
	}
	throw new Error("rclone did not start");
}

async function rawRc(method, body) {
	const res = await fetch(`http://rclone/${method}`, {
		method: "POST",
		unix: SOCKET,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body ?? {}),
	});
	const text = await res.text();
	let json;
	try { json = JSON.parse(text); } catch { json = { error: text }; }
	if (!res.ok) {
		const error = new Error(json.error || `rclone ${method} failed (${res.status})`);
		error.status = res.status;
		throw error;
	}
	return json;
}

async function rc(method, body) {
	if (!ready) ready = startRclone();
	await ready;
	return rawRc(method, body);
}

// ---- History (kept in the data folder) ---------------------------------------------

function readHistory() {
	try { return JSON.parse(readFileSync(HISTORY, "utf8")); } catch { return []; }
}

function writeHistory(list) {
	const tmp = `${HISTORY}.tmp`;
	writeFileSync(tmp, JSON.stringify(list.slice(0, 200), null, 2));
	renameSync(tmp, HISTORY);
}

function saveEntry(entry) {
	const list = readHistory().filter((e) => e.id !== entry.id);
	list.unshift(entry);
	writeHistory(list);
}

// A job that was running when the app closed can no longer be followed.
function closeUnfinished() {
	const list = readHistory();
	let changed = false;
	for (const e of list) {
		if (e.status === "running") {
			e.status = "interrupted";
			e.error = e.error || "The app was closed before the job finished.";
			e.endedAt = e.endedAt || new Date().toISOString();
			changed = true;
		}
	}
	if (changed) writeHistory(list);
}

const watching = new Map();

async function follow(entry) {
	const group = `job/${entry.jobid}`;
	const timer = setInterval(async () => {
		try {
			const status = await rc("job/status", { jobid: entry.jobid });
			const stats = await rc("core/stats", { group });
			entry.bytes = stats.bytes;
			entry.files = stats.transfers;
			entry.errors = stats.errors;
			if (!status.finished) return;
			clearInterval(timer);
			watching.delete(entry.id);
			const transferred = await rc("core/transferred", { group }).catch(() => ({ transferred: [] }));
			entry.status = status.success ? "done" : "failed";
			entry.error = status.error || (stats.errors ? stats.lastError || `${stats.errors} errors` : "");
			entry.endedAt = new Date().toISOString();
			entry.duration = status.duration;
			entry.transfers = (transferred.transferred || []).slice(0, 100).map((t) => ({
				name: t.name, size: t.size, error: t.error || "", checked: !!t.checked,
			}));
			saveEntry(entry);
			if (entry.scheduleId) updateSchedule(entry.scheduleId, { lastStatus: entry.status });
		} catch (error) {
			console.error("following job", entry.jobid, error.message);
		}
	}, 500);
	watching.set(entry.id, timer);
}

// ---- Remotes and paths -------------------------------------------------------------

const NAME = /^[A-Za-z0-9_][A-Za-z0-9_. -]{0,40}$/;

// Paths of local remotes stay inside the app's Files folder.
function folderOf(path) {
	const full = resolve(FILES, String(path || "").replace(/^[/\\]+/, ""));
	if (full !== FILES && !full.startsWith(FILES + sep)) throw httpError(400, "the folder must be inside the app's Files folder");
	return full;
}

function httpError(status, message) {
	return Object.assign(new Error(message), { status });
}

async function remotes() {
	const dump = await rc("config/dump", {});
	return Object.entries(dump)
		.filter(([, value]) => value.type === "local")
		.map(([name, value]) => ({ name, type: value.type, folder: value.description || "" }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

async function fsOf(name, path = "") {
	const remote = (await remotes()).find((r) => r.name === name);
	if (!remote) throw httpError(404, `no remote "${name}"`);
	const base = folderOf(remote.folder);
	const inner = String(path || "").replace(/^[/\\]+/, "");
	const full = resolve(base, inner);
	if (full !== base && !full.startsWith(base + sep)) throw httpError(400, "the path leaves the remote's folder");
	return { remote, fs: `${name}:${full.replaceAll("\\", "/")}` };
}

// ---- Sync jobs ---------------------------------------------------------------------

async function ends(from, to) {
	const src = await fsOf(from?.remote, from?.path);
	const dst = await fsOf(to?.remote, to?.path);
	if (src.fs === dst.fs) throw httpError(400, "the source and the destination are the same folder");
	return { src, dst };
}

async function startSync(from, to, mode, trigger, scheduleId) {
	if (!["sync", "copy"].includes(mode)) throw httpError(400, "mode is sync or copy");
	const { src, dst } = await ends(from, to);
	const started = await rc(`sync/${mode}`, { srcFs: src.fs, dstFs: dst.fs, _async: true, createEmptySrcDirs: true });
	const entry = {
		id: `${Date.now()}-${started.jobid}`,
		jobid: started.jobid,
		mode,
		trigger,
		scheduleId: scheduleId || null,
		from: { remote: from.remote, path: from.path || "" },
		to: { remote: to.remote, path: to.path || "" },
		startedAt: new Date().toISOString(),
		status: "running",
		bytes: 0, files: 0, errors: 0, error: "",
	};
	saveEntry(entry);
	follow(entry);
	return entry;
}

// ---- Scheduled syncs (new feature) -------------------------------------------------

const SCHEDULES = join(DATA, "schedules.json");

function readSchedules() {
	try { return JSON.parse(readFileSync(SCHEDULES, "utf8")); } catch { return []; }
}

function writeSchedules(list) {
	const tmp = `${SCHEDULES}.tmp`;
	writeFileSync(tmp, JSON.stringify(list, null, 2));
	renameSync(tmp, SCHEDULES);
}

function updateSchedule(id, change) {
	writeSchedules(readSchedules().map((s) => (s.id === id ? { ...s, ...change } : s)));
}

async function runSchedule(schedule) {
	const running = readHistory().some((e) => e.scheduleId === schedule.id && e.status === "running");
	if (running) throw httpError(409, "this schedule is already running");
	const next = new Date(Date.now() + schedule.everyMinutes * 60000).toISOString();
	try {
		const job = await startSync(schedule.from, schedule.to, schedule.mode, "schedule", schedule.id);
		updateSchedule(schedule.id, { lastRun: job.startedAt, lastStatus: "running", nextRun: next });
		return job;
	} catch (error) {
		updateSchedule(schedule.id, { lastRun: new Date().toISOString(), lastStatus: `failed: ${error.message}`, nextRun: next });
		throw error;
	}
}

// Due schedules run while the app is open; one missed while it was closed runs
// once when it opens again.
setInterval(() => {
	const now = Date.now();
	for (const schedule of readSchedules()) {
		if (Date.parse(schedule.nextRun) <= now) runSchedule(schedule).catch((error) => console.error("schedule", schedule.id, error.message));
	}
}, 15000);

// ---- HTTP API ---------------------------------------------------------------------

const json = (body, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

async function body(req) {
	try { return await req.json(); } catch { return {}; }
}

const routes = {
	"GET /api/state": async () => {
		const version = await rc("core/version", {});
		return { version: version.version, remotes: await remotes(), filesFolder: FILES };
	},
	"POST /api/remotes": async (req) => {
		const { name, folder } = await body(req);
		if (!NAME.test(String(name || ""))) throw httpError(400, "a remote name has letters, digits, _, -, . or spaces (up to 40)");
		if ((await rc("config/listremotes", {})).remotes?.includes(name)) throw httpError(409, `remote "${name}" already exists`);
		const full = folderOf(folder);
		mkdirSync(full, { recursive: true });
		const relative = full === FILES ? "" : full.slice(FILES.length + 1).replaceAll("\\", "/");
		await rc("config/create", { name, type: "local", parameters: { description: relative }, opt: { nonInteractive: true } });
		return { remote: { name, type: "local", folder: relative } };
	},
	"DELETE /api/remotes": async (req) => {
		const { name } = await body(req);
		await fsOf(name);
		await rc("config/delete", { name });
		return { deleted: name };
	},
	"POST /api/list": async (req) => {
		const { remote, path } = await body(req);
		const { fs } = await fsOf(remote, "");
		const answer = await rc("operations/list", { fs, remote: String(path || "").replace(/^[/\\]+/, "") });
		const items = (answer.list || [])
			.map((i) => ({ name: i.Name, path: i.Path, isDir: i.IsDir, size: i.Size, modTime: i.ModTime }))
			.sort((a, b) => (b.isDir - a.isDir) || a.name.localeCompare(b.name));
		return { items };
	},
	"POST /api/mkdir": async (req) => {
		const { remote, path } = await body(req);
		const { fs } = await fsOf(remote, "");
		const clean = String(path || "").replace(/^[/\\]+/, "");
		if (!clean) throw httpError(400, "a folder name is needed");
		await rc("operations/mkdir", { fs, remote: clean });
		return { created: clean };
	},
	"POST /api/sync": async (req) => {
		const { from, to, mode = "sync" } = await body(req);
		return { job: await startSync(from, to, mode, "manual") };
	},
	// New feature: preview. Which files a sync or copy would copy, update or
	// delete, without changing anything (rclone operations/check).
	"POST /api/preview": async (req) => {
		const { from, to, mode = "sync" } = await body(req);
		if (!["sync", "copy"].includes(mode)) throw httpError(400, "mode is sync or copy");
		const { src, dst } = await ends(from, to);
		const answer = await rc("operations/check", { srcFs: src.fs, dstFs: dst.fs, combined: true }).catch((error) => {
			if (/directory not found/i.test(error.message)) throw httpError(404, error.message);
			throw error;
		});
		const pick = (mark) => (answer.combined || []).filter((l) => l.startsWith(mark + " ")).map((l) => l.slice(2));
		return {
			preview: {
				mode,
				copy: pick("+"),
				update: pick("*"),
				delete: mode === "sync" ? pick("-") : [],
				keep: mode === "copy" ? pick("-") : [],
				same: pick("=").length,
				errors: answer.error || [],
			},
		};
	},
	// New feature: search the files of a remote by name.
	"POST /api/search": async (req) => {
		const { remote, query } = await body(req);
		const words = String(query || "").trim().toLowerCase();
		if (!words) throw httpError(400, "type something to search for");
		const { fs } = await fsOf(remote, "");
		const answer = await rc("operations/list", { fs, remote: "", opt: { recurse: true } });
		const items = (answer.list || [])
			.filter((i) => i.Path.toLowerCase().includes(words))
			.slice(0, 200)
			.map((i) => ({ name: i.Name, path: i.Path, isDir: i.IsDir, size: i.Size, modTime: i.ModTime }));
		return { items };
	},
	// New feature: how many files a remote holds and how much space they take.
	"POST /api/size": async (req) => {
		const { remote } = await body(req);
		const { fs } = await fsOf(remote, "");
		const answer = await rc("operations/size", { fs });
		return { count: answer.count, bytes: answer.bytes };
	},
	// New feature: scheduled syncs, kept in the data folder.
	"GET /api/schedules": async () => ({ schedules: readSchedules() }),
	"POST /api/schedules": async (req) => {
		const { from, to, mode = "sync", everyMinutes } = await body(req);
		const every = Number(everyMinutes);
		if (!Number.isInteger(every) || every < 1 || every > 1440) throw httpError(400, "everyMinutes is a whole number from 1 to 1440");
		if (!["sync", "copy"].includes(mode)) throw httpError(400, "mode is sync or copy");
		await ends(from, to);
		const schedule = {
			id: `s${Date.now()}`,
			from: { remote: from.remote, path: from.path || "" },
			to: { remote: to.remote, path: to.path || "" },
			mode,
			everyMinutes: every,
			createdAt: new Date().toISOString(),
			nextRun: new Date(Date.now() + every * 60000).toISOString(),
			lastRun: null,
			lastStatus: null,
		};
		writeSchedules([...readSchedules(), schedule]);
		return { schedule };
	},
	"DELETE /api/schedules": async (req) => {
		const { id } = await body(req);
		const list = readSchedules();
		if (!list.some((s) => s.id === id)) throw httpError(404, `no schedule "${id}"`);
		writeSchedules(list.filter((s) => s.id !== id));
		return { deleted: id };
	},
	"POST /api/schedules/run": async (req) => {
		const { id } = await body(req);
		const schedule = readSchedules().find((s) => s.id === id);
		if (!schedule) throw httpError(404, `no schedule "${id}"`);
		return { job: await runSchedule(schedule) };
	},
	"POST /api/job": async (req) => {
		const { id } = await body(req);
		const entry = readHistory().find((e) => e.id === id);
		if (!entry) throw httpError(404, `no job "${id}"`);
		if (entry.status !== "running") return { job: entry };
		const stats = await rc("core/stats", { group: `job/${entry.jobid}` });
		return {
			job: entry,
			progress: {
				bytes: stats.bytes, totalBytes: stats.totalBytes, speed: stats.speed, eta: stats.eta,
				transfers: stats.transfers, totalTransfers: stats.totalTransfers, checks: stats.checks,
				errors: stats.errors, lastError: stats.lastError || "",
				transferring: (stats.transferring || []).map((t) => ({ name: t.name, percentage: t.percentage, size: t.size })),
			},
		};
	},
	"POST /api/stop": async (req) => {
		const { id } = await body(req);
		const entry = readHistory().find((e) => e.id === id);
		if (!entry || entry.status !== "running") throw httpError(404, "no running job with that id");
		await rc("job/stop", { jobid: entry.jobid });
		return { stopped: id };
	},
	"GET /api/history": async () => ({ history: readHistory() }),
	"DELETE /api/history": async () => {
		writeHistory(readHistory().filter((e) => e.status === "running"));
		return { cleared: true };
	},
};

firstStart();
closeUnfinished();
ready = startRclone();

Bun.serve({
	port: PORT,
	hostname: "127.0.0.1",
	async fetch(req) {
		const url = new URL(req.url);
		const route = routes[`${req.method} ${url.pathname}`];
		if (!route) return json({ error: "not found" }, 404);
		try {
			return json(await route(req));
		} catch (error) {
			return json({ error: error.message || String(error) }, error.status && error.status < 600 ? (error.status >= 400 ? error.status : 500) : 500);
		}
	},
});

function stop() {
	if (rcloneProcess) {
		rcloneProcess.removeAllListeners("exit");
		rcloneProcess.kill();
	}
	process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

console.log(`rclone app backend on ${PORT}, rclone at ${RCLONE}, data in ${DATA}`);
