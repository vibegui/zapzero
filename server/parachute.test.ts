import { expect, test } from "bun:test";
import {
	focusAllowed,
	focusKind,
	IDLE_MS,
	parseQuota,
	runsOutAt,
	sessionPace,
	skydiveNow,
	suggestMode,
	summary,
	tick,
} from "./parachute.ts";

test("a session starts with Skydive, counts only time in use, ends when it quits", () => {
	let r = tick(null, true, 0, 1000, 92);
	expect(r.session).toMatchObject({ start: 1000, activeMs: 0, pctStart: 92 });
	r = tick(r.session, true, 0, 3000, 92);
	expect(r.session?.activeMs).toBe(2000);
	r = tick(r.session, true, IDLE_MS, 5000, 92); // idle: paused
	expect(r.session).toMatchObject({ activeMs: 2000, idle: true });
	r = tick(r.session, true, 0, 3_600_000, 92); // the Mac slept: one step is capped
	expect(r.session?.activeMs).toBe(12_000);
	const end = tick(r.session, false, 0, 3_602_000, 92);
	expect(end.session).toBeNull();
	expect(end.ended?.activeMs).toBe(12_000);
	expect(tick(null, false, 0, 1, null)).toEqual({ session: null, ended: null });
});

test("quota: the codex bucket's primary window, null on anything else", () => {
	const q = parseQuota(
		{
			rateLimits: {
				planType: "plus",
				primary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1_800_000_000 },
			},
		},
		5,
	);
	expect(q).toEqual({
		usedPercent: 40,
		resetsAt: 1_800_000_000_000,
		windowMins: 10080,
		plan: "plus",
		at: 5,
	});
	expect(parseQuota(null)).toBeNull();
	expect(parseQuota({ rateLimits: { primary: {} } })).toBeNull();
	expect(parseQuota({ error: "x" })).toBeNull();
});

test("focus: neutral tools, private apps and tabs never go to the model", () => {
	expect(focusKind({ app: "Skydive", bundle: "com.openai.sky.dive", title: "x" })).toBe("neutral");
	expect(focusKind({ app: "1Password", bundle: "com.1password.1password", title: "" })).toBe(
		"private",
	);
	expect(focusKind({ app: "WhatsApp", bundle: "net.whatsapp.WhatsApp", title: "Ana" })).toBe(
		"private",
	);
	expect(focusKind({ app: "Chrome", bundle: "com.google.Chrome", title: "Nubank - extrato" })).toBe(
		"private",
	);
	expect(focusKind({ app: "Chrome", bundle: "com.google.Chrome", title: "PR #12 · GitHub" })).toBe(
		"ask",
	);
});

test("focus: daily caps and a pause after 5 failures in a row", () => {
	expect(focusAllowed({ calls: 0, cost: 0 }, 0, 0, 1)).toBe(true);
	expect(focusAllowed({ calls: 300, cost: 0 }, 0, 0, 1)).toBe(false);
	expect(focusAllowed({ calls: 1, cost: 0.05 }, 0, 0, 1)).toBe(false);
	expect(focusAllowed({ calls: 1, cost: 0 }, 5, 1000, 2000)).toBe(false);
	expect(focusAllowed({ calls: 1, cost: 0 }, 5, 1000, 1000 + 3_600_001)).toBe(true);
});

test("focus: the suggested mode is where the session spent most time", () => {
	const log = [
		{ at: 0, mode: "codigo" },
		{ at: 1000, mode: "livre" },
		{ at: 1500, mode: null },
		{ at: 2000, mode: "inbox_zero" },
	];
	expect(suggestMode(log, 5000)).toBe("inbox_zero");
	expect(suggestMode(log, 2500)).toBe("codigo");
	expect(suggestMode([], 1)).toBeNull();
});

test("pace: the quota runs out before the reset at this pace, or null", () => {
	const h = 3_600_000;
	const r = [
		{ at: 0, used: 50 },
		{ at: 2 * h, used: 60 },
	];
	expect(runsOutAt(r, 100 * h, 2 * h)).toBe(10 * h); // 5%/h: 40% left = 8 h more
	expect(runsOutAt(r, 5 * h, 2 * h)).toBeNull(); // resets first
	expect(
		runsOutAt(
			[
				{ at: 0, used: 50 },
				{ at: h / 2, used: 60 },
			],
			null,
			h,
		),
	).toBeNull(); // under an hour
	expect(
		runsOutAt(
			[
				{ at: 0, used: 50 },
				{ at: 2 * h, used: 50 },
			],
			null,
			2 * h,
		),
	).toBeNull();
});

test("session summary: decisions per minute in use and the week's % spent", () => {
	expect(summary(12, 20 * 60_000, 40, 46)).toEqual({ decided: 12, perMin: 0.6, spent: 6 });
	expect(summary(3, 30_000, null, 50)).toEqual({ decided: 3, perMin: null, spent: null });
});

test("session pace: % of the limit since the start, and when it runs out at that pace", () => {
	const now = 1_000_000_000;
	const min = 60_000;
	expect(sessionPace(null, 40, 10 * min, now, null)).toBeNull();
	expect(sessionPace(30, null, 10 * min, now, null)).toBeNull();
	// too little to project: under 1 pp, or under 3 min
	expect(sessionPace(30, 30.5, 20 * min, now, null)).toEqual({
		min: 20,
		spent: 0.5,
		endsAt: null,
		lastsToReset: false,
	});
	expect(sessionPace(30, 32, 2 * min, now, null)?.endsAt).toBeNull();
	// 4 pp in 20 min = 0.2 pp/min; 66 left = 330 min
	expect(sessionPace(30, 34, 20 * min, now, null)).toEqual({
		min: 20,
		spent: 4,
		endsAt: now + 330 * min,
		lastsToReset: false,
	});
	// past the reset: it lasts until the reset
	expect(sessionPace(30, 34, 20 * min, now, now + 60 * min)).toEqual({
		min: 20,
		spent: 4,
		endsAt: null,
		lastsToReset: true,
	});
	// the % went down (the window reset mid-session): nothing spent, no projection
	expect(sessionPace(90, 2, 20 * min, now, null)?.spent).toBe(0);
});

test("Skydive quit or its window closed ends the session now; behind another app it is only away", () => {
	expect(skydiveNow(false, false, [])).toBe("gone");
	expect(skydiveNow(true, true, [])).toBe("gone"); // window closed, the app still in front
	expect(skydiveNow(true, true, [0])).toBe("use");
	expect(skydiveNow(true, false, [3])).toBe("use"); // its floating window
	expect(skydiveNow(true, false, [])).toBe("gone"); // window closed, another app took the front
	expect(skydiveNow(true, false, [0])).toBe("away"); // its window behind another app
	expect(skydiveNow(true, true, null)).toBe("use"); // window list failed: front alone counts
});
