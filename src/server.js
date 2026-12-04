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
		if (!["sync", "copy"].includes(mode)) throw httpError(400, "mode is sync or copy");
		const src = await fsOf(from?.remote, from?.path);
		const dst = await fsOf(to?.remote, to?.path);
		if (src.fs === dst.fs) throw httpError(400, "the source and the destination are the same folder");
		const started = await rc(`sync/${mode}`, { srcFs: src.fs, dstFs: dst.fs, _async: true, createEmptySrcDirs: true });
		const entry = {
			id: `${Date.now()}-${started.jobid}`,
			jobid: started.jobid,
			mode,
			from: { remote: from.remote, path: from.path || "" },
			to: { remote: to.remote, path: to.path || "" },
			startedAt: new Date().toISOString(),
			status: "running",
			bytes: 0, files: 0, errors: 0, error: "",
		};
		saveEntry(entry);
		follow(entry);
		return { job: entry };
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
