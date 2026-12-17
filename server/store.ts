// zapzero's own state, next to the snapshot: triage, drafts, decisions, spend. WhatsApp's files are never written.
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { DATA } from "./env.ts";
import type { Snooze } from "./inbox.ts";
import { PROFILE_TOPICS, type Profile } from "./profile.ts";

export const db = new Database(`${DATA}/zap.sqlite`, { create: true });
db.run("pragma journal_mode = wal");
db.run(`create table if not exists triage (
	pk integer primary key, last_pk integer, at integer,
	espera text, resposta text, p_sim real, categoria text, urgencia real, acao text)`);
db.run(
	`create table if not exists drafts (pk integer primary key, last_pk integer, at integer, model text, text text)`,
);
db.run(`create table if not exists decisions (
	pk integer, last_pk integer, kind text, text text, at integer, primary key (pk, last_pk))`);
db.run(`create table if not exists spend (at integer, what text, n integer, cost real)`);
db.run(`create table if not exists kv (k text primary key, v text)`);
db.run("update triage set espera = 'dono_espera' where espera = 'gui_espera'"); // renamed key
// areas: who/what a chat is about (Clientes, Hiring…). Built-ins plus the ones the owner accepted from suggestions.
db.run(
	`create table if not exists areas (id text primary key, label text, criteria text, builtin integer, at integer)`,
);
db.run(`create table if not exists suggestions (
	id text primary key, label text, criteria text, pks text, reason text, at integer, status text)`);
// calendar events the owner asked for when replying; created by their own Claude, see calendar.ts
db.run(`create table if not exists events (
	pk integer, last_pk integer, at integer, text text, status text, result text, primary key (pk, last_pk))`);
for (const col of ["event_id text", "guests text"]) {
	try {
		db.run(`alter table events add column ${col}`);
	} catch {} // already there
}
try {
	db.run("alter table decisions add column draft text"); // what zapzero suggested, to learn from the edit
	// past replies: the draft is still there when no newer message replaced it
	db.run(`update decisions set draft = (select d.text from drafts d where d.pk = decisions.pk and d.last_pk = decisions.last_pk)
		where kind = 'reply'`);
} catch {} // already there
for (const col of ["area text", "area_ver integer", "tom text", "p_tom real"]) {
	try {
		db.run(`alter table triage add column ${col}`);
	} catch {} // already there
}
const BUILTIN_AREAS: [string, string, string][] = [
	[
		"clientes",
		"Clientes",
		"cliente ou cliente em potencial da empresa do dono: lojas, marcas, contas, negociação, suporte",
	],
	[
		"hiring",
		"Hiring",
		"contratação: candidatos, recrutadores, indicações de pessoas para vagas, entrevistas",
	],
	["time", "Time", "quem trabalha com o dono na empresa dele: sócios, funcionários, colaboradores"],
	["investidores", "Investidores", "investidores, fundos, anjos, conselheiros, captação"],
	[
		"parceiros",
		"Parceiros",
		"parceiros de negócio, agências, fornecedores, eventos, imprensa, comunidade",
	],
	["familia", "Família", "família e parceira"],
	["amigos", "Amigos", "amigos e vida social"],
	[
		"servicos",
		"Casa e serviços",
		"saúde, escola, casa, reparos, prestadores, banco e finanças pessoais",
	],
	[
		"vendendo",
		"Te vendendo algo",
		"alguém tentando vender algo ao dono: marketing, promoção, cold outreach",
	],
	["outros", "Outros", "nenhuma das anteriores"],
];
for (const [id, label, criteria] of BUILTIN_AREAS)
	db.query("insert or ignore into areas values (?, ?, ?, 1, ?)").run(
		id,
		label,
		criteria,
		Date.now(),
	);

export type Triage = {
	pk: number;
	last_pk: number;
	espera: "eles_esperam" | "dono_espera" | "ninguem";
	resposta: "sim" | "talvez" | "nao";
	p_sim: number;
	categoria: "pessoal" | "trabalho" | "servico" | "empresa" | "golpe" | "desconhecido";
	urgencia: number; // 0 nenhuma .. 3 hoje
	acao: "responder" | "revisar" | "arquivar";
	area: string | null;
	area_ver: number | null;
	/** how the chat reads (produtiva, incompleta, resignada, cinica, sem_sinal) and the classifier's probability for it */
	tom: string | null;
	p_tom: number | null;
};
export type Draft = { pk: number; last_pk: number; text: string; model: string; at: number };
/** reply = opened in WhatsApp with the text; done = nothing to send; archive = intent, for the executor */
/** ignore = forever, stored with last_pk 0 so no new message brings the chat back */
export type DecisionKind = "reply" | "done" | "skip" | "archive" | "ignore";
export type Decision = {
	pk: number;
	last_pk: number;
	kind: DecisionKind;
	text: string | null;
	at: number;
	draft?: string | null;
};

const byPk = <T extends { pk: number }>(rows: T[]) => new Map(rows.map((r) => [r.pk, r]));

export const triages = () => byPk(db.query<Triage, []>("select * from triage").all());
export const drafts = () => byPk(db.query<Draft, []>("select * from drafts").all());
export const decisions = () =>
	new Map(
		db
			.query<Decision, []>("select * from decisions")
			.all()
			.map((d) => [`${d.pk}:${d.last_pk}`, d]),
	);

export function saveTriage(t: Triage) {
	db.query(
		`insert or replace into triage (pk, last_pk, at, espera, resposta, p_sim, categoria, urgencia, acao, area, area_ver, tom, p_tom)
		values ($pk, $last_pk, $at, $espera, $resposta, $p_sim, $categoria, $urgencia, $acao, $area, $area_ver, $tom, $p_tom)`,
	).run({
		$pk: t.pk,
		$last_pk: t.last_pk,
		$at: Date.now(),
		$espera: t.espera,
		$resposta: t.resposta,
		$p_sim: t.p_sim,
		$categoria: t.categoria,
		$urgencia: t.urgencia,
		$acao: t.acao,
		$area: t.area,
		$area_ver: t.area_ver,
		$tom: t.tom,
		$p_tom: t.p_tom,
	});
}

// What the owner needs to decide on a chat, written by the chat model for its last message (ai.ts briefs)
db.run(
	"create table if not exists briefs (pk integer primary key, last_pk integer, at integer, json text)",
);
export type Brief = {
	contexto: string;
	pedido: string;
	pendente: string;
	decisao: string;
	em_jogo: string;
	/** observable facts from the chat, each with its date: what the brief and the tone rest on */
	sinais: string[];
	proximo: string;
	evidencia: "suficiente" | "insuficiente";
};
export const briefs = () =>
	new Map(
		db
			.query<{ pk: number; last_pk: number; json: string }, []>(
				"select pk, last_pk, json from briefs",
			)
			.all()
			.map((r) => [r.pk, { last_pk: r.last_pk, ...(JSON.parse(r.json) as Brief) }]),
	);
export function saveBrief(pk: number, lastPk: number, b: Brief) {
	db.query("insert or replace into briefs values (?, ?, ?, ?)").run(
		pk,
		lastPk,
		Date.now(),
		JSON.stringify(b),
	);
}

export function saveDraft(pk: number, lastPk: number, text: string, model: string) {
	db.query("insert or replace into drafts values (?, ?, ?, ?, ?)").run(
		pk,
		lastPk,
		Date.now(),
		model,
		text,
	);
}

export function decide(
	pk: number,
	lastPk: number,
	kind: DecisionKind,
	text: string | null,
	draft: string | null = null,
) {
	db.query(
		"insert or replace into decisions (pk, last_pk, kind, text, at, draft) values (?, ?, ?, ?, ?, ?)",
	).run(pk, lastPk, kind, text, Date.now(), draft);
}

const norm = (t: string) => t.replace(/\s+/g, " ").trim();

/** Replies the owner sent after changing zapzero's draft, newest first: what it suggested vs what they sent. */
export function editedReplies(limit = 10, since = 0) {
	return db
		.query<{ draft: string; text: string; at: number }, [number]>(
			"select draft, text, at from decisions where kind = 'reply' and draft is not null and text is not null and at > ? order by at desc",
		)
		.all(since)
		.filter((r) => norm(r.draft) !== norm(r.text))
		.slice(0, limit);
}

/** Style rules learned from the owner's edits, waiting for them to accept or drop. */
export type Learned = { rules: string[]; pairs: number; at: number };
export const learned = (): Learned | null => JSON.parse(kvGet("voz_learned") ?? "null");
export const setLearned = (l: Learned | null) => kvSet("voz_learned", JSON.stringify(l));

export function undecide(pk: number, lastPk: number) {
	db.query("delete from decisions where pk = ? and last_pk = ?").run(pk, lastPk);
}

export function recentDecisions(limit = 50) {
	return db
		.query<Decision, [number]>("select * from decisions order by at desc limit ?")
		.all(limit);
}

export function spend(what: string, n: number, cost: number) {
	db.query("insert into spend values (?, ?, ?, ?)").run(Date.now(), what, n, cost);
}

export function spendSince(ms: number) {
	return db
		.query<{ what: string; n: number; cost: number }, [number]>(
			"select what, sum(n) n, sum(cost) cost from spend where at > ? group by what",
		)
		.all(Date.now() - ms);
}

// ---- areas & suggestions ------------------------------------------------------------------

export type Area = { id: string; label: string; criteria: string; builtin: number };
export type Suggestion = {
	id: string;
	label: string;
	criteria: string;
	pks: number[];
	reason: string;
	at: number;
	status: "pending" | "accepted" | "dismissed";
};

export const kvGet = (k: string) =>
	db.query<{ v: string }, [string]>("select v from kv where k = ?").get(k)?.v ?? null;
export const kvSet = (k: string, v: string) =>
	db.query("insert or replace into kv values (?, ?)").run(k, v);

export const areas = () =>
	db
		.query<Area, []>("select id, label, criteria, builtin from areas order by builtin desc, at")
		.all();
/** bumped whenever the set of areas changes: triage rows with an older version get their area redone */
export const areasVer = () => Number(kvGet("areas_ver") ?? 1);

export function setArea(pk: number, area: string, ver: number) {
	db.query("update triage set area = ?, area_ver = ? where pk = ?").run(area, ver, pk);
}

export function suggestions(status?: Suggestion["status"]) {
	const rows = db
		.query<Omit<Suggestion, "pks"> & { pks: string }, []>(
			"select * from suggestions order by at desc",
		)
		.all();
	return rows
		.map((r) => ({ ...r, pks: JSON.parse(r.pks) as number[] }))
		.filter((r) => !status || r.status === status);
}

export function replacePendingSuggestions(list: Omit<Suggestion, "at" | "status">[]) {
	db.transaction(() => {
		db.run("delete from suggestions where status = 'pending'");
		for (const x of list)
			db.query("insert or ignore into suggestions values (?, ?, ?, ?, ?, ?, 'pending')").run(
				x.id,
				x.label,
				x.criteria,
				JSON.stringify(x.pks),
				x.reason,
				Date.now(),
			);
	})();
}

/** Accepting turns a suggestion into an area: its members get it now, everyone else is re-classified. */
export function acceptSuggestion(id: string) {
	const s = suggestions("pending").find((x) => x.id === id);
	if (!s) return false;
	const ver = areasVer() + 1;
	db.transaction(() => {
		db.query("insert or replace into areas values (?, ?, ?, 0, ?)").run(
			s.id,
			s.label,
			s.criteria,
			Date.now(),
		);
		db.query("update suggestions set status = 'accepted' where id = ?").run(id);
		kvSet("areas_ver", String(ver));
		for (const pk of s.pks) setArea(pk, s.id, ver);
	})();
	return true;
}

export function dismissSuggestion(id: string) {
	db.query("update suggestions set status = 'dismissed' where id = ?").run(id);
}

export function removeArea(id: string) {
	db.transaction(() => {
		db.query("delete from areas where id = ? and builtin = 0").run(id);
		kvSet("areas_ver", String(areasVer() + 1));
	})();
}

// ---- the owner: who they are and how they write ---------------------------------------------

export { PROFILE_TOPICS, type Profile, type ProfileTopic } from "./profile.ts";

export type Voice = {
	perfil: Profile;
	voz: string;
	/** suggested = written by the model after the first scan, waiting for the owner; accepted = owner's */
	state: "empty" | "suggested" | "accepted";
	samples: number;
};

const emptyProfile = () => Object.fromEntries(PROFILE_TOPICS.map((t) => [t.id, ""])) as Profile;

export function voice(): Voice {
	const perfil = emptyProfile();
	const raw = kvGet("perfil_v2");
	if (raw) Object.assign(perfil, JSON.parse(raw));
	else {
		// older installs: one free-text profile (kv or perfil.txt) goes into "outros"
		let old = kvGet("perfil") ?? "";
		if (!old) {
			try {
				old = readFileSync(`${DATA}/perfil.txt`, "utf8").trim();
			} catch {}
		}
		perfil.outros = old;
	}
	const filled = Object.values(perfil).some((v) => v.trim());
	return {
		perfil,
		voz: kvGet("voz") ?? "",
		state: (kvGet("voice_state") as Voice["state"]) ?? (filled ? "accepted" : "empty"),
		samples: Number(kvGet("voice_samples") ?? 0),
	};
}

export function saveVoice(
	v: { perfil: Partial<Profile>; voz: string },
	state: "suggested" | "accepted",
	samples?: number,
) {
	const perfil = emptyProfile();
	for (const t of PROFILE_TOPICS) perfil[t.id] = (v.perfil[t.id] ?? "").trim();
	kvSet("perfil_v2", JSON.stringify(perfil));
	kvSet("voz", v.voz.trim());
	kvSet("voice_state", state);
	if (samples != null) kvSet("voice_samples", String(samples));
}

/** Who the owner is, for every prompt: the filled topics as labelled lines. */
export function perfil() {
	const p = voice().perfil;
	const text = PROFILE_TOPICS.filter((t) => p[t.id].trim())
		.map((t) => `${t.label}: ${p[t.id].trim()}`)
		.join("\n");
	return text || "O dono deste WhatsApp.";
}

// ---- proposed meetings found in messages ----------------------------------------------------

db.run(`create table if not exists proposals (
	msg integer primary key, pk integer, at integer, mine integer, text text,
	event integer, title text, start text, minutes integer,
	status text, result text, event_id text, guests text)`);
try {
	db.run("alter table proposals add column checked integer"); // looked up in the calendar already
} catch {}
try {
	db.run("alter table proposals add column confirmed integer"); // the owner is committed to it
	// once: undecided rows of the last week were judged without context, groups or short confirmations
	// ("fechado"); drop them so detectProposals looks again
	db.query("delete from proposals where status = 'pending' and at > ?").run(
		Date.now() - 7 * 86_400_000,
	);
} catch {}

export type Proposal = {
	msg: number;
	pk: number;
	at: number;
	mine: number;
	text: string;
	/** 1 = a meeting/appointment with a day and time; 0 = looked at, not one */
	event: number;
	/** 1 = the owner is committed: they confirmed, or proposed and the other side accepted. null = before this existed */
	confirmed: number | null;
	title: string | null;
	/** local "YYYY-MM-DDTHH:mm" */
	start: string | null;
	minutes: number | null;
	/** pending (owner hasn't decided), booking, booked, known (the owner says it is in the calendar), dismissed, error */
	status: string;
	result: string | null;
	event_id: string | null;
	guests: string | null;
};

export const proposalSeen = () =>
	new Set(
		db
			.query<{ msg: number }, []>("select msg from proposals")
			.all()
			.map((r) => r.msg),
	);

export function saveProposal(p: Omit<Proposal, "status" | "result" | "event_id" | "guests">) {
	db.query(
		"insert or ignore into proposals (msg, pk, at, mine, text, event, confirmed, title, start, minutes, status) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')",
	).run(p.msg, p.pk, p.at, p.mine, p.text, p.event, p.confirmed, p.title, p.start, p.minutes);
}

/** Meetings found in the last two weeks, dismissed ones too: a dismissed latest one hides older ones in its chat. */
export const proposals = () =>
	db
		.query<Proposal, [number]>("select * from proposals where event = 1 and at > ? order by start")
		.all(Date.now() - 14 * 86_400_000);

/**
 * Meetings to look up in the calendar: new ones, and every 6 h the ones already there, so an event the
 * owner deleted comes back as pending, and every hour the pending ones, so one the owner booked by hand drops out. `checked` is when it was last looked up (1 = before that existed).
 */
export const uncheckedProposals = (now = Date.now()) =>
	db
		.query<Proposal, [number, number]>(
			`select * from proposals where event = 1 and status in ('pending', 'booked')
			and (checked is null or (status = 'pending' and checked < ?) or (status = 'booked' and checked < ?))
			order by coalesce(confirmed, 0) desc, start`,
		)
		.all(now - 3_600_000, now - 6 * 3_600_000);
export const markChecked = (msg: number) =>
	db.query("update proposals set checked = ? where msg = ?").run(Date.now(), msg);

export const proposal = (msg: number) =>
	db.query<Proposal, [number]>("select * from proposals where msg = ?").get(msg);

export function setProposal(
	msg: number,
	status: string,
	result: string | null = null,
	eventId: string | null = null,
	guests: string | null = null,
) {
	db.query(
		"update proposals set status = ?, result = coalesce(?, result), event_id = coalesce(?, event_id), guests = coalesce(?, guests) where msg = ?",
	).run(status, result, eventId, guests, msg);
}

// ---- calendar events ------------------------------------------------------------------------

export type EventRow = {
	pk: number;
	last_pk: number;
	at: number;
	text: string;
	status: "pending" | "ok" | "skipped" | "error";
	result: string | null;
	event_id: string | null;
	/** comma-separated e-mails invited */
	guests: string | null;
};

export function eventStart(pk: number, lastPk: number, text: string, guests: string[]) {
	db.query(
		"insert or replace into events (pk, last_pk, at, text, status, result, guests) values (?, ?, ?, ?, 'pending', null, ?)",
	).run(pk, lastPk, Date.now(), text, guests.join(",") || null);
}

export function eventDone(
	pk: number,
	lastPk: number,
	status: EventRow["status"],
	result: string,
	eventId: string | null = null,
) {
	db.query(
		"update events set status = ?, result = ?, event_id = coalesce(?, event_id) where pk = ? and last_pk = ?",
	).run(status, result, eventId, pk, lastPk);
}

/** The newest event created for a chat in the last two weeks: the one a guest can still be added to. */
export const latestEvent = (pk: number) =>
	db
		.query<EventRow, [number, number]>(
			"select * from events where pk = ? and status = 'ok' and event_id is not null and at > ? order by at desc limit 1",
		)
		.get(pk, Date.now() - 14 * 86_400_000);

export function eventGuest(pk: number, lastPk: number, email: string) {
	db.query(
		"update events set guests = trim(coalesce(guests, '') || ',' || ?, ',') where pk = ? and last_pk = ?",
	).run(email, pk, lastPk);
}

export const events = () =>
	new Map(
		db
			.query<EventRow, []>("select * from events")
			.all()
			.map((e) => [`${e.pk}:${e.last_pk}`, e]),
	);

/** Every e-mail already invited to an event zapzero made for this chat. */
export const invitedIn = (pk: number) =>
	new Set(
		db
			.query<{ guests: string | null }, [number]>(
				"select guests from events where pk = ? and status = 'ok'",
			)
			.all(pk)
			.flatMap((r) => r.guests?.split(",") ?? [])
			.filter(Boolean),
	);

/** Background calendar work dies with the server: on start, let the owner try those again. */
export function resetInterrupted() {
	db.run("update proposals set status = 'pending' where status = 'booking'");
	db.run(
		"update events set status = 'error', result = 'interrompido: o servidor reiniciou' where status = 'pending'",
	);
}

// ---- phone ↔ e-mail base -------------------------------------------------------------------

/** E-mails the owner's Claude found (calendario) or the owner typed (voce). Contacts and chats are read live. */
db.run(`create table if not exists emails (
	phone text, email text, source text, status text, note text, at integer, primary key (phone, email))`);

export type EmailRow = {
	phone: string;
	email: string;
	/** calendario | voce */
	source: string;
	/** sugerido (owner hasn't looked) | ok | nao */
	status: string;
	/** where it came from, e.g. the meeting it was seen in */
	note: string | null;
	at: number;
};

export const emailRows = () => db.query<EmailRow, []>("select * from emails").all();

export function saveEmail(r: Omit<EmailRow, "at">) {
	// a suggestion never overrides what the owner already decided
	db.query(
		`insert into emails (phone, email, source, status, note, at) values (?, ?, ?, ?, ?, ?)
		on conflict (phone, email) do update set status = excluded.status, note = coalesce(excluded.note, note), at = excluded.at
		where excluded.status != 'sugerido' or emails.status = 'sugerido'`,
	).run(r.phone, r.email.toLowerCase(), r.source, r.status, r.note, Date.now());
}

export const emailLookedUp = (phone: string) => kvGet(`emails:looked:${phone}`) != null;
export const markEmailLookedUp = (phone: string) =>
	kvSet(`emails:looked:${phone}`, String(Date.now()));

/** The e-mail the owner picked for invites when a person has several. */
export const primaryEmail = (phone: string | null) =>
	phone ? kvGet(`emails:primary:${phone}`) : null;
export const setPrimaryEmail = (phone: string, email: string) =>
	kvSet(`emails:primary:${phone}`, email);

// ---- Parachute: Skydive sessions (skydive.ts) ----------------------------------------------

db.run(`create table if not exists sessions (
	id integer primary key autoincrement, start integer, end integer, active_ms integer,
	pct_start real, pct_end real, saved integer)`);

export type SessionRow = {
	id: number;
	start: number;
	end: number | null;
	active_ms: number;
	pct_start: number | null;
	pct_end: number | null;
};

export const startSession = (start: number, pct: number | null) =>
	Number(
		db
			.query("insert into sessions (start, active_ms, pct_start, saved) values (?, 0, ?, ?)")
			.run(start, pct, Date.now()).lastInsertRowid,
	);
export const saveSession = (id: number, last: number, activeMs: number) =>
	db.query("update sessions set active_ms = ?, saved = ? where id = ?").run(activeMs, last, id);
export const sessionSavedAt = (id: number) =>
	db.query<{ saved: number }, [number]>("select saved from sessions where id = ?").get(id)?.saved ??
	null;
export const setSessionPct = (id: number, pct: number) =>
	db.query("update sessions set pct_start = ? where id = ?").run(pct, id);
export const endSession = (id: number, end: number, activeMs: number, pct: number | null) =>
	db
		.query("update sessions set end = ?, active_ms = ?, pct_end = ? where id = ?")
		.run(end, activeMs, pct, id);
/** The session left open by a server that stopped mid-session. */
export const openSession = () => {
	const r = db
		.query<SessionRow & { saved: number }, []>(
			"select * from sessions where end is null order by id desc limit 1",
		)
		.get();
	return (
		r && { id: r.id, start: r.start, activeMs: r.active_ms, last: r.saved, pctStart: r.pct_start }
	);
};
export const lastSessions = (n: number) =>
	db
		.query<SessionRow, [number]>(
			"select id, start, end, active_ms, pct_start, pct_end from sessions where end is not null order by id desc limit ?",
		)
		.all(n);

// ---- Parachute: focus (focus.ts) ------------------------------------------------------------

/** One row per change of the front window during a session: what mode it was. No titles kept. */
db.run(`create table if not exists focus_log (at integer, session integer, app text, mode text)`);
/** Jev's answer per (app, title) hash: the same window is never paid for twice. */
db.run(
	`create table if not exists focus_cache (key text primary key, mode text, p real, at integer)`,
);

export const focusCached = (key: string) =>
	db
		.query<{ mode: string; p: number }, [string]>("select mode, p from focus_cache where key = ?")
		.get(key);
export const saveFocusCache = (key: string, mode: string, p: number) =>
	db.query("insert or replace into focus_cache values (?, ?, ?, ?)").run(key, mode, p, Date.now());
export const logFocus = (session: number, app: string, mode: string | null) =>
	db.query("insert into focus_log values (?, ?, ?, ?)").run(Date.now(), session, app, mode);
export const focusLog = (session: number) =>
	db
		.query<{ at: number; app: string; mode: string | null }, [number]>(
			"select at, app, mode from focus_log where session = ? order by at",
		)
		.all(session);
/** Today's (local day) spend on one kind of call. */
export function spendToday(what: string) {
	const d = new Date();
	d.setHours(0, 0, 0, 0);
	return (
		db
			.query<{ calls: number; cost: number }, [string, number]>(
				"select coalesce(sum(n), 0) calls, coalesce(sum(cost), 0) cost from spend where what = ? and at > ?",
			)
			.get(what, d.getTime()) ?? { calls: 0, cost: 0 }
	);
}

// ---- sources (sources/) ---------------------------------------------------------------------

// WhatsApp's own tables speak the sources' language too: src and key ("wa:<pk>") as virtual columns, so
// no row is rewritten and every existing insert keeps working.
for (const t of ["triage", "drafts", "decisions", "briefs"])
	for (const col of [
		"src text generated always as ('wa') virtual",
		"key text generated always as ('wa:' || pk) virtual",
	]) {
		try {
			db.run(`alter table ${t} add column ${col}`);
		} catch {} // already there
	}

/** The other sources' items as last read (deco.chat, Gmail): the panel and triage read this, not the source. */
db.run(`create table if not exists items (
	key text primary key, src text, id text, rev text, title text, who text, preview text,
	at integer, url text, unread integer, mine integer, seen integer)`);
/** The owner's decisions on those items, per revision: a new message brings the item back. */
db.run(`create table if not exists item_decisions (
	key text, rev text, kind text, at integer, primary key (key, rev))`);
/** Jev's reading of an item for its revision: is someone waiting on the owner, and how urgent. */
db.run(`create table if not exists item_triage (
	key text primary key, rev text, espera text, urgencia real, at integer)`);

export type ItemRow = {
	key: string;
	src: string;
	id: string;
	rev: string;
	title: string;
	who: string;
	preview: string;
	at: number | null;
	url: string;
	unread: number;
	mine: number;
};
export type ItemTriage = { key: string; rev: string; espera: string; urgencia: number };

/** One successful read of a source: its items now. Items it no longer lists leave (only after a good read). */
export function replaceItems(
	src: string,
	list: {
		src: string;
		id: string;
		rev: string;
		title: string;
		who: string;
		preview: string;
		at: number | null;
		url: string;
		unread: boolean;
		mine: boolean;
	}[],
) {
	const now = Date.now();
	db.transaction(() => {
		const q = db.query("insert or replace into items values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
		for (const i of list)
			q.run(
				`${i.src}:${i.id}`,
				src,
				i.id,
				i.rev,
				i.title,
				i.who,
				i.preview,
				i.at,
				i.url,
				i.unread ? 1 : 0,
				i.mine ? 1 : 0,
				now,
			);
		db.query("delete from items where src = ? and key not in (select value from json_each(?))").run(
			src,
			JSON.stringify(list.map((i) => `${i.src}:${i.id}`)),
		);
	})();
}
export const items = (src?: string) =>
	db
		.query<ItemRow, [string]>(
			"select key, src, id, rev, title, who, preview, at, url, unread, mine from items where ?1 = '' or src = ?1",
		)
		.all(src ?? "");
export const item = (key: string) =>
	db
		.query<ItemRow, [string]>(
			"select key, src, id, rev, title, who, preview, at, url, unread, mine from items where key = ?",
		)
		.get(key);
export const itemDecisions = () =>
	new Map(
		db
			.query<{ key: string; rev: string; kind: string; at: number }, []>(
				"select * from item_decisions",
			)
			.all()
			.map((d) => [`${d.key}|${d.rev}`, d]),
	);
export const decideItem = (key: string, rev: string, kind: string) =>
	db
		.query("insert or replace into item_decisions values (?, ?, ?, ?)")
		.run(key, rev, kind, Date.now());
export const undecideItem = (key: string, rev: string) =>
	db.query("delete from item_decisions where key = ? and rev = ?").run(key, rev);
export const itemTriages = () =>
	new Map(
		db
			.query<ItemTriage, []>("select key, rev, espera, urgencia from item_triage")
			.all()
			.map((t) => [t.key, t]),
	);
export const saveItemTriage = (key: string, rev: string, espera: string, urgencia: number) =>
	db
		.query("insert or replace into item_triage values (?, ?, ?, ?, ?)")
		.run(key, rev, espera, urgencia, Date.now());
/** A source's last read: ok, or why it failed ("upstream failed" is not "nothing found"). */
export const sourceStatus = (
	src: string,
): { ok: boolean; why?: string; at: number; n?: number } | null =>
	JSON.parse(kvGet(`source:${src}`) ?? "null");
export const setSourceStatus = (
	src: string,
	s: { ok: boolean; why?: string; at: number; n?: number },
) => kvSet(`source:${src}`, JSON.stringify(s));

// ---- Parachute: pace and session results (phase 6) ------------------------------------------

/** Each quota reading, for the pace ("at this pace it runs out Thursday"). */
db.run("create table if not exists quota_log (at integer, used real)");
export const logQuota = (at: number, used: number) =>
	db.query("insert into quota_log values (?, ?)").run(at, used);
export const quotaLog = (since: number) =>
	db
		.query<{ at: number; used: number }, [number]>(
			"select at, used from quota_log where at > ? order by at",
		)
		.all(since);
/** Decisions the owner made between two times, every source: what a session got done. */
export const decidedBetween = (from: number, to: number) =>
	(db
		.query<{ n: number }, [number, number]>(
			"select count(*) n from decisions where at >= ? and at <= ?",
		)
		.get(from, to)?.n ?? 0) +
	(db
		.query<{ n: number }, [number, number]>(
			"select count(*) n from item_decisions where at >= ? and at <= ?",
		)
		.get(from, to)?.n ?? 0);

// ---- snooze (inbox.ts snoozeState): zapzero's list only, never WhatsApp, Gmail or deco.chat ---------

/** key "wa:<pk>" like the generated `key` of decisions, or a source item's key. One snooze per item. */
db.run(
	"create table if not exists snoozes (key text primary key, until integer, last_in integer, at integer)",
);
export const snoozes = () =>
	new Map(
		db
			.query<Snooze, []>("select key, until, last_in, at from snoozes")
			.all()
			.map((s) => [s.key, s]),
	);
export const snooze = (key: string, until: number, lastIn: number | null) =>
	db
		.query("insert or replace into snoozes values (?, ?, ?, ?)")
		.run(key, until, lastIn, Date.now());
export const unsnooze = (key: string) => db.query("delete from snoozes where key = ?").run(key);

// ---- LinkedIn (linkedin.ts): answers already fetched, so a repeat never reaches LinkedIn ------------

db.run("create table if not exists linkedin_cache (key text primary key, at integer, json text)");
export const liCached = (key: string, ttlMs: number) => {
	const r = db
		.query<{ at: number; json: string }, [string]>(
			"select at, json from linkedin_cache where key = ?",
		)
		.get(key);
	return r && Date.now() - r.at < ttlMs ? (JSON.parse(r.json) as unknown) : null;
};
export const liCache = (key: string, v: unknown) =>
	db
		.query("insert or replace into linkedin_cache values (?, ?, ?)")
		.run(key, Date.now(), JSON.stringify(v));
