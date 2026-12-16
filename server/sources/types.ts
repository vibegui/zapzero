// A source is one inbox zapzero ranks: WhatsApp, deco.chat, Gmail. The minimum each one gives: its
// items now, a link that opens one in its own app, and (only if it can) archive on the owner's click.
// Reading never changes anything in the source: nothing is sent, archived or marked as read by reading.

export type SourceItem = {
	/** "wa", "deco", "gmail" */
	src: string;
	/** the source's own id for the thread/chat/room */
	id: string;
	/** changes when a new message arrives: decisions and triage are keyed on it */
	rev: string;
	title: string;
	/** who is waiting, or who wrote last */
	who: string;
	preview: string;
	/** ms of the last message */
	at: number | null;
	/** opens the item in its own app (whatsapp://, superhuman://, https://) */
	url: string;
	unread: boolean;
	/** the owner wrote last: waiting on them, not on the owner */
	mine: boolean;
};

export type ListResult = { ok: true; items: SourceItem[] } | { ok: false; why: string };

export interface Source {
	id: string;
	name: string;
	/** "upstream failed" is not "nothing found": a failure says why, and the old items stay */
	list(): Promise<ListResult>;
}

export const itemKey = (i: Pick<SourceItem, "src" | "id">) => `${i.src}:${i.id}`;
