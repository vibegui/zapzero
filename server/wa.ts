// Reads the read-only snapshot of WhatsApp Desktop's database. Never touches the app's own files except to copy them.
import { Database } from "bun:sqlite";
import { existsSync, renameSync, rmSync, statSync } from "node:fs";
import { DATA, WA_DIR } from "./env.ts";

const COCOA = 978307200;
const CONTENT = "0,1,2,3,4,5,7,8,15"; // text, image, video, audio, contact, location, link, document, sticker
const KINDS: Record<number, string> = {
	1: "imagem",
	2: "vídeo",
	3: "áudio",
	4: "contato",
	5: "localização",
	7: "link",
	8: "documento",
	15: "sticker",
};

/**
 * Copies ChatStorage + ContactsV2 (+ LID.sqlite, the lid -> phone table, when this WhatsApp build has it) over a mode=ro connection, then swaps atomically. `VACUUM INTO` reads the
 * whole database in one read transaction: `.backup` restarts every time WhatsApp writes, and on a busy
 * database it never finished (it held the server for 20+ min). Async with a time limit, so it can't block.
 */
let copying: Promise<void> | null = null;
/** One copy at a time (they share the .tmp files): a call while one runs gets that one. */
export function snapshot(limitMs = 120_000) {
	copying ??= copy(limitMs).finally(() => {
		copying = null;
	});
	return copying;
}

async function copy(limitMs: number) {
	for (const [src, dest] of [
		["ChatStorage.sqlite", "chat.sqlite"],
		["ContactsV2.sqlite", "contacts.sqlite"],
		["LID.sqlite", "lid.sqlite"],
	] as const) {
		if (src === "LID.sqlite" && !existsSync(`${WA_DIR}/${src}`)) continue; // older builds: no lid -> phone table
		try {
			await copyOne(src, dest, limitMs);
		} catch (e) {
			if (src !== "LID.sqlite") throw e;
			console.warn((e as Error).message); // optional: phones only, never stops the snapshot
		}
	}
}

async function copyOne(src: string, dest: string, limitMs: number) {
	const tmp = `${DATA}/${dest}.tmp`;
	rmSync(tmp, { force: true }); // VACUUM INTO refuses an existing file
	const p = Bun.spawn(
		["sqlite3", "-cmd", ".timeout 10000", `file:${WA_DIR}/${src}?mode=ro`, `VACUUM INTO '${tmp}'`],
		{ stdout: "ignore", stderr: "pipe" },
	);
	const timer = setTimeout(() => p.kill(), limitMs);
	const err = await new Response(p.stderr).text();
	clearTimeout(timer);
	if ((await p.exited) !== 0)
		throw new Error(
			`snapshot ${src}: ${p.signalCode ? `no answer in ${limitMs / 1000}s` : err.slice(0, 300)}`,
		);
	renameSync(tmp, `${DATA}/${dest}`);
}

/**
 * One chat's archived flag, straight from WhatsApp's database over a mode=ro connection (the same read-only
 * access the snapshot uses, one row instead of a full copy: ~20 ms instead of seconds). Confirms an archive.
 */
export async function isArchived(pk: number): Promise<boolean> {
	const p = Bun.spawn(
		[
			"sqlite3",
			"-cmd",
			".timeout 2000",
			`file:${WA_DIR}/ChatStorage.sqlite?mode=ro`,
			`select ZARCHIVED from ZWACHATSESSION where Z_PK = ${Math.trunc(pk)}`,
		],
		{ stdout: "pipe", stderr: "pipe" },
	);
	const timer = setTimeout(() => p.kill(), 5_000);
	const [out, err] = await Promise.all([
		new Response(p.stdout).text(),
		new Response(p.stderr).text(),
	]);
	clearTimeout(timer);
	if ((await p.exited) !== 0) throw new Error(err.trim().slice(0, 200) || "sqlite3 falhou");
	return out.trim() === "1";
}

export function snapshotAt(): number | null {
	try {
		return statSync(`${DATA}/chat.sqlite`).mtimeMs;
	} catch {
		return null;
	}
}

/** Group sender: WhatsApp leaves ZCONTACTNAME empty and ZPUSHNAME is a token, so go member jid -> address book -> push name -> first name -> number. */
const sender = (g: string) => `coalesce(nullif(${g}.ZCONTACTNAME, ''),
  (select nullif(a.ZFULLNAME, '') from c.ZWAADDRESSBOOKCONTACT a where a.ZLID = ${g}.ZMEMBERJID or a.ZWHATSAPPID = ${g}.ZMEMBERJID limit 1),
  (select nullif(p.ZPUSHNAME, '') from ZWAPROFILEPUSHNAME p where p.ZJID = ${g}.ZMEMBERJID limit 1),
  nullif(${g}.ZFIRSTNAME, ''),
  case when ${g}.ZMEMBERJID like '%@s.whatsapp.net' then '+' || substr(${g}.ZMEMBERJID, 1, instr(${g}.ZMEMBERJID, '@') - 1) end)`;

function open() {
	const db = new Database(`${DATA}/chat.sqlite`, { readonly: true });
	db.run(`attach database 'file:${DATA}/contacts.sqlite?mode=ro' as c`);
	return db;
}

const hasLid = () => existsSync(`${DATA}/lid.sqlite`);

export type Chat = {
	pk: number;
	group: boolean;
	jid: string;
	name: string;
	phone: string | null;
	saved: boolean;
	unread: number;
	archived: boolean;
	pinned: boolean;
	/** last content message: what decisions and drafts are keyed on */
	lastPk: number | null;
	lastAt: number | null; // ms
	lastMine: boolean;
	preview: string;
	lastInAt: number | null; // ms, last message from them
	/** ms, their first message since the owner last wrote: how long they have been waiting */
	firstInAt: number | null;
	mine: number; // messages the owner ever sent here (synced window)
};

type Row = {
	pk: number;
	type: number;
	jid: string;
	name: string | null;
	unread: number;
	archived: number;
	pinned: number;
	sessionAt: number | null;
	lastPk: number | null;
	lastAt: number | null;
	lastMine: number | null;
	lastText: string | null;
	lastKind: number | null;
	lastCaption: string | null;
	lastSender: string | null;
	lastInAt: number | null;
	firstInAt: number | null;
	mine: number;
	push: string | null;
	phoneJid: string | null;
	fullName: string | null;
};

/** A photo's or video's caption lives in its media item, not in ZTEXT. */
const caption = (m: string, i: string) =>
	`case when ${m}.ZMESSAGETYPE in (1,2) then ${i}.ZTITLE end`;

const body = (text: string | null, kind: number | null, cap?: string | null) => {
	const t = (text ?? "").replace(/\s+/g, " ").trim();
	if (t) return t;
	const tag = kind != null && KINDS[kind] ? `[${KINDS[kind]}]` : "";
	const c = (cap ?? "").replace(/\s+/g, " ").trim();
	return c ? `${tag} ${c}`.trim() : tag;
};

let cache: { at: number; chats: Chat[] } | null = null;

/** Every live DM and group, with its last content message. Cached per snapshot. */
export function chats(): Chat[] {
	const at = snapshotAt();
	if (at == null) return [];
	if (cache?.at === at) return cache.chats;
	const db = open();
	const rows = db
		.query<Row, []>(
			`select s.Z_PK pk, s.ZSESSIONTYPE type, s.ZCONTACTJID jid, s.ZPARTNERNAME name,
			  coalesce(s.ZUNREADCOUNT,0) unread, coalesce(s.ZARCHIVED,0) archived,
			  s.ZLASTMESSAGEDATE > 4000000000 pinned,
			  case when s.ZLASTMESSAGEDATE < 4000000000 then s.ZLASTMESSAGEDATE + ${COCOA} end sessionAt,
			  m.Z_PK lastPk, m.ZMESSAGEDATE + ${COCOA} lastAt, m.ZISFROMME lastMine, m.ZTEXT lastText, m.ZMESSAGETYPE lastKind, ${caption("m", "li")} lastCaption,
			  ${sender("gm")} lastSender,
			  (select max(x.ZMESSAGEDATE) from ZWAMESSAGE x where x.ZCHATSESSION = s.Z_PK and x.ZISFROMME = 0 and x.ZMESSAGETYPE in (${CONTENT})) + ${COCOA} lastInAt,
			  (select min(x.ZMESSAGEDATE) from ZWAMESSAGE x where x.ZCHATSESSION = s.Z_PK and x.ZISFROMME = 0 and x.ZMESSAGETYPE in (${CONTENT})
			     and x.ZMESSAGEDATE > coalesce(lm.at, 0)) + ${COCOA} firstInAt,
			  (select count(*) from ZWAMESSAGE x where x.ZCHATSESSION = s.Z_PK and x.ZISFROMME = 1) mine,
			  (select x.ZPUSHNAME from ZWAMESSAGE x where x.ZCHATSESSION = s.Z_PK and x.ZISFROMME = 0 and x.ZPUSHNAME > '' order by x.ZSORT desc limit 1) push,
			  a.ZWHATSAPPID phoneJid, a.ZFULLNAME fullName
			from ZWACHATSESSION s
			left join (select ZCHATSESSION cs, max(ZMESSAGEDATE) at from ZWAMESSAGE where ZISFROMME = 1 group by 1) lm on lm.cs = s.Z_PK
			left join ZWAMESSAGE m on m.Z_PK = (select x.Z_PK from ZWAMESSAGE x where x.ZCHATSESSION = s.Z_PK and x.ZMESSAGETYPE in (${CONTENT}) order by x.ZSORT desc limit 1)
			left join ZWAGROUPMEMBER gm on gm.Z_PK = m.ZGROUPMEMBER
			left join ZWAMEDIAITEM li on li.Z_PK = m.ZMEDIAITEM
			left join c.ZWAADDRESSBOOKCONTACT a on a.Z_PK = (select a2.Z_PK from c.ZWAADDRESSBOOKCONTACT a2 where a2.ZWHATSAPPID = s.ZCONTACTJID or a2.ZLID = s.ZCONTACTJID limit 1)
			where s.ZSESSIONTYPE in (0,1,4) and coalesce(s.ZREMOVED,0) = 0 and coalesce(s.ZHIDDEN,0) = 0`,
		)
		.all();
	db.close();
	const out = rows.map((r): Chat => {
		const group = r.type !== 0;
		const phoneJid = r.jid.endsWith("@s.whatsapp.net") ? r.jid : r.phoneJid;
		// @lid chats with no address-book match: WhatsApp names them by the number ("+55 21 9…")
		const shown = r.name?.replace(/[^+\d]/g, "") ?? "";
		const phone = group
			? null
			: phoneJid?.endsWith("@s.whatsapp.net")
				? phoneJid.split("@")[0]!
				: /^\+\d{8,15}$/.test(shown)
					? shown.slice(1)
					: null;
		let name = r.fullName || r.name || "";
		if (!group && (!name || name.startsWith("+")) && r.push && !r.push.endsWith("="))
			name = `~${r.push}${phone ? ` · +${phone}` : ""}`;
		const text = body(r.lastText, r.lastKind, r.lastCaption);
		const who = r.lastMine ? "Você" : group ? (r.lastSender ?? "") : "";
		return {
			pk: r.pk,
			group,
			jid: r.jid,
			name: name || (phone ? `+${phone}` : r.jid.split("@")[0]!),
			phone,
			saved: r.fullName != null,
			unread: Math.max(0, r.unread),
			archived: r.archived === 1,
			pinned: r.pinned === 1,
			lastPk: r.lastPk,
			lastAt: (r.lastAt ?? r.sessionAt) != null ? (r.lastAt ?? r.sessionAt)! * 1000 : null,
			lastMine: r.lastMine === 1,
			preview: r.lastPk == null ? "" : who ? `${who}: ${text}` : text,
			lastInAt: r.lastInAt != null ? r.lastInAt * 1000 : null,
			firstInAt: r.firstInAt != null ? r.firstInAt * 1000 : null,
			mine: r.mine,
		};
	});
	cache = { at, chats: out };
	return out;
}

export type Message = {
	pk: number;
	mine: boolean;
	at: number;
	who: string;
	text: string;
	/** an image or sticker (the text says [imagem]) */
	media?: true;
};

const IMAGE = new Set([1, 15]);

/** Last n content messages of a chat, oldest first. */
export function messages(pk: number, n = 20): Message[] {
	if (snapshotAt() == null) return [];
	const db = open();
	const rows = db
		.query<
			{
				pk: number;
				mine: number;
				at: number;
				who: string | null;
				text: string | null;
				kind: number;
				cap: string | null;
				path: string | null;
			},
			[number, number]
		>(
			`select m.Z_PK pk, m.ZISFROMME mine, m.ZMESSAGEDATE + ${COCOA} at, ${sender("g")} who,
			  m.ZTEXT text, m.ZMESSAGETYPE kind, ${caption("m", "i")} cap, coalesce(i.ZMEDIALOCALPATH, i.ZXMPPTHUMBPATH) path
			from ZWAMESSAGE m left join ZWAGROUPMEMBER g on g.Z_PK = m.ZGROUPMEMBER
			left join ZWAMEDIAITEM i on i.Z_PK = m.ZMEDIAITEM
			where m.ZCHATSESSION = ? and m.ZMESSAGETYPE in (${CONTENT}) order by m.ZSORT desc limit ?`,
		)
		.all(pk, n);
	db.close();
	return rows.reverse().map((r) => ({
		pk: r.pk,
		mine: r.mine === 1,
		at: r.at * 1000,
		who: r.mine ? "Você" : (r.who ?? ""),
		text: body(r.text, r.kind, r.cap).slice(0, 2000),
		...(IMAGE.has(r.kind) && r.path ? { media: true as const } : {}),
	}));
}

/** The owner's own recent DM messages, as writing-style samples for drafts. */
export function ownSamples(n = 25): string[] {
	if (snapshotAt() == null) return [];
	const db = open();
	const rows = db
		.query<{ text: string }, [number]>(
			`select m.ZTEXT text from ZWAMESSAGE m join ZWACHATSESSION s on s.Z_PK = m.ZCHATSESSION
			where m.ZISFROMME = 1 and s.ZSESSIONTYPE = 0 and m.ZMESSAGETYPE = 0 and length(m.ZTEXT) between 8 and 280
			order by m.ZMESSAGEDATE desc limit ?`,
		)
		.all(n);
	db.close();
	return rows.map((r) => r.text.replace(/\s+/g, " "));
}

/** The chats with the most messages in the last `days`, busiest first: context for who the owner is. */
export function activeChats(
	days: number,
	n: number,
): { pk: number; count: number; mine: number }[] {
	if (snapshotAt() == null) return [];
	const db = open();
	const since = Date.now() / 1000 - COCOA - days * 86400;
	const rows = db
		.query<{ pk: number; count: number; mine: number }, [number, number]>(
			`select ZCHATSESSION pk, count(*) count, sum(ZISFROMME) mine from ZWAMESSAGE
			where ZMESSAGEDATE > ? and ZMESSAGETYPE in (${CONTENT}) group by ZCHATSESSION order by count desc limit ?`,
		)
		.all(since, n);
	db.close();
	return rows;
}

/** Text messages in DMs and groups from the last `days`, both directions, for finding meetings. */
export function recentTexts(days: number) {
	if (snapshotAt() == null) return [];
	const db = open();
	const since = Date.now() / 1000 - COCOA - days * 86400;
	const rows = db
		.query<
			{ msg: number; pk: number; mine: number; at: number; text: string; grp: number },
			[number]
		>(
			// DMs and groups, short ones too: "fechado" or "👍" is how a meeting gets confirmed
			`select m.Z_PK msg, m.ZCHATSESSION pk, m.ZISFROMME mine, m.ZMESSAGEDATE + ${COCOA} at, m.ZTEXT text,
			s.ZSESSIONTYPE = 1 grp
			from ZWAMESSAGE m join ZWACHATSESSION s on s.Z_PK = m.ZCHATSESSION
			where m.ZMESSAGEDATE > ? and m.ZMESSAGETYPE = 0 and s.ZSESSIONTYPE in (0, 1)
			and length(m.ZTEXT) between 1 and 600
			order by m.ZMESSAGEDATE`,
		)
		.all(since);
	db.close();
	return rows.map(({ grp, ...r }) => ({
		...r,
		mine: r.mine === 1,
		group: grp === 1,
		at: r.at * 1000,
	}));
}

/** Every content message of the last `days` in DMs and groups, oldest first: the raw input for stats. */
export function messageLog(days: number): { pk: number; mine: boolean; at: number }[] {
	if (snapshotAt() == null) return [];
	const db = open();
	const since = Date.now() / 1000 - COCOA - days * 86400;
	const rows = db
		.query<{ pk: number; mine: number; at: number }, [number]>(
			`select m.ZCHATSESSION pk, m.ZISFROMME mine, m.ZMESSAGEDATE + ${COCOA} at from ZWAMESSAGE m
			where m.ZMESSAGEDATE > ? and m.ZMESSAGETYPE in (${CONTENT}) order by m.ZMESSAGEDATE`,
		)
		.all(since);
	db.close();
	return rows.map((r) => ({ pk: r.pk, mine: r.mine === 1, at: r.at * 1000 }));
}

/** Every group chat: pk, jid, name. To find a group's pk by name or jid. */
export function groups(): { pk: number; jid: string; name: string }[] {
	return chats()
		.filter((c) => c.group)
		.map(({ pk, jid, name }) => ({ pk, jid, name }));
}

/** text, image, video, link, document: what a person wrote (captions count as text). No system rows. */
const WRITTEN = "0,1,2,7,8";

export type GroupMessage = {
	pk: number;
	id: string;
	at: number; // ms
	mine: boolean;
	/** the member's jid (stable id); null for the owner's own messages */
	author: string | null;
	authorName: string | null;
	text: string | null;
};

/** A chat's messages with pk > after, ascending by pk, at most `limit`: a cursor to read a chat in full. */
export function messagesAfter(pk: number, after: number, limit: number): GroupMessage[] {
	if (snapshotAt() == null) return [];
	const db = open();
	const rows = db
		.query<
			{
				pk: number;
				id: string;
				at: number;
				mine: number;
				author: string | null;
				name: string | null;
				text: string | null;
			},
			[number, number, number]
		>(
			`select m.Z_PK pk, coalesce(m.ZSTANZAID, 'pk' || m.Z_PK) id, m.ZMESSAGEDATE + ${COCOA} at, m.ZISFROMME mine,
			  g.ZMEMBERJID author, ${sender("g")} name,
			  coalesce(nullif(m.ZTEXT, ''), ${caption("m", "i")}) text
			from ZWAMESSAGE m left join ZWAGROUPMEMBER g on g.Z_PK = m.ZGROUPMEMBER
			left join ZWAMEDIAITEM i on i.Z_PK = m.ZMEDIAITEM
			where m.ZCHATSESSION = ? and m.Z_PK > ? and m.ZMESSAGETYPE in (${WRITTEN}) order by m.Z_PK limit ?`,
		)
		.all(pk, after, limit);
	db.close();
	return rows.map((r) => ({
		pk: r.pk,
		id: r.id,
		at: Math.floor(r.at * 1000),
		mine: r.mine === 1,
		author: r.mine === 1 ? null : r.author,
		authorName: r.mine === 1 ? null : r.name,
		text: r.text,
	}));
}

export type Member = {
	id: string; // member jid
	name: string | null;
	admin: boolean;
	active: boolean;
	/** digits only; null when unknown or when two members resolve to the same number (ambiguous) */
	phone: string | null;
};

/**
 * A group's member list. Name: group contact name, address book, then "~push name". Phone: the jid itself,
 * else the address book, else LID.sqlite's lid -> phone table (ZWAZACCOUNT).
 */
export function members(pk: number): Member[] {
	if (snapshotAt() == null) return [];
	const lid = hasLid();
	const db = open();
	if (lid) db.run(`attach database 'file:${DATA}/lid.sqlite?mode=ro' as l`);
	const rows = db
		.query<
			{
				id: string;
				name: string | null;
				admin: number | null;
				active: number | null;
				phone: string | null;
			},
			[number]
		>(
			`select g.ZMEMBERJID id, g.ZISADMIN admin, g.ZISACTIVE active,
			  coalesce(nullif(g.ZCONTACTNAME, ''),
			    (select nullif(a.ZFULLNAME, '') from c.ZWAADDRESSBOOKCONTACT a where a.ZLID = g.ZMEMBERJID or a.ZWHATSAPPID = g.ZMEMBERJID limit 1),
			    (select '~' || nullif(p.ZPUSHNAME, '') from ZWAPROFILEPUSHNAME p where p.ZJID = g.ZMEMBERJID limit 1)) name,
			  case when g.ZMEMBERJID like '%@s.whatsapp.net' then g.ZMEMBERJID
			    else coalesce((select a.ZWHATSAPPID from c.ZWAADDRESSBOOKCONTACT a where a.ZLID = g.ZMEMBERJID and a.ZWHATSAPPID like '%@s.whatsapp.net' limit 1),
			      ${lid ? "(select nullif(z.ZPHONENUMBER, '') from l.ZWAZACCOUNT z where z.ZIDENTIFIER = g.ZMEMBERJID order by z.Z_PK desc limit 1)" : "null"}) end phone
			from ZWAGROUPMEMBER g where g.ZCHATSESSION = ? and g.ZMEMBERJID is not null`,
		)
		.all(pk);
	db.close();
	const out = rows.map((r) => ({
		id: r.id,
		name: r.name,
		admin: r.admin === 1,
		active: r.active === 1,
		phone: r.phone ? r.phone.split("@")[0]!.replace(/\D/g, "") || null : null,
	}));
	// a number on two members can't tell them apart: nobody gets it
	const seen = new Map<string, number>();
	for (const m of out) if (m.phone) seen.set(m.phone, (seen.get(m.phone) ?? 0) + 1);
	for (const m of out) if (m.phone && seen.get(m.phone)! > 1) m.phone = null;
	return out;
}

let own: string | null = null;
/** The owner's own number (digits), from WhatsApp's preferences; null if unknown. */
export function ownPhone(): string | null {
	if (own) return own;
	const p = Bun.spawnSync([
		"plutil",
		"-extract",
		"OwnJabberID",
		"raw",
		"-o",
		"-",
		`${WA_DIR}/Library/Preferences/group.net.whatsapp.WhatsApp.shared.plist`,
	]);
	if (p.exitCode !== 0) return null;
	own = p.stdout.toString().trim().split("@")[0]!.replace(/\D/g, "") || null;
	return own;
}
