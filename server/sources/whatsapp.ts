// WhatsApp as a source: the read-only snapshot (wa.ts) seen through the Source interface. The panel's
// WhatsApp lists, triage and archive stay as they were (buildInbox, archive.ts); this is what the other
// sources line up with.
import type { Chat } from "../wa.ts";
import * as wa from "../wa.ts";
import type { ListResult, Source, SourceItem } from "./types.ts";

/** whatsapp://send opens the chat without typing; without a number (groups, @lid) only the app opens. */
export const openUrl = (c: Pick<Chat, "phone">) =>
	c.phone ? `whatsapp://send?phone=${c.phone}` : null;

export const toItem = (c: Chat): SourceItem => ({
	src: "wa",
	id: String(c.pk),
	rev: String(c.lastPk ?? 0),
	title: c.name,
	who: c.name,
	preview: c.preview,
	at: c.lastAt,
	url: openUrl(c) ?? "whatsapp://",
	unread: c.unread > 0,
	mine: c.lastMine,
});

export const whatsapp: Source = {
	id: "wa",
	name: "WhatsApp",
	async list(): Promise<ListResult> {
		try {
			return {
				ok: true,
				items: wa
					.chats()
					.filter((c) => !c.archived)
					.map(toItem),
			};
		} catch (e) {
			return { ok: false, why: (e as Error).message };
		}
	},
};
