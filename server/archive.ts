// Archive in WhatsApp Desktop when the owner clicks Arquivar (Nov 30 2026: the owner allowed it, with a lock).
// The lock: never a keystroke and never typed text. The chat opens through its whatsapp:// link, the header
// must show that chat, and only then the menu item Chat > Archive is clicked through Accessibility.
// Anything unexpected is a SKIP and nothing is archived. One chat at a time.
import type { Chat } from "./wa.ts";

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
