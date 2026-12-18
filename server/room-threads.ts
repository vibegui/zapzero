// Opt-in: each WhatsApp chat where the owner still owes something opens one thread in a deco.chat room, through that
// room's incoming webhook (ZAP_PENDING_WEBHOOK, made by the owner in the room: main thread → webhook, scope "room").
// The webhook posts as its own BOT, never as the owner, so no agent reads it as the owner's instruction. Only fields
// zapzero's brief wrote travel (who, what is pending, what is at stake), cleaned of numbers and emails and clipped;
// never message text, never a phone. Worst case per refresh: MAX_RUN POSTs, stop at the first failure; MAX_DAY a day.
import { createHmac } from "node:crypto";
import { PORT, TOKEN } from "./env.ts";
import { buildInbox, CATEGORIES, type Item } from "./inbox.ts";
import * as store from "./store.ts";
import { chats } from "./wa.ts";

const MAX_RUN = 5;
const MAX_DAY = 20;
const DAY = 86_400_000;
/** the owner's own pending lists: they owe the reply. Not "acompanhar" (waiting on the other person). */
const OWED = ["urgente", "semana", "antigas"] as const;

/** phone-like digit runs and emails out, whitespace folded, clipped. */
export function clean(s: string, n: number) {
	const t = s
		.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
		.replace(/\+?\d[\d\s().-]{5,}\d/g, "[número]")
		.replace(/\s+/g, " ")
		.trim();
	return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** Signs a chat's backlink: only links zapzero made open a chat, so a random page can't probe pks via the redirect. */
export const openSig = (pk: number, key = TOKEN) =>
	createHmac("sha256", key).update(`open:${pk}`).digest("hex").slice(0, 16);

/** deco.chat cards take only http(s) links, so the button points at the local server, which hands the chat to
 * zapzero.app (zapzero://chat/<pk>); the app opens WhatsApp Desktop on it. Only a pk and a signature travel. */
export const openLink = (pk: number, port = PORT, key = TOKEN) =>
	`http://127.0.0.1:${port}/open/${pk}?s=${openSig(pk, key)}`;

export function pendingCandidates(items: Item[], since: number) {
	return items.filter(
		(item) =>
			!item.group &&
			(OWED as readonly string[]).includes(item.category) &&
			(item.lastAt ?? 0) >= since &&
			item.brief?.evidencia === "suficiente" &&
			Boolean(item.brief.pendente.trim()),
	);
}

/** The webhook body for one chat: a thread titled by who and what, a card with the fields and the local backlink. */
export function threadPost(item: Item, port = PORT) {
	const b = item.brief;
	if (!b) return null;
	const who = clean(item.name, 40) || "Contato";
	const pendente = clean(b.pendente, 300);
	const link = openLink(item.pk, port);
	const fields: [string, string][] = [
		["Pessoa", who],
		["Prioridade", CATEGORIES.find((c) => c.id === item.category)?.label ?? item.category],
		["Área", item.area ?? "—"],
	];
	const jogo = clean(b.em_jogo, 200);
	if (jogo) fields.push(["Em jogo", jogo]);
	const elements: Record<string, unknown> = {
		c: {
			type: "Card",
			props: { title: "WhatsApp: pendência sua", subtitle: who },
			children: ["p", "f", "a"],
		},
		p: { type: "Text", props: { content: pendente, style: "plain" } },
		f: { type: "Fields", props: {}, children: fields.map((_, i) => `f${i}`) },
		a: { type: "Actions", props: {}, children: ["l"] },
		l: { type: "LinkButton", props: { label: "Abrir no WhatsApp", url: link, style: "primary" } },
	};
	fields.forEach(([label, value], i) => {
		elements[`f${i}`] = { type: "Field", props: { label, value } };
	});
	return {
		title: clean(`${who}: ${pendente}`, 120),
		text: `Abrir no WhatsApp (neste Mac): ${link}`,
		card: { root: "c", elements },
		key: `zapzero:wa:${item.pk}`,
	};
}

store.db.run(
	`create table if not exists pending_threads (chat_pk integer primary key, at integer, url text)`,
);

export async function publishPendingThreads(log: (message: string) => void) {
	const hook = process.env.ZAP_PENDING_WEBHOOK;
	if (!hook) return;
	if (!/^https:\/\/[^/]+\/hooks\/[0-9a-f]{16}\/\S+$/.test(hook))
		throw new Error("ZAP_PENDING_WEBHOOK: esperado https://<deco.chat>/hooks/<id>/<token>");
	// only chats that change after it was turned on: no backfill of the whole inbox
	const box = buildInbox(
		chats(),
		store.triages(),
		new Map(),
		store.decisions(),
		Date.now(),
		new Map(),
		store.briefs(),
		store.snoozes(),
	);
	await postPending(
		OWED.flatMap((c) => box[c]),
		hook,
		log,
	);
}

/** Posts the candidates not posted yet, within the caps. Split from the inbox build so the test drives it. */
export async function postPending(items: Item[], hook: string, log: (message: string) => void) {
	store.db.run("insert or ignore into kv values ('pending_threads_since', ?)", [
		String(Date.now()),
	]);
	const since = Number(
		store.db.query<{ v: string }, []>("select v from kv where k = 'pending_threads_since'").get()
			?.v,
	);
	const today =
		store.db
			.query<{ n: number }, [number]>("select count(*) n from pending_threads where at > ?")
			.get(Date.now() - DAY)?.n ?? 0;
	let budget = Math.min(MAX_RUN, MAX_DAY - today);
	if (budget <= 0) return;
	const done = new Set(
		store.db
			.query<{ chat_pk: number }, []>("select chat_pk from pending_threads")
			.all()
			.map((r) => r.chat_pk),
	);
	for (const item of pendingCandidates(items, since)) {
		if (budget <= 0) break;
		if (done.has(item.pk)) continue;
		const body = threadPost(item);
		if (!body) continue;
		// the webhook's `key` makes a retry open no second thread, so a failure is safe to retry next refresh
		const res = await fetch(hook, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(15_000),
		}).catch((e: Error) => ({ ok: false, status: 0, statusText: e.message }) as const);
		if (!res.ok) {
			log(`deco.chat webhook: ${res.status} ${res.statusText}; tento de novo no próximo refresh`);
			return;
		}
		const r = (await (res as Response).json().catch(() => ({}))) as { url?: string };
		store.db.run("insert or ignore into pending_threads values (?, ?, ?)", [
			item.pk,
			Date.now(),
			r.url ?? null,
		]);
		budget--;
		log(`deco.chat: thread da conversa ${item.pk}`);
	}
}
