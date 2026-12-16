// Gmail as a source, read-only, through the owner's deco Studio: the Gmail connection of a Studio org,
// reached with the decocms CLI and the owner's own CLI login (the CLI keeps its session; zapzero never sees a
// token). Only READ tools are ever called. A thread opens in Gmail on the web. Nothing is sent, archived,
// labelled, trashed or marked read.
import * as store from "../store.ts";
import type { ListResult, Source, SourceItem } from "./types.ts";

/** The CLI: ZAP_DECOCMS (a path), else `bun x decocms@latest`. ZAP_STUDIO_HOME = another CLI session dir. */
const CLI = process.env.ZAP_DECOCMS
	? [process.env.ZAP_DECOCMS]
	: [process.execPath, "x", "decocms@latest"];
const HOME = process.env.ZAP_STUDIO_HOME ? ["--home", process.env.ZAP_STUDIO_HOME] : [];
const TARGET = "https://studio.decocms.com";
/** The only Gmail tools zapzero calls: the gate against send/modify/trash lives here, not in a prompt. */
const READ = new Set(["gmail_list_conversations", "gmail_get_conversation"]);
/** Per read: one INBOX page, then the thread only for those that changed since the last read. */
const MAX_THREADS = 100;
const MAX_GETS = 60;

/** The JSON a CLI command printed (after bun's "Resolving…" lines), or null. */
export function parseOut(out: string): unknown {
	const i = out.search(/^[[{]/m);
	try {
		return i < 0 ? null : JSON.parse(out.slice(i));
	} catch {
		return null;
	}
}

// One CLI process at a time: parallel `bun x` runs race on the same install dir and fail.
let queue: Promise<unknown> = Promise.resolve();
function deco(args: string[]) {
	const run = queue.then(() => decoNow(args));
	queue = run.catch(() => {});
	return run;
}

async function decoNow(args: string[]) {
	const p = Bun.spawn([...CLI, ...HOME, ...args], { stdout: "pipe", stderr: "pipe" });
	const kill = setTimeout(() => p.kill(), 90_000);
	const [out, err] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()];
	clearTimeout(kill);
	const ok = (await p.exited) === 0;
	// the CLI's own error, in its words: the last line that isn't bun's resolver chatter
	const why = `${err}\n${out}`
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l && !/^(Resolving|Resolved|Saved lockfile)/.test(l))
		.at(-1)
		?.slice(0, 200);
	return { ok, json: parseOut(out), why: why || "o decocms CLI falhou" };
}

// ---- setup: login -> org -> Gmail connection --------------------------------------------------

export const org = () => store.kvGet("studio:org") || process.env.ZAP_STUDIO_ORG || "";
export const connectionsUrl = (o: string) => `${TARGET}/${o}/settings/connections`;

export type Setup =
	| { state: "login"; why?: string }
	| { state: "org"; orgs: { slug: string; name: string }[] }
	| { state: "connect"; org: string; url: string; why?: string }
	| { state: "ready"; org: string; connection: string; title: string }
	| { state: "error"; why: string };

type Conn = {
	id: string;
	title?: string;
	app_name?: string | null;
	app_id?: string | null;
	status?: string;
};
/** Pure: the org's Gmail connection (Studio's store app google-gmail), if any. */
export const pickGmail = (items: Conn[]) =>
	items.find(
		(c) =>
			c.status !== "inactive" &&
			(c.app_name === "google-gmail" ||
				c.app_id === "deco/google-gmail" ||
				/gmail/i.test(c.title ?? "")),
	);

let cached: { at: number; v: Setup } | null = null;
let checking: Promise<Setup> | null = null;
let login: ReturnType<typeof Bun.spawn> | null = null;

/** Where the owner is in the setup. Cached (5 min when ready, 10 s while setting up), one check at a time. */
export function setup(fresh = false): Promise<Setup> {
	const ttl = cached?.v.state === "ready" ? 300_000 : 10_000;
	if (!fresh && cached && Date.now() - cached.at < ttl) return Promise.resolve(cached.v);
	checking ??= check()
		.catch((e): Setup => ({ state: "error", why: String((e as Error).message ?? e).slice(0, 200) }))
		.then((v) => {
			cached = { at: Date.now(), v };
			checking = null;
			return v;
		});
	return checking;
}

async function check(): Promise<Setup> {
	const who = await deco(["auth", "whoami"]);
	if (!who.ok)
		return /not logged in/i.test(who.why) ? { state: "login" } : { state: "error", why: who.why };
	let o = org();
	if (!o) {
		const r = await deco(["orgs", "--json"]);
		if (!r.ok) return { state: "error", why: r.why };
		const orgs = ((r.json as { slug: string; name: string }[]) ?? []).map(({ slug, name }) => ({
			slug,
			name,
		}));
		const only = orgs.length === 1 ? orgs[0] : undefined;
		if (!only) return { state: "org", orgs };
		o = only.slug;
		store.kvSet("studio:org", o);
	}
	const list = await deco(["tools", "call", "COLLECTION_CONNECTIONS_LIST", "--org", o, "-d", "{}"]);
	if (!list.ok) return { state: "error", why: `org ${o}: ${list.why}` };
	const c = pickGmail((list.json as { items?: Conn[] })?.items ?? []);
	if (!c) return { state: "connect", org: o, url: connectionsUrl(o) };
	const test = await deco([
		"tools",
		"call",
		"CONNECTION_TEST",
		"--org",
		o,
		"-d",
		JSON.stringify({ id: c.id }),
	]);
	const t = test.json as { healthy?: boolean; reason?: string } | null;
	if (!test.ok || !t?.healthy)
		return { state: "connect", org: o, url: connectionsUrl(o), why: t?.reason ?? test.why };
	return { state: "ready", org: o, connection: c.id, title: c.title ?? "Gmail" };
}

/** Starts `decocms auth login` (it opens the browser; the CLI keeps the session). One at a time. */
export function startLogin() {
	if (login && login.exitCode === null) return;
	login = Bun.spawn([...CLI, ...HOME, "auth", "login"], { stdout: "ignore", stderr: "ignore" });
	void login.exited.then(() => {
		cached = null;
	});
}

/** Saves the org (or clears it with ""), then checks again. */
export function setOrg(o: string) {
	store.kvSet("studio:org", o);
	return setup(true);
}

// ---- reading --------------------------------------------------------------------------------

async function call<T>(conn: string, o: string, tool: string, args: object): Promise<T> {
	if (!READ.has(tool)) throw new Error(`ferramenta não permitida: ${tool}`);
	const r = await deco([
		"tools",
		"call",
		"CONNECTION_TOOL_CALL",
		"--org",
		o,
		"-d",
		JSON.stringify({ connectionId: conn, toolName: tool, arguments: args }),
	]);
	const j = r.json as {
		structuredContent?: T;
		isError?: boolean;
		content?: { text?: string }[];
	} | null;
	if (!r.ok || !j?.structuredContent || j.isError)
		throw new Error(
			r.ok ? (j?.content?.[0]?.text ?? "resposta vazia do Gmail").slice(0, 200) : r.why,
		);
	return j.structuredContent;
}

type Thread = {
	id: string;
	historyId: string;
	messages?: {
		labelIds?: string[];
		from?: string;
		subject?: string;
		date?: string;
		snippet?: string;
	}[];
};

/** "Ana Souza <ana@x.com>" -> "Ana Souza" */
const fromName = (v: string) =>
	v
		.replace(/<[^>]*>/, "")
		.replace(/"/g, "")
		.trim() || v;

/** Pure: one thread as an item; mine = its last message is in SENT. */
export function threadItem(t: Thread, snippet: string): SourceItem | null {
	const last = t.messages?.at(-1);
	if (!last) return null;
	return {
		src: "gmail",
		id: t.id,
		rev: t.historyId,
		title: last.subject || t.messages?.[0]?.subject || "(sem assunto)",
		who: fromName(last.from ?? ""),
		preview: snippet || last.snippet || "",
		at: Date.parse(last.date ?? "") || null,
		url: `https://mail.google.com/mail/u/0/#inbox/${t.id}`,
		unread: !!last.labelIds?.includes("UNREAD"),
		mine: !!last.labelIds?.includes("SENT"),
	};
}

export const gmail: Source = {
	id: "gmail",
	name: "Gmail",
	async list(): Promise<ListResult> {
		const s = await setup();
		if (s.state !== "ready")
			return {
				ok: false,
				why:
					s.state === "error"
						? s.why
						: s.state === "login"
							? "entre no deco Studio"
							: s.state === "org"
								? "escolha a org do deco Studio"
								: "conecte o Gmail no Studio",
			};
		try {
			const page = await call<{ threads?: { id: string; historyId: string; snippet?: string }[] }>(
				s.connection,
				s.org,
				"gmail_list_conversations",
				{ maxResults: MAX_THREADS, labelIds: ["INBOX"] },
			);
			const known = new Map(store.items("gmail").map((i) => [i.id, i]));
			const threads = page.threads ?? [];
			const changed = threads
				.filter((t) => known.get(t.id)?.rev !== t.historyId)
				.slice(0, MAX_GETS);
			const fresh = new Map<string, SourceItem>();
			for (const t of changed) {
				const r = await call<{ thread: Thread }>(s.connection, s.org, "gmail_get_conversation", {
					id: t.id,
					format: "metadata",
				});
				const it = threadItem(r.thread, t.snippet ?? "");
				if (it) fresh.set(t.id, it);
			}
			const out: SourceItem[] = [];
			for (const t of threads) {
				// past the budget a known thread keeps its last reading; the rest comes on the next read
				const f = fresh.get(t.id);
				const k = known.get(t.id);
				if (f) out.push(f);
				else if (k) out.push({ ...k, unread: !!k.unread, mine: !!k.mine });
			}
			return { ok: true, items: out };
		} catch (e) {
			if (/auth|401|403|token/i.test((e as Error).message)) cached = null;
			return { ok: false, why: (e as Error).message };
		}
	},
};
