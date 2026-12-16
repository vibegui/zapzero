// deco.chat as a source, through the owner's own `deco-chat` CLI. Read-only tools only: my_work (what waits
// for the owner across rooms) and pending (asks @vibe read as waiting on them). Never read_room without
// all:true (it marks messages read), never post/ack/react/resolve_pending. Each item opens by its https link.
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { DATA } from "../env.ts";
import type { ListResult, Source, SourceItem } from "./types.ts";

/**
 * The owner's deco-chat CLI: ZAP_DECO_CHAT, else on PATH, else the newest nvm node's (launchd's PATH has
 * no nvm). Its folder goes first on PATH when it runs: the CLI is a node script.
 */
function findCli(): string | null {
	if (process.env.ZAP_DECO_CHAT) return process.env.ZAP_DECO_CHAT;
	const onPath = Bun.which("deco-chat");
	if (onPath) return onPath;
	const nvm = `${homedir()}/.nvm/versions/node`;
	try {
		const v = readdirSync(nvm)
			.filter((d) => existsSync(`${nvm}/${d}/bin/deco-chat`))
			.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
		return v ? `${nvm}/${v}/bin/deco-chat` : null;
	} catch {
		return null;
	}
}
const CLI = findCli();

type Wait = {
	kind: string;
	ref: string;
	room: string;
	thread?: string;
	topic?: string;
	text: string;
	since: string;
	url: string;
};

const KIND: Record<string, string> = {
	asked: "pediu algo",
	ask: "pediu algo",
	mention: "te marcou",
	thread_to_close: "thread para fechar",
	task_in_review: "tarefa em revisão",
	question: "pergunta do seu agent",
};

/** The CLI wraps the JSON in untrusted-data marker lines: the JSON is the line that starts with "{". */
export function parseCli(out: string): Record<string, unknown> | null {
	const line = out.split("\n").find((l) => l.startsWith("{"));
	try {
		return line ? JSON.parse(line) : null;
	} catch {
		return null;
	}
}

/** Pure: waits from my_work and pending as items, one per ref (pending wins: it carries the topic). */
export function toItems(myWork: { waits?: Wait[] } | null, pending: { pending?: Wait[] } | null) {
	const by = new Map<string, SourceItem>();
	for (const w of [...(myWork?.waits ?? []), ...(pending?.pending ?? [])]) {
		if (!w?.ref || !w.url?.startsWith("https://")) continue;
		const at = Date.parse(w.since);
		by.set(w.ref, {
			src: "deco",
			id: w.ref,
			rev: w.since,
			title: [w.room, w.topic || w.thread].filter(Boolean).join(" · "),
			who: KIND[w.kind] ?? w.kind,
			preview: (w.text ?? "").replace(/\s+/g, " ").slice(0, 300),
			at: Number.isNaN(at) ? null : at,
			url: w.url,
			unread: true,
			mine: false,
		});
	}
	return [...by.values()];
}

async function call(tool: string): Promise<Record<string, unknown>> {
	// run outside any repo: the CLI fills room_id from the folder's .deco-chat, and we want every room
	if (!CLI)
		throw new Error("deco-chat CLI não encontrada (npm i -g @decocms/chat, e deco-chat login)");
	const p = Bun.spawn([CLI, "call", tool, "{}"], {
		cwd: DATA,
		stdout: "pipe",
		stderr: "pipe",
		env: { ...process.env, PATH: `${dirname(CLI)}:${process.env.PATH ?? ""}` },
	});
	const kill = setTimeout(() => p.kill(), 30_000);
	const [out, err] = await Promise.all([
		new Response(p.stdout).text(),
		new Response(p.stderr).text(),
	]);
	clearTimeout(kill);
	const j = parseCli(out);
	if ((await p.exited) !== 0 || !j)
		throw new Error(`${tool}: ${(err || out).trim().slice(0, 200) || "sem resposta"}`);
	if (typeof j.error === "string") throw new Error(`${tool}: ${j.error.slice(0, 200)}`);
	return j;
}

export const decochat: Source = {
	id: "deco",
	name: "deco.chat",
	async list(): Promise<ListResult> {
		try {
			const [mw, pd] = await Promise.all([call("my_work"), call("pending")]);
			return { ok: true, items: toItems(mw as { waits?: Wait[] }, pd as { pending?: Wait[] }) };
		} catch (e) {
			return { ok: false, why: (e as Error).message };
		}
	},
};
