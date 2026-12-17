// Parachute: is Skydive in use, for how long, and how much of the week's quota is left. No AI, read-only:
// the front app and floating windows (no permission), the Mac's idle time (ioreg) and `codex app-server`'s rate limits.

import * as focus from "./focus.ts";
import {
	parseQuota,
	type Quota,
	runsOutAt,
	type Session,
	skydiveNow,
	summary,
	tick,
} from "./parachute.ts";
import * as store from "./store.ts";

export type { Quota, Session };

const CODEX = process.env.ZAP_CODEX ?? "codex";
const QUOTA_EVERY = 5 * 60_000;
async function out(cmd: string[], ms = 5000) {
	const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
	const t = setTimeout(() => p.kill(), ms);
	const text = await new Response(p.stdout).text();
	clearTimeout(t);
	return { code: await p.exited, text };
}

/** Skydive's bundle id. Config, for tests. */
const BUNDLE = process.env.ZAP_SKYDIVE_BUNDLE ?? "com.openai.sky.dive";
/** after Skydive leaves the front, the session waits this long before ending: a quick look at WhatsApp doesn't end it */
export const FRONT_GRACE_MS = 2 * 60_000;
let lastFront = 0;

/** Skydive's process name, as the window list shows it. Config, for tests. */
const OWNER = process.env.ZAP_SKYDIVE_PROC ?? "Skydive";
/** the layers of Skydive's on-screen windows (0 = normal, >0 = floating: what its shortcut opens). Window list owners and layers only: no permission, no titles. */
const LAYERS = `ObjC.import("CoreGraphics");const a=ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly,0));const r=[];for(let i=0;i<a.count;i++){const w=a.objectAtIndex(i);if(ObjC.unwrap(w.objectForKey("kCGWindowOwnerName"))===${JSON.stringify(OWNER)})r.push(ObjC.unwrap(w.objectForKey("kCGWindowLayer")))}JSON.stringify(r)`;

/**
 * Skydive in use (skydiveNow): its window in front (lsappinfo: no permission) or a floating window of it on
 * screen, now or less than FRONT_GRACE_MS ago. Running in the background doesn't count. Quitting it, or closing
 * its window while it is still the front app (macOS keeps a windowless app in front), ends the session now.
 */
export async function inUse(now = Date.now()) {
	const running = (await out(["lsappinfo", "find", `bundleid=${BUNDLE}`])).text.trim() !== "";
	const front = (await out(["lsappinfo", "front"])).text.trim();
	const info = front ? (await out(["lsappinfo", "info", "-only", "bundleid", front])).text : "";
	let layers: number[] | null = null;
	try {
		layers = JSON.parse((await out(["osascript", "-l", "JavaScript", "-e", LAYERS])).text);
	} catch {}
	const s = skydiveNow(running, info.includes(`"${BUNDLE}"`), layers);
	if (s === "use") lastFront = now;
	if (s === "gone") lastFront = 0;
	return lastFront > 0 && now - lastFront < FRONT_GRACE_MS;
}

/** ms since the last keyboard or mouse event; 0 when unknown (counts as in use) */
export async function idleMs() {
	const r = await out(["ioreg", "-c", "IOHIDSystem", "-d", "4", "-r", "-k", "HIDIdleTime"]);
	const ns = r.text.match(/"HIDIdleTime" = (\d+)/)?.[1];
	return ns ? Number(ns) / 1e6 : 0;
}

/**
 * `codex app-server`, JSON-RPC over stdio: initialize, then account/rateLimits/read. The API is experimental:
 * any surprise answers null and the panel says "sem dado". Never blocks: 15 s and the process is killed.
 */
export async function readQuota(): Promise<Quota | null> {
	let p: ReturnType<typeof Bun.spawn<"pipe", "pipe", "ignore">>;
	try {
		p = Bun.spawn([CODEX, "app-server"], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
	} catch {
		return null;
	}
	const kill = setTimeout(() => p.kill(), 15_000);
	try {
		for (const m of [
			{ id: 1, method: "initialize", params: { clientInfo: { name: "zapzero", version: "0" } } },
			{ method: "initialized" },
			{ id: 2, method: "account/rateLimits/read" },
		])
			p.stdin.write(`${JSON.stringify(m)}\n`);
		await p.stdin.flush();
		let buf = "";
		for await (const chunk of p.stdout) {
			buf += new TextDecoder().decode(chunk);
			const lines = buf.split("\n");
			buf = lines.pop() ?? "";
			for (const line of lines) {
				const m = JSON.parse(line) as { id?: number; result?: unknown };
				if (m.id === 2) return parseQuota(m.result);
			}
		}
		return null;
	} catch {
		return null;
	} finally {
		clearTimeout(kill);
		p.kill();
	}
}

// ---- the loop (serve only) -------------------------------------------------------------------

let current: Session | null = null;
let quotaReading = false;

export const quota = (): Quota | null => JSON.parse(store.kvGet("parachute:quota") ?? "null");

async function refreshQuota() {
	if (quotaReading) return;
	quotaReading = true;
	try {
		const q = await readQuota();
		if (q) {
			store.kvSet("parachute:quota", JSON.stringify(q));
			store.logQuota(q.at, q.usedPercent);
		}
	} finally {
		quotaReading = false;
	}
}

export const session = () => current;

/** The owner picks the session's focus mode (null = none). */
export function acceptFocus(mode: string | null) {
	if (!current) return false;
	focus.accept(current.id, mode);
	return true;
}

/** Polls every 2 s. A server restart mid-session picks the open session back up. */
export function start(onEnd?: (s: Session) => void) {
	const open = store.openSession();
	if (open && Date.now() - open.last < 5 * 60_000) current = { ...open, idle: false };
	else if (open) store.endSession(open.id, open.last, open.activeMs, quota()?.usedPercent ?? null);
	let busy = false;
	const loop = async () => {
		if (busy) return;
		busy = true;
		try {
			const running = await inUse();
			const idle = running ? await idleMs() : 0;
			const q = quota();
			const now = Date.now();
			const { session, ended } = tick(current, running, idle, now, q?.usedPercent ?? null);
			if (ended) {
				await refreshQuota(); // the % at the end of the session
				store.endSession(ended.id, now, ended.activeMs, quota()?.usedPercent ?? null);
				onEnd?.(ended);
			}
			if (session && !current) {
				session.id = store.startSession(session.start, session.pctStart);
				void refreshQuota();
			}
			// the first quota read lands a moment after the session starts
			if (session && session.pctStart == null && q && session.id) {
				session.pctStart = q.usedPercent;
				store.setSessionPct(session.id, q.usedPercent);
			}
			current = session;
			if (current && process.env.ZAP_FOCUS !== "0") void focus.poll(current.id);
			if (current && now - (store.sessionSavedAt(current.id) ?? 0) > 30_000)
				store.saveSession(current.id, current.last, current.activeMs);
			if (running && (!q || now - q.at > QUOTA_EVERY)) void refreshQuota();
		} catch (e) {
			console.log(`parachute: ${String(e).slice(0, 200)}`);
		} finally {
			busy = false;
		}
	};
	void loop();
	if (!quota()) void refreshQuota();
	return setInterval(() => void loop(), 2000);
}
/** The owner's cap per session, in % of the week (null = none). */
export const goal = (): number | null => JSON.parse(store.kvGet("parachute:goal") ?? "null");
export const setGoal = (pct: number | null) => store.kvSet("parachute:goal", JSON.stringify(pct));

const withSummary = (s: store.SessionRow) => ({
	...s,
	...summary(
		store.decidedBetween(s.start, s.end ?? Date.now()),
		s.active_ms,
		s.pct_start,
		s.pct_end,
	),
});

export function status() {
	return {
		running: current != null,
		session: current && {
			start: current.start,
			activeMs: current.activeMs,
			idle: current.idle,
			pctStart: current.pctStart,
		},
		quota: quota(),
		focus: focus.status(current?.id ?? null),
		last: store.lastSessions(1).map(withSummary)[0] ?? null,
		recent: store.lastSessions(10).map(withSummary),
		/** this session so far: decisions, per minute, % of the week spent */
		now:
			current &&
			summary(
				store.decidedBetween(current.start, Date.now()),
				current.activeMs,
				current.pctStart,
				quota()?.usedPercent ?? null,
			),
		goal: goal(),
		/** at the pace of the last 24 h of readings, when the week's quota runs out (null = it lasts) */
		runsOutAt: runsOutAt(
			store.quotaLog(Date.now() - 86_400_000),
			quota()?.resetsAt ?? null,
			Date.now(),
		),
	};
}
