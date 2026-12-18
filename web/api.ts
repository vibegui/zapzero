import type { Digest } from "../server/ai.ts";
import type { Person } from "../server/emails.ts";
import type { CategoryId, Item, RankedItem } from "../server/inbox.ts";
import type { Profile, SearchHit } from "../server/linkedin.ts";
import type { Quota } from "../server/parachute.ts";
import type { Week, Who } from "../server/stats.ts";
import type {
	Decision,
	DecisionKind,
	Learned,
	Proposal,
	SessionRow,
	Voice,
} from "../server/store.ts";
import type { Message } from "../server/wa.ts";
import { t } from "./i18n.ts";

export type {
	CategoryId,
	DecisionKind,
	Item,
	Message,
	Person,
	Profile,
	RankedItem,
	SearchHit,
	Voice,
};
/** the browser extension that asks LinkedIn with the owner's session (server/linkedin.ts) */
export type ExtStatus = {
	connected: boolean;
	paired: boolean;
	lastSeen: number | null;
	/** null = not known yet */
	loggedIn: boolean | null;
	version: string | null;
	today: number;
	perDay: number;
	backoffUntil: number | null;
	/** the repo's extension/ folder, for Load unpacked */
	dir: string | null;
};
export type Inbox = {
	lang: "pt" | "en";
	snapshotAt: number | null;
	refreshing: boolean;
	last: { at: number; ok: boolean; log: string[] } | null;
	spend24h: { what: string; n: number; cost: number }[];
	categories: { id: CategoryId; label: string; items: Item[] }[];
	voice: Voice;
	/** style rules learned from the owner's edits, waiting for them */
	learned: Learned | null;
	/** meetings found in messages, waiting on the owner (or being booked) */
	proposals: (Proposal & {
		name: string;
		phone: string | null;
		emails: string[];
		primary: string | null;
	})[];
	/** "Confirmados sem evento na agenda": meetings the owner confirmed that have no calendar event, soonest first */
	semEvento: (Proposal & {
		name: string;
		group: boolean;
		phone: string | null;
		emails: string[];
		primary: string | null;
	})[];
	/** whether the last runs could look for meetings and read the calendar (null = never ran) */
	semEventoHealth: {
		detect: { at: number; ok: boolean; why?: string } | null;
		calendar: { at: number; ok: boolean; why?: string } | null;
	};
	/** Claude Code found: replies with a time can create a calendar event */
	calendar: boolean;
	areas: { id: string; label: string; builtin: boolean }[];
	/** snoozed now, every source, soonest back first */
	snoozed: Snoozed[];
	suggestions: {
		id: string;
		label: string;
		criteria: string;
		reason: string;
		pks: number[];
		names: string[];
	}[];
};
export type Snoozed = {
	/** "wa:<pk>" or a source item's key */
	key: string;
	src: string;
	pk?: number;
	title: string;
	preview: string;
	until: number;
	at: number;
};
export type Stats = {
	weeks: Record<Who, Week[]>;
	usage: Record<string, Partial<Record<DecisionKind, number>>>;
	unread: Record<Who, number>;
};
type SessionSummary = { decided: number; perMin: number | null; spent: number | null };
type SessionDone = SessionRow & SessionSummary;
export type QueueItem = {
	src: string;
	pk?: number;
	lastPk?: number | null;
	key?: string;
	rev?: string;
	title: string;
	reason: string;
	at: number | null;
};
/** /api/parachute: Skydive in use, the session clock, the week's quota (null = sem dado) */
export type Parachute = {
	/** confirmed meetings with no calendar event: the HUD's badge */
	semEvento?: number;
	/** the panel's language, for the HUD window (it has no shell to set it) */
	lang?: "pt" | "en";
	running: boolean;
	session: { start: number; activeMs: number; idle: boolean; pctStart: number | null } | null;
	quota: Quota | null;
	last: SessionDone | null;
	recent: SessionDone[];
	/** this session so far */
	now: SessionSummary | null;
	/** the owner's cap per session, % of the week */
	goal: number | null;
	/** at this pace the week's quota runs out then (ms); null = it lasts to the reset */
	runsOutAt: number | null;
	/** focus mode, during a session only */
	focus: {
		front: { app: string; mode: string | null } | null;
		mode: string | null;
		suggested: string | null;
		off: boolean;
		offSince: number | null;
		noKey: boolean;
		today: { calls: number; cost: number };
	} | null;
};
/** Gmail through deco Studio: where the setup is (server/sources/gmail.ts Setup). */
export type GmailSetup =
	| { state: "login"; why?: string }
	| { state: "org"; orgs: { slug: string; name: string }[] }
	| { state: "connect"; org: string; url: string; why?: string }
	| { state: "ready"; org: string; connection: string; title: string }
	| { state: "error"; why: string };
export type SourceStatus = { ok: boolean; why?: string; at: number; n?: number } | null;
export type SourceInfo = {
	id: string;
	name: string;
	/** read at least once */
	ready: boolean;
	status: SourceStatus;
	count: number | null;
};
export type DecisionRow = Decision & {
	name: string;
	event: { status: "pending" | "ok" | "skipped" | "error"; result: string | null } | null;
};

/** The token arrives in the URL (?t=). A top-level tab on 127.0.0.1 also keeps it in its own localStorage, so a
 *  backlink with no token (a deco.chat thread's "Abrir no zapzero") opens; storage throws in a sandboxed frame. */
export const TOKEN = (() => {
	const t = new URLSearchParams(location.search).get("t") ?? "";
	try {
		if (t) localStorage.setItem("zap-token", t);
		return t || (localStorage.getItem("zap-token") ?? "");
	} catch {
		return t;
	}
})();

async function call<T>(path: string, body?: unknown): Promise<T> {
	// relative: works under any mount path (tailscale serve --set-path=/zap)
	const res = await fetch(`api/${path}`, {
		method: body === undefined ? "GET" : "POST",
		headers: {
			"x-zap-token": TOKEN,
			...(body === undefined ? {} : { "content-type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const json = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error((json as { error?: string }).error ?? `HTTP ${res.status}`);
	return json as T;
}

export const api = {
	inbox: () => call<Inbox>("inbox"),
	chat: (pk: number) => call<Message[]>(`chat/${pk}`),
	goto: () => call<{ pk: number; to?: string; at: number }>("goto"),
	/** bg: WhatsApp shows the chat behind the panel, which keeps the keyboard (copilot) */
	open: (pk: number, bg = false) =>
		call<{ via: "chat" | "app" }>(`open/${pk}${bg ? "?bg=1" : ""}`, {}),
	/** is WhatsApp showing this chat now (read-only) */
	showing: (pk: number) => call<{ shows: boolean }>(`showing/${pk}`),
	stats: () => call<Stats>("stats"),
	parachute: () => call<Parachute>("parachute"),
	sources: () => call<SourceInfo[]>("sources"),
	items: (src: string) =>
		call<{ status: SourceStatus; refreshing: boolean; items: RankedItem[] }>(`items/${src}`),
	openItem: (key: string) => call<{ ok: true }>("items/open", { key }),
	gmail: (fresh = false) => call<GmailSetup>(`gmail${fresh ? "?fresh=1" : ""}`),
	gmailLogin: () => call<{ ok: true }>("gmail/login", {}),
	gmailOrg: (org: string) => call<GmailSetup>("gmail/org", { org }),
	decideItem: (b: { key: string; rev: string; kind: "done" | "skip" | "ignore" }) =>
		call<{ ok: true }>("items/decide", b),
	undoItem: (b: { key: string; rev: string }) => call<{ ok: true }>("items/undo", b),
	/** zapzero's list only: hides the item until `until` (ms) or a new message */
	snooze: (b: { key: string; until: number }) => call<{ ok: true; until: string }>("snooze", b),
	unsnooze: (key: string) => call<{ ok: true }>("unsnooze", { key }),
	refreshItems: () => call<{ ok: true }>("items/refresh", {}),
	focus: (mode: string | null) => call<Parachute>("focus", { mode }),
	goal: (pct: number | null) => call<Parachute>("parachute/goal", { pct }),
	queue: (limit = 1) => call<QueueItem[]>(`queue?limit=${limit}`),
	decisions: () => call<DecisionRow[]>("decisions"),
	decide: (b: {
		pk: number;
		lastPk: number;
		kind: DecisionKind;
		text?: string;
		event?: boolean;
		invite?: string[];
		/** reply: archive in WhatsApp once the message is sent */
		archive?: boolean;
	}) =>
		call<{
			ok: true;
			via: "whatsapp" | "clipboard" | null;
			event: boolean;
			/** archive only: "ARCHIVED" or why WhatsApp was left as is */
			archived: string | null;
		}>("decide", b),
	undo: (b: { pk: number; lastPk: number }) => call<{ ok: true }>("undo", b),
	decideMany: (b: { kind: "archive" | "done"; items: { pk: number; lastPk: number }[] }) =>
		call<{ ok: true; n: number }>("decide/many", b),
	undoMany: (b: { items: { pk: number; lastPk: number }[] }) => call<{ ok: true }>("undo/many", b),
	schedule: (pk: number) =>
		call<{ ok: boolean; result: string; eventId: string | null }>("event/schedule", { pk }),
	invite: (b: { pk: number; email: string }) =>
		call<{ ok: boolean; result: string }>("event/invite", b),
	refresh: () => call<{ ok: true }>("refresh", {}),
	snapshot: () => call<{ ok: true }>("snapshot", {}),
	saveVoice: (b: { perfil: Record<string, string>; voz: string }) => call<{ ok: true }>("voice", b),
	suggestVoice: () => call<Voice>("voice/suggest", {}),
	proposal: (msg: number, b: { action: "accept" | "dismiss" | "known"; emails?: string[] }) =>
		call<{ ok: true }>(`proposal/${msg}`, b),
	digest: () => call<{ digest: Digest | null; running: boolean }>("digest"),
	makeDigest: () => call<{ running: boolean }>("digest", {}),
	keepLearned: (keep: string[]) => call<Voice>("voice/learned", { keep }),
	emails: () =>
		call<{
			people: Person[];
			running: boolean;
			last: { asked: number; found: number } | null;
			next: number;
		}>("emails"),
	findEmails: () => call<{ running: boolean }>("emails/find", {}),
	setPrimary: (b: { phone: string; email: string }) => call<{ ok: true }>("emails/primary", b),
	askEmail: (pk: number, text: string) =>
		call<{ via: "whatsapp" | "clipboard" }>(`ask-email/${pk}`, { text }),
	extStatus: () => call<ExtStatus>("linkedin/status"),
	extPair: () => call<{ url: string }>("linkedin/pair", { open: true }),
	extReveal: () => call<{ ok: true; dir: string }>("linkedin/reveal", {}),
	liSearch: (q: string) =>
		call<{ data: SearchHit[]; cached: boolean }>("linkedin/search", { q, kind: "people" }),
	liProfile: (id: string) => call<{ data: Profile; cached: boolean }>("linkedin/profile", { id }),
	setEmail: (b: { phone: string; email: string; status: "ok" | "nao" }) =>
		call<{ ok: true }>("emails/set", b),
};

export function ago(ms: number | null) {
	if (!ms) return "";
	const m = Math.round((Date.now() - ms) / 60_000);
	if (m < 1) return t("agora");
	if (m < 60) return `${m} min`;
	const h = Math.round(m / 60);
	if (h < 24) return `${h} h`;
	const d = Math.round(h / 24);
	if (d < 60) return `${d} d`;
	return `${Math.round(d / 30)} ${t("meses")}`;
}
