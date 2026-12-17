// Archive in WhatsApp Desktop when the owner clicks Arquivar (Nov 30 2026: the owner allowed it, with a lock).
// The lock: never a keystroke and never typed text. The chat opens through its whatsapp:// link, the header
// must show that chat, and only then the menu item Chat > Archive is clicked through Accessibility.
// Anything unexpected is a SKIP and nothing is archived. One chat at a time.

import { statSync } from "node:fs";
import { type ArchiveResult, confirmArchive, menuShows } from "./confirm.ts";
import { WA_DIR } from "./env.ts";
import { placeLeft } from "./place.ts";
import { openUrl } from "./sources/whatsapp.ts";
import type { Chat } from "./wa.ts";
import * as wa from "./wa.ts";

// JXA, run by osascript with the expected name and phone as argv. Read-only until the menu click.
// The check reads WhatsApp's own Chat menu: its "Block <name>" item names the chat that Chat > Archive acts on.
// (The window's header is no good: walking the window takes ~40 s and its heading has no readable text.)
const JXA = `
function run(argv) {
	const name = argv[0], phone = argv[1];
	const digits = (s) => String(s).replace(/\\D/g, "");
	const LRM = "\\u200e"; // WhatsApp prefixes its own labels with it
	try {
		const p = Application("System Events").processes.byName("WhatsApp");
		const menu = () => p.menuBars[0].menuBarItems.byName(LRM + "Chat").menus[0];
		for (let i = 0; i < 24; i++) {
			if (i) delay(0.25);
			const ok = menu().menuItems.name().some((n) => {
				// "Block Ana Souza" / "Bloquear Ana Souza": exactly this name or number after the verb
				const s = String(n || "").replace(LRM, "").trim();
				const who = s.slice(s.indexOf(" ") + 1);
				return who === name || (digits(who).length > 7 && digits(who) === phone);
			});
			if (!ok) continue;
			const item = menu().menuItems.byName(LRM + "Archive");
			if (!item.enabled()) return "SKIP arquivar indisponível (já arquivada?)";
			item.click();
			return "ARCHIVED";
		}
		return "SKIP o WhatsApp mostra outra conversa";
	} catch (e) {
		return "ERR " + e;
	}
}`;

// Read-only: the Chat menu's item names, without opening the menu, clicking or taking focus (~0.5 s).
const MENU_JXA = `
function run() {
	const p = Application("System Events").processes.byName("WhatsApp");
	return p.menuBars[0].menuBarItems.byName("\\u200eChat").menus[0].menuItems.name().join("\\n");
}`;
/** Is WhatsApp showing this chat now? false when it shows another, no chat, a group, or can't be read. */
export async function showsChat(chat: Pick<Chat, "name" | "phone">): Promise<boolean> {
	const r = Bun.spawn(["osascript", "-l", "JavaScript", "-e", MENU_JXA], {
		stdout: "pipe",
		stderr: "ignore",
	});
	const kill = setTimeout(() => r.kill(), 5_000);
	const out = await new Response(r.stdout).text();
	clearTimeout(kill);
	return (await r.exited) === 0 && menuShows(out.split("\n"), chat);
}

let queue: Promise<unknown> = Promise.resolve();
/**
 * One thing at a time in WhatsApp's window: archiving and opening a chat. Opening the next chat while the
 * archive click still looked for the previous one made the click land on the wrong chat (or skip).
 */
export function inWhatsApp<T>(fn: () => Promise<T>): Promise<T> {
	const job = queue.then(fn);
	queue = job.catch(() => {});
	return job;
}

let lastArchive = 0;
let lastArchived: Pick<Chat, "pk" | "name" | "phone"> | null = null;
/** when the last archive was confirmed: the next open waits for WhatsApp to settle after it */
export const archivedAt = () => lastArchive;
/** the chat archived last: the open after it checks WhatsApp didn't jump back to it */
export const archivedLast = () => lastArchived;

// shortcut: temporary timestamped trace of archive -> open next (WhatsApp jumps back, Dec 17 2026), pks only;
// remove once the log shows the order
export const trace = (s: string) =>
	console.log(`${new Date().toISOString().slice(11, 23)} trace ${s}`);

/** Archive, then trust only WhatsApp's own database: done when its row for the chat says archived. */
export async function archiveConfirmed(
	chat: Pick<Chat, "pk" | "name" | "phone">,
): Promise<ArchiveResult> {
	const t0 = Date.now();
	let clicked = 0;
	const r = await confirmArchive(
		async () => {
			trace(`archive pk ${chat.pk}: start`);
			const said = await archiveInWhatsApp(chat);
			clicked = Date.now();
			trace(`archive pk ${chat.pk}: click said ${said.slice(0, 40)}`);
			return said;
		},
		() => wa.isArchived(chat.pk),
	);
	const ms = (t: number) => `${((t - t0) / 1000).toFixed(1)}s`;
	console.log(
		`archive pk ${chat.pk}: ${r.ok ? "confirmed" : "not confirmed"} in ${ms(Date.now())} (click ${ms(clicked || t0)})`,
	);
	trace(`archive pk ${chat.pk}: ${r.ok ? "confirmed" : "not confirmed"}`);
	if (r.ok) {
		lastArchive = Date.now();
		lastArchived = chat;
		void wa.snapshot().catch(() => {}); // the list catches up in the background
	}
	return r;
}

// Reply + archive: archiving at once would reopen the chat over the typed, unsent reply. So wait until the
// owner's message is in WhatsApp, then archive. A snapshot (~1 s) only when WhatsApp's log file changed,
// checked every 2 s in the first minute (so it goes right after Enter), every 15 s after; at most 10 min.
const sending = new Set<number>();
const walAt = () =>
	statSync(`${WA_DIR}/ChatStorage.sqlite-wal`, { throwIfNoEntry: false })?.mtimeMs;
export function archiveWhenSent(pk: number, lastPk: number) {
	if (sending.has(pk)) return;
	sending.add(pk);
	void (async () => {
		try {
			let seen = walAt();
			const start = Date.now();
			// ≤ 30 snapshots in the first minute + ≤ 36 after it
			for (let i = 0; i < 70 && Date.now() - start < 600_000; ) {
				await Bun.sleep(Date.now() - start < 60_000 ? 2_000 : 15_000);
				const at = walAt();
				if (at === seen) continue;
				seen = at;
				i++;
				await wa.snapshot();
				const c = wa.chats().find((x) => x.pk === pk);
				if (!c || c.archived) return;
				if (c.lastMine && c.lastPk !== lastPk) {
					const r = await archiveConfirmed(c);
					console.log(
						`archive after reply pk ${pk}: ${r.ok ? "archived (confirmed)" : `FAILED ${r.why}`}`,
					);
					return;
				}
			}
			console.log(`archive after reply pk ${pk}: not sent in time, left as is`);
		} catch (e) {
			console.log(`archive after reply pk ${pk}: ${(e as Error).message}`);
		} finally {
			sending.delete(pk);
		}
	})();
}

/** "ARCHIVED", "SKIP <why>" or "ERR <why>". Serialized: one chat in WhatsApp at a time. */
export function archiveInWhatsApp(chat: Pick<Chat, "pk" | "name" | "phone">): Promise<string> {
	return inWhatsApp(async () => {
		// groups and @lid contacts have no link that opens them without typing in the search
		if (!chat.phone) return "SKIP sem número: arquive no WhatsApp";
		// in front: a link opened in the background doesn't switch WhatsApp's chat
		await Bun.spawn(["open", openUrl(chat)!]).exited;
		trace(`archive pk ${chat.pk}: link opened`);
		void placeLeft().then((r) => trace(`archive pk ${chat.pk}: placeLeft ${r}`));
		// async: the server keeps answering while WhatsApp opens the chat (spawnSync froze the panel)
		const r = Bun.spawn(["osascript", "-l", "JavaScript", "-e", JXA, chat.name, chat.phone], {
			stdout: "pipe",
			stderr: "pipe",
		});
		const kill = setTimeout(() => r.kill(), 20_000);
		const [o, e] = await Promise.all([
			new Response(r.stdout).text(),
			new Response(r.stderr).text(),
		]);
		clearTimeout(kill);
		const out = (o || e).trim() || "ERR sem resposta";
		return /assistive|-1719|-25211/i.test(out) ? "ERR sem permissão de Acessibilidade" : out;
	});
}
