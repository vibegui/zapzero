// Parachute, pure: the session clock and the quota answer. No I/O, so it is testable (skydive.ts does the reading).

/** the Mac idle longer than this pauses the session timer */
export const IDLE_MS = 120_000;
/** one tick never adds more than this: a sleeping Mac or a stalled loop is not session time */
const MAX_STEP = 10_000;

export type Session = {
	id: number;
	start: number;
	/** time in use: running and the Mac not idle */
	activeMs: number;
	last: number;
	idle: boolean;
	/** % of the week used when it started; null = no quota reading then */
	pctStart: number | null;
};
export type Quota = {
	usedPercent: number;
	/** ms */
	resetsAt: number | null;
	windowMins: number | null;
	plan: string | null;
	/** when it was read */
	at: number;
};

/**
 * Pure: Skydive right now, from one look. "use" = a floating window of it on screen, or it is the front app with
 * a window on screen; "gone" = it quit, or no window of it is on screen (closing its window hands the front to
 * another app, so front alone can't tell); "away" = its window is still on screen behind another app (the grace
 * period applies). A window on another Space isn't on screen: leaving for that Space ends the session. layers = its on-screen windows' layers,
 * null = unknown (the window list failed): then front alone counts, as before.
 */
export function skydiveNow(
	running: boolean,
	front: boolean,
	layers: number[] | null,
): "use" | "away" | "gone" {
	if (!running) return "gone";
	if (layers == null) return front ? "use" : "away";
	if (layers.some((l) => l > 0)) return "use";
	if (!layers.includes(0)) return "gone";
	return front ? "use" : "away";
}

/** Pure: one poll. Starts a session when Skydive runs, adds time while the Mac is in use, ends it when Skydive quits. */
export function tick(
	s: Session | null,
	running: boolean,
	idleMs: number,
	now: number,
	pct: number | null,
): { session: Session | null; ended: Session | null } {
	if (!running) return { session: null, ended: s };
	if (!s)
		return {
			session: { id: 0, start: now, activeMs: 0, last: now, idle: false, pctStart: pct },
			ended: null,
		};
	const idle = idleMs >= IDLE_MS;
	const step = Math.max(0, Math.min(now - s.last, MAX_STEP));
	return {
		session: { ...s, activeMs: s.activeMs + (idle ? 0 : step), last: now, idle },
		ended: null,
	};
}

/** Pure: the `codex` bucket's primary window, or null when the answer doesn't look like one. */
export function parseQuota(r: unknown, now = Date.now()): Quota | null {
	const rl = (r as { rateLimits?: Record<string, unknown> } | null)?.rateLimits;
	const w = rl?.primary as
		| { usedPercent?: unknown; resetsAt?: unknown; windowDurationMins?: unknown }
		| undefined;
	if (typeof w?.usedPercent !== "number") return null;
	return {
		usedPercent: w.usedPercent,
		resetsAt: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : null,
		windowMins: typeof w.windowDurationMins === "number" ? w.windowDurationMins : null,
		plan: typeof rl?.planType === "string" ? rl.planType : null,
		at: now,
	};
}

// ---- focus (phase 2) ------------------------------------------------------------------------

export const MODES = ["inbox_zero", "codigo", "escrita", "reuniao", "livre"] as const;
export type Mode = (typeof MODES)[number];
export const MODE_LABEL: Record<Mode, string> = {
	inbox_zero: "inbox zero",
	codigo: "código",
	escrita: "escrita",
	reuniao: "reunião",
	livre: "livre",
};

/** Per day: at most this many classifications and dollars; this many failures in a row pause it for an hour. */
export const FOCUS_CAP = { calls: 300, cost: 0.05, fails: 5 };

/** Never classified, never alerted on: the tools of every mode (Skydive, zapzero itself). */
export const NEUTRAL = new Set(["com.openai.sky.dive", "dev.zapzero.app"]);
/** Never sent to the model: passwords, banks, private chats. Their title stays on the Mac. */
export const NEVER_SEND = new Set([
	"com.1password.1password",
	"com.agilebits.onepassword7",
	"com.bitwarden.desktop",
	"com.apple.keychainaccess",
	"com.apple.Passwords",
	"net.whatsapp.WhatsApp",
	"com.apple.MobileSMS",
	"ru.keepcoder.Telegram",
	"org.whispersystems.signal-desktop",
]);
/** A browser tab on a bank or a password manager is private too, whatever the browser. */
const PRIVATE_TITLE =
	/\b(banco|bank|ita[uú]|bradesco|nubank|santander|caixa|btg|xp invest|inter\b|c6 bank|1password|bitwarden|senha|password)/i;

export type Front = { app: string; bundle: string; title: string };

/** neutral = no mode, no alert; private = classified locally as "privado", never sent; else ask the model */
export function focusKind(f: Front, never = NEVER_SEND): "neutral" | "private" | "ask" {
	if (NEUTRAL.has(f.bundle)) return "neutral";
	if (never.has(f.bundle) || PRIVATE_TITLE.test(f.title)) return "private";
	return "ask";
}

/** Today's use against FOCUS_CAP. fails = failures in a row; failedAt = the last one. */
export function focusAllowed(
	day: { calls: number; cost: number },
	fails: number,
	failedAt: number,
	now: number,
) {
	if (day.calls >= FOCUS_CAP.calls || day.cost >= FOCUS_CAP.cost) return false;
	return fails < FOCUS_CAP.fails || now - failedAt > 3_600_000;
}

/** The mode with the most time in this session, from (at, mode) switches in order; neutral/private don't count. */
export function suggestMode(log: { at: number; mode: string | null }[], now: number): Mode | null {
	const ms = new Map<Mode, number>();
	for (let i = 0; i < log.length; i++) {
		const m = log[i]!.mode as Mode | null;
		if (!m || !MODES.includes(m)) continue;
		const end = log[i + 1]?.at ?? now;
		ms.set(m, (ms.get(m) ?? 0) + Math.max(0, end - log[i]!.at));
	}
	return [...ms].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// ---- the loop with Skydive (phase 6) --------------------------------------------------------

/**
 * Pure: when the week's quota runs out at the pace of the last readings (at ms, used %), or null when it
 * lasts until the reset (or there is no pace yet: under an hour of readings, or nothing spent).
 */
export function runsOutAt(
	readings: { at: number; used: number }[],
	resetsAt: number | null,
	now: number,
): number | null {
	const r = readings.filter((x) => x.at <= now).sort((a, b) => a.at - b.at);
	const first = r[0];
	const last = r.at(-1);
	if (!first || !last || last.at - first.at < 3_600_000 || last.used <= first.used) return null;
	const perMs = (last.used - first.used) / (last.at - first.at);
	const at = last.at + (100 - last.used) / perMs;
	return resetsAt != null && at >= resetsAt ? null : Math.round(at);
}

/** Pure: what a session did. perMin over time in use; spent = the week's % it used (null = no reading). */
export function summary(
	decided: number,
	activeMs: number,
	pctStart: number | null,
	pctEnd: number | null,
) {
	const min = activeMs / 60_000;
	return {
		decided,
		perMin: min >= 1 ? Math.round((decided / min) * 10) / 10 : null,
		spent: pctStart != null && pctEnd != null ? Math.max(0, pctEnd - pctStart) : null,
	};
}

/**
 * Pure: the session's pace from the quota's own %: minutes in use, % of the limit spent since the session
 * started, and when the limit runs out if that pace (per minute in use) continues. No projection under
 * 1 pp or 3 min (too little to mean anything); lastsToReset = the pace runs past the reset.
 */
export function sessionPace(
	pctStart: number | null,
	used: number | null,
	activeMs: number,
	now: number,
	resetsAt: number | null,
): { min: number; spent: number; endsAt: number | null; lastsToReset: boolean } | null {
	if (pctStart == null || used == null) return null;
	const spent = Math.max(0, used - pctStart);
	const base = { min: Math.floor(activeMs / 60_000), spent, endsAt: null, lastsToReset: false };
	if (spent < 1 || activeMs < 180_000) return base;
	const endsAt = Math.round(now + (Math.max(0, 100 - used) * activeMs) / spent);
	if (resetsAt != null && endsAt >= resetsAt) return { ...base, lastsToReset: true };
	return { ...base, endsAt };
}
