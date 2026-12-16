// Reply performance from /api/stats: the numbers the Desempenho screen, its sidebar entry and the strip share.
// Pure: no React, no DOM, so it is tested on made-up weeks.
import type { Week, Who } from "../server/stats.ts";
import type { Stats } from "./api.ts";

const pct = (num: number, den: number) => (den ? (100 * num) / den : null);
const median = (xs: number[]) => {
	const s = [...xs].sort((a, b) => a - b);
	return s.length ? s[s.length >> 1]! : null;
};

export type Perf = ReturnType<typeof perf>;

/**
 * The 13 whole weeks on screen; the last one is open. Each KPI is over the last 4 closed weeks, and `prev` is the
 * same window one week earlier, so "vs. last week" compares like with like. Unread is a count right now: no prev.
 */
export function perf(s: Stats) {
	// the oldest week in the 91-day window starts mid-week
	const weeks = [...new Set(Object.values(s.weeks).flatMap((l) => l.map((w) => w.week)))]
		.sort()
		.slice(-13);
	const idx = new Map(
		(Object.keys(s.weeks) as Who[]).map((who) => [
			who,
			new Map(s.weeks[who].map((w) => [w.week, w])),
		]),
	);
	const at = (who: Who, week: string): Week | undefined => idx.get(who)?.get(week);
	const n = weeks.length;
	/** 4 closed weeks, ending `back` weeks before the last closed one */
	const win = (back: number) => weeks.slice(Math.max(0, n - 5 - back), Math.max(0, n - 1 - back));
	const sum = (who: Who, ws: string[], f: (w: Week) => number) =>
		ws.reduce((t, w) => t + (at(who, w) ? f(at(who, w)!) : 0), 0);
	const rate = (who: Who, ws: string[]) =>
		pct(
			sum(who, ws, (w) => w.resp24h),
			sum(who, ws, (w) => w.cobrancas),
		);
	const med = (who: Who, ws: string[]) =>
		median(ws.map((w) => at(who, w)?.medianaH).filter((x): x is number => x != null));
	const leak = (ws: string[]) =>
		sum("conhecido", ws, (w) => w.semResposta) + sum("desconhecido", ws, (w) => w.semResposta);
	// a previous window needs 4 weeks of its own, or the delta compares a partial month
	const has = (back: number) => win(back).length === 4;
	const current = weeks.at(-1) ?? null;
	const closed = weeks.slice(0, -1);
	return {
		weeks,
		current,
		at,
		r24: {
			v: rate("conhecido", win(0)),
			prev: has(1) ? rate("conhecido", win(1)) : null,
			spark: closed.map((w) => {
				const k = at("conhecido", w);
				return k ? pct(k.resp24h, k.cobrancas) : null;
			}),
		},
		med: {
			v: med("conhecido", win(0)),
			prev: has(1) ? med("conhecido", win(1)) : null,
			week: current ? (at("conhecido", current)?.medianaH ?? null) : null,
			spark: closed.map((w) => at("conhecido", w)?.medianaH ?? null),
		},
		leak: {
			v: leak(win(0)),
			prev: has(1) ? leak(win(1)) : null,
			spark: closed.map((w) => leak([w])),
		},
		unread: {
			v: s.unread.conhecido + s.unread.desconhecido,
			groups: s.unread.grupo,
		},
		used: current ? Object.values(s.usage[current] ?? {}).reduce((t, x) => t + (x ?? 0), 0) : 0,
		/** for insights: the same 4 closed weeks */
		rate: (who: Who) => rate(who, win(0)),
		medOf: (who: Who) => med(who, win(0)),
		before: has(4) ? rate("conhecido", win(4)) : null,
		best: closed
			.slice(-12)
			.map((w) => {
				const k = at("conhecido", w);
				// a week with 1 or 2 turns is luck, not a best week
				return { w, p: k && k.cobrancas >= 5 ? pct(k.resp24h, k.cobrancas) : null };
			})
			.reduce<{ w: string; p: number } | null>(
				(b, x) => (x.p != null && (!b || x.p > b.p) ? { w: x.w, p: x.p } : b),
				null,
			),
	};
}

export type Insight =
	| { k: "faster"; who: "conhecido" | "desconhecido"; x: number }
	| { k: "trend"; pts: number }
	| { k: "best"; week: string; p: number }
	| { k: "groups"; p: number };

/** Sentences worth a line, from the numbers above only. Each needs both sides of its comparison. */
export function insights(p: Perf): Insight[] {
	const out: Insight[] = [];
	const c = p.medOf("conhecido");
	const u = p.medOf("desconhecido");
	if (c != null && u != null && c > 0 && u > 0) {
		const r = u / c;
		if (r >= 1.25) out.push({ k: "faster", who: "conhecido", x: r });
		else if (r <= 0.8) out.push({ k: "faster", who: "desconhecido", x: 1 / r });
	}
	if (p.r24.v != null && p.before != null && Math.round(p.r24.v - p.before) !== 0)
		out.push({ k: "trend", pts: Math.round(p.r24.v - p.before) });
	if (p.best) out.push({ k: "best", week: p.best.w, p: p.best.p });
	const g = p.rate("grupo");
	if (g != null) out.push({ k: "groups", p: g });
	return out;
}
