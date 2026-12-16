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
