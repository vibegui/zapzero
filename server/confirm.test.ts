import { expect, test } from "bun:test";
import { confirmArchive } from "./confirm.ts";

const fast = { tries: 3, wait: 1, sleep: async () => {} };
const reads = (...r: boolean[]) => {
	let i = 0;
	const fn = async () => r[Math.min(i++, r.length - 1)]!;
	return Object.assign(fn, { count: () => i });
};

test("confirmed only when WhatsApp shows the chat archived", async () => {
	expect(await confirmArchive(async () => "ARCHIVED", reads(true), fast)).toEqual({ ok: true });
	// WhatsApp writes late: the second read sees it
	const late = reads(false, true);
	expect(await confirmArchive(async () => "ARCHIVED", late, fast)).toEqual({ ok: true });
	expect(late.count()).toBe(2);
});

test("a click that says ARCHIVED but never shows up is an error, after every retry", async () => {
	const never = reads(false);
	const r = await confirmArchive(async () => "ARCHIVED", never, fast);
	expect(r.ok).toBe(false);
	expect(!r.ok && r.why).toContain("não confirmou");
	expect(never.count()).toBe(3);
});

test("SKIP and ERR carry their reason; already archived counts as done", async () => {
	expect(
		await confirmArchive(async () => "SKIP o WhatsApp mostra outra conversa", reads(false), fast),
	).toEqual({ ok: false, why: "o WhatsApp mostra outra conversa" });
	expect(
		await confirmArchive(async () => "ERR sem permissão de Acessibilidade", reads(false), fast),
	).toEqual({ ok: false, why: "sem permissão de Acessibilidade" });
	expect(
		await confirmArchive(
			async () => "SKIP arquivar indisponível (já arquivada?)",
			reads(true),
			fast,
		),
	).toEqual({ ok: true });
});

test("a click or a read that throws is an error, never a success", async () => {
	const r = await confirmArchive(
		async () => {
			throw new Error("osascript morreu");
		},
		reads(false),
		fast,
	);
	expect(r).toEqual({ ok: false, why: "osascript morreu" });
	const bad = await confirmArchive(
		async () => "ARCHIVED",
		async () => {
			throw new Error("snapshot travou");
		},
		fast,
	);
	expect(bad.ok).toBe(false);
	expect(!bad.ok && bad.why).toContain("snapshot travou");
});
