import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Item } from "./inbox.ts";

// room-threads opens zapzero's sqlite on import: point it at a scratch dir first, never the owner's data
const scratch = mkdtempSync(join(tmpdir(), "zap-test-"));
process.env.ZAP_DATA = scratch;
const { clean, openLink, openSig, pendingCandidates, postPending, threadPost } = await import(
	"./room-threads.ts"
);
const store = await import("./store.ts");

const brief = {
	contexto: "",
	pedido: "",
	pendente: "Mandar a proposta revisada, ligar no +55 11 91234-5678 ou ana@exemplo.com",
	decisao: "",
	em_jogo: "prazo de sexta",
	sinais: [],
	proximo: "",
	evidencia: "suficiente",
};
const item = (over: Partial<Item>) =>
	({
		pk: 42,
		group: false,
		name: "Ana Teste",
		phone: "5511912345678",
		category: "urgente",
		area: "clientes",
		lastAt: 2_000,
		brief,
		...over,
	}) as unknown as Item;

test("thread post: structured fields, local backlink, no phone or email", () => {
	const p = threadPost(item({}), 8810);
	if (!p) throw new Error("no post");
	expect(p.key).toBe("zapzero:wa:42");
	expect(p.title.startsWith("Ana Teste: Mandar a proposta")).toBe(true);
	expect(p.title.length).toBeLessThanOrEqual(120);
	const all = JSON.stringify(p);
	expect(all).toContain(`http://127.0.0.1:8810/open/42?s=${openSig(42)}`);
	// signed per chat and per key: one chat's link doesn't open another, nor one made with another token
	expect(openSig(42)).toMatch(/^[0-9a-f]{16}$/);
	expect(openSig(43)).not.toBe(openSig(42));
	expect(openLink(42, 8810, "other")).not.toBe(openLink(42, 8810));
	expect(all).toContain("prazo de sexta");
	for (const leak of ["91234", "5511912345678", "ana@exemplo.com"]) expect(all).not.toContain(leak);
	// a phone as the contact's name never travels
	expect(threadPost(item({ name: "+55 11 91234-5678" }), 8810)?.title.startsWith("[número]")).toBe(
		true,
	);
});

test("candidates: only the owner's own DMs, changed since it was turned on, with a real pending", () => {
	const got = pendingCandidates(
		[
			item({ pk: 1 }),
			item({ pk: 2, group: true }),
			item({ pk: 3, category: "acompanhar" }),
			item({ pk: 4, lastAt: 500 }),
			item({ pk: 5, brief: { ...brief, evidencia: "insuficiente" } as Item["brief"] }),
			item({ pk: 6, brief: { ...brief, pendente: " " } as Item["brief"] }),
		],
		1_000,
	).map((i) => i.pk);
	expect(got).toEqual([1]);
	expect(clean("a".repeat(50), 10).length).toBe(10);
});

test("post: one thread per chat, kept across runs, stops at the first failure", async () => {
	// another test file may have loaded env.ts first, with the real dir: refuse to write there
	expect(store.db.filename.startsWith(scratch)).toBe(true);
	store.db.run("insert or replace into kv values ('pending_threads_since', '0')");
	const sent: string[] = [];
	let fail = false;
	const real = globalThis.fetch;
	globalThis.fetch = (async (_url: string, init: RequestInit) => {
		if (fail) return new Response("{}", { status: 429 });
		sent.push(JSON.parse(String(init.body)).key);
		return Response.json({ ok: true, url: "https://chat.example/b/x?t=y" });
	}) as typeof fetch;
	try {
		const hook = "https://chat.example/hooks/0123456789abcdef/fake";
		const log = () => {};
		await postPending([item({ pk: 7 }), item({ pk: 8 })], hook, log);
		await postPending([item({ pk: 7 }), item({ pk: 8 })], hook, log); // a restart: nothing again
		expect(sent).toEqual(["zapzero:wa:7", "zapzero:wa:8"]);
		fail = true;
		await postPending([item({ pk: 9 }), item({ pk: 10 })], hook, log);
		fail = false;
		await postPending([item({ pk: 9 })], hook, log); // retried, the webhook's key keeps it single
		expect(sent).toEqual(["zapzero:wa:7", "zapzero:wa:8", "zapzero:wa:9"]);
	} finally {
		globalThis.fetch = real;
	}
});
