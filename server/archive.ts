// Archive in WhatsApp Desktop when the owner clicks Arquivar (Nov 30 2026: the owner allowed it, with a lock).
// The lock: never a keystroke and never typed text. The chat opens through its whatsapp:// link, the header
// must show that chat, and only then the menu item Chat > Archive is clicked through Accessibility.
// Anything unexpected is a SKIP and nothing is archived. One chat at a time.

import type { Chat } from "./wa.ts";
import * as wa from "./wa.ts";

// JXA, run by osascript with the expected name and phone as argv. Read-only until the menu click.
const JXA = `
function run(argv) {
	const name = argv[0], phone = argv[1];
	const digits = (s) => String(s).replace(/\\D/g, "");
	const LRM = "\\u200e"; // WhatsApp prefixes its own labels with it
	try {
		const p = Application("System Events").processes.byName("WhatsApp");
		for (let i = 0; i < 10; i++) {
			delay(0.5);
			const w = p.windows[0];
			const ok = w.entireContents().some((e) => {
				try {
					if (e.role() !== "AXHeading") return false;
					const d = String(e.description() || "").replace(LRM, "").trim();
					return d === name || (digits(d).length > 7 && digits(d) === phone);
				} catch { return false; }
			});
			if (!ok) continue;
			const item = p.menuBars[0].menuBarItems.byName(LRM + "Chat").menus[0].menuItems.byName(LRM + "Archive");
			if (!item.enabled()) return "SKIP arquivar indisponível (já arquivada?)";
			item.click();
			return "ARCHIVED";
		}
		return "SKIP o cabeçalho mostra outra conversa";
	} catch (e) {
		return "ERR " + e;
	}
}`;

let queue: Promise<unknown> = Promise.resolve();

// Reply + archive: archiving at once would reopen the chat over the typed, unsent reply. So wait until the
// owner's message is in WhatsApp (snapshot ~1 s, every 15 s, at most 10 min), then archive.
const sending = new Set<number>();
export function archiveWhenSent(pk: number, lastPk: number) {
	if (sending.has(pk)) return;
	sending.add(pk);
	void (async () => {
		try {
			for (let i = 0; i < 40; i++) {
				await Bun.sleep(15_000);
				await wa.snapshot();
				const c = wa.chats().find((x) => x.pk === pk);
				if (!c || c.archived) return;
				if (c.lastMine && c.lastPk !== lastPk) {
					console.log(`archive after reply pk ${pk}: ${await archiveInWhatsApp(c)}`);
					return;
				}
			}
			console.log(`archive after reply pk ${pk}: not sent in 10 min, left as is`);
		} catch (e) {
			console.log(`archive after reply pk ${pk}: ${(e as Error).message}`);
		} finally {
			sending.delete(pk);
		}
	})();
}

/** "ARCHIVED", "SKIP <why>" or "ERR <why>". Serialized: one chat in WhatsApp at a time. */
export function archiveInWhatsApp(chat: Pick<Chat, "name" | "phone">): Promise<string> {
	const job = queue.then(async () => {
		// groups and @lid contacts have no link that opens them without typing in the search
		if (!chat.phone) return "SKIP sem número: arquive no WhatsApp";
		Bun.spawnSync(["open", `whatsapp://send?phone=${chat.phone}`]);
		const r = Bun.spawnSync(["osascript", "-l", "JavaScript", "-e", JXA, chat.name, chat.phone], {
			stdout: "pipe",
			stderr: "pipe",
		});
		const out = (r.stdout.toString() || r.stderr.toString()).trim() || "ERR sem resposta";
		return /assistive|-1719|-25211/i.test(out) ? "ERR sem permissão de Acessibilidade" : out;
	});
	queue = job.catch(() => {});
	return job;
}
