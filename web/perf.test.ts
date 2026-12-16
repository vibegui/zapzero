import { expect, test } from "bun:test";
import type { Week } from "../server/stats.ts";
import type { Stats } from "./api.ts";
import { insights, perf } from "./perf.ts";

// made-up weeks: 10 turns a week, answered in 24 h a little more each week
const mondays = Array.from({ length: 13 }, (_, i) => {
	const d = new Date(2026, 8, 7 + 7 * i);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
});
const wk = (week: string, i: number, lag: number): Week => ({
	week,
	recebidas: 30,
	enviadas: 20,
	cobrancas: 10,
	resp24h: Math.min(10, 3 + (i >> 1)),
	resp7d: 10,
	semResposta: i % 3,
	medianaH: lag,
});
const s: Stats = {
	weeks: {
		conhecido: mondays.map((w, i) => wk(w, i, 2)),
		desconhecido: mondays.map((w, i) => wk(w, i, 6)),
		grupo: [],
	},
	usage: { [mondays[12]!]: { reply: 3, archive: 2 } },
	unread: { conhecido: 4, desconhecido: 1, grupo: 9 },
};

test("KPIs are over the last 4 closed weeks, prev is the window one week earlier", () => {
	const p = perf(s);
	expect(p.current).toBe(mondays[12]!);
	// closed weeks 8..11: resp24h 7,7,8,8 of 40
	expect(p.r24.v).toBe(75);
	// weeks 7..10: 6,7,7,8
	expect(p.r24.prev).toBe(70);
	expect(p.med.v).toBe(2);
	// semResposta i%3 for 8..11 = 2,0,1,2, twice (contacts + unknown)
	expect(p.leak.v).toBe(10);
	expect(p.unread).toEqual({ v: 5, groups: 9 });
	expect(p.used).toBe(5);
	expect(p.r24.spark).toHaveLength(12);
});

test("insights compare like with like and need both sides", () => {
	const ins = insights(perf(s));
	expect(ins).toContainEqual({ k: "faster", who: "conhecido", x: 3 });
	// weeks 4..7 = 5,5,6,6 of 40 = 55%
	expect(ins).toContainEqual({ k: "trend", pts: 20 });
	expect(ins.find((i) => i.k === "groups")).toBeUndefined();
	// one week of data: no prev, no trend, no best
	const one = perf({
		...s,
		weeks: { conhecido: [wk(mondays[0]!, 0, 1)], desconhecido: [], grupo: [] },
	});
	expect(one.r24.prev).toBeNull();
	expect(insights(one)).toEqual([]);
});
