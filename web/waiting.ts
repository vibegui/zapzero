// "Esquecidas": who is waiting on the owner, drawn on the day of their last message (a GitHub-style year grid).
// Pure: no React, no DOM, so it is tested on made-up people.
import { REPLY_CATEGORIES } from "../server/inbox.ts";
import type { Inbox, RankedItem } from "./api.ts";

export type Waiting = { key: string; src: string; name: string; at: number; pk?: number };

/**
 * The inbox's own "waiting on you": WhatsApp DMs in the reply lists (urgente, semana, antigas) where they spoke
 * last, plus every ranked deco.chat/Gmail item. Archived, decided, ignored and snoozed ones are already out.
 */
export function waitingPeople(
	cats: Inbox["categories"],
	items: Record<string, RankedItem[]>,
): Waiting[] {
	const wa = cats
		.filter((c) => REPLY_CATEGORIES.includes(c.id))
		.flatMap((c) => c.items)
		.filter((i) => !i.group && i.waitingSince != null)
		.map((i) => ({ key: `wa:${i.pk}`, src: "wa", name: i.name, at: i.waitingSince!, pk: i.pk }));
	const rest = Object.values(items)
		.flat()
		.filter((i) => i.at != null)
		.map((i) => ({ key: i.key, src: i.src, name: i.title, at: i.at! }));
	return [...wa, ...rest];
}

const DAY = 86_400_000;
/** calendar days since the epoch in local time: DST-proof */
const dayNo = (ms: number) => {
	const d = new Date(ms);
	return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
};

/**
 * Cell i is the day `start + i`: column i / 7 (a week, Sunday first), row i % 7. The last cell is today.
 * People before the first week (the year shown) go to `older`, still counted in the total.
 */
export function waitGrid(people: Waiting[], now: number) {
	const today = new Date(now);
	today.setHours(0, 0, 0, 0);
	const start = new Date(today);
	start.setDate(start.getDate() - 364);
	start.setDate(start.getDate() - start.getDay());
	const first = dayNo(start.getTime());
	const days: Waiting[][] = Array.from({ length: dayNo(now) - first + 1 }, () => []);
	const older: Waiting[] = [];
	for (const p of [...people].sort((a, b) => a.at - b.at)) {
		const i = dayNo(p.at) - first;
		if (i < 0) older.push(p);
		else days[Math.min(i, days.length - 1)]!.push(p);
	}
	const max = Math.max(0, ...days.map((d) => d.length));
	return {
		start: start.getTime(),
		days,
		older,
		max,
		total: people.length,
		oldest: people.length ? Math.min(...people.map((p) => p.at)) : null,
	};
}

/** 0 = nobody; 1..4 = share of the busiest day, so one bad day doesn't wash out the rest */
export const level = (n: number, max: number) => (n ? Math.max(1, Math.ceil((4 * n) / max)) : 0);

/** the date of cell i */
export const cellDate = (start: number, i: number) => {
	const d = new Date(start);
	d.setDate(d.getDate() + i);
	return d;
};
