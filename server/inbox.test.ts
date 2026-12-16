import { expect, test } from "bun:test";
import { hasTime } from "../web/slots.ts";
import {
	buildInbox,
	findPendingInvite,
	liveProposals,
	meetingCandidates,
	missedEvents,
	rankItems,
	type Snooze,
	snoozePreset,
	snoozeState,
	type Text,
} from "./inbox.ts";
import type { Decision, Proposal, Triage } from "./store.ts";
import type { Chat } from "./wa.ts";

const now = Date.UTC(2026, 10, 2);
const day = 86_400_000;
const chat = (pk: number, o: Partial<Chat> = {}): Chat => ({
	pk,
	group: false,
	jid: `${pk}@s.whatsapp.net`,
	name: `c${pk}`,
	phone: String(pk),
	saved: true,
	unread: 1,
	archived: false,
	pinned: false,
	lastPk: pk * 10,
	lastAt: now - day,
	lastMine: false,
	preview: "oi?",
	lastInAt: now - day,
	firstInAt: now - day,
	mine: 5,
	...o,
});
const tri = (pk: number, o: Partial<Triage> = {}): Triage => ({
	pk,
	last_pk: pk * 10,
	espera: "eles_esperam",
	resposta: "sim",
	p_sim: 0.9,
	categoria: "trabalho",
	urgencia: 3,
	acao: "responder",
	area: "clientes",
	area_ver: 1,
	tom: "incompleta",
	p_tom: 0.7,
	...o,
});

test("categorizes and ranks", () => {
	const chats = [
		chat(1),
		chat(2, { firstInAt: now - 20 * day, lastInAt: now - 20 * day, lastAt: now - 20 * day }),
		chat(3, { lastMine: true }),
		chat(4, { group: true, unread: 30 }),
		chat(5, { group: true, lastAt: now - 200 * day }),
		chat(6, { archived: true }),
		chat(7), // stale triage
		chat(8),
	];
	const t = new Map([
		[1, tri(1)],
		[2, tri(2, { urgencia: 1 })],
		[3, tri(3, { espera: "dono_espera", resposta: "nao", acao: "revisar" })],
		[7, tri(7, { last_pk: 1 })],
		[8, tri(8, { categoria: "empresa", espera: "ninguem", resposta: "nao", acao: "arquivar" })],
	]);
	const box = buildInbox(chats, t, new Map(), new Map(), now);
	expect(box.urgente.map((i) => i.pk)).toEqual([1]);
	expect(box.antigas.map((i) => i.pk)).toEqual([2]);
	expect(box.acompanhar.map((i) => i.pk)).toEqual([3]);
	expect(box.grupos.map((i) => i.pk)).toEqual([4]);
	expect(box.limpeza.map((i) => i.pk).sort()).toEqual([5, 8]);
	expect(box.semana.map((i) => i.pk)).toEqual([7]);
	expect(box.semana[0]?.reason).toBe("aguardando triagem");

	// a decision on the current last message hides it; a new message brings it back
	const dec = new Map<string, Decision>([
		["1:10", { pk: 1, last_pk: 10, kind: "reply", text: "ok", at: now }],
	]);
	expect(buildInbox(chats, t, new Map(), dec, now).urgente).toHaveLength(0);
	// ignored forever: out of the inbox even after a new message, still found by search ("outras")
	const ign = new Map<string, Decision>([
		["1:0", { pk: 1, last_pk: 0, kind: "ignore", text: null, at: now }],
	]);
	const later = chats.map((c) => (c.pk === 1 ? { ...c, lastPk: 99 } : c));
	const ignored = buildInbox(later, t, new Map(), ign, now);
	expect(
		Object.entries(ignored)
			.filter(([k]) => k !== "outras")
			.flatMap(([, items]) => items.map((i) => i.pk)),
	).not.toContain(1);
	expect(ignored.outras.map((i) => i.pk)).toContain(1);
	// every chat is somewhere, so search finds anyone
	expect(Object.values(box).flat().length).toBe(chats.length);
	const moved = chats.map((c) => (c.pk === 1 ? { ...c, lastPk: 11 } : c));
	expect(buildInbox(moved, t, new Map(), dec, now).semana.map((i) => i.pk)).toContain(1);
});

test("pending invite: e-mail after the owner agreed a time", () => {
	const msgs = [
		{ mine: false, at: 1, text: "Quinta 18h BRT funciona?" },
		{ mine: true, at: 2, text: "Quinta às 18h fica ótimo, marco aqui." },
		{ mine: true, at: 3, text: "qual email?" },
		{ mine: false, at: 4, text: "tudo otimo! Ana@Exemplo.com" },
		{ mine: false, at: 5, text: "tks!" },
	];
	expect(findPendingInvite(msgs, new Set(), hasTime)).toEqual({
		email: "ana@exemplo.com",
		agreed: "Quinta às 18h fica ótimo, marco aqui.",
		agreedAt: 2,
	});
	expect(findPendingInvite(msgs, new Set(["ana@exemplo.com"]), hasTime)).toBeNull();
	expect(findPendingInvite(msgs.slice(2), new Set(), hasTime)).toBeNull(); // no time agreed
});

test("liveProposals: latest per chat wins, a dismissed or own latest hides older ones, past pending drop out", () => {
	const p = (msg: number, pk: number, at: number, start: string, status = "pending", mine = 0) =>
		({
			msg,
			pk,
			at,
			mine,
			text: "",
			event: 1,
			confirmed: 0,
			title: "x",
			start,
			minutes: 60,
			status,
			result: null,
			event_id: null,
			guests: null,
		}) as Proposal;
	const now = new Date("2026-11-04T12:00").getTime();
	const list = [
		p(1, 10, 1, "2026-11-05T10:00"),
		p(2, 10, 2, "2026-11-06T15:00", "dismissed"),
		p(3, 20, 1, "2026-11-04T09:00"), // pending, already past
		p(4, 30, 1, "2026-11-04T09:00", "booked"), // booked stays
		p(5, 40, 2, "2026-11-07T10:00"),
		p(6, 40, 1, "2026-11-05T08:00"),
		p(7, 50, 2, "2026-11-08T10:00", "pending", 1), // the owner proposed: waiting on them
		p(8, 50, 1, "2026-11-07T10:00"),
		{ ...p(9, 60, 1, "2026-11-09T10:00", "pending", 1), confirmed: 1 }, // the owner confirmed: shows
	];
	expect(liveProposals(list, now).map((x) => x.msg)).toEqual([4, 5, 9]);
});

const prop = (o: Partial<Proposal> & { msg: number }): Proposal => ({
	pk: 1,
	at: 1,
	mine: 1,
	text: "fechado",
	event: 1,
	confirmed: 1,
	title: "Call",
	start: "2026-11-05T15:00",
	minutes: 30,
	status: "pending",
	result: null,
	event_id: null,
	guests: null,
	...o,
});

test("missedEvents: confirmed meetings with no calendar event, until found or dismissed", () => {
	const now = new Date("2026-11-04T12:00").getTime();
	const list = [
		prop({ msg: 1, pk: 1 }), // confirmed by the owner, not in the calendar: shows
		prop({ msg: 2, pk: 2, mine: 0 }), // they proposed, the owner's yes made it confirmed: shows
		prop({ msg: 3, pk: 3, status: "booked" }), // found in the calendar: gone
		prop({ msg: 4, pk: 4, status: "dismissed" }), // "Não é compromisso": gone
		prop({ msg: 5, pk: 5, status: "known" }), // "Já está na agenda": gone
		prop({ msg: 6, pk: 6, confirmed: 0 }), // an open proposal: not here
		prop({ msg: 7, pk: 7, start: "2026-11-04T09:00" }), // already past: gone
		prop({ msg: 8, pk: 8, status: "error" }), // booking failed: still missing, stays
		prop({ msg: 9, pk: 9, status: "booking", start: "2026-11-06T10:00" }), // being booked: stays
		// same chat and day: the later confirmation (new time) replaces the earlier one
		prop({ msg: 10, pk: 10, at: 1, start: "2026-11-07T10:00" }),
		prop({ msg: 11, pk: 10, at: 2, start: "2026-11-07T11:00" }),
		// same chat, another day: both
		prop({ msg: 12, pk: 10, at: 1, start: "2026-11-08T10:00" }),
		// a later open proposal that day doesn't hide the confirmed one; a later dismissal does
		prop({ msg: 13, pk: 13, at: 1 }),
		prop({ msg: 14, pk: 13, at: 2, confirmed: 0 }),
		prop({ msg: 15, pk: 15, at: 1 }),
		prop({ msg: 16, pk: 15, at: 2, status: "dismissed" }),
		prop({ msg: 17, pk: 17, confirmed: null }), // judged before confirmations existed: not here
	];
	expect(
		missedEvents(list, now)
			.map((x) => x.msg)
			.sort((a, b) => a - b),
	).toEqual([1, 2, 8, 9, 11, 12, 13]);
	expect(missedEvents(list, now)[0]!.start).toBe("2026-11-05T15:00"); // soonest first
});

test("meetingCandidates: a time, or a short yes after one; groups only the owner's; unseen; capped", () => {
	const h = 3_600_000;
	let id = 0;
	const m = (pk: number, mine: boolean, at: number, text: string, group = false): Text => ({
		msg: ++id,
		pk,
		mine,
		group,
		at: at * h,
		text,
	});
	const msgs = [
		m(1, false, 1, "bora almoçar amanhã 13h?"), // 1: a time, theirs
		m(1, true, 2, "fechado"), // 2: a yes after a time
		m(2, true, 3, "ok"), // 3: a yes with no time before it: no
		m(3, false, 4, "Reunião sexta 10h com o time", true), // 4: group, theirs: no
		m(3, true, 5, "pode ser, estarei lá 👍", true), // 5: group, the owner's yes after a time
		m(4, false, 10, "quinta às 9h?"), // 6
		m(4, true, 10 + 72, "beleza"), // 7: 3 days later: too far from the time
		m(5, true, 11, "perfeito, amanhã 18h então"), // 8: has its own time
		m(6, false, 12, "segunda 9h"), // 9
		m(6, false, 12.1, "okidoki"), // 10: not a yes word
	];
	const c = meetingCandidates(msgs, new Set(), 100);
	expect(c.map((x) => x.m.msg)).toEqual([1, 2, 5, 6, 8, 9]);
	expect(c.find((x) => x.m.msg === 2)!.context.map((x) => x.msg)).toEqual([1]);
	expect(c.find((x) => x.m.msg === 5)!.context.map((x) => x.msg)).toEqual([4]);
	// each message is looked at once, newest first under the cap
	expect(meetingCandidates(msgs, new Set([1, 2]), 2).map((x) => x.m.msg)).toEqual([8, 9]);
});

test("someone who asked again, or a direct question, is important or urgent", () => {
	const chats = [
		chat(1, { firstInAt: now - 5 * day, lastInAt: now - 2 * 3_600_000 }), // asked again
		chat(2, { firstInAt: now - 3 * day, lastInAt: now - 3 * day, lastAt: now - 3 * day }), // 3 days
		chat(3, { firstInAt: now - day }), // a direct question from a work contact
		chat(5, { firstInAt: now - day }), // no question, just something to react to: this week
		chat(4, { saved: false, firstInAt: now - 3 * day, lastInAt: now - 3 * day }), // not a contact
	];
	const t = new Map([1, 2, 3, 4].map((pk) => [pk, tri(pk, { urgencia: 1 })]));
	t.set(5, tri(5, { urgencia: 1, espera: "ninguem", resposta: "talvez" }));
	const box = buildInbox(chats, t, new Map(), new Map(), now);
	expect(box.urgente.map((i) => i.pk).sort()).toEqual([1, 2, 3]);
	expect(box.urgente.find((i) => i.pk === 1)?.reason).toBe("trabalho · perguntou de novo");
	expect(box.semana.map((i) => i.pk).sort()).toEqual([4, 5]);
});

test("a cut preview never ends in half an emoji (strict JSON parsers reject it)", () => {
	const c = chat(1, { archived: true, lastMine: true, preview: `${"a".repeat(79)}😀 tchau` });
	const item = buildInbox([c], new Map(), new Map(), new Map(), now).outras[0];
	expect(item?.preview).toBe("a".repeat(79));
});

test("review items carry motivos (facts apart from inferences), tone and the brief of their last message", () => {
	const brief = {
		contexto: "cliente",
		pedido: "revisar a proposta",
		pendente: "dizer se dá até sexta",
		decisao: "aceita o prazo de sexta?",
		em_jogo: "a entrega do mês",
		sinais: ["02/11: perguntou de novo"],
		proximo: "responder com o prazo",
		evidencia: "suficiente" as const,
	};
	const chats = [chat(1, { firstInAt: now - 3 * day }), chat(2)];
	const box = buildInbox(
		chats,
		new Map([
			[1, tri(1)],
			[2, tri(2)],
		]),
		new Map(),
		new Map(),
		now,
		new Map(),
		// chat 2's brief is for an older message: not shown
		new Map([
			[1, { ...brief, last_pk: 10 }],
			[2, { ...brief, last_pk: 19 }],
		]),
	);
	const one = box.urgente.find((i) => i.pk === 1)!;
	expect(one.brief?.decisao).toBe("aceita o prazo de sexta?");
	expect(one.tom).toEqual({ label: "incompleta", p: 0.7 });
	expect(one.firstInAt).toBe(now - 3 * day);
	expect(one.motivos.filter((m) => m.fato).map((m) => m.texto)).toContain(
		"sem resposta sua há 3 dias",
	);
	expect(one.motivos.filter((m) => !m.fato).map((m) => m.texto)).toContain("urgência: hoje");
	const two = Object.values(box)
		.flat()
		.find((i) => i.pk === 2)!;
	expect(two.brief).toBeNull();
});

test("other sources: decided and own-last items leave; urgent first, then the oldest", () => {
	const now = 100 * 86_400_000;
	const base = {
		src: "deco",
		title: "t",
		who: "pediu algo",
		preview: "",
		url: "https://x",
		mine: 0,
	};
	const list = [
		{ ...base, key: "deco:a", id: "a", rev: "1", at: now - 86_400_000 },
		{ ...base, key: "deco:b", id: "b", rev: "1", at: now - 10 * 86_400_000 },
		{ ...base, key: "deco:c", id: "c", rev: "2", at: now },
		{ ...base, key: "deco:d", id: "d", rev: "1", at: now, mine: 1 },
		{ ...base, key: "deco:e", id: "e", rev: "1", at: now },
	];
	const triage = new Map([
		["deco:a", { rev: "1", urgencia: 3, espera: "eles_esperam" }],
		["deco:b", { rev: "0", urgencia: 3, espera: "eles_esperam" }], // stale: an older revision
	]);
	const decided = new Map([
		["deco:c|1", {}], // decided an older revision: c is back
		["deco:e|0", {}], // ignored forever
	]);
	const r = rankItems(list, triage, decided, now);
	expect(r.map((i) => i.key)).toEqual(["deco:a", "deco:b", "deco:c"]);
	expect(r[0]!.urgencia).toBe(3);
	expect(r[1]!.urgencia).toBeNull();
	expect(r[1]!.reason).toContain("aguardando triagem");
});

// ---- snooze ----

const zz = (key: string, until: number, last_in: number | null): Snooze => ({
	key,
	until,
	last_in,
	at: now - day,
});

test("snooze: asleep until due, woke at the top for a day, then plain again", () => {
	const s = zz("wa:1", now + day, now - day);
	expect(snoozeState(undefined, now, now)).toBeNull();
	expect(snoozeState(s, now - day, now)).toBe("asleep");
	expect(snoozeState(s, now - day, now + day)).toBe("woke"); // due
	expect(snoozeState(s, now - day, now + 2 * day + 1)).toBeNull(); // woke over a day ago
	// a new incoming message after the snooze wakes it early
	expect(snoozeState(s, now - 60_000, now)).toBe("woke");
	// the same message it was snoozed on does not
	expect(snoozeState(s, now - day, now - 1)).toBe("asleep");
	// no incoming message ever, then one arrives
	expect(snoozeState(zz("wa:1", now + day, null), null, now)).toBe("asleep");
	expect(snoozeState(zz("wa:1", now + day, null), now - 1, now)).toBe("woke");
});

test("snooze: a chat leaves every list (outras too) and comes back first in its own", () => {
	const chats = [chat(1), chat(2), chat(3, { lastMine: true })];
	const triage = new Map([
		[1, tri(1)],
		[2, tri(2, { urgencia: 0, p_sim: 0.5 })],
	]);
	const asleep = new Map([
		["wa:1", zz("wa:1", now + day, now - day)],
		["wa:3", zz("wa:3", now + day, now - day)],
	]);
	const box = buildInbox(chats, triage, new Map(), new Map(), now, new Map(), new Map(), asleep);
	const all = Object.values(box).flat();
	expect(all.map((i) => i.pk)).toEqual([2]);
	// due: chat 2 outscores chat 1 by triage, but the woken chat goes first in the same list
	const woke = new Map([["wa:2", zz("wa:2", now - 60_000, now - day)]]);
	const back = buildInbox(chats, triage, new Map(), new Map(), now, new Map(), new Map(), woke);
	const list = Object.values(back).find((l) => l.some((i) => i.pk === 2))!;
	expect(list[0]!.pk).toBe(2);
	// early: a new message in chat 1 after its snooze
	const early = new Map([["wa:1", zz("wa:1", now + 7 * day, now - 2 * day)]]);
	const b2 = buildInbox(chats, triage, new Map(), new Map(), now, new Map(), new Map(), early);
	expect(
		Object.values(b2)
			.flat()
			.some((i) => i.pk === 1),
	).toBe(true);
});

test("snooze: source items leave the ranking until due or a newer message", () => {
	const base = { src: "gmail", title: "t", who: "x", preview: "", url: "https://x", mine: 0 };
	const list = [
		{ ...base, key: "gmail:a", id: "a", rev: "1", at: now - day },
		{ ...base, key: "gmail:b", id: "b", rev: "1", at: now - 2 * day },
	];
	const keys = (m: Map<string, Snooze>) =>
		rankItems(list, new Map(), new Map(), now, m).map((i) => i.key);
	expect(keys(new Map([["gmail:a", zz("gmail:a", now + day, now - day)]]))).toEqual(["gmail:b"]);
	// gmail:b woke (due): first, ahead of a
	expect(keys(new Map([["gmail:b", zz("gmail:b", now - 1, now - 2 * day)]]))).toEqual([
		"gmail:b",
		"gmail:a",
	]);
	// a newer message than the one snoozed on brings it back early
	expect(keys(new Map([["gmail:a", zz("gmail:a", now + day, now - 3 * day)]]))).toContain(
		"gmail:a",
	);
});

test("snooze presets: local 9:00, next Monday is never today", () => {
	const wed = new Date(2026, 11, 16, 15, 30).getTime(); // a Wednesday
	const at = (p: Parameters<typeof snoozePreset>[0], from = wed) => new Date(snoozePreset(p, from));
	expect([at("amanha").getDate(), at("amanha").getHours()]).toEqual([17, 9]);
	expect(at("3dias").getDate()).toBe(19);
	expect([at("segunda").getDay(), at("segunda").getDate()]).toEqual([1, 21]);
	expect(at("2semanas").getDate()).toBe(30);
	const mon = new Date(2026, 11, 21, 8).getTime();
	expect(at("segunda", mon).getDate()).toBe(28);
});
