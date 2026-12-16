// Snooze ("Adiar"): hides an item from zapzero's lists until a day and time, or until a new message
// arrives there. zapzero's own state only: nothing is archived or marked read in WhatsApp, Gmail or deco.chat.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { AlarmClock, Mail, MessageCircle, MessagesSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { SNOOZE_PRESETS, type SnoozePreset, snoozePreset } from "../server/inbox.ts";
import { api } from "./api.ts";
import { COLUMN, useInbox } from "./app.tsx";
import { locale, t, tf } from "./i18n.ts";

const LABEL: Record<SnoozePreset, string> = {
	amanha: "Amanhã, 9h",
	"3dias": "Em 3 dias, 9h",
	segunda: "Próxima semana: segunda, 9h",
	"2semanas": "Em 2 semanas",
};

/** "qui., 17/12, 09:00" */
export const snoozeWhen = (ms: number) =>
	new Date(ms).toLocaleString(locale(), {
		weekday: "short",
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});

/** datetime-local's value: local "YYYY-MM-DDTHH:mm" */
const local = (ms: number) => {
	const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
	return d.toISOString().slice(0, 16);
};

/** The menu: 1–4 presets, 5 a date and time. Escape closes. */
export function SnoozeMenu({
	onPick,
	onClose,
	className,
}: {
	onPick: (until: number) => void;
	onClose: () => void;
	className?: string;
}) {
	const [custom, setCustom] = useState(false);
	const [value, setValue] = useState(() => local(snoozePreset("amanha")));
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopImmediatePropagation();
				onClose();
				return;
			}
			if ((e.target as HTMLElement).tagName === "INPUT" || e.metaKey || e.ctrlKey) return;
			// the list's own keys (J/K, D, A…) wait while the menu is open
			e.stopImmediatePropagation();
			const n = Number(e.key);
			if (n >= 1 && n <= 4) {
				e.preventDefault();
				onPick(snoozePreset(SNOOZE_PRESETS[n - 1]!));
			} else if (n === 5) {
				e.preventDefault();
				setCustom(true);
			} else if (e.key.toLowerCase() === "z") onClose();
		};
		// capture: runs before the list's listener
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [onPick, onClose]);
	const at = new Date(value).getTime();
	const ok = at > Date.now();
	return (
		<div
			role="menu"
			className={clsx(
				"z-50 w-72 rounded-xl border border-line bg-panel p-1.5 text-left text-sm shadow-lg",
				className,
			)}
		>
			<div className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-faint">
				{t("Adiar: volta para o topo da lista. Uma mensagem nova traz antes.")}
			</div>
			{SNOOZE_PRESETS.map((p, i) => (
				<button
					key={p}
					type="button"
					role="menuitem"
					onClick={() => onPick(snoozePreset(p))}
					className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-sunken"
				>
					<kbd>{i + 1}</kbd>
					<span className="flex-1 text-ink">{t(LABEL[p])}</span>
					<span className="text-[11px] tabular-nums text-faint">{snoozeWhen(snoozePreset(p))}</span>
				</button>
			))}
			{custom ? (
				<form
					className="flex items-center gap-2 px-2.5 py-2"
					onSubmit={(e) => {
						e.preventDefault();
						if (ok) onPick(at);
					}}
				>
					<input
						// the owner just asked for this field (5)
						ref={(el) => el?.focus()}
						type="datetime-local"
						aria-label={t("Data e hora")}
						value={value}
						min={local(Date.now())}
						onChange={(e) => setValue(e.target.value)}
						className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-2 py-1 text-[13px]"
					/>
					<button
						type="submit"
						disabled={!ok}
						className="rounded-lg bg-accent px-2.5 py-1 font-medium text-accent-ink disabled:opacity-40"
					>
						{t("Adiar")}
					</button>
				</form>
			) : (
				<button
					type="button"
					role="menuitem"
					onClick={() => setCustom(true)}
					className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-sunken"
				>
					<kbd>5</kbd>
					<span className="flex-1 text-ink">{t("Escolher data e hora")}</span>
				</button>
			)}
		</div>
	);
}

const SRC: Record<string, { name: string; Icon: typeof Mail }> = {
	wa: { name: "WhatsApp", Icon: MessageCircle },
	deco: { name: "deco.chat", Icon: MessagesSquare },
	gmail: { name: "Gmail", Icon: Mail },
};

/** "Adiados": what is snoozed, every source, soonest back first. */
export function SnoozedScreen() {
	const qc = useQueryClient();
	const list = useInbox().data?.snoozed ?? [];
	const back = useMutation({
		mutationFn: api.unsnooze,
		onSettled: () => {
			qc.invalidateQueries({ queryKey: ["inbox"] });
			qc.invalidateQueries({ queryKey: ["items"] });
			qc.invalidateQueries({ queryKey: ["sources"] });
		},
	});
	return (
		<div className="min-w-0 flex-1 overflow-y-auto">
			<div className={clsx(COLUMN, "py-6")}>
				<header className="flex items-baseline justify-between pb-1">
					<h1 className="text-[26px]">{t("Adiados")}</h1>
					<span className="display text-[26px] tabular-nums text-faint">{list.length}</span>
				</header>
				<p className="pb-4 text-sm text-muted">
					{t(
						"Fora das listas até a hora marcada, ou até chegar mensagem nova. Só no zapzero: nada foi arquivado nem marcado como lido.",
					)}
				</p>
				<ul className="divide-y divide-line rounded-xl border border-line bg-panel">
					{list.map((s) => {
						const src = SRC[s.src] ?? { name: s.src, Icon: AlarmClock };
						return (
							<li key={s.key} className="flex items-center gap-3 px-4 py-3">
								<src.Icon className="size-4 shrink-0 text-faint" aria-label={src.name} />
								<div className="min-w-0 flex-1">
									<div className="truncate text-sm font-medium">{s.title}</div>
									<div className="truncate text-[13px] text-muted">{s.preview}</div>
									<div className="mt-0.5 flex items-center gap-1 text-[12px] text-accent">
										<AlarmClock className="size-3" />
										{tf("volta {d}", { d: snoozeWhen(s.until) })}
									</div>
								</div>
								<button
									type="button"
									disabled={back.isPending && back.variables === s.key}
									onClick={() => back.mutate(s.key)}
									className="shrink-0 rounded-full border border-line px-3 py-1.5 text-[13px] font-semibold hover:bg-sunken disabled:opacity-50"
								>
									{t("Voltar agora")}
								</button>
							</li>
						);
					})}
					{list.length === 0 && (
						<li className="px-4 py-10 text-center text-sm text-faint">
							{t("Nada adiado. Adie qualquer item com Z.")}
						</li>
					)}
				</ul>
			</div>
		</div>
	);
}
