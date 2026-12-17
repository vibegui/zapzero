import { expect, test } from "bun:test";
import type { Inbox, Item, RankedItem } from "./api.ts";
import { cellDate, level, waitGrid, waitingPeople } from "./waiting.ts";

// made-up people only
const now = new Date(2026, 11, 17, 15, 0).getTime(); // a Thursday
const at = (y: number, m: number, d: number, h = 10) => new Date(y, m, d, h).getTime();
const wa = (pk: number, name: string, waitingSince: number | null, group = false) =>
	({ pk, name, waitingSince, group }) as Item;
const cats = [
	{
		id: "urgente",
		label: "",
		items: [wa(1, "Ana Teste", at(2026, 11, 17, 9)), wa(2, "Grupo X", at(2026, 11, 16), true)],
	},
	{ id: "semana", label: "", items: [wa(3, "Bruno Teste", at(2026, 11, 15))] },
	{ id: "antigas", label: "", items: [wa(4, "Caio Teste", at(2026, 4, 2)), wa(5, "Dani", null)] },
	{ id: "acompanhar", label: "", items: [wa(6, "Eva (você perguntou)", at(2026, 11, 10))] },
	{ id: "outras", label: "", items: [wa(7, "Fora da caixa", at(2026, 11, 10))] },
] as Inbox["categories"];
const gm = (key: string, title: string, t: number | null) =>
	({ key, src: "gmail", title, at: t }) as RankedItem;

test("waiting = reply lists' DMs where they spoke last, plus ranked source items", () => {
	const p = waitingPeople(cats, {
		gmail: [gm("gmail:a", "Fulano Exemplo", at(2026, 11, 15, 18)), gm("gmail:b", "x", null)],
	});
	expect(p.map((x) => x.key)).toEqual(["wa:1", "wa:3", "wa:4", "gmail:a"]);
	expect(p[0]).toEqual({
		key: "wa:1",
		src: "wa",
		name: "Ana Teste",
		at: at(2026, 11, 17, 9),
		pk: 1,
	});
});

test("bucketing: one cell per day, Sunday first, today last, older ones apart", () => {
	const p = waitingPeople(cats, { gmail: [gm("gmail:a", "Fulano", at(2026, 11, 15, 18))] });
	const old = { key: "wa:9", src: "wa", name: "Velho", at: at(2025, 0, 3) };
	const g = waitGrid([...p, old], now);
	expect(new Date(g.start).getDay()).toBe(0);
	expect(g.days.length % 7).toBe(5); // Sunday..Thursday in the last column
	expect(cellDate(g.start, g.days.length - 1).getDate()).toBe(17);
	const on = (y: number, m: number, d: number) =>
		g.days.find((_, i) => cellDate(g.start, i).getTime() === new Date(y, m, d).getTime())!;
	expect(on(2026, 11, 17).map((x) => x.name)).toEqual(["Ana Teste"]);
	expect(on(2026, 11, 15).map((x) => x.name)).toEqual(["Bruno Teste", "Fulano"]);
	expect(on(2026, 4, 2).map((x) => x.name)).toEqual(["Caio Teste"]);
	expect(g.older.map((x) => x.name)).toEqual(["Velho"]);
	expect(g.total).toBe(5);
	expect(g.max).toBe(2);
	expect(g.oldest).toBe(at(2025, 0, 3));
	expect([0, 1, 2].map((n) => level(n, g.max))).toEqual([0, 2, 4]);
	expect(waitGrid([], now).oldest).toBeNull();
});
