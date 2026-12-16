// Every source but WhatsApp (which has its own pipeline): read, keep the items, triage what changed.
import * as ai from "../ai.ts";
import * as store from "../store.ts";
import { decochat } from "./decochat.ts";
import { gmail } from "./gmail.ts";
import type { Source } from "./types.ts";

/** Per source: Jev caps per run (items, dollars). */
export const SOURCES: { source: Source; cap: { items: number; cost: number } }[] = [
	{ source: decochat, cap: { items: 200, cost: 0.05 } },
	{ source: gmail, cap: { items: 400, cost: 0.5 } },
];

export async function refreshSources(say: (s: string) => void = console.log) {
	for (const { source, cap } of SOURCES) {
		const r = await source.list();
		if (!r.ok) {
			// the old items stay; the panel says the read failed, never "nothing here"
			store.setSourceStatus(source.id, { ok: false, why: r.why, at: Date.now() });
			say(`${source.id}: falhou: ${r.why}`);
			continue;
		}
		store.replaceItems(source.id, r.items);
		store.setSourceStatus(source.id, { ok: true, at: Date.now(), n: r.items.length });
		say(`${source.id}: ${r.items.length} itens`);
		await ai.triageItems(source.id, cap, say);
	}
}
