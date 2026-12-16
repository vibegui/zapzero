// Parachute's HUD: a small always-on-top window while Skydive is in use. The session time is the hero,
// then how much of the week is left. Forest and lime; caju only when something is off.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MODE_LABEL, type Mode } from "../server/parachute.ts";
import { api, type Parachute } from "./api.ts";

export const clock = (ms: number) => {
	const s = Math.floor(ms / 1000);
	const h = Math.floor(s / 3600);
	const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
	const ss = String(s % 60).padStart(2, "0");
	return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

const day = (ms: number) =>
	new Date(ms).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });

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
	const left = p?.quota ? Math.max(0, 100 - p.quota.usedPercent) : null;
	const spent =
		p?.session && p.quota && p.session.pctStart != null
			? p.quota.usedPercent - p.session.pctStart
			: null;
	return (
		<div className={p?.focus?.off ? "hud hud-off h-full" : "hud h-full"} data-tauri-drag-region>
			{!p ? (
				<p className="hud-sub">{q.error ? "zapzero fora do ar" : "…"}</p>
			) : p.session ? (
				<>
					<div className="hud-time" data-tauri-drag-region>
						{clock(p.session.activeMs)}
					</div>
					{p.focus?.off || p.focus?.mode || p.focus?.suggested ? (
						<FocusLine p={p} />
					) : (
						<p className="hud-sub" data-tauri-drag-region>
							{p.session.idle ? "pausado · Mac parado" : "sessão do Skydive"}
						</p>
					)}
				</>
			) : (
				<>
					<div className="hud-time hud-dim" data-tauri-drag-region>
						{p.last ? clock(p.last.active_ms) : "--:--"}
					</div>
					<p className="hud-sub" data-tauri-drag-region>
						Skydive fechado{p.last ? " · última sessão" : ""}
					</p>
				</>
			)}
			{p && (
				<p className={left != null && left < 10 ? "hud-quota hud-alert" : "hud-quota"}>
					{left == null
						? "cota da semana: sem dado"
						: `restam ${left}% da semana${p.quota?.resetsAt ? ` · volta ${day(p.quota.resetsAt)}` : ""}`}
					{spent != null && spent > 0 ? ` · sessão gastou ${spent}%` : ""}
				</p>
			)}
		</div>
	);
}

/** In the panel (#/sessao): the same HUD, plus the last sessions. */
export function ParachuteScreen() {
	const q = useQuery({ queryKey: ["parachute"], queryFn: api.parachute, refetchInterval: 1000 });
	return (
		<div className="flex-1 overflow-y-auto p-6">
			<h1 className="text-lg font-semibold">Parachute</h1>
			<p className="mt-1 text-sm text-muted">
				O tempo da sessão do Skydive (só conta com o Mac em uso) e quanto da cota da semana resta.
			</p>
			<div className="mt-4 h-[150px] w-[260px] overflow-hidden rounded-[10px]">
				<ParachuteHud />
			</div>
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
							<td className="tabular-nums">
								{s.pct_start != null && s.pct_end != null
									? `${s.pct_end - s.pct_start}% da semana`
									: "cota: sem dado"}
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
