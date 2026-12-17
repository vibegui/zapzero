// Desempenho: how fast and how often the owner answers, week by week. Same numbers as `bun server/main.ts stats`.
// The screen, the strip above every other screen and the sidebar entry read one query and one set of numbers (perf.ts).
import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import { clsx } from "clsx";
import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Who } from "../server/stats.ts";
import { ago, api, type Stats } from "./api.ts";
import { COLUMN, useInbox, useOpenChat } from "./app.tsx";
import { lang, locale, t, tf } from "./i18n.ts";
import { type Insight, insights, type Perf, perf } from "./perf.ts";
import { cellDate, level, type Waiting, waitGrid, waitingPeople } from "./waiting.ts";

/** brand palette, validated for color blindness (styles.css --c1..--c3): contacts lime/forest, unknown caju, groups jacarandá */
const SERIES: { who: Who; label: string; color: string }[] = [
	{ who: "conhecido", label: "Contatos salvos", color: "var(--c1)" },
	{ who: "desconhecido", label: "Desconhecidos", color: "var(--c2)" },
	{ who: "grupo", label: "Grupos", color: "var(--c3)" },
];
const fmt = (n: number) => Math.round(n).toLocaleString(locale());
const dm = (w: string) =>
	lang() === "en" ? `${w.slice(5, 7)}/${w.slice(8, 10)}` : `${w.slice(8, 10)}/${w.slice(5, 7)}`;
const hours = (h: number | null) =>
	h == null
		? "—"
		: h === 0
			? "0"
			: h < 1
				? `${Math.max(1, Math.round(h * 60))} min`
				: h < 48
					? `${h.toLocaleString(locale(), { minimumFractionDigits: Number.isInteger(h) ? 0 : 1, maximumFractionDigits: 1 })} h`
					: `${Math.round(h / 24)} d`;
const pct = (num: number, den: number) => (den ? (100 * num) / den : null);
const pctS = (v: number | null) => (v == null ? "—" : `${Math.round(v)}%`);

/** /api/stats is cached on the server per snapshot (at most every 10 min); the panel asks as often */
export const useStats = () =>
	useQuery({
		queryKey: ["stats"],
		queryFn: api.stats,
		staleTime: 10 * 60_000,
		refetchInterval: 10 * 60_000,
	});

/** the sidebar's inline number: contacts answered within 24 h */
export function usePerfHeadline() {
	const s = useStats().data;
	return s ? pctS(perf(s).r24.v) : "";
}

// ---- the four KPIs, as the strip and the screen show them ----------------------------------------

type Kpi = {
	key: string;
	v: string;
	label: string;
	/** "+3 pts", null = no previous week to compare with */
	delta: { text: string; good: boolean | null } | null;
	/** caju: something is waiting on the owner */
	hot: boolean;
	note: string;
	spark?: (number | null)[];
};

function kpis(p: Perf): Kpi[] {
	const d = (
		now: number | null,
		prev: number | null,
		f: (x: number) => string,
		upIsGood: boolean,
	) => {
		if (now == null || prev == null) return null;
		const x = now - prev;
		if (f(Math.abs(x)) === f(0)) return { text: "=", good: null };
		return { text: `${x > 0 ? "+" : "−"}${f(Math.abs(x))}`, good: x > 0 === upIsGood };
	};
	return [
		{
			key: "r24",
			v: pctS(p.r24.v),
			label: t("contatos respondidos em 24 h"),
			delta: d(p.r24.v, p.r24.prev, (x) => `${Math.round(x)} pts`, true),
			hot: false,
			note: t("4 semanas fechadas"),
			spark: p.r24.spark,
		},
		{
			key: "med",
			v: hours(p.med.v),
			label: t("tempo típico de resposta"),
			delta: d(p.med.v, p.med.prev, hours, false),
			hot: false,
			note: tf("mediana, contatos · esta semana {h}", { h: hours(p.med.week) }),
			spark: p.med.spark,
		},
		{
			key: "leak",
			v: fmt(p.leak.v),
			label: t("ficaram sem resposta"),
			delta: d(p.leak.v, p.leak.prev, fmt, false),
			hot: p.leak.v > 0,
			note: t("contatos e desconhecidos, 4 semanas"),
			spark: p.leak.spark,
		},
		{
			key: "unread",
			v: fmt(p.unread.v),
			label: t("não lidas em conversas"),
			delta: null,
			hot: p.unread.v > 0,
			note: tf("{g} em grupos · {u} resolvidas no zapzero esta semana", {
				g: fmt(p.unread.groups),
				u: p.used,
			}),
		},
	];
}

function Delta({ d, dark }: { d: Kpi["delta"]; dark?: boolean }) {
	if (!d) return null;
	return (
		<span
			title={t("vs. a janela de 4 semanas que fechou uma semana antes")}
			className={clsx(
				"inline-flex items-center rounded-full px-1.5 py-px text-[11px] font-semibold whitespace-nowrap tabular-nums",
				d.good == null
					? dark
						? "bg-cream/10 text-cream/70"
						: "bg-sunken text-faint"
					: d.good
						? "bg-lime/90 text-forest"
						: "bg-caju text-white",
			)}
		>
			{d.text}
		</span>
	);
}

/**
 * Always on top of the main area except on Desempenho: the four numbers, the forest card of zapzero.dev.
 * One row; a narrow window gets 2×2 (container query, the sidebar takes part of the viewport).
 */
export function PerfStrip({ wide }: { wide: boolean }) {
	const s = useStats().data;
	if (!s) return null;
	const p = perf(s);
	if (!p.weeks.length) return null;
	return (
		<div className={clsx("@container shrink-0 pt-3", wide ? "px-5" : COLUMN)}>
			<Link
				to="/desempenho"
				aria-label={t("Desempenho: abrir")}
				className="perf-card group grid grid-cols-[1fr_1fr_auto] items-start gap-x-4 gap-y-2.5 rounded-2xl px-4 py-3 @xl:grid-cols-[repeat(4,minmax(0,1fr))_auto] @xl:gap-x-5 @xl:px-5"
			>
				{kpis(p).map((k, i) => (
					<div
						key={k.key}
						className={clsx(
							"min-w-0",
							// 2×2: the chevron spans both rows in the third column
							i === 1 && "col-start-2",
							i === 2 && "col-start-1 @xl:col-start-auto",
						)}
					>
						<div className="flex items-center gap-2">
							<span
								className={clsx(
									"display text-[34px] leading-none whitespace-nowrap tabular-nums @xl:text-[38px]",
									k.hot ? "text-caju" : "text-lime",
								)}
							>
								{k.v}
							</span>
							<Delta d={k.delta} dark />
						</div>
						<div
							className="mt-1 line-clamp-2 text-[12px] leading-tight text-cream/75"
							title={k.note}
						>
							{k.label}
						</div>
					</div>
				))}
				<ChevronRight className="row-span-2 row-start-1 col-start-3 size-5 self-center text-cream/50 transition group-hover:translate-x-0.5 group-hover:text-lime @xl:row-span-1 @xl:col-start-5" />
			</Link>
		</div>
	);
}

// ---- who is waiting, by the day of their last message ------------------------------------------

const SRC_NAMES: Record<string, string> = { wa: "WhatsApp", deco: "deco.chat", gmail: "Gmail" };
/** caju: someone waits on the owner; 4 steps of the busiest day */
const SHADE = ["bg-sunken", "bg-caju/30", "bg-caju/55", "bg-caju/80", "bg-caju"];
const dayLabel = (d: Date) =>
	d.toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" });

/**
 * A year of squares like GitHub's contributions: each day, how many people whose last message (still unanswered)
 * landed then. Same "waiting" as the lists: snoozed, archived, decided and ignored ones are not here.
 */
export function WaitingGrid({
	className,
	source = "all",
}: {
	className?: string;
	source?: string;
}) {
	const inbox = useInbox().data;
	// same keys as the source screens: one cache, read from zapzero's own store (no upstream call)
	const deco = useQuery({
		queryKey: ["items", "deco"],
		queryFn: () => api.items("deco"),
		refetchInterval: 60_000,
	});
	const gmail = useQuery({
		queryKey: ["items", "gmail"],
		queryFn: () => api.items("gmail"),
		refetchInterval: 60_000,
	});
	const openChat = useOpenChat();
	const [src, setSrc] = useState(source);
	// the panel switched inbox: follow it
	useEffect(() => setSrc(source), [source]);
	const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
	const [sel, setSel] = useState<number | null>(null);
	// an accordion: the owner can fold it to its one header line; remembered across reloads
	const [shut, setShut] = useState(() => {
		try {
			return localStorage.getItem("zap:waiting-shut") === "1";
		} catch {
			return false; // sandboxed iframe: no storage
		}
	});
	const fold = () =>
		setShut((v) => {
			try {
				localStorage.setItem("zap:waiting-shut", v ? "0" : "1");
			} catch {}
			return !v;
		});
	// the chat open in the list: its pk in the URL (WhatsApp), or the key SourceList publishes (deco, Gmail)
	const pk = useRouterState({ select: (st) => (st.location.search as { pk?: number }).pk });
	const srcCur = useQuery<string | null>({
		queryKey: ["current"],
		queryFn: () => null,
		enabled: false,
	}).data;
	const current = source === "wa" ? (pk ? `wa:${pk}` : null) : (srcCur ?? null);
	// another chat in the list: its day takes over from a clicked square
	const [seen, setSeen] = useState(current);
	if (seen !== current) {
		setSeen(current);
		setSel(null);
	}
	const card = useRef<HTMLDivElement>(null);
	// narrow: today (the right end) in sight, once, when the grid appears
	const scroller = useCallback((el: HTMLDivElement | null) => {
		if (el) el.scrollLeft = el.scrollWidth;
	}, []);
	if (!inbox) return null;
	const all = waitingPeople(inbox.categories, {
		deco: deco.data?.items ?? [],
		gmail: gmail.data?.items ?? [],
	});
	const srcs = [...new Set(all.map((p) => p.src))];
	const people = src === "all" ? all : all.filter((p) => p.src === src);
	const g = waitGrid(people, Date.now());
	const cols = Math.ceil(g.days.length / 7);
	const open = (p: Waiting) =>
		p.pk != null ? openChat(p.pk) : void api.openItem(p.key).catch(() => {});
	const names = (ps: Waiting[]) =>
		ps.length > 6
			? `${ps
					.slice(0, 6)
					.map((p) => p.name)
					.join(", ")} ${tf("+{n} outras", { n: ps.length - 6 })}`
			: ps.map((p) => p.name).join(", ");
	const curDay = current == null ? -1 : g.days.findIndex((d) => d.some((p) => p.key === current));
	const shown = sel ?? (curDay >= 0 ? curDay : null);
	const picked = shown != null ? g.days[shown] : null;
	// week columns share the width; rows follow the column width up to 16px, so the grid stays ~120px tall
	const tracks = {
		gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
		gridTemplateRows: `repeat(7, min(calc((100cqw - ${2 * (cols - 1)}px) / ${cols}), 16px))`,
	};
	return (
		<div className={clsx("shrink-0", className)}>
			<div
				ref={card}
				data-shut={shut || undefined}
				className="relative flex flex-col gap-1.5 rounded-2xl border border-line bg-panel px-4 py-2.5 data-[shut]:[&>*:not(:first-child)]:hidden"
			>
				<div className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px] leading-snug">
					<button
						type="button"
						onClick={fold}
						aria-expanded={!shut}
						title={t("pelo dia da última mensagem que você não respondeu")}
						className="flex items-baseline gap-1.5 text-left"
					>
						<ChevronRight
							className={clsx(
								"size-3.5 shrink-0 self-center text-faint transition-transform",
								!shut && "rotate-90",
							)}
						/>
						<span className="font-semibold text-ink">
							{g.total === 0
								? t("Ninguém esperando você")
								: g.total === 1
									? t("1 pessoa esperando")
									: tf("{n} pessoas esperando", { n: g.total })}
						</span>
						{g.oldest != null && (
							<span className="text-muted">
								{" · "}
								{tf("a mais antiga há {t}", { t: ago(g.oldest) })}
							</span>
						)}
						{g.older.length > 0 && (
							<span className="text-faint">
								{" · "}
								{tf("{n} antes deste ano", { n: g.older.length })}
							</span>
						)}
					</button>
					{srcs.length > 1 && !shut && (
						<span className="ml-auto flex flex-wrap gap-1">
							{["all", ...srcs].map((x) => (
								<button
									key={x}
									type="button"
									aria-pressed={src === x}
									onClick={() => {
										setSrc(x);
										setSel(null);
									}}
									className={clsx(
										"rounded-full px-2 py-0.5 text-[11px]",
										src === x ? "bg-accent-soft text-ink" : "text-muted hover:bg-sunken",
									)}
								>
									{x === "all" ? t("Todas") : SRC_NAMES[x]}
								</button>
							))}
						</span>
					)}
				</div>
				<div
					ref={scroller}
					className="-mx-0.5 max-w-none overflow-x-auto p-0.5"
					onScroll={() => setHover(null)}
				>
					<div
						className="grid h-3 min-w-[530px] gap-x-[2px] overflow-hidden text-[9px] leading-none text-faint"
						style={{ gridTemplateColumns: tracks.gridTemplateColumns }}
					>
						{Array.from({ length: cols }, (_, c) => {
							const d = cellDate(g.start, 7 * c);
							// the column where a month starts, not the first (a partial month)
							const label = c > 0 && d.getDate() <= 7;
							return (
								// biome-ignore lint/suspicious/noArrayIndexKey: one per week column
								<span key={c} className="overflow-visible whitespace-nowrap">
									{label && d.toLocaleDateString(locale(), { month: "short" }).replace(".", "")}
								</span>
							);
						})}
					</div>
					<div className="@container mt-0.5 min-w-[530px]">
						{/* biome-ignore lint/a11y/noStaticElementInteractions: leaving the grid hides the tooltip; each day is a button */}
						<div
							className="grid grid-flow-col gap-[2px]"
							style={tracks}
							onMouseLeave={() => setHover(null)}
						>
							{g.days.map((ps, i) => (
								<button
									// biome-ignore lint/suspicious/noArrayIndexKey: one per day
									key={i}
									type="button"
									aria-label={`${dayLabel(cellDate(g.start, i))}: ${tf("{n} esperando", { n: ps.length })}`}
									aria-pressed={shown === i}
									onMouseEnter={(e) => {
										const r = e.currentTarget.getBoundingClientRect();
										const b = card.current!.getBoundingClientRect();
										setHover({ i, x: r.left - b.left + r.width / 2, y: r.top - b.top });
									}}
									onClick={() => setSel(shown === i || !ps.length ? null : i)}
									className={clsx(
										"rounded-[2px]",
										SHADE[level(ps.length, g.max)],
										shown === i && "ring-2 ring-ink",
										ps.length > 0 && "cursor-pointer",
									)}
								/>
							))}
						</div>
					</div>
				</div>
				{hover && (
					<div
						className="pointer-events-none absolute z-20 w-max max-w-72 rounded-lg border border-line bg-bg px-2.5 py-1.5 text-[12px] shadow-lg"
						style={{
							// anchored on the square at the same fraction it sits in the card: never past either edge
							left: hover.x,
							top: hover.y - 6,
							transform: `translate(-${(100 * hover.x) / (card.current?.clientWidth || 1)}%, -100%)`,
						}}
					>
						<div className="font-semibold">
							{dayLabel(cellDate(g.start, hover.i))} ·{" "}
							{tf("{n} esperando", { n: g.days[hover.i]!.length })}
						</div>
						{g.days[hover.i]!.length > 0 && (
							<div className="text-muted">{names(g.days[hover.i]!)}</div>
						)}
					</div>
				)}
				{picked && (
					<div className="flex w-full flex-wrap items-center gap-1.5 border-t border-line pt-2 text-[12px]">
						<span className="text-faint">{dayLabel(cellDate(g.start, shown!))}:</span>
						{picked.map((p) => (
							<button
								key={p.key}
								type="button"
								onClick={() => open(p)}
								className={clsx(
									"rounded-full border px-2 py-0.5 hover:bg-sunken",
									p.key === current ? "border-ink bg-accent-soft text-ink" : "border-line",
								)}
							>
								{p.name}
								<span className="ml-1 text-faint">{SRC_NAMES[p.src]}</span>
							</button>
						))}
					</div>
				)}
			</div>
		</div>
	);
}

// ---- the screen --------------------------------------------------------------------------------

export function StatsScreen() {
	const q = useStats();
	if (!q.data)
		return <div className="p-6 text-sm text-faint">{q.error ? String(q.error) : t("lendo…")}</div>;
	return <Body s={q.data} />;
}

function insightText(i: Insight) {
	const x1 = (n: number) => n.toLocaleString(locale(), { maximumFractionDigits: 1 });
	if (i.k === "faster")
		return i.who === "conhecido"
			? tf("Você responde contatos {x}× mais rápido que desconhecidos", { x: x1(i.x) })
			: tf("Você responde desconhecidos {x}× mais rápido que contatos", { x: x1(i.x) });
	if (i.k === "trend")
		return tf("Contatos em 24 h: {n} pts vs. as 4 semanas anteriores", {
			n: `${i.pts > 0 ? "+" : "−"}${Math.abs(i.pts)}`,
		});
	if (i.k === "best")
		return tf("Melhor semana: {d}, {p}% dos contatos respondidos em 24 h", {
			d: dm(i.week),
			p: Math.round(i.p),
		});
	return tf("Grupos: {p}% respondidos em 24 h", { p: Math.round(i.p) });
}

function Body({ s }: { s: Stats }) {
	const p = perf(s);
	const { weeks, current, at } = p;
	const series = SERIES.map((x) => ({ ...x, label: t(x.label) }));
	const ins = insights(p);
	return (
		<section className="mx-auto w-full min-w-0 max-w-5xl overflow-y-auto px-6 py-6">
			<h1 className="text-[40px]">{t("Desempenho")}</h1>
			<p className="mt-1 mb-5 max-w-3xl text-sm text-muted">
				{t(
					'Últimas 13 semanas, pela semana em que alguém puxou conversa com você. Conta como "puxou" a mensagem que chega depois da sua e depois de 1 h de silêncio, pra que um papo ao vivo não vire dezenas de cobranças.',
				)}
			</p>

			<WaitingGrid className="mb-5" />
			<div className="perf-card @container rounded-[28px] p-5 @2xl:p-8">
				<div className="grid grid-cols-1 gap-6 @md:grid-cols-2 @4xl:grid-cols-4">
					{kpis(p).map((k) => (
						<div key={k.key} className="min-w-0">
							<div className="kicker text-cream/60">{k.label}</div>
							<div className="mt-2 flex flex-wrap items-end gap-x-3 gap-y-1">
								<span
									className={clsx(
										"display text-[64px] leading-[0.85] whitespace-nowrap tabular-nums @2xl:text-[76px]",
										k.hot ? "text-caju" : "text-lime",
									)}
								>
									{k.v}
								</span>
								<span className="mb-1">
									<Delta d={k.delta} dark />
								</span>
							</div>
							<div className="mt-2 text-[12px] text-cream/60">
								{k.note}
								{k.delta && ` · ${t("vs. semana passada")}`}
							</div>
							{k.spark && <Spark values={k.spark} hot={k.hot} />}
						</div>
					))}
				</div>
				{ins.length > 0 && (
					<ul className="mt-6 grid gap-x-6 gap-y-2 border-t border-cream/15 pt-5 text-[15px] text-cream @2xl:grid-cols-2">
						{ins.map((i) => (
							<li key={i.k} className="flex items-baseline gap-2.5">
								<span className="size-2 shrink-0 translate-y-[-1px] rounded-full bg-lime" />
								{insightText(i)}
							</li>
						))}
					</ul>
				)}
			</div>

			<div className="mt-5 space-y-5">
				<Card title={t("Respondido em 24 h")} sub={t("% das vezes em que alguém puxou conversa")}>
					<Chart
						weeks={weeks}
						kind="line"
						area
						max={100}
						yfmt={(v) => `${Math.round(v)}%`}
						series={series.map((x) => ({
							...x,
							values: weeks.map((w) => {
								const k = at(x.who, w);
								return k ? pct(k.resp24h, k.cobrancas) : null;
							}),
						}))}
					/>
				</Card>
				<Card
					title={t("Tempo típico de resposta")}
					sub={t("Mediana em horas, quando você respondeu")}
				>
					<Chart
						weeks={weeks}
						kind="line"
						yfmt={(v) => hours(v)}
						log={[1 / 6, 1, 4, 24, 72, 168, 720]}
						series={series.map((x) => ({
							...x,
							values: weeks.map((w) => at(x.who, w)?.medianaH ?? null),
						}))}
					/>
				</Card>
				<Card
					title={t("Ficaram sem resposta")}
					sub={t("Alguém puxou conversa e você nunca escreveu depois")}
				>
					<Chart
						weeks={weeks}
						kind="bars"
						series={series.slice(0, 2).map((x) => ({
							...x,
							values: weeks.map((w) => at(x.who, w)?.semResposta ?? 0),
						}))}
					/>
				</Card>
				<Card title={t("Volume")} sub={t("Vezes em que alguém puxou conversa, por semana")}>
					<Chart
						weeks={weeks}
						kind="bars"
						series={series.map((x) => ({
							...x,
							values: weeks.map((w) => at(x.who, w)?.cobrancas ?? 0),
						}))}
					/>
				</Card>

				<Card
					title={t("Semana a semana")}
					sub={t("Contatos salvos · a semana atual ainda está aberta")}
				>
					<div className="overflow-x-auto">
						<table className="w-full text-[13px] tabular-nums">
							<thead className="text-faint">
								<tr className="border-b border-line">
									{[
										"semana",
										"puxaram",
										"em 24 h",
										"em 7 dias",
										"sem resposta",
										"típico",
										"recebidas",
										"enviadas",
										"zapzero",
									].map((h, i) => (
										<th
											key={h}
											className={
												i ? "px-2 py-1.5 text-right font-medium" : "py-1.5 text-left font-medium"
											}
										>
											{t(h)}
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{[...weeks].reverse().map((w) => {
									const k = at("conhecido", w);
									const z = Object.values(s.usage[w] ?? {}).reduce((t, n) => t + (n ?? 0), 0);
									const p = (n?: number) =>
										k?.cobrancas && n != null ? `${Math.round((100 * n) / k.cobrancas)}%` : "—";
									return (
										<tr key={w} className="border-b border-line/60 text-muted">
											<td className="py-1.5 text-ink">
												{dm(w)}
												{w === current && <span className="ml-1 text-faint">{t("(aberta)")}</span>}
											</td>
											<td className="px-2 text-right">{fmt(k?.cobrancas ?? 0)}</td>
											<td className="px-2 text-right">{p(k?.resp24h)}</td>
											<td className="px-2 text-right">{p(k?.resp7d)}</td>
											<td className="px-2 text-right">{fmt(k?.semResposta ?? 0)}</td>
											<td className="px-2 text-right">{hours(k?.medianaH ?? null)}</td>
											<td className="px-2 text-right">{fmt(k?.recebidas ?? 0)}</td>
											<td className="px-2 text-right">{fmt(k?.enviadas ?? 0)}</td>
											<td className="px-2 text-right">{z || "·"}</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				</Card>
			</div>
		</section>
	);
}

/** 12 closed weeks, no axes: the shape of the trend under a hero number */
function Spark({ values, hot }: { values: (number | null)[]; hot: boolean }) {
	const vs = values.filter((v): v is number => v != null);
	if (vs.length < 2) return null;
	const lo = Math.min(...vs);
	const hi = Math.max(...vs);
	const W = 120;
	const H = 30;
	const pts = values.flatMap((v, i) =>
		v == null
			? []
			: [
					[
						(W * i) / (values.length - 1),
						3 + (H - 6) * (1 - (hi > lo ? (v - lo) / (hi - lo) : 0.5)),
					] as const,
				],
	);
	const last = pts.at(-1)!;
	return (
		<svg
			viewBox={`0 0 ${W} ${H}`}
			preserveAspectRatio="none"
			className="mt-3 block h-9 w-full overflow-visible"
			aria-hidden
		>
			<path
				d={smooth(pts)}
				fill="none"
				stroke={hot ? "var(--caju)" : "var(--lime)"}
				strokeWidth={2}
				vectorEffect="non-scaling-stroke"
				strokeLinejoin="round"
				strokeLinecap="round"
			/>
			<circle
				cx={last[0]}
				cy={last[1]}
				r={3}
				fill={hot ? "var(--caju)" : "var(--lime)"}
				vectorEffect="non-scaling-stroke"
			/>
		</svg>
	);
}

function Card({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
	return (
		<div className="min-w-0 rounded-2xl border border-line bg-panel p-5">
			<h2 className="display text-[22px]">{title}</h2>
			<p className="mt-1 mb-3 text-[13px] text-faint">{sub}</p>
			{children}
		</div>
	);
}

type Series = { label: string; color: string; values: (number | null)[] };

/** Monotone cubic through the points (no overshoot below 0 or above 100%). */
function smooth(pts: readonly (readonly [number, number])[]) {
	const n = pts.length;
	if (n < 2) return n ? `M${pts[0]![0]},${pts[0]![1]}` : "";
	const dx: number[] = [];
	const m: number[] = [];
	for (let i = 0; i < n - 1; i++) {
		dx[i] = pts[i + 1]![0] - pts[i]![0];
		m[i] = (pts[i + 1]![1] - pts[i]![1]) / dx[i]!;
	}
	const tg = pts.map((_, i) =>
		i === 0
			? m[0]!
			: i === n - 1
				? m[n - 2]!
				: m[i - 1]! * m[i]! <= 0
					? 0
					: (m[i - 1]! + m[i]!) / 2,
	);
	for (let i = 0; i < n - 1; i++) {
		if (m[i] === 0) {
			tg[i] = 0;
			tg[i + 1] = 0;
			continue;
		}
		const a = tg[i]! / m[i]!;
		const b = tg[i + 1]! / m[i]!;
		const s = a * a + b * b;
		if (s > 9) {
			const k = 3 / Math.sqrt(s);
			tg[i] = k * a * m[i]!;
			tg[i + 1] = k * b * m[i]!;
		}
	}
	let d = `M${pts[0]![0]},${pts[0]![1]}`;
	for (let i = 0; i < n - 1; i++) {
		const [x0, y0] = pts[i]!;
		const [x1, y1] = pts[i + 1]!;
		const h = dx[i]! / 3;
		d += ` C${x0 + h},${y0 + tg[i]! * h} ${x1 - h},${y1 - tg[i + 1]! * h} ${x1},${y1}`;
	}
	return d;
}

/** the chart is drawn in real pixels, so labels stay 12 px at any width */
function useWidth() {
	const ref = useRef<HTMLDivElement>(null);
	const [w, setW] = useState(0);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		setW(el.clientWidth);
		const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width));
		ro.observe(el);
		return () => ro.disconnect();
	}, []);
	return [ref, w] as const;
}

function Chart({
	weeks,
	series,
	kind,
	area = false,
	max,
	log,
	yfmt = fmt,
	H = 320,
}: {
	weeks: string[];
	series: Series[];
	kind: "line" | "bars";
	/** fill under the first series */
	area?: boolean;
	max?: number;
	/** log scale with these ticks: reply times run from minutes to weeks, a linear axis flattens the fast ones */
	log?: number[];
	yfmt?: (v: number) => string;
	H?: number;
}) {
	const [ref, W] = useWidth();
	const gid = useId();
	const [hover, setHover] = useState<number | null>(null);
	const L = 52;
	const R = 12;
	const T = 22;
	const B = 28;
	const iw = Math.max(1, W - L - R);
	const ih = H - T - B;
	const n = weeks.length;
	const bw = iw / Math.max(1, n);
	const open = n - 1;
	const top = Math.max(1, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
	const nice =
		max ??
		(() => {
			const p = 10 ** Math.floor(Math.log10(top));
			const st = [1, 2, 2.5, 5, 10].find((k) => k * p * 4 >= top) ?? 10;
			return st * p * 4;
		})();
	const vals = series.flatMap((s) => s.values.filter((v): v is number => v != null && v > 0));
	const lt = log && [
		...log.filter((k) => k <= Math.min(...vals, log[0]!)).slice(-1),
		...log.filter((k) => k > Math.min(...vals, log[0]!) && k < Math.max(...vals, 1)),
		log.find((k) => k >= Math.max(...vals, 1)) ?? Math.max(...vals),
	];
	const ticks = lt ?? [0, 1, 2, 3, 4].map((i) => (nice * i) / 4);
	const y = lt
		? (v: number) => {
				const [a, b] = [Math.log(lt[0]!), Math.log(lt.at(-1)!)];
				return T + ih - ((Math.log(Math.max(v, lt[0]!)) - a) / (b - a || 1)) * ih;
			}
		: (v: number) => T + ih - (v / nice) * ih;
	const cx = (i: number) => L + bw * i + bw / 2;
	// labels at least ~52 px apart, always the open week
	const every = Math.max(1, Math.ceil(52 / bw));
	const lines = series.map((s) => {
		// split at gaps: a week with no turns is not 0%
		const segs: [number, number][][] = [[]];
		s.values.forEach((v, i) => {
			if (v == null) segs.push([]);
			else segs.at(-1)!.push([cx(i), y(v)]);
		});
		return segs.filter((g) => g.length);
	});
	return (
		<div ref={ref} className="relative">
			{series.length > 1 && (
				<div className="mb-2 flex flex-wrap gap-4 text-[13px] text-muted">
					{series.map((s) => (
						<span key={s.label} className="inline-flex items-center gap-1.5">
							<i
								className={clsx(
									"inline-block",
									kind === "line" ? "h-[3px] w-4 rounded" : "size-3 rounded-[3px]",
								)}
								style={{ background: s.color }}
							/>
							{s.label}
						</span>
					))}
				</div>
			)}
			{W > 0 && (
				<svg
					width={W}
					height={H}
					className="block"
					role="img"
					aria-label={series.map((x) => x.label).join(", ")}
					onMouseLeave={() => setHover(null)}
				>
					<defs>
						<linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
							<stop offset="0" stopColor={series[0]?.color} stopOpacity={0.28} />
							<stop offset="1" stopColor={series[0]?.color} stopOpacity={0} />
						</linearGradient>
					</defs>
					{/* the open week: still counting */}
					<rect x={L + bw * open} y={T} width={bw} height={ih} fill="var(--ink)" opacity={0.045} />
					<text
						x={cx(open)}
						y={T - 8}
						textAnchor="middle"
						fontSize={11}
						fill="var(--faint)"
						className="kicker"
					>
						{t("aberta")}
					</text>
					{ticks.map((v, i) => {
						return (
							<g key={v}>
								<line
									x1={L}
									x2={W - R}
									y1={y(v)}
									y2={y(v)}
									stroke="var(--line)"
									strokeDasharray={i ? "2 4" : undefined}
								/>
								<text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--faint)">
									{yfmt(v)}
								</text>
							</g>
						);
					})}
					{weeks.map((w, i) =>
						(open - i) % every ? null : (
							<text
								key={w}
								x={cx(i)}
								y={H - 8}
								textAnchor="middle"
								fontSize={12}
								fill={i === hover ? "var(--ink)" : "var(--faint)"}
							>
								{dm(w)}
							</text>
						),
					)}
					{hover != null && kind === "line" && (
						<line
							x1={cx(hover)}
							x2={cx(hover)}
							y1={T}
							y2={T + ih}
							stroke="var(--faint)"
							strokeWidth={1}
						/>
					)}
					{hover != null && kind === "bars" && (
						<rect
							x={L + bw * hover}
							y={T}
							width={bw}
							height={ih}
							fill="var(--ink)"
							opacity={0.06}
						/>
					)}
					{kind === "line"
						? series.map((s, si) => (
								<g key={s.label}>
									{area &&
										si === 0 &&
										lines[0]!.map((g) => (
											<path
												key={g[0]![0]}
												d={`${smooth(g)} L${g.at(-1)![0]},${T + ih} L${g[0]![0]},${T + ih} Z`}
												fill={`url(#${gid})`}
											/>
										))}
									{lines[si]!.map((g) => (
										<path
											key={g[0]![0]}
											d={smooth(g)}
											fill="none"
											stroke={s.color}
											strokeWidth={si === 0 ? 3 : 2}
											strokeLinejoin="round"
											strokeLinecap="round"
										/>
									))}
									{s.values.map((v, i) =>
										v == null || (i !== hover && i !== open) ? null : (
											<circle
												// biome-ignore lint/suspicious/noArrayIndexKey: one point per week
												key={i}
												cx={cx(i)}
												cy={y(v)}
												r={i === hover ? 5 : 4}
												// the open week's point is hollow: not final yet
												fill={i === open && i !== hover ? "var(--panel)" : s.color}
												stroke={i === open && i !== hover ? s.color : "var(--panel)"}
												strokeWidth={2}
											/>
										),
									)}
								</g>
							))
						: weeks.map((w, i) => {
								const gw = Math.min(bw - 8, 14 * series.length + 2 * (series.length - 1));
								const sw = (gw - 2 * (series.length - 1)) / series.length;
								const x0 = L + bw * i + (bw - gw) / 2;
								return series.map((s, j) => {
									const v = s.values[i] ?? 0;
									const h = T + ih - y(v);
									if (!v) return null;
									const x = x0 + j * (sw + 2);
									const r = Math.min(4, sw / 2, h);
									// rounded top, square at the baseline
									return (
										<path
											key={`${w}${s.label}`}
											d={`M${x},${T + ih} V${y(v) + r} q0,${-r} ${r},${-r} H${x + sw - r} q${r},0 ${r},${r} V${T + ih} Z`}
											fill={s.color}
											opacity={i === open ? 0.55 : 1}
										/>
									);
								});
							})}
					{weeks.map((w, i) => (
						// biome-ignore lint/a11y/noStaticElementInteractions: hover target for the tooltip; the table below carries the same numbers
						<rect
							key={w}
							x={L + bw * i}
							y={T}
							width={bw}
							height={ih}
							fill="transparent"
							onMouseEnter={() => setHover(i)}
						/>
					))}
				</svg>
			)}
			{hover != null && W > 0 && (
				<div
					className="pointer-events-none absolute top-10 z-10 min-w-40 rounded-xl border border-line bg-bg px-3 py-2 text-[13px] shadow-lg"
					style={
						hover > n / 2 ? { right: W - (L + bw * hover) + 8 } : { left: L + bw * (hover + 1) + 8 }
					}
				>
					<div className="mb-1 font-semibold">
						{tf("semana de {d}", { d: dm(weeks[hover]!) })}
						{hover === open && <span className="ml-1 font-normal text-faint">{t("(aberta)")}</span>}
					</div>
					{series.map((s) => (
						<div key={s.label} className="flex items-center gap-2 text-muted">
							<i className="inline-block size-2.5 rounded-[3px]" style={{ background: s.color }} />
							<span className="flex-1">{s.label}</span>
							<span className="font-semibold text-ink tabular-nums">
								{s.values[hover] == null ? "—" : yfmt(s.values[hover]!)}
							</span>
						</div>
					))}
				</div>
			)}
		</div>
	);
}
