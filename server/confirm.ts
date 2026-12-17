// Archiving counts only when WhatsApp's own database says so. The menu click can land on another chat or
// fail quietly, and a list that drops the chat anyway lies to the owner (it happened in a real review).

export type ArchiveResult = { ok: true } | { ok: false; why: string };

/**
 * click: "ARCHIVED", "SKIP <why>" or "ERR <why>" (archive.ts). isArchived: a fresh read of WhatsApp.
 * After a click that says ARCHIVED, re-reads up to `tries` times, `wait` ms apart (WhatsApp may write late):
 * every 300 ms for ~8 s, each read is one row (wa.isArchived).
 * After SKIP/ERR, one read: "already archived?" is a success too.
 */
export async function confirmArchive(
	click: () => Promise<string>,
	isArchived: () => Promise<boolean>,
	{ tries = 27, wait = 300, sleep = (ms: number) => Bun.sleep(ms) } = {},
): Promise<ArchiveResult> {
	let said: string;
	try {
		said = (await click()).trim();
	} catch (e) {
		said = `ERR ${(e as Error).message}`;
	}
	const n = said === "ARCHIVED" ? tries : 1;
	for (let i = 0; i < n; i++) {
		if (i) await sleep(wait);
		try {
			if (await isArchived()) return { ok: true };
		} catch (e) {
			if (i === n - 1)
				return { ok: false, why: `não consegui reler o WhatsApp (${(e as Error).message})` };
		}
	}
	return {
		ok: false,
		why:
			said === "ARCHIVED"
				? "o WhatsApp não confirmou: a conversa continua fora do arquivo"
				: said.replace(/^(SKIP|ERR) /, ""),
	};
}

/**
 * WhatsApp's Chat menu names the open chat: "Block Ana Souza" / "Bloquear 5511…". True when one item names
 * exactly this chat (name, or the same number). Groups have no such item: false, as is "can't tell".
 */
export function menuShows(items: string[], chat: { name: string; phone: string | null }) {
	const digits = (s: string) => s.replace(/\D/g, "");
	return items.some((n) => {
		const s = n.replace("‎", "").trim();
		if (!s.includes(" ")) return false;
		const who = s.slice(s.indexOf(" ") + 1);
		return who === chat.name || (digits(who).length > 7 && digits(who) === chat.phone);
	});
}

/**
 * Opens a chat and checks it stuck. Right after an archive, WhatsApp switched to the next chat and jumped back
 * to the archived one (Dec 17 2026). open: the whatsapp:// link; shows: a read of WhatsApp's Chat menu
 * (showsChat). Re-opens when it shows another chat, at most `tries` opens in all. true = it shows the chat.
 */
export async function openChecked(
	open: () => Promise<unknown>,
	shows: () => Promise<boolean>,
	{ tries = 2, wait = 800, sleep = (ms: number) => Bun.sleep(ms) } = {},
): Promise<boolean> {
	for (let i = 0; i < tries; i++) {
		await open();
		await sleep(wait);
		if (await shows()) return true;
	}
	return false;
}
