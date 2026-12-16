// The other inboxes (deco.chat, Gmail): one ranked list, one item at a time. O opens it in its own app
// by link; D/S/I change only zapzero's list. Nothing is answered, archived or marked read from here.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { ago, api, type RankedItem } from "./api.ts";

const NAMES: Record<string, string> = { deco: "deco.chat", gmail: "Gmail" };

export function SourceList({ src }: { src: string }) {
	const qc = useQueryClient();
	const q = useQuery({
		queryKey: ["items", src],
		queryFn: () => api.items(src),
		refetchInterval: 30_000,
	});
	const items = q.data?.items ?? [];
	const [sel, setSel] = useState(0);
	const [last, setLast] = useState<{ item: RankedItem; text: string } | null>(null);
	const cur = items[Math.min(sel, items.length - 1)];
	const name = NAMES[src] ?? src;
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
	const undo = () =>
		last &&
		api.undoItem({ key: last.item.key, rev: last.item.rev }).then(() => {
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
				z: () => void undo(),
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
	return (
		<div className="flex min-w-0 flex-1 flex-col">
			<div className="flex items-center gap-2 border-b border-line px-5 py-3">
				<h1 className="flex-1 font-semibold">{name}</h1>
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
				<span className="text-xs text-faint">
					D resolvida · S pula · I ignora sempre · J/K próxima · Z desfaz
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
