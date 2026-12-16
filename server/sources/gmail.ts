// Gmail as a source, read-only (scope gmail.readonly): INBOX threads whose last message isn't the owner's.
// The owner's own OAuth client (ZAP_GMAIL_CLIENT_ID/SECRET), a loopback redirect to this server with PKCE,
// and the refresh token in the macOS Keychain (never in .env or the database). A thread opens in Superhuman
// or in Gmail on the web, by link. Nothing is archived, labelled or marked read.
import { createHash, randomBytes } from "node:crypto";
import { PORT } from "../env.ts";
import * as store from "../store.ts";
import type { ListResult, Source, SourceItem } from "./types.ts";

const CLIENT_ID = process.env.ZAP_GMAIL_CLIENT_ID ?? "";
const CLIENT_SECRET = process.env.ZAP_GMAIL_CLIENT_SECRET ?? "";
const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const KEYCHAIN = "dev.zapzero.gmail";
export const REDIRECT = `http://127.0.0.1:${PORT}/gmail/callback`;
/** Per read: the INBOX page, then metadata only for threads that changed since the last read. */
const MAX_THREADS = 100;
const MAX_GETS = 60;

export const configured = () => !!CLIENT_ID && !!CLIENT_SECRET;
export const account = () => store.kvGet("gmail:email");

// ---- refresh token in the Keychain ----------------------------------------------------------

async function sec(args: string[]) {
	const p = Bun.spawn(["security", ...args], { stdout: "pipe", stderr: "ignore" });
	const out = await new Response(p.stdout).text();
	return { ok: (await p.exited) === 0, out: out.trim() };
}
const readToken = async () => {
	const r = await sec(["find-generic-password", "-s", KEYCHAIN, "-w"]);
	return r.ok && r.out ? r.out : null;
};
// shortcut: `security -w <value>` puts the token in this process's argv for an instant; a
// single-user Mac. Upgrade to the Security framework if zapzero ever runs where others list processes.
const saveToken = (email: string, token: string) =>
	sec(["add-generic-password", "-U", "-s", KEYCHAIN, "-a", email, "-w", token]);
export async function disconnect() {
	await sec(["delete-generic-password", "-s", KEYCHAIN]);
	store.kvSet("gmail:email", "");
	accessToken = null;
}

// ---- OAuth: PKCE + state, loopback redirect -------------------------------------------------

const b64url = (b: Buffer) => b.toString("base64url");
let pendingAuth: { state: string; verifier: string; at: number } | null = null;

/** The consent URL the owner opens in their browser. One at a time, valid for 10 minutes. */
export function authUrl() {
	const verifier = b64url(randomBytes(32));
	const state = b64url(randomBytes(16));
	pendingAuth = { state, verifier, at: Date.now() };
	const q = new URLSearchParams({
		client_id: CLIENT_ID,
		redirect_uri: REDIRECT,
		response_type: "code",
		scope: SCOPE,
		access_type: "offline",
		prompt: "consent",
		state,
		code_challenge: b64url(createHash("sha256").update(verifier).digest()),
		code_challenge_method: "S256",
	});
	return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

/** The redirect: checks state, trades the code for a refresh token, keeps it in the Keychain. */
export async function callback(
	code: string,
	state: string,
): Promise<{ ok: boolean; why?: string }> {
	const p = pendingAuth;
	if (!p || p.state !== state || Date.now() - p.at > 600_000)
		return { ok: false, why: "pedido expirado ou de outra aba: conecte de novo pelo painel" };
	pendingAuth = null;
	const res = await fetch("https://oauth2.googleapis.com/token", {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			client_id: CLIENT_ID,
			client_secret: CLIENT_SECRET,
			code,
			code_verifier: p.verifier,
			redirect_uri: REDIRECT,
			grant_type: "authorization_code",
		}),
	});
	const j = (await res.json().catch(() => ({}))) as {
		refresh_token?: string;
		access_token?: string;
		expires_in?: number;
		error?: string;
	};
	if (!res.ok || !j.refresh_token || !j.access_token)
		return { ok: false, why: j.error ?? `Google respondeu ${res.status}` };
	accessToken = {
		token: j.access_token,
		until: Date.now() + (j.expires_in ?? 3600) * 1000 - 60_000,
	};
	const prof = await gget<{ emailAddress: string }>("/profile");
	if (!prof) return { ok: false, why: "não consegui ler o endereço da conta" };
	const saved = await saveToken(prof.emailAddress, j.refresh_token);
	if (!saved.ok) return { ok: false, why: "o Keychain recusou guardar o token" };
	store.kvSet("gmail:email", prof.emailAddress);
	return { ok: true };
}

// ---- reading --------------------------------------------------------------------------------

let accessToken: { token: string; until: number } | null = null;
class AuthError extends Error {}

async function token() {
	if (accessToken && accessToken.until > Date.now()) return accessToken.token;
	const refresh = await readToken();
	if (!refresh) throw new AuthError("Gmail não conectado");
	const res = await fetch("https://oauth2.googleapis.com/token", {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			client_id: CLIENT_ID,
			client_secret: CLIENT_SECRET,
			refresh_token: refresh,
			grant_type: "refresh_token",
		}),
	});
	const j = (await res.json().catch(() => ({}))) as {
		access_token?: string;
		expires_in?: number;
		error?: string;
	};
	if (!res.ok || !j.access_token)
		// invalid_grant = revoked or expired: a failure to show, never an empty inbox
		throw new AuthError(`Gmail recusou o acesso (${j.error ?? res.status}): conecte de novo`);
	accessToken = {
		token: j.access_token,
		until: Date.now() + (j.expires_in ?? 3600) * 1000 - 60_000,
	};
	return accessToken.token;
}

async function gget<T>(path: string): Promise<T | null> {
	const res = await fetch(`${API}${path}`, {
		headers: { authorization: `Bearer ${await token()}` },
	});
	if (res.status === 401) {
		accessToken = null;
		throw new AuthError("Gmail recusou o acesso (401): conecte de novo");
	}
	if (!res.ok) throw new Error(`Gmail ${res.status}`);
	return (await res.json()) as T;
}

type Meta = {
	id: string;
	historyId: string;
	snippet?: string;
	messages?: {
		labelIds?: string[];
		internalDate: string;
		payload?: { headers?: { name: string; value: string }[] };
	}[];
};

/** "Ana Souza <ana@x.com>" -> "Ana Souza" */
const fromName = (v: string) =>
	v
		.replace(/<[^>]*>/, "")
		.replace(/"/g, "")
		.trim() || v;

/** Pure: one thread's metadata as an item; mine = its last message is in SENT. */
export function threadItem(t: Meta, email: string, snippet: string): SourceItem | null {
	const last = t.messages?.at(-1);
	if (!last) return null;
	const h = (n: string) =>
		last.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ??
		t.messages?.[0]?.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ??
		"";
	return {
		src: "gmail",
		id: t.id,
		rev: t.historyId,
		title: h("subject") || "(sem assunto)",
		who: fromName(h("from")),
		preview: snippet,
		at: Number(last.internalDate) || null,
		url: `https://mail.google.com/mail/u/${encodeURIComponent(email)}/#inbox/${t.id}`,
		unread: !!last.labelIds?.includes("UNREAD"),
		mine: !!last.labelIds?.includes("SENT"),
	};
}

/** Superhuman's web link for a thread; the app opens it (open -b). Format not verified against the app. */
export const superhumanUrl = (email: string, threadId: string) =>
	`https://mail.superhuman.com/${encodeURIComponent(email)}/thread/${threadId}`;

export const gmail: Source = {
	id: "gmail",
	name: "Gmail",
	async list(): Promise<ListResult> {
		if (!configured()) return { ok: false, why: "sem client OAuth (ZAP_GMAIL_CLIENT_ID)" };
		const email = account();
		if (!email) return { ok: false, why: "Gmail não conectado" };
		try {
			const page = await gget<{ threads?: { id: string; historyId: string; snippet: string }[] }>(
				`/threads?labelIds=INBOX&maxResults=${MAX_THREADS}`,
			);
			const known = new Map(store.items("gmail").map((i) => [i.id, i]));
			const out: SourceItem[] = [];
			let gets = 0;
			for (const t of page?.threads ?? []) {
				const old = known.get(t.id);
				if (old && old.rev === t.historyId) {
					out.push({ ...old, unread: !!old.unread, mine: !!old.mine });
					continue;
				}
				if (gets >= MAX_GETS) {
					// budget: the rest comes in on the next read; a known thread keeps its last reading
					if (old) out.push({ ...old, unread: !!old.unread, mine: !!old.mine });
					continue;
				}
				gets++;
				const m = await gget<Meta>(
					`/threads/${t.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
				);
				const it = m && threadItem(m, email, t.snippet ?? "");
				if (it) out.push(it);
			}
			return { ok: true, items: out };
		} catch (e) {
			return { ok: false, why: (e as Error).message };
		}
	},
};
