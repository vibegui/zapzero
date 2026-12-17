// Parachute's HUD: a small always-on-top window while Skydive is in use. The session time is the hero,
// then how much of the week is left. Forest and lime; caju only when something is off.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { MODE_LABEL, type Mode, sessionPace } from "../server/parachute.ts";
import { api, type Parachute } from "./api.ts";
import { COLUMN } from "./app.tsx";
import { lang, locale, setLang, t, tf } from "./i18n.ts";
import mark from "./parachute.png";

export const clock = (ms: number) => {
	const s = Math.floor(ms / 1000);
	const h = Math.floor(s / 3600);
	const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
	const ss = String(s % 60).padStart(2, "0");
	return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

/** "sex" / "Fri", no dot: the HUD's lines are one line each */
const wd = (d: Date) => d.toLocaleDateString(locale(), { weekday: "short" }).replace(".", "");
/** "sex 18/12" / "Fri 12/18" */
const day = (ms: number) =>
	`${wd(new Date(ms))} ${new Date(ms).toLocaleDateString(locale(), { day: "2-digit", month: "2-digit" })}`;

/** "18h40" / "6:40 PM", with the weekday when it isn't today */
const hour = (ms: number) => {
	const d = new Date(ms);
	const h =
		lang() === "en"
			? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
			: `${d.getHours()}h${String(d.getMinutes()).padStart(2, "0")}`;
	return d.toDateString() === new Date().toDateString() ? h : `${wd(d)} ${h}`;
};

const pp = (n: number) => n.toLocaleString(locale(), { maximumFractionDigits: 1 });

const label = (m: string | null | undefined) => (m ? (MODE_LABEL[m as Mode] ?? m) : "");

/** One line under the clock: the mode to accept, the accepted one, or where the owner drifted to. */
function FocusLine({ p }: { p: Parachute }) {
	const qc = useQueryClient();
	const set = (mode: string | null) =>
		api.focus(mode).then((r) => qc.setQueryData(["parachute"], r));
	const f = p.focus;
	if (!f || f.noKey) return null;
	if (f.off)
		return (
			<p className="hud-sub">
				fora do foco ({label(f.mode)}): {f.front?.app} · {label(f.front?.mode)}
			</p>
		);
	if (f.mode)
		return (
			<p className="hud-sub">
				foco: {label(f.mode)}{" "}
				<button type="button" className="hud-link" onClick={() => set(null)}>
					trocar
				</button>
			</p>
		);
	if (f.suggested)
		return (
			<p className="hud-sub">
				<button type="button" className="hud-btn" onClick={() => set(f.suggested)}>
					foco: {label(f.suggested)}?
				</button>
			</p>
		);
	return null;
}

export function ParachuteHud() {
	const q = useQuery({ queryKey: ["parachute"], queryFn: api.parachute, refetchInterval: 1000 });
	const p = q.data;
	if (p?.lang) setLang(p.lang);
	const left = p?.quota ? Math.max(0, 100 - p.quota.usedPercent) : null;
	const over = !!p?.session && p.goal != null && (p.now?.spent ?? 0) >= p.goal;
	const off = !!p?.focus?.off || over;
	const inboxZero = p?.focus?.mode === "inbox_zero";
	const next = useQuery({
		queryKey: ["queue", 1],
		queryFn: () => api.queue(1),
		refetchInterval: 5000,
		enabled: inboxZero,
	});
	const pace = p?.session
		? sessionPace(
				p.session.pctStart,
				p.quota?.usedPercent ?? null,
				p.session.activeMs,
				Date.now(),
				p.quota?.resetsAt ?? null,
			)
		: null;
	// the session's own projection, when there is one, replaces the week's (same words, two answers)
	const weekRunsOut = pace?.endsAt || pace?.lastsToReset ? null : p?.runsOutAt;
	return (
		<div className={off ? "hud hud-off h-full" : "hud h-full"} data-tauri-drag-region>
			<img src={mark} alt="Parachute" className="hud-mark" />
			{!!p?.semEvento && (
				<span
					className="hud-badge"
					title={tf("{n} confirmado(s) sem evento na agenda: veja no zapzero", { n: p.semEvento })}
				>
					{tf("{n} sem evento", { n: p.semEvento })}
				</span>
			)}
			{!p ? (
				<p className="hud-sub">{q.error ? t("zapzero fora do ar") : "…"}</p>
			) : p.session ? (
				<>
					<div className="hud-time" data-tauri-drag-region>
						{clock(p.session.activeMs)}
					</div>
					{over ? (
						<p className="hud-sub">
							{tf("meta da sessão: {goal}% · já gastou {spent}%: hora de parar", {
								goal: p.goal ?? 0,
								spent: p.now?.spent ?? 0,
							})}
						</p>
					) : inboxZero && !p.focus?.off ? (
						<p className="hud-sub truncate">
							{t("próximo:")} {next.data?.[0] ? next.data[0].title : t("nada na fila")}
						</p>
					) : p.focus?.off || p.focus?.mode || p.focus?.suggested ? (
						<FocusLine p={p} />
					) : (
						<p className="hud-sub" data-tauri-drag-region>
							{p.session.idle ? t("pausado · Mac parado") : t("sessão do Skydive")}
						</p>
					)}
				</>
			) : (
				<>
					<div className="hud-time hud-dim" data-tauri-drag-region>
						{p.last ? clock(p.last.active_ms) : "--:--"}
					</div>
					<p className="hud-sub" data-tauri-drag-region>
						{t("Skydive fechado")}
						{p.last ? ` · ${t("última sessão")}` : ""}
					</p>
				</>
			)}
			{p && (
				<p className={left != null && left < 10 ? "hud-quota hud-alert" : "hud-quota"}>
					{left == null
						? t("cota da semana: sem dado")
						: weekRunsOut
							? tf("restam {left}% · nesse ritmo acaba {day}", {
									left: pp(left),
									day: day(weekRunsOut),
								})
							: p.quota?.resetsAt
								? tf("restam {left}% · volta {day}", {
										left: pp(left),
										day: day(p.quota.resetsAt),
									})
								: tf("restam {left}% da semana", { left: pp(left) })}
				</p>
			)}
			{pace && (
				<p className="hud-quota">
					{tf("{min} min · {spent}% do limite", { min: pace.min, spent: pp(pace.spent) })}
				</p>
			)}
			{pace?.endsAt ? (
				<p className="hud-quota">{tf("nesse ritmo acaba ~{at}", { at: hour(pace.endsAt) })}</p>
			) : pace?.lastsToReset ? (
				<p className="hud-quota">{t("nesse ritmo dura até a cota voltar")}</p>
			) : null}
		</div>
	);
}

/** In the panel (#/sessao): the same HUD, plus the last sessions. */
export function ParachuteScreen() {
	const q = useQuery({ queryKey: ["parachute"], queryFn: api.parachute, refetchInterval: 1000 });
	return (
		<div className={`${COLUMN} overflow-y-auto py-6`}>
			<h1 className="flex items-center gap-2 text-[34px]">
				<img src={mark} alt="" className="size-9" />
				Parachute
			</h1>
			<p className="mt-1 text-sm text-muted">
				O tempo da sessão do Skydive (só conta com o Mac em uso) e quanto da cota da semana resta.
			</p>
			<div className="mt-4 h-[150px] w-[260px] overflow-hidden rounded-[10px]">
				<ParachuteHud />
			</div>
			<Goal value={q.data?.goal ?? null} />
			<h2 className="mt-8 text-sm font-semibold">Últimas sessões</h2>
			<table className="mt-2 text-sm">
				<tbody>
					{(q.data?.recent ?? []).map((s) => (
						<tr key={s.id} className="text-muted">
							<td className="py-1 pr-6">
								{new Date(s.start).toLocaleString("pt-BR", {
									day: "2-digit",
									month: "2-digit",
									hour: "2-digit",
									minute: "2-digit",
								})}
							</td>
							<td className="pr-6 tabular-nums text-ink">{clock(s.active_ms)}</td>
							<td className="pr-6 tabular-nums">
								{s.spent != null ? `${s.spent}% da semana` : "cota: sem dado"}
							</td>
							<td className="tabular-nums">
								{s.decided} decididas{s.perMin != null ? ` · ${s.perMin}/min` : ""}
							</td>
						</tr>
					))}
				</tbody>
			</table>
			{q.data && !q.data.recent.length && (
				<p className="mt-2 text-sm text-faint">Nenhuma sessão ainda: abra o Skydive.</p>
			)}
		</div>
	);
}

/** The owner's cap per session, in % of the week: past it the HUD turns caju. */
function Goal({ value }: { value: number | null }) {
	const qc = useQueryClient();
	const [v, setV] = useState(value == null ? "" : String(value));
	useEffect(() => setV(value == null ? "" : String(value)), [value]);
	const save = () => {
		const n = Number(v);
		api
			.goal(v.trim() && n > 0 ? Math.min(100, n) : null)
			.then((r) => qc.setQueryData(["parachute"], r));
	};
	return (
		<label className="mt-6 flex items-center gap-2 text-sm text-muted">
			Parar a sessão em
			<input
				value={v}
				onChange={(e) => setV(e.target.value.replace(/[^\d]/g, ""))}
				onBlur={save}
				onKeyDown={(e) => e.key === "Enter" && save()}
				inputMode="numeric"
				placeholder="—"
				className="w-14 rounded-lg border border-line bg-panel px-2 py-1 text-center text-ink outline-none focus:border-accent"
			/>
			% da semana
		</label>
	);
}
