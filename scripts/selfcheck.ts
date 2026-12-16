// bun scripts/selfcheck.ts: runs the whole read pipeline (snapshot → chats → messages → inbox → stats)
// against a made-up WhatsApp database in a temp folder. No AI calls, never touches the real WhatsApp or data.
// Its own process on purpose: env.ts reads ZAP_WA_DIR / ZAP_DATA once, at first import.
import { deepStrictEqual as eq, ok } from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { FAKE, makeFakeWhatsApp } from "../server/fixture.ts";

const root = mkdtempSync(`${tmpdir()}/zapzero-selfcheck-`);
try {
	const waDir = `${root}/wa`;
	const data = `${root}/data`;
	mkdirSync(waDir);
	makeFakeWhatsApp(waDir);
	process.env.ZAP_WA_DIR = waDir;
	process.env.ZAP_DATA = data;

	const env = await import("../server/env.ts");
	// env.ts was loaded before the override: a snapshot now would overwrite the real copy
	if (env.WA_DIR !== waDir || env.DATA !== data)
		throw new Error("env.ts loaded before the override");
	const wa = await import("../server/wa.ts");
	const { buildInbox, REPLY_CATEGORIES } = await import("../server/inbox.ts");
	const { cohorts } = await import("../server/stats.ts");

	const hash = () =>
		["ChatStorage.sqlite", "ContactsV2.sqlite"].map((f) =>
			new Bun.CryptoHasher("sha256").update(readFileSync(`${waDir}/${f}`)).digest("hex"),
		);
	const before = hash();
	await wa.snapshot();
	eq(hash(), before, "snapshot modified the WhatsApp files");

	const chats = wa.chats();
	const by = (pk: number) => chats.find((c) => c.pk === pk)!;
	eq(chats.length, 6, "chat count");
	eq(
		chats.map((c) => [c.pk, c.name, c.phone, c.group, c.pinned, c.saved]).sort(),
		[
			[FAKE.waiting, "Ana Souza", "5511900000001", false, false, true],
			[FAKE.answered, "Bruno Lima", "5511900000002", false, false, true],
			[FAKE.group, "Família Teste", null, true, false, false],
			[FAKE.lid, "~Diego · +5511900000004", "5511900000004", false, false, false],
			[FAKE.image, "Elisa Rocha", "5511900000005", false, false, false],
			[FAKE.pinned, "Fábio Melo", "5511900000006", false, true, true],
		].sort(),
		"chats: name, phone, group, pinned, saved",
	);
	ok(!by(FAKE.waiting).lastMine && by(FAKE.answered).lastMine, "who spoke last");
	eq(by(FAKE.group).preview, "Carla Dias: Eu levo!", "group preview skips system messages");
	eq(by(FAKE.image).preview, "[imagem] olha isso", "image preview with caption");

	eq(
		wa.messages(FAKE.waiting).map((m) => [m.mine, m.who, m.text]),
		[
			[true, "Você", "Oi Ana, tudo bem?"],
			[false, "", "Você consegue revisar a proposta até sexta?"],
		],
		"messages oldest first",
	);
	eq(
		wa.messages(FAKE.group).map((m) => m.who),
		["+5511900000008", "Fábio Melo", "Carla Dias"],
		"group senders named (number, address book, push name), system message skipped",
	);
	eq(wa.messages(FAKE.image)[0]?.media, true, "image message has media");
	eq(
		wa.messages(FAKE.image)[0]?.text,
		"[imagem] olha isso",
		"image caption comes from the media item",
	);

	const inbox = buildInbox(chats, new Map(), new Map(), new Map());
	const where = (pk: number) =>
		Object.entries(inbox).find(([, items]) => items.some((i) => i.pk === pk))?.[0];
	ok(
		REPLY_CATEGORIES.includes(where(FAKE.waiting) as never),
		`waiting DM in a reply category (got ${where(FAKE.waiting)})`,
	);
	ok(
		!REPLY_CATEGORIES.includes(where(FAKE.answered) as never),
		"DM the owner answered isn't asking for a reply",
	);

	const who = new Map(
		chats.map((c) => [
			c.pk,
			c.group ? ("grupo" as const) : c.saved ? ("conhecido" as const) : ("desconhecido" as const),
		]),
	);
	const weeks = cohorts(wa.messageLog(91), (pk) => who.get(pk) ?? null);
	const sum = (k: "recebidas" | "enviadas") =>
		Object.values(weeks)
			.flat()
			.reduce((n, w) => n + w[k], 0);
	eq([sum("recebidas"), sum("enviadas")], [8, 3], "stats: messages in and out");

	// e-mail base: a suggestion never overrides the owner's "nao", and only "ok" ones go to invites
	const store = await import("../server/store.ts");
	const emails = await import("../server/emails.ts");
	const ana = by(FAKE.waiting).phone!;
	store.saveEmail({
		phone: ana,
		email: "ana@x.co",
		source: "calendario",
		status: "sugerido",
		note: null,
	});
	eq(emails.acceptedFor(ana), [], "a suggestion isn't used yet");
	store.saveEmail({
		phone: ana,
		email: "ana@x.co",
		source: "calendario",
		status: "nao",
		note: null,
	});
	store.saveEmail({
		phone: ana,
		email: "ana@x.co",
		source: "calendario",
		status: "sugerido",
		note: null,
	});
	eq(store.emailRows()[0]?.status, "nao", "a new suggestion doesn't undo the owner's no");
	store.saveEmail({
		phone: ana,
		email: "ana@x.co",
		source: "calendario",
		status: "ok",
		note: null,
	});
	eq(emails.acceptedFor(ana), ["ana@x.co"], "accepted e-mail is used");
	ok(
		emails
			.base()
			.find((p) => p.phone === ana)
			?.emails.some((e) => e.email === "ana@x.co"),
		"base lists it",
	);

	// meetings: a booked one is looked up again after 6 h, so a deleted event comes back
	const base0 = {
		pk: FAKE.waiting,
		at: Date.now(),
		mine: 1,
		text: "quinta 18h",
		event: 1,
		title: "Demo",
		start: "2099-01-01T18:00",
		minutes: 30,
	};
	store.saveProposal({ msg: 900001, ...base0 });
	store.saveProposal({ msg: 900002, ...base0 });
	store.setProposal(900002, "booked");
	store.markChecked(900002);
	const due = (now?: number) =>
		store
			.uncheckedProposals(now)
			.map((p) => p.msg)
			.filter((m) => m >= 900001)
			.sort();
	eq(due(), [900001], "new meeting is looked up; one just checked isn't");
	eq(
		due(Date.now() + 7 * 3_600_000),
		[900001, 900002],
		"a booked one is looked up again after 6 h",
	);
	store.markChecked(900001);
	eq(due(), [], "a pending one just checked isn't");
	eq(due(Date.now() + 2 * 3_600_000), [900001], "a pending one is looked up again after 1 h");

	// WhatsApp as a source: same chats, keyed "wa:<pk>", opened by link (none without a number)
	const { whatsapp } = await import("../server/sources/whatsapp.ts");
	const listed = await whatsapp.list();
	ok(
		listed.ok && listed.items.length === chats.filter((c) => !c.archived).length,
		"source lists the chats",
	);
	const anaItem = listed.ok ? listed.items.find((i) => i.id === String(FAKE.waiting)) : null;
	eq(anaItem?.url, "whatsapp://send?phone=5511900000001", "source opens a chat by its link");
	// the WhatsApp tables carry src/key as virtual columns: written rows get them, nothing else changes
	store.decide(FAKE.waiting, 7, "skip", null);
	eq(
		store.db.query("select src, key from decisions where pk = ?").get(FAKE.waiting),
		{ src: "wa", key: `wa:${FAKE.waiting}` },
		"virtual src/key",
	);
	store.undecide(FAKE.waiting, 7);

	// deco.chat: the CLI's framed output, waits + pending as items (one per ref, https links only)
	const deco = await import("../server/sources/decochat.ts");
	eq(deco.parseCli('marker line\n{"a":1}\nmarker end'), { a: 1 }, "CLI JSON line");
	eq(deco.parseCli("nothing"), null, "no JSON is null, not empty");
	const w = (ref: string, url = `https://chat.example/r/${ref}`) => ({
		kind: "asked",
		ref,
		room: "Sala Teste",
		thread: "Fio",
		text: "pode revisar?",
		since: "2026-12-01T10:00:00.000Z",
		url,
	});
	const decoItems = deco.toItems(
		{ waits: [w("r1"), w("r2", "javascript:alert(1)")] },
		{ pending: [{ ...w("r1"), topic: "Revisão do contrato" }, w("r3")] },
	);
	eq(decoItems.map((i) => i.id).sort(), ["r1", "r3"], "dedup by ref, only https links");
	eq(
		decoItems.find((i) => i.id === "r1")?.title,
		"Sala Teste · Revisão do contrato",
		"pending's topic",
	);
	store.replaceItems("deco", decoItems);
	eq(store.items("deco").length, 2, "items kept");
	store.replaceItems("deco", decoItems.slice(0, 1));
	eq(store.items("deco").length, 1, "an item the source no longer lists leaves");

	// Gmail: a thread's metadata as an item; not connected / bad state = a failure, never an empty inbox
	const gm = await import("../server/sources/gmail.ts");
	const hdr = (from: string, subject: string) => ({
		headers: [
			{ name: "From", value: from },
			{ name: "Subject", value: subject },
		],
	});
	const thread = (labels: string[]) => ({
		id: "t1",
		historyId: "77",
		messages: [
			{ internalDate: "1000", payload: hdr("Ana Souza <ana@example.com>", "Proposta") },
			{
				labelIds: labels,
				internalDate: "2000",
				payload: hdr("Ana Souza <ana@example.com>", "Re: Proposta"),
			},
		],
	});
	const ti = gm.threadItem(thread(["INBOX", "UNREAD"]), "dono@example.com", "pode ver?");
	eq(
		[ti?.title, ti?.who, ti?.rev, ti?.at, ti?.unread, ti?.mine],
		["Re: Proposta", "Ana Souza", "77", 2000, true, false],
		"gmail thread item",
	);
	eq(gm.threadItem(thread(["SENT"]), "dono@example.com", "")?.mine, true, "owner wrote last");
	ok(
		ti?.url.startsWith("https://mail.google.com/mail/u/dono%40example.com/#inbox/t1"),
		"gmail web link",
	);
	const notConnected = await gm.gmail.list();
	ok(!notConnected.ok, "not connected is a failure");
	eq(
		(await gm.callback("code", "wrong-state")).ok,
		false,
		"a callback without our state is refused",
	);

	console.log(`selfcheck ok: ${chats.length} fake chats read, inbox and stats built`);
} finally {
	rmSync(root, { recursive: true, force: true });
}
