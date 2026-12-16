// Pure: chats + triage + drafts + decisions -> ranked categories. No I/O, so it is testable.
import type { Brief, Decision, Draft, Proposal, Triage } from "./store.ts";
import type { Chat } from "./wa.ts";

export const CATEGORIES = [
	{ id: "urgente", label: "Importante ou urgente" },
	{ id: "semana", label: "Essa semana" },
	{ id: "antigas", label: "Mais de uma semana" },
	{ id: "acompanhar", label: "Você está esperando" },
	{ id: "grupos", label: "Grupos e lazer" },
	{ id: "limpeza", label: "Limpeza" },
	/** every other chat (answered, archived, decided), newest first: only for search, not in the menu */
	{ id: "outras", label: "Fora da caixa" },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]["id"];
/** categories whose items get a drafted reply */
export const REPLY_CATEGORIES: CategoryId[] = ["urgente", "semana", "antigas"];
/** the lists the owner reviews every day; each of their DMs gets a brief */
export const REVIEW_CATEGORIES: CategoryId[] = ["urgente", "semana", "antigas", "acompanhar"];

/** One thing that put a chat in its list. fato = read from the chat; otherwise a classifier's inference. */
export type Motivo = { texto: string; fato: boolean };

export type Item = {
	pk: number;
	lastPk: number | null;
	group: boolean;
	name: string;
	phone: string | null;
	saved: boolean;
	category: CategoryId;
	score: number;
	reason: string;
	unread: number;
	lastAt: number | null;
	waitingSince: number | null;
	/** their first message after the owner last spoke: how long the ask has been open */
	firstInAt: number | null;
	preview: string;
	draft: string | null;
	triaged: boolean;
	/** area id (clientes, hiring…) from triage; null for groups and untriaged chats */
	area: string | null;
	/** they sent an e-mail for a call the owner agreed to, and no zapzero event invites it yet */
	invite: PendingInvite | null;
	/** what put it in this list, facts and inferences apart; empty when not triaged */
	motivos: Motivo[];
	/** how the chat reads, with the classifier's probability; null before triage */
	tom: { label: string; p: number } | null;
	/** brief for this exact last message, or null (not made yet, or a newer message arrived) */
	brief: Brief | null;
};

export type PendingInvite = { email: string; agreed: string; agreedAt: number };

const DAY = 86_400_000;
const REL: Record<Triage["categoria"], number> = {
	trabalho: 3,
	pessoal: 3,
	servico: 2,
	desconhecido: 1,
	empresa: 0,
	golpe: -2,
};
const CAT_LABEL: Record<Triage["categoria"], string> = {
	trabalho: "trabalho",
	pessoal: "pessoal",
	servico: "serviço",
	desconhecido: "desconhecido",
	empresa: "empresa",
	golpe: "golpe",
};

export function buildInbox(
	chats: Chat[],
	triage: Map<number, Triage>,
	drafts: Map<number, Draft>,
	decided: Map<string, Decision>,
	now = Date.now(),
	invites: Map<number, PendingInvite> = new Map(),
	briefs: Map<number, Brief & { last_pk: number }> = new Map(),
	snoozed: Map<string, Snooze> = new Map(),
): Record<CategoryId, Item[]> {
	const out = Object.fromEntries(CATEGORIES.map((c) => [c.id, [] as Item[]])) as Record<
		CategoryId,
		Item[]
	>;
	const baseOf = (c: Chat) => {
		const d = drafts.get(c.pk);
		const t = triage.get(c.pk);
		const b = briefs.get(c.pk);
		const fresh = !!t && t.last_pk === c.lastPk;
		let brief: Brief | null = null;
		if (b && b.last_pk === c.lastPk) {
			const { last_pk: _, ...rest } = b;
			brief = rest;
		}
		return {
			pk: c.pk,
			lastPk: c.lastPk,
			group: c.group,
			name: c.name,
			phone: c.phone,
			saved: c.saved,
			unread: c.unread,
			lastAt: c.lastAt,
			waitingSince: c.lastMine ? null : c.lastInAt,
			firstInAt: c.lastMine ? null : c.firstInAt,
			preview: c.preview || "(o Mac só sincronizou os últimos ~3 meses: sem texto desta conversa)",
			draft: d && d.last_pk === c.lastPk ? d.text : null,
			triaged: false,
			area: c.group ? null : (triage.get(c.pk)?.area ?? null),
			invite: null as PendingInvite | null,
			motivos: fresh && !c.group ? motivos(c, t!, now) : [],
			tom: fresh && t!.tom ? { label: t!.tom, p: t!.p_tom ?? 0 } : null,
			brief,
		};
	};
	// snoozed chats leave every list (outras too); woken ones go to the top of theirs
	const asleep = new Set<number>();
	const woke = new Set<number>();
	for (const c of chats) {
		const z = snoozeState(snoozed.get(`wa:${c.pk}`), c.lastInAt, now);
		if (z === "asleep") {
			asleep.add(c.pk);
			continue;
		}
		if (z === "woke") woke.add(c.pk);
		if (c.archived) continue;
		if (decided.has(`${c.pk}:0`)) continue; // ignored forever
		if (c.lastPk != null && decided.has(`${c.pk}:${c.lastPk}`)) continue;
		const age = c.lastAt ? (now - c.lastAt) / DAY : 9999;
		const waitAge = c.lastInAt ? (now - c.lastInAt) / DAY : age;
		const base = baseOf(c);
		const put = (category: CategoryId, score: number, reason: string, triaged = false) =>
			out[category].push({ ...base, category, score, reason, triaged });

		if (c.group) {
			if (c.pinned) {
				if (c.unread > 0) put("grupos", 100 + c.unread, "fixado");
			} else if (age >= 30)
				put("limpeza", age, c.mine === 0 ? "grupo parado, você nunca escreveu" : "grupo parado");
			else if (c.unread > 0)
				put(
					"grupos",
					Math.log2(1 + c.unread) + Math.min(Math.log2(1 + c.mine), 4) - age / 7,
					`${c.unread} não lidas`,
				);
			continue;
		}

		if (c.lastPk == null) {
			if (!c.pinned && age >= 90) put("limpeza", age, "sem mensagens sincronizadas há 90+ dias");
			continue;
		}
		// a pending invite beats triage: "tks!" after the e-mail reads as closed, but the owner still owes the invite
		const inv = invites.get(c.pk);
		if (inv) {
			out.urgente.push({
				...base,
				invite: inv,
				category: "urgente",
				score: 100,
				reason: `convite pendente: mandou ${inv.email}`,
				triaged: true,
			});
			continue;
		}
		const t = triage.get(c.pk);
		if (!t || t.last_pk !== c.lastPk) {
			// not triaged yet for this last message: only surface it if they spoke last
			if (!c.lastMine)
				put(waitAge <= 7 ? "semana" : "antigas", 1 - waitAge / 30, "aguardando triagem");
			continue;
		}
		const rel = REL[t.categoria];
		const score =
			2 * t.urgencia +
			3 * t.p_sim +
			(t.espera === "eles_esperam" ? 2 : 0) +
			rel +
			Math.min(Math.log2(1 + c.mine), 3) +
			(c.saved ? 1 : 0);
		const needsReply =
			!c.lastMine &&
			(t.espera === "eles_esperam" ||
				t.resposta === "sim" ||
				(t.resposta === "talvez" && t.acao === "responder"));
		const label = CAT_LABEL[t.categoria];
		if (needsReply && rel > 0) {
			// waiting since their first unanswered message; asking again a day later = they need it
			const waited = c.firstInAt ? (now - c.firstInAt) / DAY : waitAge;
			const askedAgain = rel >= 2 && c.firstInAt != null && c.lastInAt! - c.firstInAt >= 0.8 * DAY;
			const ignoredQuestion = t.resposta === "sim" && rel === 3 && c.saved && waited <= 14;
			const urgent =
				(t.urgencia >= 2 && waitAge <= 7) || (askedAgain && waited <= 21) || ignoredQuestion;
			const why =
				askedAgain && waited <= 21
					? `${label} · perguntou de novo`
					: ignoredQuestion
						? waited >= 2
							? `${label} · esperando há ${Math.floor(waited)} dias`
							: `${label} · pergunta direta`
						: label;
			put(urgent ? "urgente" : waitAge <= 7 ? "semana" : "antigas", score, why, true);
		} else if (t.espera === "dono_espera" || t.acao === "revisar") {
			put(
				"acompanhar",
				score,
				t.espera === "dono_espera" ? `${label} · você perguntou` : `${label} · revisar`,
				true,
			);
		} else if (t.acao === "arquivar" && !c.pinned && t.espera !== "eles_esperam") {
			const why =
				t.categoria === "empresa" || t.categoria === "golpe"
					? `${label} · nada a fazer`
					: !c.saved && c.mine === 0
						? "fora da agenda, você nunca respondeu"
						: `${label} · conversa encerrada`;
			put("limpeza", age, why, true);
		}
	}
	const placed = new Set([
		...asleep,
		...Object.values(out).flatMap((items) => items.map((i) => i.pk)),
	]);
	for (const c of chats)
		if (!placed.has(c.pk))
			out.outras.push({
				...baseOf(c),
				// 1000+ of these ride every inbox poll; never cut an emoji in half (a lone surrogate breaks strict JSON parsers)
				preview: c.preview.slice(0, 80).replace(/[\ud800-\udbff]$/, ""),
				category: "outras",
				score: c.lastAt ?? 0,
				reason: c.archived ? "arquivada" : c.lastMine ? "você respondeu" : "",
			});
	const top = (pk: number) => (woke.has(pk) ? 1 : 0);
	for (const items of Object.values(out))
		items.sort((a, b) => top(b.pk) - top(a.pk) || b.score - a.score);
	return out;
}

const URG = ["nenhuma", "baixa", "esta semana", "hoje"];
const pct = (p: number) => `${Math.round(p * 100)}%`;

/** The signals behind a chat's place, readable by the owner and by an agent: facts first, then inferences. */
export function motivos(c: Chat, t: Triage, now: number): Motivo[] {
	const out: Motivo[] = [];
	const fato = (texto: string) => out.push({ texto, fato: true });
	const inf = (texto: string) => out.push({ texto, fato: false });
	if (!c.lastMine && c.firstInAt) {
		const d = Math.floor((now - c.firstInAt) / DAY);
		fato(
			d >= 1 ? `sem resposta sua há ${d} dia${d > 1 ? "s" : ""}` : "sem resposta sua desde hoje",
		);
		const again = c.lastInAt != null ? (c.lastInAt - c.firstInAt) / DAY : 0;
		if (again >= 0.8) fato(`escreveu de novo ${Math.round(again)} dia(s) depois`);
	}
	if (c.lastMine) fato("você falou por último");
	fato(c.saved ? "na sua agenda" : "fora da sua agenda");
	fato(c.mine ? `você já respondeu ${c.mine}x` : "você nunca respondeu");
	inf(
		t.espera === "eles_esperam"
			? "espera uma resposta sua"
			: t.espera === "dono_espera"
				? "você espera a resposta dele"
				: "ninguém espera ninguém",
	);
	inf(`chance de precisar responder: ${pct(t.p_sim)}`);
	inf(`urgência: ${URG[Math.max(0, Math.min(3, Math.round(t.urgencia)))]}`);
	inf(`quem é: ${CAT_LABEL[t.categoria]}`);
	return out;
}

/**
 * They wrote an e-mail after the owner proposed or agreed a time ("Quinta às 18h fica ótimo" … "iago@x.ai"),
 * and that e-mail isn't a guest of an event zapzero made. msgs: the chat's last messages, oldest first.
 */
export function findPendingInvite(
	msgs: { mine: boolean; at: number; text: string }[],
	invited: Set<string>,
	hasTime: (t: string) => boolean,
): PendingInvite | null {
	for (let i = msgs.length - 1; i >= 0; i--) {
		const m = msgs[i]!;
		if (m.mine) continue;
		const email = m.text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0]?.toLowerCase();
		if (!email) continue;
		if (invited.has(email)) return null;
		const agreed = msgs
			.slice(0, i)
			.reverse()
			.find((x) => x.mine && hasTime(x.text));
		return agreed ? { email, agreed: agreed.text, agreedAt: agreed.at } : null;
	}
	return null;
}

/**
 * Meetings to show: the latest proposal per chat only (times get negotiated), hidden once dismissed,
 * and pending ones only while they are still ahead (an hour of slack). Soonest first.
 */
export function liveProposals(list: Proposal[], now: number): Proposal[] {
	const seen = new Set<number>();
	return [...list]
		.sort((a, b) => b.at - a.at)
		.filter((p) => {
			if (seen.has(p.pk)) return false;
			seen.add(p.pk);
			if (!p.start || p.status === "dismissed") return false;
			// the owner proposed and nobody accepted yet: waiting on them. Confirmed ones always show
			if (p.status === "pending" && p.mine && !p.confirmed) return false;
			return p.status !== "pending" || new Date(p.start).getTime() > now - 3_600_000;
		})
		.sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""));
}

// ---- finding meetings in messages ------------------------------------------------------------

/** A day or a time in the text: worth asking whether it proposes a meeting. */
export const MAYBE_WHEN =
	/\b([01]?\d|2[0-3])(?:h(?:[0-5]\d)?|:[0-5]\d)(?!\d)|\b(amanh[ãa]|hoje|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo|semana que vem|dia \d{1,2}|tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;

/** A short yes: how a time proposed in the chat gets confirmed without repeating it ("fechado", "pode ser", 👍). */
export const CONFIRM =
	/(^|[^\p{L}])(fechad[oa]|fechou|combinad[oa]|confirmad[oa]|confirmo|pode ser|perfeito|beleza|blz|bora|vamos|ok|okay|t[áa] (bom|[óo]timo|certo|combinado)|[óo]timo|show|top|claro|certo|marcad[oa]|marcamos|feito|sim|estarei|te vejo|nos vemos|at[ée] l[áa]|deal|sure|sounds good|works for me|see you)($|[^\p{L}])|👍|🤝|✅|👌/iu;

export type Text = {
	msg: number;
	pk: number;
	mine: boolean;
	group: boolean;
	at: number;
	text: string;
};

/** How far back a "fechado" looks for the time it confirms. */
const CONTEXT_MS = 2 * 86_400_000;

/**
 * Messages worth asking the model about, each with the chat lines before it (oldest first, within 2 days):
 * a message with a day or time, or a short yes after one. In groups only the owner's own messages count:
 * a group meeting matters when the owner said they'd be there. Unseen only, newest `cap`.
 */
export function meetingCandidates(
	msgs: Text[],
	seen: Set<number>,
	cap: number,
): { m: Text; context: Text[] }[] {
	const byChat = new Map<number, Text[]>();
	const out: { m: Text; context: Text[] }[] = [];
	for (const m of msgs) {
		const before = byChat.get(m.pk) ?? [];
		byChat.set(m.pk, [...before.slice(-5), m]);
		if (seen.has(m.msg) || (m.group && !m.mine)) continue;
		const context = before.filter((x) => m.at - x.at < CONTEXT_MS).slice(-4);
		const when = MAYBE_WHEN.test(m.text);
		const yes =
			!when &&
			m.text.length <= 120 &&
			CONFIRM.test(m.text) &&
			context.some((x) => MAYBE_WHEN.test(x.text));
		if (when || yes) out.push({ m, context });
	}
	return out.slice(-cap);
}

/** Statuses that still lack a calendar event: undecided, being booked, or booking failed. */
const NO_EVENT = new Set(["pending", "booking", "error"]);

/**
 * "Confirmados sem evento na agenda": meetings the owner committed to that are not in the calendar yet,
 * soonest first. One per chat and day: a later confirmation or decision about that day (a new time, a
 * dismissal, a booking) replaces the earlier one. They leave only when an event is found or made, or the owner dismisses them.
 */
export function missedEvents(list: Proposal[], now: number): Proposal[] {
	const seen = new Set<string>();
	return (
		[...list]
			// an open proposal (nobody committed, nothing decided) neither shows nor hides a confirmed one
			.filter((p) => p.event && p.start && (p.confirmed || p.status !== "pending"))
			.sort((a, b) => b.at - a.at)
			.filter((p) => {
				const k = `${p.pk}:${p.start!.slice(0, 10)}`;
				if (seen.has(k)) return false;
				seen.add(k);
				return (
					!!p.confirmed && NO_EVENT.has(p.status) && new Date(p.start!).getTime() > now - 3_600_000
				);
			})
			.sort((a, b) => a.start!.localeCompare(b.start!))
	);
}

// ---- the other sources (deco.chat, Gmail) ---------------------------------------------------

export type RankedItem = {
	key: string;
	src: string;
	id: string;
	rev: string;
	title: string;
	who: string;
	preview: string;
	at: number | null;
	url: string;
	score: number;
	/** Jev's urgency 0..3, null before triage */
	urgencia: number | null;
	reason: string;
};

/**
 * Pure: a source's items in the order to go through them. Decided for this revision (or ignored, rev "0")
 * = gone; the owner wrote last = not waiting on them. Urgency first, then the oldest wait.
 */
export function rankItems(
	list: {
		key: string;
		src: string;
		id: string;
		rev: string;
		title: string;
		who: string;
		preview: string;
		at: number | null;
		url: string;
		mine: number;
	}[],
	triage: Map<string, { rev: string; urgencia: number; espera: string }>,
	decided: Map<string, unknown>,
	now = Date.now(),
	snoozed: Map<string, Snooze> = new Map(),
): RankedItem[] {
	const z = (i: { key: string; at: number | null }) => snoozeState(snoozed.get(i.key), i.at, now);
	return list
		.filter(
			(i) =>
				!i.mine &&
				!decided.has(`${i.key}|${i.rev}`) &&
				!decided.has(`${i.key}|0`) &&
				z(i) !== "asleep",
		)
		.map((i) => {
			const t = triage.get(i.key);
			const fresh = t && t.rev === i.rev ? t : null;
			const days = i.at ? (now - i.at) / DAY : 0;
			const urgencia = fresh ? fresh.urgencia : null;
			const reason = [
				i.who,
				urgencia == null ? "aguardando triagem" : `urgência: ${URG[Math.round(urgencia)] ?? "?"}`,
			].join(" · ");
			const { mine: _, ...rest } = i;
			return { ...rest, urgencia, reason, score: 2 * (urgencia ?? 1) + Math.min(days, 14) / 7 };
		})
		.sort((a, b) => +(z(b) === "woke") - +(z(a) === "woke") || b.score - a.score);
}

// ---- snooze: zapzero's own "remind me later", any source ------------------------------------

/** A snoozed item: key "wa:<pk>" or a source item's key. lastIn = its last incoming message when snoozed. */
export type Snooze = { key: string; until: number; last_in: number | null; at: number };

/** Panel and MCP presets, in menu order (1–4; 5 is "pick a date"). */
export const SNOOZE_PRESETS = ["amanha", "3dias", "segunda", "2semanas"] as const;
export type SnoozePreset = (typeof SNOOZE_PRESETS)[number];

/** n days from now at 9:00 local time. */
export function snoozeDays(n: number, now = Date.now()) {
	const d = new Date(now);
	d.setDate(d.getDate() + n);
	d.setHours(9, 0, 0, 0);
	return d.getTime();
}

/** When a preset comes back: tomorrow 9h, in 3 days 9h, next Monday 9h, in 2 weeks 9h. */
export function snoozePreset(p: SnoozePreset, now = Date.now()) {
	if (p === "segunda") return snoozeDays((8 - new Date(now).getDay()) % 7 || 7, now);
	return snoozeDays({ amanha: 1, "3dias": 3, "2semanas": 14 }[p], now);
}

/**
 * asleep = hidden from every list and queue; woke = back, at the top of its list for a day after it woke;
 * null = not snoozed (or woke over a day ago). A new incoming message after the snooze wakes it early.
 */
export function snoozeState(
	s: Snooze | undefined,
	lastIn: number | null,
	now: number,
): "asleep" | "woke" | null {
	if (!s) return null;
	const msg = lastIn != null && lastIn > (s.last_in ?? 0);
	if (!msg && now < s.until) return "asleep";
	const wokeAt = msg ? Math.min(lastIn as number, s.until) : s.until;
	return now - wokeAt < DAY ? "woke" : null;
}
