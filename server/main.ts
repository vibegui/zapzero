// zapzero: one local process. CLI for the pipeline, and `serve` for the API + panel on 127.0.0.1.
import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { type Context, Hono } from "hono";
import { serveStatic } from "hono/bun";
import { z } from "zod";
import { hasTime } from "../web/slots.ts";
import * as ai from "./ai.ts";
import {
	archiveConfirmed,
	archivedAt,
	archivedLast,
	archiveWhenSent,
	inWhatsApp,
	showsChat,
	trace,
} from "./archive.ts";
import {
	addGuest,
	bookProposal,
	CLAUDE,
	contextLines,
	createEvent,
	scheduleWithGuest,
} from "./calendar.ts";
import { openChecked } from "./confirm.ts";
import { emailsFor } from "./contacts.ts";
import * as emails from "./emails.ts";
import { DATA, PORT, REFRESH_MIN, TOKEN } from "./env.ts";
import {
	buildInbox,
	CATEGORIES,
	findPendingInvite,
	liveProposals,
	missedEvents,
	type PendingInvite,
	rankItems,
	SNOOZE_PRESETS,
	snoozeDays,
	snoozePreset,
	snoozeState,
} from "./inbox.ts";
import * as li from "./linkedin.ts";
import { agentNotice, handleMcp, noticeText, SCREEN } from "./mcp.ts";
import { placeFront, placeLeft } from "./place.ts";
import { openSig, publishPendingThreads } from "./room-threads.ts";
import * as skydive from "./skydive.ts";
import * as gmailSrc from "./sources/gmail.ts";
import { refreshSources, SOURCES } from "./sources/index.ts";
import { openUrl } from "./sources/whatsapp.ts";
import { cohorts, type Who, weekOf } from "./stats.ts";
import * as store from "./store.ts";
import * as wa from "./wa.ts";

// ---- pipeline -------------------------------------------------------------------------------

let running: Promise<void> | null = null;
let last: { at: number; ok: boolean; log: string[] } | null = null;

/** snapshot -> triage -> drafts, one at a time. A failure keeps the previous data and is shown in the panel. */
function refresh(): Promise<void> {
	running ??= (async () => {
		const log: string[] = [];
		const say = (s: string) => {
			log.push(s);
			console.log(s);
		};
		let ok = true;
		// one failing step is logged and the next ones still run; without a snapshot there is nothing to do
		const step = async (fn: () => Promise<unknown>) => {
			try {
				await fn();
				return true;
			} catch (e) {
				ok = false;
				say(`erro: ${(e as Error).message}`);
				return false;
			}
		};
		if (await step(() => wa.snapshot())) {
			say(`snapshot: ${wa.chats().length} chats`);
			// first scan: propose who the owner is and how they write, before triage and drafts use it
			if (store.voice().state === "empty") await step(() => ai.suggestVoice(say));
			// briefs right after triage: what the review shows and the voice agent reads. Drafts run on demand only
			// (`zap drafts`, draft/<pk>): the daily review replies in WhatsApp itself
			for (const fn of [
				ai.triage,
				ai.briefs,
				ai.suggest,
				ai.learn,
				ai.detectProposals,
				ai.checkProposals,
				ai.groupDigest,
			])
				await step(() => fn(say));
			await step(() => publishPendingThreads(say));
		}
		// the other inboxes (deco.chat, Gmail): independent of WhatsApp's snapshot
		await step(() => refreshSources(say));
		last = { at: Date.now(), ok, log };
	})().finally(() => {
		running = null;
	});
	return running;
}

// ---- pending invites -----------------------------------------------------------------------

/** DMs active this week where they sent an e-mail for a call the owner agreed: see findPendingInvite. */
let invitesCache: { key: string; map: Map<number, PendingInvite> } | null = null;
function pendingInvites(): Map<number, PendingInvite> {
	// ~80 small queries: once per snapshot and per change in events, not on every 30 s poll
	const key = `${wa.snapshotAt()}:${[...store.events().values()].map((e) => `${e.status}${e.guests}`).join()}`;
	if (invitesCache?.key === key) return invitesCache.map;
	const out = new Map<number, PendingInvite>();
	const week = Date.now() - 7 * 86_400_000;
	for (const c of wa.chats()) {
		if (c.group || c.archived || !c.lastInAt || c.lastInAt < week) continue;
		const inv = findPendingInvite(wa.messages(c.pk, 12), store.invitedIn(c.pk), hasTime);
		if (inv) out.set(c.pk, inv);
	}
	invitesCache = { key, map: out };
	return out;
}

// ---- api ------------------------------------------------------------------------------------

const app = new Hono();

// The panel runs inside a sandboxed iframe (origin "null"), so CORS is open and the token is the gate.
app.use("/api/*", async (c, next) => {
	c.header("access-control-allow-origin", "*");
	c.header("access-control-allow-headers", "content-type, x-zap-token");
	c.header("access-control-allow-methods", "GET, POST, OPTIONS");
	c.header("cache-control", "no-store");
	if (c.req.method === "OPTIONS") return c.body(null, 204);
	const got = Buffer.from(c.req.header("x-zap-token") ?? "");
	const want = Buffer.from(TOKEN);
	if (got.length !== want.length || !timingSafeEqual(got, want))
		return c.json({ error: "token" }, 401);
	await next();
});

/** a fresh copy of WhatsApp (~1 s, no AI) when the owner searches: a chat they just wrote to shows up */
app.post("/api/snapshot", async (c) => {
	if (!running && Date.now() - (wa.snapshotAt() ?? 0) > 30_000) await wa.snapshot();
	return c.json({ ok: true });
});

app.get("/api/inbox", (c) => {
	const all = wa.chats();
	const names = new Map(all.map((x) => [x.pk, x.name]));
	const box = buildInbox(
		all,
		store.triages(),
		store.drafts(),
		store.decisions(),
		Date.now(),
		pendingInvites(),
		store.briefs(),
		store.snoozes(),
	);
	return c.json({
		snapshotAt: wa.snapshotAt(),
		refreshing: running != null,
		last,
		spend24h: store.spendSince(86_400_000),
		voice: store.voice(),
		learned: store.learned(),
		areas: store.areas().map(({ id, label, builtin }) => ({ id, label, builtin: builtin === 1 })),
		suggestions: store.suggestions("pending").map((s) => ({
			...s,
			names: s.pks.map((pk) => names.get(pk) ?? String(pk)),
		})),
		categories: CATEGORIES.map((k) => ({ ...k, items: box[k.id] })),
		calendar: CLAUDE != null,
		lang: store.kvGet("lang") === "en" ? "en" : "pt",
		proposals: proposalList(),
		semEvento: missedList(),
		semEventoHealth: ai.proposalHealth(),
		snoozed: snoozedList(all),
	});
});

// ---- snooze: only zapzero's list. Nothing is archived or marked read anywhere ---------------------

/** What is snoozed now, every source, soonest back first. */
function snoozedList(chats = wa.chats()) {
	const byPk = new Map(chats.map((x) => [`wa:${x.pk}`, x]));
	const now = Date.now();
	return [...store.snoozes().values()]
		.flatMap((s) => {
			const ch = byPk.get(s.key);
			const it = ch ? null : store.item(s.key);
			if (!ch && !it) return [];
			if (snoozeState(s, ch ? ch.lastInAt : (it?.at ?? null), now) !== "asleep") return [];
			return [
				{
					key: s.key,
					src: ch ? "wa" : it!.src,
					pk: ch?.pk,
					title: ch ? ch.name : it!.title,
					preview: (ch ? ch.preview : it!.preview).slice(0, 160),
					until: s.until,
					at: s.at,
				},
			];
		})
		.sort((a, b) => a.until - b.until);
}

const SnoozeReq = z.object({
	/** "wa:<pk>" or a source item's key */
	key: z.string().min(3).max(300),
	/** ms or ISO; or days (n days from now at 9:00); or a preset */
	until: z.union([z.number(), z.string().max(40)]).optional(),
	days: z.number().min(0).max(365).optional(),
	preset: z.enum(SNOOZE_PRESETS).optional(),
});
app.post("/api/snooze", async (c) => {
	const p = SnoozeReq.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	const { key, until, days, preset } = p.data;
	const at =
		until != null
			? new Date(until).getTime()
			: days != null
				? snoozeDays(days)
				: preset
					? snoozePreset(preset)
					: Number.NaN;
	if (!(at > Date.now() && at < Date.now() + 366 * 86_400_000))
		return c.json({ error: "until: a future time within a year" }, 400);
	const pk = key.match(/^wa:(\d+)$/)?.[1];
	const ch = pk ? wa.chats().find((x) => x.pk === Number(pk)) : null;
	const it = pk ? null : store.item(key);
	if (!ch && !it) return c.json({ error: "item" }, 404);
	store.snooze(key, at, ch ? ch.lastInAt : (it?.at ?? null));
	return c.json({ ok: true, key, until: new Date(at).toISOString() });
});
// "Voltar agora", and undo of a snooze
app.post("/api/unsnooze", async (c) => {
	const p = SnoozeReq.pick({ key: true }).safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	store.unsnooze(p.data.key);
	return c.json({ ok: true });
});

app.get("/api/chat/:pk", (c) => c.json(wa.messages(Number(c.req.param("pk")), 30)));
// Read a group in full, for tools that keep their own copy: list groups, page messages by pk, list members.
app.get("/api/groups", (c) => c.json(wa.groups()));
// groups only: a DM's history stays behind /api/chat/:pk's last 30
const isGroup = (pk: number) => wa.groups().some((g) => g.pk === pk);
app.get("/api/chat/:pk/messages", (c) => {
	const pk = Number(c.req.param("pk"));
	const after = Number(c.req.query("after") ?? 0);
	const limit = Math.min(500, Math.max(1, Math.trunc(Number(c.req.query("limit") ?? 500)) || 500));
	if (!Number.isInteger(after) || after < 0) return c.json({ error: "invalid" }, 400);
	if (!isGroup(pk)) return c.json({ error: "not a group" }, 404);
	return c.json(wa.messagesAfter(pk, after, limit));
});
app.get("/api/chat/:pk/members", (c) => {
	const pk = Number(c.req.param("pk"));
	if (!isGroup(pk)) return c.json({ error: "not a group" }, 404);
	return c.json({ owner: wa.ownPhone(), members: wa.members(pk) });
});
// opens the chat in WhatsApp Desktop, nothing typed: the owner looks before deciding.
// A link opened in the background (open -g) often doesn't switch WhatsApp's chat (a menu bar pick landed on
// the old chat until opened twice), so it always opens in front. ?bg=1 (copilot): then the app that was in
// front (the panel) gets it back, so J/K never type in WhatsApp. One at a time (with archiving), so J J J can't interleave.
// ponytail: fixed wait for WhatsApp to switch; raise BACK_MS if the chat still lags behind.
// shortcut: SETTLE_MS is a fixed wait after a confirmed archive; raise it if the log shows "2 opens" often.
const BACK_MS = 1000;
const SETTLE_MS = 1000;
const frontApp = async () => {
	const p = Bun.spawn(["sh", "-c", 'lsappinfo info -only bundleid "$(lsappinfo front)"'], {
		stdout: "pipe",
	});
	return (await new Response(p.stdout).text()).match(/="([^"]+)"/)?.[1] ?? null;
};
app.post("/api/open/:pk", (c) => {
	const chat = wa.chats().find((x) => x.pk === Number(c.req.param("pk")));
	if (!chat) return c.json({ error: "chat" }, 404);
	const bg = !!c.req.query("bg");
	trace(`open pk ${chat.pk}: request bg=${bg} phone=${!!chat.phone}`);
	// same queue as archiving: the next chat opens only after the archive click on the previous one is done
	void inWhatsApp(async () => {
		// the next chat after an archive: WhatsApp is still moving the archived one away; a link opened now
		// switched and then jumped back to the archived chat (Dec 17 2026)
		await Bun.sleep(Math.max(0, archivedAt() + SETTLE_MS - Date.now()));
		const front = bg ? await frontApp() : null;
		const url = openUrl(chat);
		trace(`open pk ${chat.pk}: start, front ${front}`);
		let opens = 0;
		const show = async () => {
			opens++;
			await Bun.spawn(url ? ["open", url] : ["open", "-a", "WhatsApp"]).exited;
			const t0 = Date.now();
			trace(`open pk ${chat.pk}: link opened (${opens})`);
			const placed = await placeLeft(); // the left half of zapzero's screen, once
			trace(`open pk ${chat.pk}: placeLeft ${placed}`);
			if (!front || front === "net.whatsapp.WhatsApp") return;
			await Bun.sleep(Math.max(0, BACK_MS - (Date.now() - t0)));
			await Bun.spawn(["open", "-b", front]).exited;
			trace(`open pk ${chat.pk}: focus back to ${front}`);
		};
		// no link (groups, @lid): only the app opens, there is no chat to check
		if (!url) return show();
		const ok = await openChecked(show, async () => {
			const shows = await showsChat(chat);
			trace(`open pk ${chat.pk}: check shows=${shows}`);
			return shows;
		});
		if (opens > 1 || !ok)
			console.log(`open pk ${chat.pk}: ${opens} opens, ${ok ? "shows it" : "shows another chat"}`);
		// read-only, outside the queue: does WhatsApp jump back later, and to the archived chat?
		const old = archivedLast();
		void (async () => {
			for (const ms of [1500, 4000]) {
				await Bun.sleep(ms);
				const [now, back] = await Promise.all([showsChat(chat), old ? showsChat(old) : false]);
				trace(`open pk ${chat.pk}: +${ms}ms shows=${now} shows archived pk ${old?.pk}=${back}`);
			}
		})().catch(() => {});
	}).catch(() => {});
	return c.json({ via: chat.phone ? "chat" : "app" });
});

// the panel got the focus back: is WhatsApp still on its chat? Read-only; false sends the panel to its list.
app.get("/api/showing/:pk", async (c) => {
	const chat = wa.chats().find((x) => x.pk === Number(c.req.param("pk")));
	const shows = !!chat && (await showsChat(chat));
	trace(`showing pk ${c.req.param("pk")}: ${shows}`);
	return c.json({ shows });
});

// "vamos fazer zapzero": an agent points the open panel at a chat; the panel polls /api/goto, switches to
// copilot on it, and WhatsApp shows the chat. panel:false = no panel open, the owner opens it first.
let goto: { pk: number; to?: string; at: number } = { pk: 0, at: 0 };
let polled = 0;
app.get("/api/goto", (c) => {
	polled = Date.now();
	return c.json(goto);
});
app.post("/api/copilot", async (c) => {
	const p = z.object({ pk: z.number().int() }).safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	if (!wa.chats().some((x) => x.pk === p.data.pk)) return c.json({ error: "chat" }, 404);
	goto = { pk: p.data.pk, at: Date.now() };
	// -g: show it without taking the keyboard; keys typed for the agent must never hit the panel's shortcuts
	if (existsSync("/Applications/zapzero.app")) Bun.spawnSync(["open", "-g", "-a", "zapzero"]);
	return c.json({ ok: true, panel: Date.now() - polled < 10_000 });
});

// `panel {screen}`: the open panel switches screen or source the same way (polls /api/goto)
app.post("/api/screen", async (c) => {
	const p = z
		.object({ to: z.string().regex(SCREEN) })
		.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	goto = { pk: 0, to: p.data.to === "/s/wa" ? "/c/urgente" : p.data.to, at: Date.now() };
	return c.json({ ok: true, panel: Date.now() - polled < 10_000 });
});

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** E-mails we may invite for a chat: the macOS contact's, and any the person wrote in the chat. Lowercase. */
function knownEmails(pk: number, phone: string | null) {
	const said = wa
		.messages(pk, 50)
		.filter((m) => !m.mine)
		.flatMap((m) => m.text.toLowerCase().match(EMAIL) ?? []);
	return [...new Set([...emails.acceptedFor(phone), ...emailsFor(phone), ...said])];
}
const phoneOf = (pk: number) => wa.chats().find((x) => x.pk === pk)?.phone ?? null;
/** E-mails to invite by default: the primary one when the owner picked it, else every known one. */
function inviteEmails(pk: number, phone: string | null) {
	const primary = store.primaryEmail(phone);
	return primary ? [primary] : knownEmails(pk, phone);
}

/** Who to invite: e-mails written in the proposal itself first, then the contact's and the chat's. */
const proposalEmails = (p: store.Proposal, phone: string | null) => [
	...new Set([...(p.text.toLowerCase().match(EMAIL) ?? []), ...knownEmails(p.pk, phone)]),
];

/** Meetings found in messages, see liveProposals. */
function proposalList() {
	const byPk = new Map(wa.chats().map((c) => [c.pk, c]));
	return liveProposals(store.proposals(), Date.now()).map((p) => {
		const c = byPk.get(p.pk);
		return {
			...p,
			name: c?.name ?? String(p.pk),
			phone: c?.phone ?? null,
			emails: proposalEmails(p, c?.phone ?? null),
			primary: store.primaryEmail(c?.phone ?? null),
		};
	});
}

/** "Confirmados sem evento na agenda": see missedEvents. What the panel's top block, the menu bar and the MCP show first. */
function missedList() {
	const byPk = new Map(wa.chats().map((c) => [c.pk, c]));
	return missedEvents(store.proposals(), Date.now()).map((p) => {
		const c = byPk.get(p.pk);
		return {
			...p,
			name: c?.name ?? String(p.pk),
			group: c?.group ?? false,
			phone: c?.phone ?? null,
			emails: proposalEmails(p, c?.phone ?? null),
			primary: store.primaryEmail(c?.phone ?? null),
		};
	});
}

const Decide = z.object({
	pk: z.number().int(),
	lastPk: z.number().int(),
	kind: z.enum(["reply", "done", "skip", "archive", "ignore"]),
	text: z.string().max(4000).optional(),
	/** reply only: also put the time this reply agrees to in the owner's calendar */
	event: z.boolean().optional(),
	/** reply only: archive the chat once the owner's message shows up as sent (panel: reply = reply + archive) */
	archive: z.boolean().optional(),
	/** guests for that event: only addresses we know for this person are kept (knownEmails) */
	invite: z.array(z.string().email().max(200)).max(5).optional(),
});

app.post("/api/decide", async (c) => {
	const p = Decide.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	const { pk, kind, text } = p.data;
	const lastPk = kind === "ignore" ? 0 : p.data.lastPk;
	trace(`decide pk ${pk}: ${kind}`);
	const chat = wa.chats().find((x) => x.pk === pk);
	if (!chat) return c.json({ error: "chat" }, 404);
	let via: "whatsapp" | "clipboard" | null = null;
	if (kind === "reply") {
		if (!text?.trim()) return c.json({ error: "text" }, 400);
		// Opens the chat in WhatsApp Desktop with the text typed in. Nothing is sent: the owner presses Enter.
		if (chat.phone) {
			Bun.spawnSync([
				"open",
				`whatsapp://send?phone=${chat.phone}&text=${encodeURIComponent(text)}`,
			]);
			via = "whatsapp";
			void placeLeft();
		} else {
			// no phone number (groups, @lid contacts): copy, and the owner pastes it in the open chat
			Bun.spawnSync(["pbcopy"], { stdin: Buffer.from(text) });
			Bun.spawnSync(["open", "-a", "WhatsApp"]);
			via = "clipboard";
			void placeLeft();
		}
	}
	// the owner's click is the approval; archive.ts holds the lock (no keystrokes, header must match).
	// Recorded only once WhatsApp shows it archived: otherwise the chat stays in the list with the error.
	if (kind === "archive" && !chat.archived) {
		const r = await archiveConfirmed(chat);
		if (!r.ok) {
			console.log(`archive pk ${pk}: FAILED ${r.why}`);
			return c.json({ error: `não arquivou no WhatsApp: ${r.why}`, why: r.why }, 502);
		}
	}
	const draft = kind === "reply" ? (store.drafts().get(pk)?.text ?? null) : null;
	store.decide(pk, lastPk, kind, text ?? null, draft);
	const archived = kind === "archive" ? "ARCHIVED" : null;
	if (kind === "reply" && p.data.archive && !chat.archived) archiveWhenSent(pk, lastPk);
	let event = false;
	// a call agreed earlier in the chat, waiting on the invite: independent of what this reply says
	const inv =
		p.data.event && (kind === "reply" || kind === "done")
			? findPendingInvite(wa.messages(pk, 12), store.invitedIn(pk), hasTime)
			: null;
	if (inv) {
		event = true;
		store.eventStart(pk, lastPk, inv.agreed, [inv.email]);
		void scheduleWithGuest(
			chat.name,
			inv.agreed,
			inv.agreedAt,
			inv.email,
			contextLines(wa.messages(pk, 12)),
		).then((r) => store.eventDone(pk, lastPk, r.ok ? "ok" : "error", r.result, r.eventId));
	} else if (kind === "reply" && p.data.event && text) {
		// the owner's click is the approval; their Claude creates it in the background (~15 s)
		event = true;
		const known = knownEmails(pk, chat.phone);
		const invite = (p.data.invite ?? [])
			.map((e) => e.toLowerCase())
			.filter((e) => known.includes(e));
		store.eventStart(pk, lastPk, text, invite);
		void createEvent(chat.name, text, invite, contextLines(wa.messages(pk, 12))).then((r) =>
			store.eventDone(
				pk,
				lastPk,
				r.ok ? "ok" : r.result.startsWith("NAO_CRIADO") ? "skipped" : "error",
				r.result,
				r.eventId,
			),
		);
	}
	return c.json({ ok: true, via, event, archived });
});

// The chat's latest calendar event, so the panel can offer adding the e-mail the person sent afterwards.
app.get("/api/event/:pk", (c) => {
	const e = store.latestEvent(Number(c.req.param("pk")));
	return c.json(
		e && {
			lastPk: e.last_pk,
			when: e.result?.replace(/^CRIADO:\s*/, "") ?? "",
			guests: e.guests?.split(",").filter(Boolean) ?? [],
		},
	);
});

let inviting = false;
// No zapzero event yet (the owner agreed the time in WhatsApp itself): find or create it, with the guest.
app.post("/api/event/schedule", async (c) => {
	const p = z.object({ pk: z.number().int() }).safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	const chat = wa.chats().find((x) => x.pk === p.data.pk);
	const inv =
		chat && findPendingInvite(wa.messages(chat.pk, 12), store.invitedIn(chat.pk), hasTime);
	if (!chat?.lastPk || !inv) return c.json({ error: "invite" }, 404);
	if (inviting) return c.json({ error: "busy" }, 429);
	inviting = true;
	try {
		store.eventStart(chat.pk, chat.lastPk, inv.agreed, [inv.email]);
		const r = await scheduleWithGuest(
			chat.name,
			inv.agreed,
			inv.agreedAt,
			inv.email,
			contextLines(wa.messages(chat.pk, 12)),
		);
		store.eventDone(chat.pk, chat.lastPk, r.ok ? "ok" : "error", r.result, r.eventId);
		return c.json(r, r.ok ? 200 : 502);
	} finally {
		inviting = false;
	}
});
app.post("/api/event/invite", async (c) => {
	const p = z
		.object({ pk: z.number().int(), email: z.email().max(200) })
		.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	const email = p.data.email.toLowerCase();
	const e = store.latestEvent(p.data.pk);
	if (!e?.event_id) return c.json({ error: "event" }, 404);
	// only an address we know for this person: their contact card, or one they wrote in this chat
	if (!knownEmails(p.data.pk, phoneOf(p.data.pk)).includes(email))
		return c.json({ error: "email" }, 400);
	if (inviting) return c.json({ error: "busy" }, 429);
	inviting = true;
	try {
		const r = await addGuest(e.event_id, email);
		if (r.ok) store.eventGuest(e.pk, e.last_pk, email);
		return c.json(r, r.ok ? 200 : 502);
	} finally {
		inviting = false;
	}
});

// Bulk clear (Limpeza): only zapzero's own list. lastPk 0 for chats with no synced message (= the whole chat).
const Many = z.object({
	kind: z.enum(["archive", "done"]).optional(),
	items: z.array(z.object({ pk: z.number().int(), lastPk: z.number().int() })).max(2000),
});
app.post("/api/decide/many", async (c) => {
	const p = Many.safeParse(await c.req.json().catch(() => null));
	if (!p.success || !p.data.kind) return c.json({ error: "invalid" }, 400);
	for (const i of p.data.items) store.decide(i.pk, i.lastPk, p.data.kind, null);
	return c.json({ ok: true, n: p.data.items.length });
});
app.post("/api/undo/many", async (c) => {
	const p = Many.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	for (const i of p.data.items) store.undecide(i.pk, i.lastPk);
	return c.json({ ok: true });
});

app.post("/api/undo", async (c) => {
	const p = z
		.object({ pk: z.number().int(), lastPk: z.number().int() })
		.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	store.undecide(p.data.pk, p.data.lastPk);
	return c.json({ ok: true });
});

let drafting = false;
app.post("/api/draft/:pk", async (c) => {
	const chat = wa.chats().find((x) => x.pk === Number(c.req.param("pk")));
	if (!chat?.lastPk) return c.json({ error: "chat" }, 404);
	// {text}: save this draft as is (an agent wrote it, e.g. with times from the owner's calendar). No AI call.
	const body = (await c.req.json().catch(() => ({}))) as { text?: unknown };
	if (typeof body.text === "string") {
		if (!body.text.trim() || body.text.length > 4000) return c.json({ error: "text" }, 400);
		store.saveDraft(chat.pk, chat.lastPk, body.text.trim(), "agent");
		return c.json({ text: body.text.trim() });
	}
	if (drafting) return c.json({ error: "busy" }, 429); // one paid call at a time from the panel
	drafting = true;
	try {
		const r = await ai.draftOne(chat);
		store.spend("drafts", 1, r.cost);
		return c.json({ text: r.text });
	} catch (e) {
		return c.json({ error: (e as Error).message.slice(0, 300) }, 502);
	} finally {
		drafting = false;
	}
});

const Compose = z.object({
	template: z.string().min(1).max(4000),
	picks: z
		.array(z.object({ slot: z.string().max(500), value: z.string().max(500) }))
		.min(1)
		.max(9),
});
// the owner filled the draft's choices: one cheap call rewrites the message around them
app.post("/api/compose/:pk", async (c) => {
	const chat = wa.chats().find((x) => x.pk === Number(c.req.param("pk")));
	if (!chat) return c.json({ error: "chat" }, 404);
	const p = Compose.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	if (drafting) return c.json({ error: "busy" }, 429);
	drafting = true;
	try {
		const r = await ai.compose(chat, p.data.template, p.data.picks);
		store.spend("compose", 1, r.cost);
		return c.json({ text: r.text });
	} catch (e) {
		return c.json({ error: (e as Error).message.slice(0, 300) }, 502);
	} finally {
		drafting = false;
	}
});

// the owner accepts a meeting found in the messages: their Claude books it (in the background) and invites
// only e-mails we know for that person; or dismisses it
app.post("/api/proposal/:msg", async (c) => {
	const p = store.proposal(Number(c.req.param("msg")));
	if (!p?.start || !p.event) return c.json({ error: "proposal" }, 404);
	const b = z
		.object({
			action: z.enum(["accept", "dismiss", "known"]),
			emails: z.array(z.string()).max(10).default([]),
		})
		.safeParse(await c.req.json().catch(() => null));
	if (!b.success) return c.json({ error: "invalid" }, 400);
	if (b.data.action === "dismiss") {
		store.setProposal(p.msg, "dismissed");
		return c.json({ ok: true });
	}
	// the owner says it is in the calendar already: not looked up again, not offered again
	if (b.data.action === "known") {
		store.setProposal(p.msg, "known", "você disse que já está na agenda");
		return c.json({ ok: true });
	}
	if (p.status === "booking" || p.status === "booked") return c.json({ ok: true });
	const chat = wa.chats().find((x) => x.pk === p.pk);
	const allowed = proposalEmails(p, chat?.phone ?? null);
	const emails = b.data.emails.filter((e) => allowed.includes(e.toLowerCase()));
	store.setProposal(p.msg, "booking", null, null, emails.join(","));
	void bookProposal(
		chat?.name ?? "",
		p.title ?? "Compromisso",
		p.start,
		p.minutes ?? 60,
		emails,
		p.text,
	)
		.then((r) => store.setProposal(p.msg, r.ok ? "booked" : "error", r.result, r.eventId))
		.catch((e) => store.setProposal(p.msg, "error", String(e).slice(0, 300)));
	return c.json({ ok: true });
});

// phone ↔ e-mail base; POST /find asks the owner's Claude about the next batch (in the background)
let finding: string | null = null;
let foundLast: { asked: number; found: number } | null = null;
app.get("/api/emails", (c) =>
	c.json({
		people: emails.base(),
		running: finding != null,
		last: foundLast,
		next: emails.toLookUp().length,
	}),
);
app.get("/api/emails/:pk", (c) => {
	const pk = Number(c.req.param("pk"));
	return c.json(inviteEmails(pk, phoneOf(pk)));
});
// Types "what's your e-mail?" into the chat in WhatsApp Desktop. Nothing is sent: the owner presses Enter.
app.post("/api/ask-email/:pk", async (c) => {
	const chat = wa.chats().find((x) => x.pk === Number(c.req.param("pk")));
	const p = z
		.object({ text: z.string().min(1).max(500) })
		.safeParse(await c.req.json().catch(() => null));
	if (!chat || !p.success) return c.json({ error: "invalid" }, 400);
	if (chat.phone)
		Bun.spawnSync([
			"open",
			`whatsapp://send?phone=${chat.phone}&text=${encodeURIComponent(p.data.text)}`,
		]);
	else {
		Bun.spawnSync(["pbcopy"], { stdin: Buffer.from(p.data.text) });
		Bun.spawnSync(["open", "-a", "WhatsApp"]);
	}
	void placeLeft();
	return c.json({ via: chat.phone ? "whatsapp" : "clipboard" });
});
app.post("/api/emails/find", (c) => {
	if (!finding) {
		finding = new Date().toISOString();
		void emails
			.findBatch()
			.then((r) => {
				foundLast = r;
				if (!r) console.log("emails: lookup failed (Claude Code or the calendar connector)");
			})
			.finally(() => {
				finding = null;
			});
	}
	return c.json({ running: true });
});
const EmailSet = z.object({
	phone: z.string().min(5).max(30),
	email: z.string().email().max(200),
	status: z.enum(["ok", "nao"]),
});
app.post("/api/emails/primary", async (c) => {
	const p = EmailSet.omit({ status: true }).safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	const email = p.data.email.toLowerCase();
	// the primary is also confirmed: a calendar suggestion stops being one
	store.saveEmail({ phone: p.data.phone, email, source: "voce", status: "ok", note: null });
	store.setPrimaryEmail(p.data.phone, email);
	return c.json({ ok: true });
});
app.post("/api/emails/set", async (c) => {
	const p = EmailSet.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	const old = store
		.emailRows()
		.find((r) => r.phone === p.data.phone && r.email === p.data.email.toLowerCase());
	store.saveEmail({ ...p.data, source: old?.source ?? "voce", note: old?.note ?? null });
	return c.json({ ok: true });
});

// the weekly group digest; POST makes a new one now (in the background, a few calls to the owner's Claude)
let digesting = false;
app.get("/api/digest", (c) => c.json({ digest: ai.digest(), running: digesting }));
app.post("/api/digest", (c) => {
	if (!digesting) {
		digesting = true;
		void ai
			.groupDigest(console.log, true)
			.catch((e) => console.log(`digest: ${String(e).slice(0, 200)}`))
			.finally(() => {
				digesting = false;
			});
	}
	return c.json({ running: true });
});

// panel language, also asked in setup
app.post("/api/lang", async (c) => {
	const b = z
		.object({ lang: z.enum(["pt", "en"]) })
		.safeParse(await c.req.json().catch(() => null));
	if (!b.success) return c.json({ error: "invalid" }, 400);
	store.kvSet("lang", b.data.lang);
	return c.json({ lang: b.data.lang });
});

const Id = z.object({ id: z.string().min(1).max(80) });
app.post("/api/areas/:action", async (c) => {
	const p = Id.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	const action = c.req.param("action");
	if (action === "accept") {
		if (!store.acceptSuggestion(p.data.id)) return c.json({ error: "suggestion" }, 404);
		void refresh(); // re-classify the rest with the new area in the background
	} else if (action === "dismiss") store.dismissSuggestion(p.data.id);
	else if (action === "remove") store.removeArea(p.data.id);
	else return c.json({ error: "action" }, 404);
	return c.json({ ok: true });
});

// Topics left out keep their text, so one topic can be fixed alone. The panel saves everything and accepts;
// an agent fixing one topic for the owner keeps it "suggested" until the owner accepts in the panel.
const VoiceBody = z.object({
	perfil: z.record(z.string(), z.string().max(4000)).default({}),
	voz: z.string().max(8000).optional(),
	state: z.enum(["suggested", "accepted"]).default("accepted"),
});
app.get("/api/voice", (c) => c.json(store.voice()));
app.post("/api/voice", async (c) => {
	const p = VoiceBody.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	const cur = store.voice();
	store.saveVoice(
		{ perfil: { ...cur.perfil, ...p.data.perfil }, voz: p.data.voz ?? cur.voz },
		p.data.state,
	);
	return c.json(store.voice());
});
let suggesting = false; // one profile/learn/suggest call at a time from the panel
// the owner keeps some of the learned rules: they go to the end of the voice guide, the rest is dropped
app.post("/api/voice/learned", async (c) => {
	const p = z
		.object({ keep: z.array(z.string().max(300)).max(10) })
		.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	const cur = store.voice();
	if (p.data.keep.length)
		store.saveVoice(
			{
				perfil: cur.perfil,
				voz: [cur.voz, ...p.data.keep.map((r) => `- ${r}`)].filter(Boolean).join("\n"),
			},
			"accepted",
		);
	store.setLearned(null);
	return c.json(store.voice());
});
app.post("/api/voice/learn", async (c) => {
	if (suggesting) return c.json({ error: "busy" }, 429);
	suggesting = true;
	try {
		await ai.learn(console.log, true);
		return c.json({ learned: store.learned() });
	} catch (e) {
		return c.json({ error: (e as Error).message.slice(0, 300) }, 502);
	} finally {
		suggesting = false;
	}
});
app.post("/api/voice/suggest", async (c) => {
	if (suggesting) return c.json({ error: "busy" }, 429);
	suggesting = true;
	try {
		await ai.suggestVoice();
		return c.json(store.voice());
	} catch (e) {
		return c.json({ error: (e as Error).message.slice(0, 300) }, 502);
	} finally {
		suggesting = false;
	}
});

app.post("/api/suggest", async (c) => {
	if (suggesting) return c.json({ error: "busy" }, 429);
	suggesting = true;
	try {
		await ai.suggest(console.log, true);
		return c.json({ ok: true, count: store.suggestions("pending").length });
	} catch (e) {
		return c.json({ error: (e as Error).message.slice(0, 300) }, 502);
	} finally {
		suggesting = false;
	}
});

app.post("/api/refresh", (c) => {
	void refresh();
	return c.json({ ok: true });
});

app.get("/api/decisions", (c) => {
	const names = new Map(wa.chats().map((x) => [x.pk, x.name]));
	const events = store.events();
	return c.json(
		store.recentDecisions(100).map((d) => {
			const e = events.get(`${d.pk}:${d.last_pk}`);
			return {
				...d,
				name: names.get(d.pk) ?? String(d.pk),
				event: e ? { status: e.status, result: e.result } : null,
			};
		}),
	);
});

let statsCache: { at: number | null; t: number; data: ReturnType<typeof stats> } | null = null;
/** Answer performance over the last 13 weeks, plus what was done through zapzero. Cached per snapshot. */
function stats() {
	const who = new Map<number, Who>(
		wa.chats().map((c) => [c.pk, c.group ? "grupo" : c.saved ? "conhecido" : "desconhecido"]),
	);
	const usage: Record<string, Record<string, number>> = {};
	for (const d of store.recentDecisions(100_000)) {
		if (d.kind === "skip") continue;
		const w = weekOf(d.at);
		usage[w] ??= {};
		usage[w][d.kind] = (usage[w][d.kind] ?? 0) + 1;
	}
	return {
		weeks: cohorts(wa.messageLog(91), (pk) => who.get(pk) ?? null),
		usage,
		unread: {
			conhecido: wa
				.chats()
				.filter((c) => !c.group && c.saved)
				.reduce((s, c) => s + c.unread, 0),
			desconhecido: wa
				.chats()
				.filter((c) => !c.group && !c.saved)
				.reduce((s, c) => s + c.unread, 0),
			grupo: wa
				.chats()
				.filter((c) => c.group)
				.reduce((s, c) => s + c.unread, 0),
		},
	};
}
const cachedStats = () => {
	// ~0.4 s per run (91 days of messages); a search can take a snapshot every 30 s, so recompute at most every 10 min
	const at = wa.snapshotAt();
	if (
		!statsCache ||
		(statsCache.at !== at && (statsCache.at == null || Date.now() - statsCache.t > 10 * 60_000))
	)
		statsCache = { at, t: Date.now(), data: stats() };
	return statsCache.data;
};
app.get("/api/stats", (c) => c.json(cachedStats()));

// Parachute: Skydive in use, session time, the week's quota. Read-only, no AI (skydive.ts)
app.get("/api/parachute", (c) =>
	c.json({
		...skydive.status(),
		semEvento: missedList().length,
		lang: store.kvGet("lang") === "en" ? "en" : "pt",
	}),
);
app.post("/api/focus", async (c) => {
	const p = z
		.object({ mode: z.string().max(20).nullable() })
		.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	if (!skydive.acceptFocus(p.data.mode)) return c.json({ error: "session" }, 409);
	// inbox zero, on the owner's click: the panel goes to the first chat of the queue (as `show` does)
	if (p.data.mode === "inbox_zero") {
		const first = queue(1)[0];
		if (first?.pk) {
			goto = { pk: first.pk, at: Date.now() };
			if (existsSync("/Applications/zapzero.app")) Bun.spawnSync(["open", "-g", "-a", "zapzero"]);
		}
	}
	return c.json(skydive.status());
});
app.post("/api/parachute/goal", async (c) => {
	const p = z
		.object({ pct: z.number().min(1).max(100).nullable() })
		.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	skydive.setGoal(p.data.pct);
	return c.json(skydive.status());
});

/**
 * One queue for a session with Skydive, every source: confirmed meetings missing from the calendar, then WhatsApp's urgent chats, then what's urgent elsewhere
 * (urgency ≥ 2), then this week's chats, then the rest of the other sources, then older chats.
 */
type QueueItem = {
	/** wa, deco, gmail, or semEvento: a confirmed meeting with no calendar event (pk = its chat, msg = the message) */
	src: string;
	msg?: number;
	/** WhatsApp: pk and lastPk (decide/show); other sources: key and rev (items/decide) */
	pk?: number;
	lastPk?: number | null;
	key?: string;
	rev?: string;
	title: string;
	reason: string;
	at: number | null;
	brief?: { decisao: string; pendente: string } | null;
	preview?: string;
};
function queue(limit = 20): QueueItem[] {
	const box = buildInbox(
		wa.chats(),
		store.triages(),
		store.drafts(),
		store.decisions(),
		Date.now(),
		pendingInvites(),
		store.briefs(),
		store.snoozes(),
	);
	const w = (id: "urgente" | "semana" | "antigas") =>
		box[id].map((i) => ({
			src: "wa",
			pk: i.pk,
			lastPk: i.lastPk,
			title: i.name,
			reason: i.reason,
			at: i.lastAt,
			brief: i.brief && { decisao: i.brief.decisao, pendente: i.brief.pendente },
		}));
	const others = SOURCES.flatMap(({ source }) =>
		rankItems(
			store.items(source.id),
			store.itemTriages(),
			store.itemDecisions(),
			Date.now(),
			store.snoozes(),
		),
	).map((i) => ({
		src: i.src,
		key: i.key,
		rev: i.rev,
		title: i.title,
		reason: i.reason,
		at: i.at,
		preview: i.preview.slice(0, 200),
		urgencia: i.urgencia,
	}));
	const hot = others.filter((i) => (i.urgencia ?? 0) >= 2);
	const rest = others.filter((i) => (i.urgencia ?? 0) < 2);
	// before anything else: a meeting the owner confirmed that has no calendar event yet
	const missed = missedList().map((p) => ({
		src: "semEvento",
		pk: p.pk,
		msg: p.msg,
		title: `${p.title ?? "Compromisso"} · ${p.name}`,
		reason: `confirmado sem evento na agenda: ${p.start}`,
		at: p.at,
		preview: p.text.slice(0, 200),
	}));
	return [...missed, ...w("urgente"), ...hot, ...w("semana"), ...rest, ...w("antigas")]
		.slice(0, limit)
		.map(({ urgencia: _, ...i }: QueueItem & { urgencia?: number | null }) => i);
}
app.get("/api/queue", (c) => c.json(queue(Number(c.req.query("limit") ?? 20) || 20)));

// ---- the other sources (deco.chat, Gmail): read-only lists, opened by link ----------------------

app.get("/api/sources", (c) =>
	c.json([
		{ id: "wa", name: "WhatsApp", ready: true, status: null, count: null },
		...SOURCES.map(({ source }) => {
			const status = store.sourceStatus(source.id);
			return {
				id: source.id,
				name: source.name,
				// Gmail is always pickable: its screen is where the owner sets it up through deco Studio
				ready: status != null || source.id === "gmail",
				status,
				count: status
					? rankItems(
							store.items(source.id),
							store.itemTriages(),
							store.itemDecisions(),
							Date.now(),
							store.snoozes(),
						).length
					: null,
			};
		}),
	]),
);
app.get("/api/items/:src", (c) => {
	const src = c.req.param("src");
	return c.json({
		status: store.sourceStatus(src),
		refreshing: running != null || sourcing,
		items: rankItems(
			store.items(src),
			store.itemTriages(),
			store.itemDecisions(),
			Date.now(),
			store.snoozes(),
		),
	});
});
const ItemRef = z.object({ key: z.string().min(3).max(300), rev: z.string().max(100) });
/** a deco.chat room link as the desktop app's own: https://chat.decocms.com/b/<room>?t=<thread> → decochat://b/<room>?t=<thread> */
const deskLink = (url: string) => url.replace(/^https:\/\/[^/]+\/(?=b\/)/, "decochat://");
// opens the item in its own app by the link the source gave (never one from the request).
// A Gmail thread opens in Gmail on the web, in the default browser.
app.post("/api/items/open", async (c) => {
	const p = ItemRef.pick({ key: true }).safeParse(await c.req.json().catch(() => null));
	const it = p.success ? store.item(p.data.key) : null;
	if (!it || !p.success) return c.json({ error: "item" }, 404);
	if (!/^https:/.test(it.url)) return c.json({ error: "url" }, 400);
	if (it.src === "deco" && (await Bun.spawn(["open", deskLink(it.url)]).exited) === 0) {
		// the deco.chat desktop app took it (decochat://b/<room>?t=<thread>); no app: the web link below
	} else await Bun.spawn(["open", it.url]).exited;
	void placeFront();
	return c.json({ ok: true });
});
// done / skip / ignore change only zapzero's list; nothing is marked read, archived or answered
app.post("/api/items/decide", async (c) => {
	const p = ItemRef.extend({ kind: z.enum(["done", "skip", "ignore"]) }).safeParse(
		await c.req.json().catch(() => null),
	);
	if (!p.success || !store.item(p.data.key)) return c.json({ error: "invalid" }, 400);
	store.decideItem(p.data.key, p.data.kind === "ignore" ? "0" : p.data.rev, p.data.kind);
	return c.json({ ok: true });
});
app.post("/api/items/undo", async (c) => {
	const p = ItemRef.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "invalid" }, 400);
	store.undecideItem(p.data.key, p.data.rev);
	store.undecideItem(p.data.key, "0");
	return c.json({ ok: true });
});
// Gmail through deco Studio: where the setup is (login, org, connection), and its two steps. Read-only.
app.get("/api/gmail", async (c) => c.json(await gmailSrc.setup(c.req.query("fresh") === "1")));
app.post("/api/gmail/login", (c) => {
	gmailSrc.startLogin();
	return c.json({ ok: true });
});
app.post("/api/gmail/org", async (c) => {
	const p = z
		.object({ org: z.string().regex(/^[\w-]{0,100}$/) })
		.safeParse(await c.req.json().catch(() => null));
	if (!p.success) return c.json({ error: "org" }, 400);
	const s = await gmailSrc.setOrg(p.data.org);
	if (s.state === "ready") void refreshSources().catch(() => {});
	return c.json(s);
});
let sourcing = false;
app.post("/api/items/refresh", (c) => {
	if (!sourcing && !running) {
		sourcing = true;
		void refreshSources()
			.catch((e) => console.log(`sources: ${String(e).slice(0, 200)}`))
			.finally(() => {
				sourcing = false;
			});
	}
	return c.json({ ok: true });
});

// ---- LinkedIn through the zapzero browser extension (linkedin.ts, extension/) ----------------------
// Only on an explicit ask (panel click, MCP, CLI): no crawl. One job at a time, the gap, the daily cap and the
// backoff are linkedin.ts's; answers are cached (keys carry a version: bump it when the normalized shape changes). The log has counts and status only, never profile data.

const liQueue = new li.Queue();
const ext = {
	seenAt: 0,
	polling: 0,
	loggedIn: null as boolean | null,
	version: null as string | null,
};
const extConnected = () => ext.polling > 0 || Date.now() - ext.seenAt < 30_000;
const liLimit = (): li.Limit => JSON.parse(store.kvGet("linkedin_limit") ?? "null") ?? li.LIMIT0;
const EXT_DIR = `${process.cwd()}/extension`;
/** one-time pairing codes (code -> expires at), made by the panel's button */
const pairCodes = new Map<string, number>();
const same = (a: string, b: string) => {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
};

async function liRun(
	key: string,
	paths: string[],
	parse: (data: unknown) => unknown,
): Promise<{ data: unknown; cached: boolean } | { error: string }> {
	const hit = store.liCached(key, li.LI_CFG.ttlMs);
	if (hit) return { data: hit, cached: true };
	if (!extConnected()) return { error: li.errorText("not_connected") };
	if (ext.loggedIn === false) return { error: li.errorText("not_logged_in") };
	const why = li.blocked(liLimit(), Date.now(), li.LI_CFG, paths.length * 2); // worst case: each path retried once from a tab
	if (why) return { error: why };
	const r = await liQueue.add(paths, li.LI_CFG.gapMs);
	const limited = r.error === "rate_limited" || r.error === "challenge";
	const l = li.record(liLimit(), Date.now(), r.requests, limited, li.LI_CFG);
	store.kvSet("linkedin_limit", JSON.stringify(l));
	console.log(
		`linkedin: ${r.error ?? "ok"} (http ${r.status}, ${r.requests} req, today ${l.count}/${li.LI_CFG.perDay})`,
	);
	if (r.error === "not_logged_in") ext.loggedIn = false;
	if (r.error) return { error: li.errorText(r.error) };
	const data = parse(r.data);
	if (data == null)
		return { error: "LinkedIn answered, but zapzero could not read a profile in it" };
	store.liCache(key, data);
	return { data, cached: false };
}
const liAnswer = (c: Context, r: Awaited<ReturnType<typeof liRun>>) =>
	"error" in r ? c.json(r, 502) : c.json(r);

const LiSearch = z.object({
	q: z.string().trim().min(2).max(100),
	kind: z.enum(["people", "companies"]).default("people"),
	limit: z.number().int().min(1).max(10).default(10),
});
app.post("/api/linkedin/search", async (c) => {
	const b = LiSearch.safeParse(await c.req.json().catch(() => null));
	if (!b.success) return c.json({ error: "q: 2-100 characters; kind: people | companies" }, 400);
	const { q, kind, limit } = b.data;
	const r = await liRun(`v3:search:${kind}:${q.toLowerCase()}`, li.searchPaths(q, kind), (d) =>
		li.normalizeSearch(d, kind, 10),
	);
	return liAnswer(c, "data" in r ? { ...r, data: (r.data as li.SearchHit[]).slice(0, limit) } : r);
});

app.post("/api/linkedin/profile", async (c) => {
	const b = (await c.req.json().catch(() => null)) as { id?: string; url?: string } | null;
	const id = li.profileId(String(b?.id ?? b?.url ?? ""));
	if (!id) return c.json({ error: "id: a linkedin.com/in/… URL or the name after /in/" }, 400);
	return liAnswer(
		c,
		await liRun(`v3:profile:${id.toLowerCase()}`, li.profilePaths(id), (d) =>
			li.normalizeProfile(d, id),
		),
	);
});

app.get("/api/linkedin/status", (c) => {
	const l = liLimit();
	const today = new Date().toLocaleDateString("sv");
	return c.json({
		connected: extConnected(),
		paired: store.kvGet("ext_token") != null,
		lastSeen: ext.seenAt || null,
		loggedIn: ext.loggedIn,
		version: ext.version,
		today: l.day === today ? l.count : 0,
		perDay: li.LI_CFG.perDay,
		backoffUntil: l.backoffUntil > Date.now() ? l.backoffUntil : null,
		dir: existsSync(`${EXT_DIR}/manifest.json`) ? EXT_DIR : null,
	});
});

/** pairing: a one-time code in a page the extension's content script reads; open = open it in Comet */
app.post("/api/linkedin/pair", async (c) => {
	const b = (await c.req.json().catch(() => ({}))) as { open?: boolean };
	const code = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");
	pairCodes.set(code, Date.now() + 10 * 60_000);
	const url = `http://127.0.0.1:${PORT}/ext/pair?code=${code}`;
	const browser = process.env.ZAP_BROWSER ?? "Comet";
	if (b.open)
		await Bun.spawn(
			existsSync(`/Applications/${browser}.app`) ? ["open", "-a", browser, url] : ["open", url],
		).exited;
	return c.json({ url });
});

/** shows the extension's folder in Finder, for Load unpacked */
app.post("/api/linkedin/reveal", async (c) => {
	if (!existsSync(`${EXT_DIR}/manifest.json`))
		return c.json({ error: "extension/ not found" }, 404);
	await Bun.spawn(["open", "-R", `${EXT_DIR}/manifest.json`]).exited;
	return c.json({ ok: true, dir: EXT_DIR });
});

app.all("/api/*", (c) => c.json({ error: "route" }, 404));

// ---- the extension's side: no CORS (its service worker has host permission), its own token ----------

const PAIR_PAGE = (en: boolean) => `<!doctype html><meta charset="utf-8"><title>zapzero</title>
<style>body{font:15px system-ui;margin:15vh auto;max-width:28rem;text-align:center;color:#222}</style>
<h1>zapzero</h1><p id="status">${en ? "Pairing with the browser extension…" : "Pareando com a extensão do navegador…"}</p>
<script>setTimeout(()=>{if(!document.body.dataset.zapExt)document.getElementById("status").textContent=${JSON.stringify(
	en
		? "Extension not found in this browser: install it (panel: Browser extension) and click Pair again."
		: "Extensão não encontrada neste navegador: instale (painel: Extensão do navegador) e clique em Parear de novo.",
)}},4000)</script>`;
app.get("/ext/pair", (c) => c.html(PAIR_PAGE(store.kvGet("lang") === "en")));

app.post("/ext/pair", async (c) => {
	const { code } = ((await c.req.json().catch(() => ({}))) as { code?: string }) ?? {};
	const exp = code ? pairCodes.get(code) : undefined;
	if (!code || !exp || exp < Date.now()) return c.json({ error: "code" }, 401);
	pairCodes.delete(code);
	// a new pairing replaces the previous one
	const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
	store.kvSet("ext_token", token);
	ext.seenAt = Date.now();
	return c.json({ token });
});

app.use("/ext/*", async (c, next) => {
	const want = store.kvGet("ext_token");
	if (!want || !same(c.req.header("x-zap-ext") ?? "", want)) return c.json({ error: "token" }, 401);
	await next();
});

/** long poll: a job, or 204 after ~20 s. Waits out the gap between LinkedIn requests before handing one out. */
app.get("/ext/poll", async (c) => {
	ext.seenAt = Date.now();
	ext.loggedIn = c.req.query("li") === "1" ? true : c.req.query("li") === "0" ? false : null;
	ext.version = c.req.query("v") ?? null;
	ext.polling++;
	try {
		const until = Date.now() + 20_000;
		while (Date.now() < until) {
			const job = li.gapWait(liLimit(), Date.now(), li.LI_CFG) === 0 ? liQueue.take() : undefined;
			if (job) return c.json(job);
			await Bun.sleep(250);
		}
		return c.body(null, 204);
	} finally {
		ext.polling--;
		ext.seenAt = Date.now();
	}
});

const ExtResult = z.object({
	id: z.string(),
	status: z.number().int(),
	requests: z.number().int().min(0).max(5),
	data: z.unknown().optional(),
	error: z.string().max(40).optional(),
});
app.post("/ext/result", async (c) => {
	const b = ExtResult.safeParse(await c.req.json().catch(() => null));
	if (!b.success) return c.json({ error: "body" }, 400);
	const { id, ...r } = b.data;
	return c.json({ ok: liQueue.finish(id, r) });
});

// Optional MCP endpoint for agents (deco Studio and others). Same token, as a Bearer header, x-zap-token or ?t=.
app.all("/mcp", async (c) => {
	const cors = {
		"access-control-allow-origin": "*",
		"access-control-allow-headers":
			"content-type, authorization, x-zap-token, mcp-protocol-version",
		"access-control-allow-methods": "GET, POST, OPTIONS",
	};
	if (c.req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
	const got = Buffer.from(
		c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ??
			c.req.header("x-zap-token") ??
			c.req.query("t") ??
			"",
	);
	const want = Buffer.from(TOKEN);
	if (got.length !== want.length || !timingSafeEqual(got, want))
		return c.json({ error: "token" }, 401, cors);
	const res = await handleMcp(c.req.raw, async (route, body) => {
		const r = await app.request(`/api/${route}`, {
			method: body === undefined ? "GET" : "POST",
			headers: { "x-zap-token": TOKEN, "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		return r.json();
	});
	for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
	return res;
});

// "Para o agente Skydive", as text for an agent to fetch. Paths and formats only, never the token: no token needed.
const notice = (lang?: string) =>
	agentNotice(
		(lang ?? store.kvGet("lang")) === "en" ? "en" : "pt",
		PORT,
		`${DATA.replace(homedir(), "~")}/token`,
	);
app.get("/skydive.txt", (c) => c.text(noticeText(notice(c.req.query("lang")))));
app.get("/skydive.json", (c) => c.json(notice(c.req.query("lang"))));

// The panel's own files carry no data; inside Studio they load from origin "null" in CORS mode.
app.use("/*", async (c, next) => {
	await next();
	c.header("access-control-allow-origin", "*");
});
// a room thread's button (room-threads.ts): signed, so only links zapzero made act; it hands the chat to
// zapzero.app, which opens WhatsApp Desktop on it. Nothing but the pk is in the redirect.
app.get("/open/:pk", (c) => {
	const pk = Number(c.req.param("pk"));
	const got = Buffer.from(c.req.query("s") ?? "");
	const want = Buffer.from(openSig(pk));
	if (!Number.isInteger(pk) || got.length !== want.length || !timingSafeEqual(got, want))
		return c.text("link inválido", 403);
	return c.redirect(`zapzero://chat/${pk}`, 302);
});

app.use("/*", serveStatic({ root: "./dist" }));
app.get("/*", serveStatic({ path: "./dist/index.html" }));

// ---- cli ------------------------------------------------------------------------------------

const cmd = process.argv[2];
if (cmd === "serve") {
	store.resetInterrupted();
	if (process.env.ZAP_PARACHUTE !== "0") skydive.start();
	if (!existsSync("dist/index.html"))
		console.warn("dist/ missing: run `bun run build` (or `bun run dev`)");
	Bun.serve({ hostname: "127.0.0.1", port: PORT, fetch: app.fetch, idleTimeout: 60 });
	console.log(`zapzero on http://127.0.0.1:${PORT}  (token in ${"$ZAP_DATA"}/token)`);
	if (REFRESH_MIN > 0) {
		if (wa.snapshotAt() == null || Date.now() - wa.snapshotAt()! > REFRESH_MIN * 60_000)
			void refresh();
		setInterval(() => void refresh(), REFRESH_MIN * 60_000);
	}
} else if (cmd === "snapshot") {
	await wa.snapshot();
	console.log(`${wa.chats().length} chats`);
} else if (cmd === "triage") {
	await ai.triage();
} else if (cmd === "voice") {
	await ai.suggestVoice();
} else if (cmd === "digest") {
	await ai.groupDigest(console.log, true);
} else if (cmd === "learn") {
	await ai.learn(console.log, true);
} else if (cmd === "suggest") {
	await ai.suggest(console.log, true);
} else if (cmd === "drafts") {
	await ai.drafts();
} else if (cmd === "briefs") {
	await ai.briefs();
} else if (cmd === "refresh") {
	await refresh();
} else if (cmd === "api") {
	// `zap api <route> [json]`: the API for agents and scripts. Goes to the running server when there is one
	// (its refresh lock and pipeline), else runs the route in this process. GET without a body, POST with one.
	const [route = "", body] = process.argv.slice(3);
	const init = {
		method: body === undefined ? "GET" : "POST",
		headers: { "x-zap-token": TOKEN, "content-type": "application/json" },
		body,
	};
	const url = `/api/${route.replace(/^\/?(api\/)?/, "")}`;
	const res = await fetch(`http://127.0.0.1:${PORT}${url}`, init).catch(() =>
		app.request(url, init),
	);
	console.log(await res.text());
	process.exit(res.ok ? 0 : 1);
} else if (cmd === "mcp") {
	// `zapzero mcp [tool] [json]`: the MCP tools from a shell (Skydive, scripts). No tool = tools/list.
	const [tool, args = "{}"] = process.argv.slice(3);
	const res = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${TOKEN}`,
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
		},
		body: JSON.stringify(
			tool
				? {
						jsonrpc: "2.0",
						id: 1,
						method: "tools/call",
						params: { name: tool, arguments: JSON.parse(args) },
					}
				: { jsonrpc: "2.0", id: 1, method: "tools/list" },
		),
	}).catch(() => null);
	if (!res) {
		console.error(`zapzero is not running on 127.0.0.1:${PORT}`);
		process.exit(1);
	}
	const j = (await res.json()) as {
		result?: {
			tools?: { name: string; description?: string }[];
			content?: { text: string }[];
			isError?: boolean;
		};
		error?: unknown;
	};
	if (j.result?.tools)
		for (const t of j.result.tools)
			console.log(`${t.name}\t${t.description?.split(". ")[0] ?? ""}`);
	else
		console.log(j.result?.content?.map((x) => x.text).join("\n") ?? JSON.stringify(j.error ?? j));
	process.exit(res.ok && !j.error && !j.result?.isError ? 0 : 1);
} else if (cmd === "stats") {
	console.log(JSON.stringify(cachedStats(), null, 1));
} else if (cmd === "inbox") {
	const box = buildInbox(
		wa.chats(),
		store.triages(),
		store.drafts(),
		store.decisions(),
		Date.now(),
		pendingInvites(),
		store.briefs(),
		store.snoozes(),
	);
	for (const k of CATEGORIES) {
		const items = box[k.id];
		console.log(
			`${k.label}: ${items.length} (${items.filter((i) => i.draft).length} com rascunho)`,
		);
	}
} else {
	console.log(
		"uso: bun server/main.ts serve | snapshot | triage | briefs | drafts | suggest | voice | learn | digest | refresh | sources | inbox | stats | api <route> [json]",
	);
	process.exit(1);
}
