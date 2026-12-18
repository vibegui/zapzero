// Trilho: the Caixa's meter and zero state, and the detail column with no chat picked ("Antes da próxima
// mensagem"). Every block reads data the panel already polls: inbox, decisions, digest. Nothing here acts on
// WhatsApp by itself: a click opens a chat (the owner's click) or undoes zapzero's own note.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { clsx } from "clsx";
import { AlarmClock, Check, ChevronRight, Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import { ago, api, type CategoryId, type Inbox } from "./api.ts";
import { useOpenChat } from "./app.tsx";
import { locale, t, tf } from "./i18n.ts";
import { MissedBlock } from "./missed.tsx";
import { snoozeWhen } from "./snooze.tsx";
import { WaitingGrid } from "./stats.tsx";

/** The Caixa: what needs an answer or a clean-up, in the order to go through it. Esperando eles is apart. */
export const CAIXA: { id: CategoryId; short: string }[] = [
	{ id: "urgente", short: "Urgente" },
	{ id: "semana", short: "Semana" },
	{ id: "antigas", short: "Antigas" },
	{ id: "grupos", short: "Grupos" },
	{ id: "limpeza", short: "Limpeza" },
];
export const isCaixa = (id: string) => CAIXA.some((c) => c.id === id);
export const countOf = (inbox: Inbox | undefined, id: CategoryId) =>
	inbox?.categories.find((c) => c.id === id)?.items.length ?? 0;
export const caixaTotal = (inbox?: Inbox) => CAIXA.reduce((s, c) => s + countOf(inbox, c.id), 0);
/** where "Caixa" lands: the first list with something in it, Urgente when all are empty */
export const caixaFirst = (inbox?: Inbox): CategoryId =>
	CAIXA.find((c) => countOf(inbox, c.id) > 0)?.id ?? "urgente";

/** The five lists as one meter: a segment turns forest when its list is empty. Each segment filters. */
export function Meter({ inbox, cur }: { inbox?: Inbox; cur: CategoryId }) {
	const zero = caixaTotal(inbox) === 0;
	return (
		<nav aria-label={t("Listas da Caixa")} className="mt-3 grid grid-cols-5 gap-1">
			{CAIXA.map((c) => {
				const n = countOf(inbox, c.id);
				return (
					<Link
						key={c.id}
						to="/c/$cat"
						params={{ cat: c.id }}
						aria-label={tf("{l}: {n}", { l: t(c.short), n })}
						className="group min-w-0 rounded-md pt-1 pb-0.5 outline-offset-2"
					>
						<span
							className={clsx(
								"block h-1.5 rounded-full transition-colors",
								n === 0
									? "bg-accent"
									: c.id === "urgente"
										? "bg-caju"
										: "bg-faint/35 group-hover:bg-faint/60",
								cur === c.id && n > 0 && "ring-2 ring-ink/70 ring-offset-1 ring-offset-panel",
							)}
						/>
						<span className="mt-1.5 flex items-baseline gap-1 text-[12px]">
							<span
								className={clsx(
									"truncate",
									cur === c.id && !zero
										? "font-semibold text-ink"
										: "text-muted group-hover:text-ink",
								)}
							>
								{t(c.short)}
							</span>
							<span
								className={clsx(
									"tabular-nums",
									n ? "font-medium text-ink" : "text-faint",
									c.id === "urgente" && n > 0 && "text-hot",
								)}
							>
								{n}
							</span>
						</span>
					</Link>
				);
			})}
		</nav>
	);
}

const sameDay = (a: number, b = Date.now()) =>
	new Date(a).toDateString() === new Date(b).toDateString();
const hhmm = (ms: number) =>
	new Date(ms).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });

/** decisions made today, newest first (/api/decisions keeps the last 100) */
export function useClosedToday() {
	const q = useQuery({ queryKey: ["decisions"], queryFn: api.decisions, refetchInterval: 60_000 });
	return (q.data ?? []).filter((d) => sameDay(d.at)).sort((a, b) => b.at - a.at);
}

const DONE_LABEL: Record<string, string> = {
	reply: "respondida",
	done: "resolvida",
	skip: "pulada até mensagem nova",
	archive: "arquivada no WhatsApp",
	ignore: "ignorada sempre",
};

/** Inbox zero: the word, what was closed today and when the next snoozed chat comes back. */
export function ZeroState({ inbox }: { inbox?: Inbox }) {
	const qc = useQueryClient();
	const closed = useClosedToday();
	const next = inbox?.snoozed[0];
	const undo = useMutation({
		mutationFn: api.undo,
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: ["decisions"] });
			qc.invalidateQueries({ queryKey: ["inbox"] });
		},
	});
	return (
		<div className="min-h-0 flex-1 overflow-y-auto pb-6">
			<section
				aria-label={t("Caixa zerada")}
				className="mx-5 mt-4 rounded-2xl bg-accent-soft px-5 py-5 text-accent"
			>
				<div className="display text-[44px] leading-none">{t("Zerada.")}</div>
				<p className="mt-2.5 text-[13.5px] leading-relaxed text-ink/75">
					{closed.length === 0
						? t("Nada para responder agora.")
						: closed.length === 1
							? t("1 conversa fechada hoje.")
							: tf("{n} conversas fechadas hoje.", { n: closed.length })}
					{next &&
						` ${sameDay(next.until) ? tf("A próxima volta às {h}.", { h: hhmm(next.until) }) : tf("A próxima volta {d}.", { d: snoozeWhen(next.until) })}`}
				</p>
			</section>
			{closed.length > 0 && (
				<section aria-labelledby="closed-today" className="mt-6">
					<div className="flex items-baseline justify-between px-5">
						<h2 id="closed-today" className="text-[13px] font-semibold">
							{t("Fechadas hoje")}
						</h2>
						<Link to="/feitas" className="text-[12px] text-muted hover:text-ink">
							{t("todas as feitas")}
						</Link>
					</div>
					<ul className="mt-1.5 px-3">
						{closed.slice(0, 12).map((d) => (
							<li
								key={`${d.pk}:${d.last_pk}`}
								className="group flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-sunken"
							>
								<Check
									className={clsx(
										"size-4 shrink-0",
										d.kind === "skip" ? "text-faint" : "text-accent",
									)}
								/>
								<div className="min-w-0 flex-1">
									<div className="truncate text-[13.5px]">{d.name}</div>
									<div className="truncate text-[12.5px] text-muted">
										{t(DONE_LABEL[d.kind] ?? d.kind)}
										{d.text ? ` · ${d.text}` : ""}
									</div>
								</div>
								<span className="text-[12px] tabular-nums text-muted group-hover:hidden group-focus-within:hidden">
									{hhmm(d.at)}
								</span>
								<button
									type="button"
									onClick={() => undo.mutate({ pk: d.pk, lastPk: d.last_pk })}
									aria-label={tf("Desfazer {name}", { name: d.name })}
									className="hidden items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] text-muted group-hover:inline-flex group-focus-within:inline-flex hover:text-ink"
								>
									<Undo2 className="size-3.5" /> {t("desfazer")}
								</button>
							</li>
						))}
					</ul>
				</section>
			)}
		</div>
	);
}

function Card({
	title,
	aside,
	children,
	className,
}: {
	title: string;
	aside?: ReactNode;
	children: ReactNode;
	className?: string;
}) {
	return (
		<section
			aria-label={title}
			className={clsx("min-w-0 rounded-2xl border border-line bg-panel p-5", className)}
		>
			<div className="flex items-baseline justify-between gap-3">
				<h3 className="text-[14px] font-semibold">{title}</h3>
				{aside}
			</div>
			{children}
		</section>
	);
}

/** The detail column with no chat picked: what comes next, so the owner sees it before the next message. */
export function Overview({ inbox }: { inbox: Inbox }) {
	const openChat = useOpenChat();
	const snoozed = inbox.snoozed;
	const owed = [...(inbox.categories.find((c) => c.id === "acompanhar")?.items ?? [])].sort(
		(a, b) => (a.lastAt ?? 0) - (b.lastAt ?? 0),
	);
	const digest = useQuery({ queryKey: ["digest"], queryFn: api.digest, staleTime: 5 * 60_000 }).data
		?.digest;
	const groups = [...(digest?.groups ?? [])]
		.sort((a, b) => b.relevancia - a.relevancia)
		.slice(0, 2);
	const first = snoozed[0];
	const days = (ms: number | null) => (ms ? Math.floor((Date.now() - ms) / 86_400_000) : 0);
	return (
		<section aria-labelledby="overview-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
			<div className="min-h-0 flex-1 overflow-y-auto px-8 pt-6 pb-8">
				<div className="mx-auto max-w-3xl">
					<h2 id="overview-title" className="text-[13px] font-semibold text-muted">
						{t("Antes da próxima mensagem")}
					</h2>
					<MissedBlock className="pt-3" compact />
					<div className="mt-4 grid gap-4 lg:grid-cols-2">
						<Card
							title={first && sameDay(first.until) ? t("Volta hoje") : t("Próxima volta")}
							aside={
								<Link to="/adiados" className="text-[12px] text-muted hover:text-ink">
									{snoozed.length === 1 ? t("1 adiado") : tf("{n} adiados", { n: snoozed.length })}
								</Link>
							}
						>
							{first ? (
								<>
									<div className="mt-3 flex items-baseline gap-3">
										<span className="display text-[30px] tabular-nums text-accent">
											{sameDay(first.until) ? hhmm(first.until) : snoozeWhen(first.until)}
										</span>
										<span className="min-w-0 truncate text-[13.5px]">{first.title}</span>
									</div>
									<p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-muted">
										{first.preview}
									</p>
									{snoozed.length > 1 && (
										<p className="mt-3 text-[12.5px] text-muted">
											{t("Depois:")}{" "}
											{snoozed
												.slice(1, 3)
												.map((s) => `${s.title} ${snoozeWhen(s.until)}`)
												.join(", ")}
											{snoozed.length > 3 ? "…" : "."}
										</p>
									)}
								</>
							) : (
								<p className="mt-3 flex items-center gap-1.5 text-[13px] text-muted">
									<AlarmClock className="size-3.5 shrink-0" />
									{t("Nada adiado. Z adia a conversa aberta.")}
								</p>
							)}
						</Card>
						<Card
							title={t("Te devem resposta")}
							aside={
								<Link
									to="/c/$cat"
									params={{ cat: "acompanhar" }}
									className="text-[12px] tabular-nums text-muted hover:text-ink"
								>
									{owed.length}
								</Link>
							}
						>
							{owed.length ? (
								<ul className="mt-2.5 space-y-0.5 text-[13.5px]">
									{owed.slice(0, 4).map((i) => (
										<li key={i.pk}>
											<button
												type="button"
												onClick={() => openChat(i.pk)}
												className="-mx-2 flex w-[calc(100%+1rem)] items-baseline justify-between gap-3 rounded-md px-2 py-1 text-left hover:bg-sunken"
											>
												<span className="truncate">{i.name}</span>
												<span
													className={clsx(
														"shrink-0 tabular-nums",
														days(i.lastAt) >= 5 ? "font-medium text-hot" : "text-muted",
													)}
												>
													{ago(i.lastAt)}
												</span>
											</button>
										</li>
									))}
								</ul>
							) : (
								<p className="mt-3 text-[13px] text-muted">{t("Ninguém te deve resposta.")}</p>
							)}
						</Card>
					</div>
					<WaitingGrid source="wa" className="mt-4" />
					{groups.length > 0 && (
						<Link
							to="/grupos"
							className="mt-4 flex items-start gap-4 rounded-2xl border border-line p-5 hover:bg-panel"
						>
							<div className="min-w-0 flex-1">
								<h3 className="text-[14px] font-semibold">{t("Nos grupos, enquanto isso")}</h3>
								<div className="mt-1.5 space-y-1 text-[13.5px] leading-relaxed text-muted">
									{groups.map((g) => (
										<p key={g.pk} className="line-clamp-2">
											<span className="font-medium text-ink">{g.name}</span> {g.voce || g.resumo}
										</p>
									))}
								</div>
							</div>
							<span className="flex shrink-0 items-center gap-0.5 text-[12px] text-muted">
								{tf("{n} resumos", { n: digest?.groups.length ?? 0 })}
								<ChevronRight className="size-3.5" />
							</span>
						</Link>
					)}
				</div>
			</div>
			<KeyHints />
		</section>
	);
}

/** The list's keys, always in sight under the overview (the chat pane lists its own) */
export function KeyHints() {
	const k = (keys: string[], label: string) => (
		<span className="whitespace-nowrap">
			{keys.map((x) => (
				<kbd key={x} className="mr-1">
					{x}
				</kbd>
			))}
			{t(label)}
		</span>
	);
	return (
		<footer className="flex h-10 shrink-0 items-center gap-5 overflow-hidden border-t border-line px-8 text-[11.5px] text-muted max-md:hidden">
			<h2 className="sr-only">{t("Atalhos de teclado")}</h2>
			{k(["J", "K"], "navegar")}
			{k(["A"], "arquivar")}
			{k(["Z"], "adiar")}
			{k(["O"], "abrir no WhatsApp")}
			{k(["D"], "resolvida")}
			{k(["/"], "busca")}
			{k(["U"], "desfaz")}
		</footer>
	);
}
