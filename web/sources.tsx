// The other inboxes (deco.chat, Gmail): one ranked list, one item at a time. O opens it in its own app
// by link; D/S/I change only zapzero's list. Nothing is answered, archived or marked read from here.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { AlarmClock, ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { ago, api, type GmailSetup, type RankedItem } from "./api.ts";
import { SnoozeMenu, snoozeWhen } from "./snooze.tsx";

const NAMES: Record<string, string> = { deco: "deco.chat", gmail: "Gmail" };

/** For an agent (Claude Code, Codex, Skydive) to do the Gmail setup; same text in skills/zapzero/SKILL.md. */
export const GMAIL_PROMPT = `Set up Gmail in zapzero through deco Studio. Gmail stays read-only; never print tokens, addresses or message text.
1. \`bunx decocms@latest auth whoami\`. Not logged in: run \`bunx decocms@latest auth login\` and wait while I log in in the browser.
2. \`bunx decocms@latest orgs\`: ask me which org to use (only one: use it).
3. \`bunx decocms@latest tools call COLLECTION_CONNECTIONS_LIST --org <org> -d '{}'\`: look for a Gmail connection (app google-gmail).
4. None: tell me to add Gmail at https://studio.decocms.com/<org>/settings/connections, wait for me, check again.
5. Tell zapzero the org: MCP tool gmail_setup {"org":"<org>"} (or \`zap api gmail/org '{"org":"<org>"}'\`) and tell me the state it returns.
Never call a Gmail tool that sends, modifies, labels, archives or trashes.`;

/** Gmail isn't set up yet: one sentence and one button per step (login, org, connection), all in deco Studio. */
function SetupGmail({ s }: { s: GmailSetup }) {
	const qc = useQueryClient();
	const [err, setErr] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const run = (p: Promise<unknown>) =>
		p
			.then(() => qc.invalidateQueries({ queryKey: ["gmail"] }))
			.catch((e) => setErr((e as Error).message));
	const btn = "mt-5 rounded-lg bg-accent px-4 py-2 font-medium text-accent-ink";
	const step =
		s.state === "login" ? (
			<>
				<p>Entre no deco Studio: o Gmail chega ao zapzero pela conexão do Studio, só leitura.</p>
				<button type="button" className={btn} onClick={() => run(api.gmailLogin())}>
					Entrar no deco Studio
				</button>
			</>
		) : s.state === "org" ? (
			<>
				<p>Escolha a org do deco Studio onde está (ou vai estar) a sua conexão do Gmail.</p>
				<div className="mt-4 flex max-h-64 flex-col gap-1 overflow-y-auto">
					{s.orgs.map((o) => (
						<button
							key={o.slug}
							type="button"
							className="rounded-lg border border-line px-3 py-1.5 text-left hover:bg-sunken"
							onClick={() => run(api.gmailOrg(o.slug))}
						>
							{o.name} <span className="text-faint">/{o.slug}</span>
						</button>
					))}
				</div>
			</>
		) : s.state === "connect" ? (
			<>
				<p>
					Conecte o Gmail no Studio (org {s.org}): Connections, Gmail, autorize no Google.
					{s.why && <span className="text-hot"> ({s.why})</span>}
				</p>
				<button type="button" className={btn} onClick={() => window.open(s.url, "_blank")}>
					Conectar o Gmail no Studio
				</button>
				<div className="mt-3 flex justify-center gap-4 text-sm">
					<button type="button" className="underline" onClick={() => run(api.gmail(true))}>
						Já conectei
					</button>
					<button type="button" className="underline" onClick={() => run(api.gmailOrg(""))}>
						Outra org
					</button>
				</div>
			</>
		) : s.state === "error" ? (
			<>
				<p className="text-hot">O deco Studio respondeu: {s.why}</p>
				<button type="button" className={btn} onClick={() => run(api.gmail(true))}>
					Tentar de novo
				</button>
			</>
		) : null;
	return (
		<div className="grid flex-1 place-items-center p-6">
			<div className="max-w-sm text-center text-sm text-muted">
				<h1 className="mb-3 text-[28px] text-ink">Gmail pelo deco Studio</h1>
				{step}
				{err && <p className="mt-3 text-hot">{err}</p>}
				<button
					type="button"
					className="mt-6 block w-full text-xs text-faint underline"
					onClick={() =>
						navigator.clipboard.writeText(GMAIL_PROMPT).then(() => {
							setCopied(true);
							setTimeout(() => setCopied(false), 2000);
						})
					}
				>
					{copied ? "Copiado" : "Copiar prompt pro seu agente"}
				</button>
			</div>
		</div>
	);
}

export function SourceList({ src: pick }: { src: string }) {
	const src = pick;
	// while Gmail isn't set up, the server's check is polled (it caches: a few CLI calls a minute at most)
	const g = useQuery({
		queryKey: ["gmail"],
		queryFn: () => api.gmail(),
		enabled: src === "gmail",
		refetchInterval: (q) => (q.state.data?.state === "ready" ? false : 5000),
	});
	const qc = useQueryClient();
	const q = useQuery({
		queryKey: ["items", src],
		queryFn: () => api.items(src),
		refetchInterval: 30_000,
	});
	const items = q.data?.items ?? [];
	const [sel, setSel] = useState(0);
	/** the last change, for undo; snoozed = undo removes the snooze */
	const [last, setLast] = useState<{ item: RankedItem; text: string; snoozed?: boolean } | null>(
		null,
	);
	const [snoozing, setSnoozing] = useState(false);
	const cur = items[Math.min(sel, items.length - 1)];
	const name = NAMES[pick] ?? pick;
	// the open item, for the waiting grid above the list (web/stats.tsx WaitingGrid)
	useEffect(() => {
		qc.setQueryData(["current"], cur?.key ?? null);
		return () => void qc.setQueryData(["current"], null);
	}, [qc, cur?.key]);
	const decide = useMutation({
		mutationFn: (b: { item: RankedItem; kind: "done" | "skip" | "ignore" }) =>
			api.decideItem({ key: b.item.key, rev: b.item.rev, kind: b.kind }),
		onSuccess: (_r, b) => {
			setLast({
				item: b.item,
				text:
					b.kind === "done" ? "resolvida" : b.kind === "skip" ? "pulada" : "ignorada para sempre",
			});
			qc.invalidateQueries({ queryKey: ["items", src] });
		},
	});
	// zapzero's list only: the item leaves until `until` or a new message, the next one is picked
	const snooze = useMutation({
		mutationFn: (b: { item: RankedItem; until: number }) =>
			api.snooze({ key: b.item.key, until: b.until }),
		onSuccess: (_r, b) => {
			setLast({ item: b.item, text: `adiada até ${snoozeWhen(b.until)}`, snoozed: true });
			qc.invalidateQueries({ queryKey: ["items", src] });
			qc.invalidateQueries({ queryKey: ["inbox"] });
		},
	});
	const undo = () =>
		last &&
		(last.snoozed
			? api.unsnooze(last.item.key)
			: api.undoItem({ key: last.item.key, rev: last.item.rev })
		).then(() => {
			setLast(null);
			qc.invalidateQueries({ queryKey: ["items", src] });
		});
	const open = (i: RankedItem | undefined) => i && api.openItem(i.key).catch(() => {});
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			if ((e.target as HTMLElement).tagName === "INPUT") return;
			const run: Record<string, () => void> = {
				j: () => setSel((s) => Math.min(items.length - 1, s + 1)),
				k: () => setSel((s) => Math.max(0, s - 1)),
				o: () => open(cur),
				d: () => cur && decide.mutate({ item: cur, kind: "done" }),
				s: () => cur && decide.mutate({ item: cur, kind: "skip" }),
				i: () => cur && decide.mutate({ item: cur, kind: "ignore" }),
				z: () => cur && setSnoozing((v) => !v),
				u: () => void undo(),
			};
			const fn = run[e.key.toLowerCase()];
			if (fn) {
				e.preventDefault();
				fn();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	});
	const st = q.data?.status;
	if (src === "gmail" && g.data && g.data.state !== "ready") return <SetupGmail s={g.data} />;
	return (
		<div className="flex min-w-0 flex-1 flex-col">
			<div className="flex items-center gap-2 border-b border-line px-5 py-3">
				<h1 className="flex-1 text-[26px]">{name}</h1>
				<span className="text-xs text-faint">
					{!st ? "nunca lido" : st.ok ? `lido ${ago(st.at)}` : `falhou ${ago(st.at)}`} ·{" "}
					{items.length}
				</span>
				<button
					type="button"
					aria-label="Ler de novo"
					onClick={() =>
						api
							.refreshItems()
							.then(() =>
								setTimeout(() => qc.invalidateQueries({ queryKey: ["items", src] }), 4000),
							)
					}
					className="rounded p-1 text-faint hover:text-ink"
				>
					<RefreshCw className={clsx("size-4", q.data?.refreshing && "animate-spin")} />
				</button>
			</div>
			{st && !st.ok && (
				<div className="border-b border-line bg-hot-soft px-5 py-2 text-sm text-hot">
					Não consegui ler o {name}: {st.why}. A lista abaixo é da última leitura boa.
				</div>
			)}
			<div className="min-h-0 flex-1 overflow-y-auto">
				{q.isLoading ? null : !items.length ? (
					<p className="p-6 text-sm text-muted">
						{st?.ok ? `Nada esperando você no ${name}.` : `Ainda sem leitura do ${name}.`}
					</p>
				) : (
					items.map((i, n) => (
						<button
							key={i.key}
							type="button"
							onClick={() => {
								setSel(n);
								open(i);
							}}
							className={clsx(
								"block w-full border-b border-line px-5 py-3 text-left",
								i === cur ? "bg-accent-soft" : "hover:bg-sunken",
							)}
						>
							<div className="flex items-baseline gap-2">
								<span className="min-w-0 flex-1 truncate font-medium">{i.title}</span>
								<span className="shrink-0 text-xs text-faint">{ago(i.at)}</span>
							</div>
							<div className="mt-0.5 line-clamp-2 text-sm text-muted">{i.preview}</div>
							<div className="mt-1 text-[11px] text-faint">{i.reason}</div>
						</button>
					))
				)}
			</div>
			<div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3 text-sm">
				<button
					type="button"
					disabled={!cur}
					onClick={() => open(cur)}
					className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 font-medium text-accent-ink disabled:opacity-40"
				>
					<ExternalLink className="size-4" /> Abrir <kbd className="text-[10px] opacity-70">O</kbd>
				</button>
				<div className="relative">
					<button
						type="button"
						disabled={!cur}
						onClick={() => setSnoozing((v) => !v)}
						className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 font-medium disabled:opacity-40"
					>
						<AlarmClock className="size-4" /> Adiar <kbd className="text-[10px] opacity-70">Z</kbd>
					</button>
					{snoozing && cur && (
						<SnoozeMenu
							className="absolute bottom-full left-0 mb-2"
							onPick={(until) => {
								setSnoozing(false);
								snooze.mutate({ item: cur, until });
							}}
							onClose={() => setSnoozing(false)}
						/>
					)}
				</div>
				<span className="text-xs text-faint">
					D resolvida · S pula · I ignora sempre · Z adia · J/K próxima · U desfaz
				</span>
				{last && (
					<span className="ml-auto text-xs text-muted">
						{last.item.title}: {last.text} ·{" "}
						<button type="button" className="underline" onClick={() => void undo()}>
							desfazer
						</button>
					</span>
				)}
			</div>
		</div>
	);
}
