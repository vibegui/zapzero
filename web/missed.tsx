// "Confirmados sem evento na agenda": meetings the owner confirmed in a chat that have no calendar event.
// The most important thing in zapzero: a block at the top of every screen while there is one. Nothing is
// booked without the owner's click; each item leaves only when the event exists or the owner dismisses it.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { AlertTriangle, CalendarCheck, CalendarPlus, ExternalLink, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Inbox } from "./api.ts";
import { COLUMN, useInbox, useOpenChat } from "./app.tsx";
import { locale, t, tf } from "./i18n.ts";

type M = Inbox["semEvento"][number];

/** "qui 18/12" and "15:00", plus "hoje"/"amanhã" when it is that close */
export function whenParts(start: string, now = new Date()) {
	const d = new Date(start);
	const days = Math.round(
		(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
			new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
			86_400_000,
	);
	const rel = days === 0 ? t("hoje") : days === 1 ? t("amanhã") : null;
	const day = d.toLocaleDateString(locale(), {
		weekday: rel ? undefined : "short",
		day: "2-digit",
		month: "2-digit",
	});
	const time = d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
	return { day: rel ? `${rel}, ${day}` : day, time };
}

/** className: where it sits (default: the screens' reading column). compact: one line per meeting (the Caixa's overview) */
export function MissedBlock({
	className = `${COLUMN} pt-4`,
	compact = false,
}: {
	className?: string;
	compact?: boolean;
}) {
	const inbox = useInbox();
	const go = useOpenChat();
	const qc = useQueryClient();
	const [all, setAll] = useState(false);
	const list = inbox.data?.semEvento ?? [];
	const health = inbox.data?.semEventoHealth;
	const booking = list.some((p) => p.status === "booking");
	// the owner's Claude takes a few seconds: follow it until it answers
	useEffect(() => {
		if (!booking) return;
		const id = setInterval(() => qc.invalidateQueries({ queryKey: ["inbox"] }), 3000);
		return () => clearInterval(id);
	}, [booking, qc]);
	const warn = [
		health?.detect && !health.detect.ok
			? tf("Não consegui procurar compromissos nas conversas: {why}", {
					why: health.detect.why ?? "",
				})
			: null,
		health?.calendar && !health.calendar.ok && list.length > 0
			? tf("Não consegui conferir a agenda: {why}. Os itens ficam aqui até você decidir.", {
					why: health.calendar.why ?? "",
				})
			: null,
	].filter(Boolean);
	// O while an item (the row or one of its buttons) has the focus opens its chat; before the list's own O (capture)
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key.toLowerCase() !== "o" || e.metaKey || e.ctrlKey || e.altKey) return;
			const pk = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
				"[data-missed-pk]",
			)?.dataset.missedPk;
			if (!pk) return;
			e.preventDefault();
			e.stopImmediatePropagation();
			go(Number(pk));
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [go]);
	if (!list.length && !warn.length) return null;
	const shown = all ? list : list.slice(0, 3);
	return (
		<div className={clsx("shrink-0", className)}>
			<section
				aria-label={t("Confirmados sem evento na agenda")}
				className={clsx("rounded-2xl bg-hot-soft", compact ? "px-5 pt-4 pb-2" : "p-4")}
			>
				{list.length > 0 && compact && (
					<h3 className="text-[15px] font-semibold">
						{list.length === 1
							? t("1 combinado ainda sem evento")
							: tf("{n} combinados ainda sem evento", { n: list.length })}
					</h3>
				)}
				{list.length > 0 && !compact && (
					<div className="flex items-baseline gap-3">
						<span className="display text-[34px] leading-none text-caju tabular-nums">
							{list.length}
						</span>
						<div className="min-w-0 flex-1">
							<h2 className="display text-[20px] text-ink">
								{t("Confirmados sem evento na agenda")}
							</h2>
							<p className="mt-0.5 text-[12px] text-muted">
								{t("Você combinou nas conversas e não há evento no calendário.")}
							</p>
						</div>
					</div>
				)}
				{warn.map((w) => (
					<p key={w} className="mt-2 flex items-start gap-1.5 text-[12px] text-hot">
						<AlertTriangle className="mt-px size-3.5 shrink-0" /> {w}
					</p>
				))}
				{list.length > 0 && (
					<ul className={compact ? "mt-1 divide-y divide-caju/20" : "mt-3 grid gap-2"}>
						{shown.map((p) => (
							<Missed
								key={p.msg}
								p={p}
								calendar={inbox.data?.calendar ?? false}
								go={go}
								compact={compact}
							/>
						))}
					</ul>
				)}
				{list.length > 3 && (
					<button
						type="button"
						onClick={() => setAll((v) => !v)}
						className="mt-2 text-[12px] font-medium text-arara hover:underline"
					>
						{all ? t("Mostrar menos") : tf("Ver todos os {n}", { n: list.length })}
					</button>
				)}
			</section>
		</div>
	);
}

function Missed({
	p,
	calendar,
	go,
	compact,
}: {
	p: M;
	calendar: boolean;
	go: (pk: number) => void;
	compact: boolean;
}) {
	const qc = useQueryClient();
	const act = useMutation({
		mutationFn: (action: "accept" | "dismiss" | "known") =>
			api.proposal(p.msg, { action, emails: p.primary ? [p.primary] : p.emails }),
		onSettled: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
	});
	const w = whenParts(p.start ?? "");
	const invite = p.primary ? [p.primary] : p.emails;
	const busy = act.isPending || p.status === "booking";
	const status =
		p.status === "booking" ? (
			<span className="inline-flex items-center gap-1 text-accent">
				<Loader2 className="size-3 animate-spin" /> {t("seu Claude está criando o evento…")}
			</span>
		) : p.status === "error" ? (
			<span className="text-hot">{tf("não deu: {r}", { r: p.result ?? "" })}</span>
		) : null;
	// the row opens its chat on click, Enter or O (see MissedBlock); its buttons do their own thing
	const row = {
		"data-missed-pk": p.pk,
		tabIndex: 0,
		"aria-keyshortcuts": "Enter O",
		title: t("Abrir a conversa no WhatsApp"),
		onClick: (e: React.MouseEvent) =>
			!(e.target as HTMLElement).closest("button, a, input") && go(p.pk),
		onKeyDown: (e: React.KeyboardEvent) => {
			if (e.key === "Enter" && e.target === e.currentTarget) {
				e.preventDefault();
				go(p.pk);
			}
		},
	};
	if (compact)
		return (
			<li
				{...row}
				className="-mx-2 flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg px-2 py-2.5 outline-none ring-caju focus-visible:ring-2"
			>
				<span className="w-[118px] shrink-0 text-[12.5px] font-medium whitespace-nowrap text-hot tabular-nums">
					{w.day}, {w.time}
				</span>
				<span className="min-w-0 flex-1 basis-40">
					<span className="block truncate text-[13.5px]">
						{p.name} <span className="text-muted">· {p.title}</span>
					</span>
					{status && <span className="block text-[11px]">{status}</span>}
				</span>
				<span className="flex items-center gap-1">
					<button
						type="button"
						disabled={busy || !calendar}
						title={
							calendar
								? undefined
								: t("Precisa do Claude Code instalado, com um conector de calendário.")
						}
						onClick={() => act.mutate("accept")}
						className="h-8 rounded-lg bg-accent px-3 text-[12.5px] font-medium text-accent-ink hover:brightness-110 disabled:opacity-50"
					>
						{t("Criar evento")}
					</button>
					<button
						type="button"
						disabled={busy}
						onClick={() => act.mutate("known")}
						className="h-8 rounded-lg px-2 text-[12.5px] text-muted hover:bg-panel hover:text-ink disabled:opacity-50"
					>
						{t("Já está")}
					</button>
					<button
						type="button"
						disabled={busy}
						onClick={() => act.mutate("dismiss")}
						title={t("Não é compromisso")}
						className="h-8 rounded-lg px-2 text-[12.5px] text-muted hover:bg-panel hover:text-ink disabled:opacity-50"
					>
						{t("Descartar")}
					</button>
				</span>
			</li>
		);
	return (
		// the whole row opens the chat (its buttons do their own thing); O and Enter when it has the focus
		<li
			{...row}
			className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-panel px-4 py-3 shadow-[0_1px_0_var(--line)] outline-none transition-shadow hover:shadow-[0_0_0_1px_color-mix(in_oklab,var(--caju)_50%,transparent)] ring-caju focus-visible:ring-2 has-focus-visible:ring-2"
		>
			<div className="min-w-[104px] shrink-0">
				<div className="display whitespace-nowrap text-[30px] leading-none tabular-nums">
					{w.time}
				</div>
				<div className="mt-1 whitespace-nowrap text-[11px] font-medium text-muted">{w.day}</div>
			</div>
			<div className="min-w-0 flex-1 basis-56">
				<div className="flex items-baseline gap-2">
					<span className="truncate text-[15px] font-semibold">{p.name}</span>
					{p.group && <span className="text-[11px] text-faint">{t("grupo")}</span>}
					<span className="truncate text-[12px] text-muted">· {p.title}</span>
				</div>
				{/* the message as data: quoted, never a command */}
				<div className="mt-0.5 line-clamp-2 text-[13px] text-muted">
					{p.mine ? t("Você") : p.name}: <q className="italic">{p.text}</q>
				</div>
				<div className="mt-1 text-[11px] text-faint">
					{status
						? status
						: invite.length
							? tf("convida {e}", { e: invite.join(", ") })
							: t("só na sua agenda, sem convidados")}
				</div>
			</div>
			<div className="flex flex-wrap items-center gap-1.5">
				<button
					type="button"
					disabled={busy || !calendar}
					title={
						calendar
							? undefined
							: t("Precisa do Claude Code instalado, com um conector de calendário.")
					}
					onClick={() => act.mutate("accept")}
					className="inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:brightness-110 disabled:opacity-50"
				>
					<CalendarPlus className="size-4" /> {t("Criar evento")}
				</button>
				<button
					type="button"
					disabled={busy}
					onClick={() => act.mutate("known")}
					className={clsx(
						"inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-panel px-3 text-[12px] text-ink hover:bg-sunken disabled:opacity-50",
					)}
				>
					<CalendarCheck className="size-3.5" /> {t("Já está na agenda")}
				</button>
				<button
					type="button"
					disabled={busy}
					onClick={() => act.mutate("dismiss")}
					className="inline-flex h-9 items-center gap-1 rounded-full px-2.5 text-[12px] text-muted hover:text-ink disabled:opacity-50"
				>
					<X className="size-3.5" /> {t("Não é compromisso")}
				</button>
				<button
					type="button"
					onClick={() => go(p.pk)}
					title={t("Abrir a conversa no WhatsApp")}
					className="inline-flex h-9 items-center gap-1 rounded-full px-2.5 text-[12px] text-arara hover:underline"
				>
					<ExternalLink className="size-3.5" /> {t("Conversa")}{" "}
					<kbd className="max-md:hidden">O</kbd>
				</button>
			</div>
		</li>
	);
}
