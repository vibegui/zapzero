import { expect, test } from "bun:test";
import { IDLE_MS, parseQuota, tick } from "./parachute.ts";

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
