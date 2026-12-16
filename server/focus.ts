// Parachute's focus mode, during a Skydive session only: the front app (lsappinfo, no permission) and its
// window title (System Events, the Accessibility permission archiving already has). Never a screenshot.
// Jev says which kind of work a window is, once per (app, title), after it stayed 5 s in front; the owner
// accepts a mode with one click, and a window of another mode turns the HUD caju. Capped per day.
import { createHash } from "node:crypto";
import { classifyFocus } from "./ai.ts";
import { OPENROUTER_API_KEY } from "./env.ts";
import {
	type Front,
	focusAllowed,
	focusKind,
	MODES,
	type Mode,
	NEVER_SEND,
	suggestMode,
} from "./parachute.ts";
import * as store from "./store.ts";

const DEBOUNCE = 5_000;
/** ZAP_FOCUS_NEVER: more bundle ids never sent to the model, comma-separated */
const NEVER = new Set([
	...NEVER_SEND,
	...(process.env.ZAP_FOCUS_NEVER ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean),
]);

async function out(cmd: string[], ms = 3000) {
	const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
	const t = setTimeout(() => p.kill(), ms);
	const text = await new Response(p.stdout).text();
	clearTimeout(t);
	return (await p.exited) === 0 ? text : "";
}

async function front(): Promise<Front | null> {
	const info = await out([
		"sh",
		"-c",
		'lsappinfo info -only name -only bundleid "$(lsappinfo front)"',
	]);
	const app = info.match(/"LSDisplayName"="([^"]*)"/)?.[1];
	const bundle = info.match(/"CFBundleIdentifier"="([^"]*)"/)?.[1] ?? "";
	if (!app) return null;
	const title = (
		await out([
			"osascript",
			"-e",
			'tell application "System Events" to tell (first process whose frontmost is true) to get name of front window',
		])
	).trim();
	return { app, bundle, title };
}

type Cur = { key: string; f: Front; since: number; mode: string | null | undefined };
let cur: Cur | null = null;
let fails = 0;
let failedAt = 0;
let busy = false;
/** the mode the owner accepted, for this session only */
let accepted: { session: number; mode: Mode } | null = null;
let offSince: number | null = null;

/** One poll, from skydive.ts's loop while a session is on. */
export async function poll(session: number) {
	if (busy) return;
	busy = true;
	try {
		const f = await front();
		if (!f) return;
		const now = Date.now();
		const key = `${f.bundle}\n${f.app}\n${f.title}`;
		if (cur?.key !== key) {
			cur = { key, f, since: now, mode: undefined };
			return;
		}
		if (cur.mode !== undefined || now - cur.since < DEBOUNCE) return;
		cur.mode = await classify(f);
		store.logFocus(session, f.app, cur.mode);
	} catch (e) {
		console.log(`focus: ${String(e).slice(0, 200)}`);
	} finally {
		busy = false;
	}
}

async function classify(f: Front): Promise<string | null> {
	const kind = focusKind(f, NEVER);
	if (kind !== "ask") return null;
	const hash = createHash("sha256").update(cur!.key).digest("hex");
	const hit = store.focusCached(hash);
	if (hit) return hit.mode;
	if (!OPENROUTER_API_KEY) return null;
	if (!focusAllowed(store.spendToday("focus"), fails, failedAt, Date.now())) return null;
	const r = await classifyFocus(f.app, f.title).catch(() => null);
	if (!r) {
		fails++;
		failedAt = Date.now();
		return null; // this window stays unclassified: no retry until it changes
	}
	fails = 0;
	store.spend("focus", 1, r.cost);
	store.saveFocusCache(hash, r.mode, r.p);
	return r.mode;
}

export function accept(session: number, mode: string | null) {
	accepted =
		mode && (MODES as readonly string[]).includes(mode) ? { session, mode: mode as Mode } : null;
	offSince = null;
}

export function status(session: number | null) {
	if (session == null) {
		accepted = null;
		cur = null;
		offSince = null;
		return null;
	}
	const mode = accepted?.session === session ? accepted.mode : null;
	const now = Date.now();
	const off = !!mode && !!cur?.mode && cur.mode !== mode;
	if (off) offSince ??= now;
	else offSince = null;
	return {
		/** the front window's mode (null = neutral, private, unclassified or no key) */
		front: cur ? { app: cur.f.app, mode: cur.mode ?? null } : null,
		mode,
		suggested: suggestMode(store.focusLog(session), now),
		off,
		offSince,
		noKey: !OPENROUTER_API_KEY,
		today: store.spendToday("focus"),
	};
}
