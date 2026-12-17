import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { clsx } from "clsx";
import {
	AlarmClock,
	Archive,
	ArrowLeft,
	BookUser,
	Bot,
	CalendarDays,
	CalendarX,
	ChartLine,
	Check,
	CheckCheck,
	ChevronDown,
	ChevronsUpDown,
	Clock3,
	Copy,
	ExternalLink,
	Flame,
	Hourglass,
	Loader2,
	Mail,
	MessageCircle,
	MessagesSquare,
	Newspaper,
	Plug,
	Puzzle,
	RefreshCw,
	Scale,
	SkipForward,
	SlidersHorizontal,
	Sparkles,
	Tag,
	Undo2,
	UserRound,
	Users,
	X,
} from "lucide-react";
import {
	type CSSProperties,
	type ReactNode,
	type RefObject,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { PROFILE_TOPICS, type Profile } from "../server/profile.ts";
import { agendaList } from "./agenda.tsx";
import {
	ago,
	api,
	type CategoryId,
	type DecisionKind,
	type Inbox,
	type Item,
	TOKEN,
} from "./api.ts";
import { LinkedInLookup } from "./extension.tsx";
import { lang, locale, setLang, t, tf, tReason } from "./i18n.ts";
import logo from "./logo.svg";
import { MissedBlock } from "./missed.tsx";
import parachute from "./parachute.png";
import { SnoozeMenu, snoozeWhen } from "./snooze.tsx";
import { PerfStrip, usePerfHeadline, WaitingGrid } from "./stats.tsx";

const ICONS: Record<CategoryId, typeof Flame> = {
	urgente: Flame,
	semana: CalendarDays,
	antigas: Clock3,
	acompanhar: Hourglass,
	grupos: Users,
	limpeza: Archive,
	outras: Archive, // not in the menu: only search reaches it
};

/** Sidebar labels: one line each at the sidebar's width (the full label is the hover title and the list's header) */
const SHORT: Record<CategoryId, string> = {
	urgente: "Urgente",
	semana: "Esta semana",
	antigas: "Mais antigas",
	acompanhar: "Esperando",
	grupos: "Grupos",
	limpeza: "Limpeza",
	outras: "Fora da caixa",
};

// WhatsApp opens only on the owner's click (a row, a search hit, Abrir), O, an agent's show, or the next chat
// after an archive the owner confirmed (archiving is their action: the review goes on). Never on J/K, focus, reload
let openedAt = 0;
const open = (pk: number, bg = false) => {
	openedAt = Date.now();
	api.open(pk, bg).catch(() => {});
};
export const useInbox = () =>
	useQuery({ queryKey: ["inbox"], queryFn: api.inbox, refetchInterval: 30_000, enabled: !!TOKEN });

/** The owner's click or O on an item outside the lists (the "sem evento" block): the chat in WhatsApp,
 * WhatsApp in front, and the chat picked in its list's review pane when it is in one. */
export function useOpenChat() {
	const navigate = useNavigate();
	const inbox = useInbox();
	return (pk: number) => {
		const cat = inbox.data?.categories.find((c) => c.items.some((i) => i.pk === pk))?.id;
		if (cat) navigate({ to: "/c/$cat", params: { cat }, search: { pk } });
		open(pk);
	};
}

/** The one reading column: single-column screens and the "sem evento" block above them share it. */
export const COLUMN = "mx-auto w-full min-w-0 max-w-3xl px-6";

// Mobile first: a narrow window (the app beside WhatsApp, or a phone) shows one screen at a time.
const NARROW = "(max-width: 767px)";
const useNarrow = () =>
	useSyncExternalStore(
		(cb) => {
			const m = matchMedia(NARROW);
			m.addEventListener("change", cb);
			return () => m.removeEventListener("change", cb);
		},
		() => matchMedia(NARROW).matches,
	);

// ---- shell ---------------------------------------------------------------------------------

export function Shell() {
	const inbox = useInbox();
	// narrow window: the left menu (categories, areas, the other screens) is a drawer behind "Filtros"
	const [menu, setMenu] = useState(false);
	const path = useRouterState({ select: (s) => s.location.pathname });
	// an agent asked to show a chat (POST /api/copilot): go there
	const navigate = useNavigate();
	const goto = useQuery({
		queryKey: ["goto"],
		queryFn: api.goto,
		refetchInterval: 1500,
		enabled: !!TOKEN,
	});
	const seen = useRef(Date.now() - 30_000);
	useEffect(() => {
		const g = goto.data;
		if (!g || (!g.pk && !g.to) || g.at <= seen.current) return;
		seen.current = g.at;
		// `panel {screen}`: a screen or source, from the server's allowlist
		if (g.to) return void navigate({ to: g.to as "/" });
		const cat =
			inbox.data?.categories.find((c) => c.items.some((i) => i.pk === g.pk))?.id ?? "urgente";
		navigate({ to: "/c/$cat", params: { cat }, search: { pk: g.pk } });
		// the agent asked for it: WhatsApp shows the chat behind the panel
		open(g.pk, true);
	}, [goto.data, inbox.data, navigate]);
	// before any child renders, so the first paint is already in the right language
	setLang(inbox.data?.lang ?? "pt");
	document.documentElement.lang = lang() === "en" ? "en" : "pt-BR";
	if (!TOKEN)
		return (
			<Blank title={t("Falta o token")}>
				{t("Abra o painel com")} <code>?t=…</code> {t("(o token está em")}{" "}
				<code>$ZAP_DATA/token</code>).
			</Blank>
		);
	if (inbox.error)
		return (
			<Blank title={t("Sem acesso ao Mac")}>
				{(inbox.error as Error).message === "token"
					? t("Token inválido.")
					: t("O Mac está desligado ou fora do tailnet.")}
			</Blank>
		);
	return (
		<div className="flex h-full min-h-0">
			<Sidebar inbox={inbox.data} open={menu} close={() => setMenu(false)} />
			<main className="flex min-w-0 flex-1 flex-col">
				<div
					data-tauri-drag-region
					className="flex items-center gap-2 border-b border-line px-3 py-2 in-[.app]:pl-20 md:hidden"
				>
					<button
						type="button"
						onClick={() => setMenu(true)}
						className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-muted hover:bg-sunken hover:text-ink"
					>
						<SlidersHorizontal className="size-4" /> {t("Filtros")}
					</button>
					<SourceSwitch compact />
					{/* the two main screens, always one tap away */}
					<nav className="ml-auto flex rounded-lg bg-sunken p-0.5 text-sm">
						{(
							[
								["/c/$cat", t("Conversas")],
								["/agenda", t("Pendências")],
							] as const
						).map(([to, label]) => (
							<Link
								key={to}
								to={to}
								params={{ cat: "urgente" }}
								className={clsx(
									"rounded-md px-2.5 py-1",
									(to === "/agenda") === (path === "/agenda")
										? "bg-panel text-ink shadow-sm"
										: "text-muted hover:text-ink",
								)}
							>
								{label}
							</Link>
						))}
					</nav>
				</div>
				{/* above every list: a meeting the owner confirmed with no calendar event is the one thing not to miss */}
				{/* list screens (list + review pane) span the whole width, and so does the block there */}
				<MissedBlock wide={/^\/(c|a|s)\/|^\/decisoes/.test(path)} />
				{/* reply performance, always in sight; Desempenho itself shows it bigger */}
				{path !== "/desempenho" && <PerfStrip wide={/^\/(c|a|s)\/|^\/decisoes/.test(path)} />}
				{/* who is waiting, by the day they last wrote: right under the strip, same width */}
				{path !== "/desempenho" && (
					<WaitingGrid
						source={path.match(/^\/s\/(deco|gmail)$/)?.[1] ?? "wa"}
						className={clsx("pt-2", /^\/(c|a|s)\/|^\/decisoes/.test(path) ? "px-5" : COLUMN)}
					/>
				)}
				{inbox.data?.voice.state === "suggested" && <VoiceBanner />}
				<div key={lang()} className="flex min-h-0 min-w-0 flex-1">
					<Outlet />
				</div>
			</main>
		</div>
	);
}

// ---- source: which inbox the panel drives ---------------------------------------------------

/** The inboxes zapzero can drive. A Gmail thread opens in Gmail on the web. */
const SOURCES = [
	{ id: "wa", name: "WhatsApp", server: "wa", Icon: MessageCircle },
	{ id: "deco", name: "deco.chat", server: "deco", Icon: MessagesSquare },
	{ id: "gmail", name: "Gmail", server: "gmail", Icon: Mail },
] as const;

/** Always visible: the inbox the panel drives now, and that it can switch. compact = the narrow top bar. */
function SourceSwitch({ compact = false }: { compact?: boolean }) {
	const [openMenu, setOpenMenu] = useState(false);
	const navigate = useNavigate();
	const path = useRouterState({ select: (st) => st.location.pathname });
	const avail = useQuery({ queryKey: ["sources"], queryFn: api.sources, refetchInterval: 60_000 });
	const ready = (x: (typeof SOURCES)[number]) =>
		x.server === "wa" || !!avail.data?.find((a) => a.id === x.server)?.ready;
	const count = (x: (typeof SOURCES)[number]) =>
		x.server === "wa" ? null : avail.data?.find((a) => a.id === x.server)?.count;
	const cur = SOURCES.find((x) => path === `/s/${x.id}`) ?? SOURCES.find((x) => x.id === "wa")!;
	const pick = (x: (typeof SOURCES)[number]) => {
		setOpenMenu(false);
		if (x.id === cur.id) return;
		if (x.id === "wa") navigate({ to: "/c/$cat", params: { cat: "urgente" } });
		else navigate({ to: "/s/$src", params: { src: x.id } });
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: focus leaving the switch (button or menu) closes the menu
		<div
			className={clsx("relative", !compact && "flex-1 min-w-0")}
			onBlur={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpenMenu(false);
			}}
		>
			<button
				type="button"
				aria-haspopup="menu"
				aria-expanded={openMenu}
				aria-label={`${t("controlando")} ${cur.name}: ${t("trocar")}`}
				onClick={() => setOpenMenu((v) => !v)}
				className={clsx(
					"group flex w-full items-center text-left transition-colors",
					compact
						? "gap-1.5 rounded-lg px-2 py-1 hover:bg-sunken"
						: "gap-3 rounded-xl p-2 hover:bg-panel",
					openMenu && !compact && "bg-panel shadow-sm",
				)}
			>
				<span
					className={clsx(
						"grid shrink-0 place-items-center bg-accent text-accent-ink",
						compact ? "size-6 rounded-md" : "size-10 rounded-xl",
					)}
				>
					<cur.Icon className={compact ? "size-3.5" : "size-5"} />
				</span>
				<span className={clsx("min-w-0 leading-tight", !compact && "flex-1")}>
					{!compact && (
						<span className="flex items-center gap-1 whitespace-nowrap text-[11px] font-medium tracking-wide text-faint">
							<img src={logo} alt="" className="size-3.5" />
							zapzero · {t("controlando")}
						</span>
					)}
					<span
						className={clsx(
							"truncate font-semibold tracking-tight text-ink",
							// narrow bar: the name only when the Conversas | Pendências switch still fits
							compact ? "hidden text-sm min-[520px]:block" : "block text-[17px]",
						)}
					>
						{cur.name}
					</span>
				</span>
				<ChevronsUpDown
					className={clsx(
						"shrink-0 text-faint group-hover:text-ink",
						compact ? "size-3.5" : "size-4",
					)}
				/>
			</button>
			{openMenu && (
				<div
					role="menu"
					className="absolute top-full left-0 z-50 mt-1.5 w-60 rounded-xl border border-line bg-panel p-1.5 shadow-lg"
				>
					<div className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-faint">
						{t("Qual caixa o zapzero controla")}
					</div>
					{SOURCES.map((x) => (
						<button
							key={x.id}
							type="button"
							role="menuitemradio"
							aria-checked={x.id === cur.id}
							disabled={!ready(x)}
							onClick={() => pick(x)}
							className={clsx(
								"flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm",
								x.id === cur.id ? "bg-accent-soft text-ink" : "enabled:hover:bg-sunken",
								"disabled:text-faint",
							)}
						>
							<span className="flex-1 truncate">{x.name}</span>
							{x.id === cur.id ? (
								<Check className="size-4 text-accent" />
							) : ready(x) ? (
								<span className="text-xs tabular-nums text-faint">{count(x) || ""}</span>
							) : (
								<span className="rounded-full bg-sunken px-2 py-0.5 text-[10px]">
									{t("em breve")}
								</span>
							)}
						</button>
					))}
				</div>
			)}
		</div>
	);
}

function Blank({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div className="grid h-full place-items-center p-6 text-center">
			<div>
				<div className="text-lg font-semibold">{title}</div>
				<div className="mt-1 text-sm text-muted">{children}</div>
			</div>
		</div>
	);
}

function Sidebar({ inbox, open, close }: { inbox?: Inbox; open: boolean; close: () => void }) {
	const qc = useQueryClient();
	const refresh = useMutation({
		mutationFn: api.refresh,
		onSuccess: () => setTimeout(() => qc.invalidateQueries({ queryKey: ["inbox"] }), 1500),
	});
	const cost = inbox?.spend24h.reduce((s, x) => s + x.cost, 0) ?? 0;
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: picking a link (keyboard or mouse) closes the drawer
		<nav
			onClick={(e) => (e.target as HTMLElement).closest("a") && close()}
			className={clsx(
				"w-60 shrink-0 flex-col border-r border-line bg-sunken md:flex",
				open ? "fixed inset-y-0 left-0 z-40 flex shadow-xl" : "hidden",
			)}
		>
			<div
				data-tauri-drag-region
				className="flex items-center gap-1 px-2 pt-3 pb-2 in-[.app]:pt-10"
			>
				<SourceSwitch />
				{open && (
					<button
						type="button"
						aria-label={t("Fechar")}
						onClick={close}
						className="rounded p-1 text-faint hover:text-ink md:hidden"
					>
						<X className="size-4" />
					</button>
				)}
			</div>
			<div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3">
				<PerfLink />
				<Search inbox={inbox} />
				{(inbox?.semEvento.length ?? 0) > 0 && (
					<Link
						to="/agenda"
						className="mb-1 flex items-center gap-2 rounded-xl bg-hot-soft px-2.5 py-2.5 text-[13px] font-medium text-ink hover:brightness-95"
					>
						<CalendarX className="size-4 shrink-0 text-caju" />
						<span className="flex-1 whitespace-nowrap">{t("Sem evento na agenda")}</span>
						<span className="display grid h-6 min-w-6 place-items-center rounded-full bg-caju px-1.5 text-[15px] text-white tabular-nums">
							{inbox?.semEvento.length}
						</span>
					</Link>
				)}
				<Link
					to="/decisoes"
					title={t("Conversas de Urgente, Esta semana e Mais antigas com uma decisão sua pendente")}
					className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
					activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
				>
					<Scale className="size-4" />
					<span className="flex-1 whitespace-nowrap">{t("Decisões")}</span>
					<span className="text-xs tabular-nums text-faint">
						{inbox ? viewItems(inbox, { kind: "dec" }).items.length || "" : ""}
					</span>
				</Link>
				<Link
					to="/agenda"
					title={t("Compromissos achados nas conversas, para marcar ou descartar")}
					className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
					activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
				>
					<CalendarDays className="size-4" />
					<span className="flex-1 whitespace-nowrap">{t("Pendências")}</span>
					<span className="text-xs tabular-nums text-faint">
						{inbox ? agendaList(inbox).filter((p) => p.status === "pending").length || "" : ""}
					</span>
				</Link>
				{/* above: what needs you (views across the lists). Below: where each chat is */}
				<div className="mx-3 my-2 border-t border-line" />
				{inbox?.categories
					.filter((c) => c.id !== "outras")
					.map((c) => {
						const Icon = ICONS[c.id];
						return (
							<Link
								key={c.id}
								to="/c/$cat"
								params={{ cat: c.id }}
								title={t(c.label)}
								className="group flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
								activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
							>
								<Icon
									className={clsx("size-4", c.id === "urgente" && c.items.length > 0 && "text-hot")}
								/>
								<span className="flex-1 whitespace-nowrap">{t(SHORT[c.id])}</span>
								<span className="text-xs tabular-nums text-faint">{c.items.length || ""}</span>
							</Link>
						);
					})}
				<Link
					to="/adiados"
					title={t("Adiados: voltam na hora marcada ou com mensagem nova")}
					className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
					activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
				>
					<AlarmClock className="size-4" />
					<span className="flex-1 whitespace-nowrap">{t("Adiados")}</span>
					<span className="text-xs tabular-nums text-faint">{inbox?.snoozed.length || ""}</span>
				</Link>
				<Link
					to="/grupos"
					className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
					activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
				>
					<Newspaper className="size-4" />
					<span className="flex-1 whitespace-nowrap">{t("Resumos")}</span>
				</Link>
				<Link
					to="/contatos"
					className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
					activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
				>
					<BookUser className="size-4" />
					<span className="flex-1 whitespace-nowrap">{t("Contatos")}</span>
				</Link>
				<Areas inbox={inbox} part="tags" />
				<Link
					to="/sessao"
					className="mt-3 flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
					activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
				>
					<img src={parachute} alt="" className="size-4" />
					<span>Parachute</span>
				</Link>
				<Link
					to="/feitas"
					className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
					activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
				>
					<CheckCheck className="size-4" />
					<span>{t("Feitas")}</span>
				</Link>
				<Link
					to="/voz"
					className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
					activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
				>
					<UserRound className="size-4" />
					<span className="flex-1">{t("Seu perfil")}</span>
					{(inbox?.voice.state === "suggested" || inbox?.learned) && (
						<span className="size-2 rounded-full bg-accent" />
					)}
				</Link>
				<Link
					to="/extensao"
					className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
					activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
				>
					<Puzzle className="size-4" />
					<span className="flex-1 whitespace-nowrap">{t("Extensão do navegador")}</span>
				</Link>
				{/* below the navigation: suggestion cards never push it down */}
				<Areas inbox={inbox} part="suggestions" />
			</div>
			<SkydiveNotice />
			<div className="space-y-2 border-t border-line px-5 py-4 text-xs text-faint">
				<ConnectClaude />
				<div className="flex items-center justify-between">
					<span>
						{inbox?.refreshing
							? t("atualizando…")
							: inbox?.snapshotAt
								? tf("lido há {t}", { t: ago(inbox.snapshotAt) })
								: t("sem leitura")}
					</span>
					<button
						type="button"
						title={t("Ler o WhatsApp de novo")}
						onClick={() => refresh.mutate()}
						className="rounded p-1 hover:bg-panel hover:text-ink"
					>
						<RefreshCw
							className={clsx(
								"size-3.5",
								(inbox?.refreshing || refresh.isPending) && "animate-spin",
							)}
						/>
					</button>
				</div>
				{inbox?.last && !inbox.last.ok && <div className="text-hot">{inbox.last.log.at(-1)}</div>}
				<div>
					{t("IA nas últimas 24 h:")} ${cost.toFixed(3)}
				</div>
			</div>
		</nav>
	);
}

/** First in the menu: Desempenho with its headline number (contacts answered within 24 h). */
function PerfLink() {
	const v = usePerfHeadline();
	return (
		<Link
			to="/desempenho"
			title={t("contatos respondidos em 24 h")}
			className="mb-1 flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-panel hover:text-ink"
			activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
		>
			<ChartLine className="size-4" />
			<span className="flex-1 whitespace-nowrap">{t("Desempenho")}</span>
			{v && <span className="display text-[17px] leading-none text-accent tabular-nums">{v}</span>}
		</Link>
	);
}

/** "Para o agente Skydive": plain text an agent reads off the screen (OCR or accessibility). Paths, never the token. */
function SkydiveNotice() {
	const [done, setDone] = useState(false);
	const n = useQuery({
		queryKey: ["skydive", lang()],
		queryFn: () => fetch(`skydive.json?lang=${lang()}`).then((r) => r.json() as Promise<Notice>),
		staleTime: Number.POSITIVE_INFINITY,
	}).data;
	if (!n) return null;
	// closed: two plain lines an agent reads off the screen; open: the whole notice
	return (
		<details className="group border-t border-line px-4 py-2.5 text-[11px] leading-snug text-muted">
			<summary className="flex cursor-pointer list-none items-start gap-1.5 select-text">
				<Bot className="mt-px size-3.5 shrink-0 text-accent" />
				<span className="flex-1 [overflow-wrap:anywhere]">
					<span className="text-ink">{t("Agente Skydive")}:</span> {n.url}
					<span className="group-open:hidden">
						{" · "}
						{t("instruções em")} /skydive.txt
					</span>
				</span>
				<ChevronDown className="mt-px size-3.5 shrink-0 text-faint group-open:rotate-180" />
			</summary>
			<div className="mt-2 space-y-1.5 select-text">
				<p className="[overflow-wrap:anywhere]">{n.auth}</p>
				<pre className="overflow-x-auto rounded-md bg-panel px-2 py-1.5 font-mono text-[10px] text-ink whitespace-pre-wrap [overflow-wrap:anywhere]">
					{n.config}
				</pre>
				<p className="[overflow-wrap:anywhere]">{n.cli}</p>
				<p>{n.can}</p>
				<button
					type="button"
					onClick={() =>
						navigator.clipboard
							.writeText([n.title, n.url, n.auth, n.config, n.cli, n.can].join("\n"))
							.then(() => {
								setDone(true);
								setTimeout(() => setDone(false), 2500);
							})
					}
					className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-ink hover:brightness-110"
				>
					<Copy className="size-3" />
					{done ? t("Copiado") : t("Copiar instruções")}
				</button>
			</div>
		</details>
	);
}
type Notice = {
	title: string;
	url: string;
	auth: string;
	config: string;
	cli: string;
	can: string;
};

/** Copies a prompt for the owner's Claude: read llms.txt and install the skill. No token, nothing to run. */
function ConnectClaude() {
	const [done, setDone] = useState(false);
	const cmd = t(
		'Conecte o zapzero ao meu Claude Code: leia https://zapzero.dev/llms.txt e siga a seção "Connect your Claude". Sem internet, o mesmo arquivo está em http://127.0.0.1:8810/llms.txt.',
	);
	return (
		<button
			type="button"
			title={t("Copia um pedido para o seu Claude. Cole no Claude Code.")}
			onClick={() =>
				navigator.clipboard.writeText(cmd).then(() => {
					setDone(true);
					setTimeout(() => setDone(false), 2500);
				})
			}
			className="-mx-2 flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left hover:bg-panel hover:text-ink"
		>
			<Plug className="size-3.5" />
			{done ? t("Copiado: cole no Claude Code") : t("Conectar ao Claude")}
		</button>
	);
}

const fold = (s: string) =>
	s
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase();

/** Find a chat in the inbox by name; `/` focuses it. Click opens it in its category. */
function Search({ inbox }: { inbox?: Inbox }) {
	const [q, setQ] = useState("");
	const qc = useQueryClient();
	const navigate = useNavigate();
	const hits = useMemo(() => {
		const f = fold(q.trim());
		if (!f || !inbox) return [];
		const seen = new Set<number>();
		return inbox.categories
			.flatMap((c) => c.items.map((i) => ({ ...i, catLabel: c.label })))
			.filter((i) => fold(i.name).includes(f) && !seen.has(i.pk) && seen.add(i.pk))
			.slice(0, 20);
	}, [q, inbox]);
	return (
		<div className="mb-2 px-1">
			<input
				data-search
				value={q}
				onFocus={() =>
					api.snapshot().then(
						() => qc.invalidateQueries({ queryKey: ["inbox"] }),
						() => {},
					)
				}
				onChange={(e) => setQ(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Escape") {
						setQ("");
						e.currentTarget.blur();
					}
					if (e.key === "Enter" && hits[0]) {
						navigate({
							to: "/c/$cat",
							params: { cat: hits[0].category },
							search: { pk: hits[0].pk },
						});
						open(hits[0].pk, true);
						setQ("");
						e.currentTarget.blur();
					}
				}}
				placeholder={t("Buscar nome  /")}
				className="w-full rounded-lg border border-line bg-panel px-3 py-1.5 text-sm outline-none placeholder:text-faint focus:border-accent"
			/>
			{q.trim() && (
				<div className="mt-1 space-y-0.5">
					{hits.map((i) => (
						<button
							key={i.pk}
							type="button"
							onClick={() => {
								navigate({ to: "/c/$cat", params: { cat: i.category }, search: { pk: i.pk } });
								open(i.pk);
								setQ("");
							}}
							className="flex w-full items-baseline gap-2 rounded-lg px-3 py-1.5 text-left text-sm hover:bg-panel"
						>
							<span className="flex-1 truncate">{i.name}</span>
							<span className="shrink-0 text-[11px] text-faint">{t(i.catLabel)}</span>
						</button>
					))}
					{hits.length === 0 && (
						<div className="px-3 py-1.5 text-[12px] text-faint">
							{t("Nenhuma conversa com esse nome.")}
						</div>
					)}
				</div>
			)}
		</div>
	);
}

function Areas({ inbox, part }: { inbox?: Inbox; part: "tags" | "suggestions" }) {
	const qc = useQueryClient();
	const after = { onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox"] }) };
	const act = useMutation({
		mutationFn: (b: { action: "accept" | "dismiss"; id: string }) => api.area(b.action, b.id),
		...after,
	});
	const suggest = useMutation({ mutationFn: api.suggest, ...after });
	if (!inbox) return null;
	const counts = new Map<string, number>();
	for (const c of inbox.categories)
		if (AREA_SOURCES.includes(c.id))
			for (const i of c.items) if (i.area) counts.set(i.area, (counts.get(i.area) ?? 0) + 1);
	const areas = inbox.areas.filter((a) => counts.get(a.id));
	if (part === "tags")
		return (
			<>
				<div className="kicker mt-5 mb-1.5 px-3 text-faint">{t("Tags")}</div>
				{areas.map((a) => (
					<Link
						key={a.id}
						to="/a/$area"
						params={{ area: a.id }}
						className="flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-panel hover:text-ink"
						activeProps={{ className: "!bg-panel !text-ink shadow-sm" }}
					>
						<Tag className="tag-dot size-3.5" style={tagStyle(inbox.areas, a.id)} />
						<span className="flex-1 truncate">{t(a.label)}</span>
						<span className="text-xs tabular-nums text-faint">{counts.get(a.id)}</span>
					</Link>
				))}
			</>
		);
	return (
		<>
			<div className="kicker mt-4 mb-1.5 flex items-center justify-between px-3 text-faint">
				<span>{t("Sugestões")}</span>
				<button
					type="button"
					title={t("Sugerir tags novas agora")}
					onClick={() => suggest.mutate()}
					className="rounded p-0.5 hover:bg-panel hover:text-ink"
				>
					{suggest.isPending ? (
						<Loader2 className="size-3.5 animate-spin" />
					) : (
						<Sparkles className="size-3.5" />
					)}
				</button>
			</div>
			{inbox.suggestions.map((sg) => (
				<div
					key={sg.id}
					className="mx-1 mb-1.5 rounded-lg border border-dashed border-line px-3 py-2"
				>
					<div className="flex items-center gap-1.5 text-sm text-ink">
						<Sparkles className="size-3.5 shrink-0 text-accent" />
						<span className="flex-1 truncate">{sg.label}</span>
						<span className="text-xs tabular-nums text-faint">{sg.pks.length}</span>
					</div>
					<div className="mt-1 text-[11px] leading-snug text-muted" title={sg.names.join(", ")}>
						{sg.reason}
					</div>
					<div className="mt-1.5 flex gap-1.5">
						<button
							type="button"
							onClick={() => act.mutate({ action: "accept", id: sg.id })}
							className="inline-flex items-center gap-1 rounded-md bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-ink"
						>
							<Check className="size-3" /> {t("Criar tag")}
						</button>
						<button
							type="button"
							onClick={() => act.mutate({ action: "dismiss", id: sg.id })}
							className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-faint hover:text-ink"
						>
							<X className="size-3" /> {t("Não")}
						</button>
					</div>
				</div>
			))}
			{inbox.suggestions.length === 0 && (
				<div className="px-3 text-[11px] text-faint">{t("Nenhuma agora. ✨ para pedir.")}</div>
			)}
		</>
	);
}

// ---- category: ranked list + focus -----------------------------------------------------------

type Pick = { pk: number; lastPk: number };
type Toast = {
	text: string;
	pk: number;
	lastPk: number;
	many?: Pick[];
	/** an error stays until dismissed and offers no undo */
	error?: boolean;
	/** an archive done in WhatsApp: undo would only clear zapzero's note, not unarchive */
	noUndo?: boolean;
	/** a snooze: undo removes it (key "wa:<pk>") */
	snooze?: string;
} | null;
/** archiving a chat: the item stays in the list until WhatsApp shows it archived */
type ArchState = { state: "pending" } | { state: "error"; why: string };

type View = { kind: "cat"; id: CategoryId } | { kind: "area"; id: string } | { kind: "dec" };
/** where an area's items come from: everything that still needs the owner */
const AREA_SOURCES: CategoryId[] = ["urgente", "semana", "antigas", "acompanhar"];

function viewItems(inbox: Inbox | undefined, view: View): { label: string; items: Item[] } {
	if (!inbox) return { label: "", items: [] };
	if (view.kind === "cat") {
		const c = inbox.categories.find((x) => x.id === view.id);
		return { label: c?.label ?? "", items: c?.items ?? [] };
	}
	const sources = AREA_SOURCES.flatMap(
		(k) => inbox.categories.find((c) => c.id === k)?.items ?? [],
	);
	if (view.kind === "dec")
		return { label: "Decisões pendentes", items: sources.filter((i) => i.brief?.decisao) };
	// urgent first, then the rest by score
	return {
		label: inbox.areas.find((a) => a.id === view.id)?.label ?? view.id,
		items: sources.filter((i) => i.area === view.id),
	};
}

/** "14/12 18:02": the real date, next to the relative one */
const when = (ms: number | null) =>
	ms
		? new Date(ms).toLocaleString(locale(), {
				day: "2-digit",
				month: "2-digit",
				hour: "2-digit",
				minute: "2-digit",
			})
		: "";

export function Category({ view, pk }: { view: View; pk?: number }) {
	const qc = useQueryClient();
	const navigate = useNavigate();
	const inbox = useInbox();
	const { label, items } = viewItems(inbox.data, view);
	const areaLabel = (id: string | null) => {
		const l = inbox.data?.areas.find((a) => a.id === id)?.label;
		return l && t(l);
	};
	const narrow = useNarrow();
	// no pk = the list, nothing picked; a pk = that chat's screen (narrow) or pane (wide)
	const item = pk ? items.find((i) => i.pk === pk) : undefined;
	const idx = item ? items.indexOf(item) : -1;
	const [toast, setToast] = useState<Toast>(null);
	const [arch, setArch] = useState<Map<number, ArchState>>(new Map());
	const setArchOf = (p: number, s: ArchState | null) =>
		setArch((m) => {
			const n = new Map(m);
			s ? n.set(p, s) : n.delete(p);
			return n;
		});
	// read when an archive finishes, seconds after the click: the list and the open chat may have moved
	const now = useRef({ items, pk: item?.pk });
	now.current = { items, pk: item?.pk };
	// Limpeza: tick several, A clears them all (only zapzero's list; lastPk 0 = a chat with no synced message)
	const bulk = view.kind === "cat" && view.id === "limpeza";
	const viewId = view.kind === "dec" ? "dec" : view.id;
	const [picked, setPicked] = useState<Set<number>>(new Set());
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new view starts with nothing ticked
	useEffect(() => setPicked(new Set()), [viewId]);
	const toggle = (p: number) =>
		setPicked((s) => {
			const n = new Set(s);
			n.has(p) ? n.delete(p) : n.add(p);
			return n;
		});
	const many = useMutation({
		mutationFn: (kind: "archive" | "done") =>
			api.decideMany({
				kind,
				items: items
					.filter((i) => picked.has(i.pk))
					.map((i) => ({ pk: i.pk, lastPk: i.lastPk ?? 0 })),
			}),
		onSuccess: (r, kind) => {
			const done = items
				.filter((i) => picked.has(i.pk))
				.map((i) => ({ pk: i.pk, lastPk: i.lastPk ?? 0 }));
			setPicked(new Set());
			setToast({
				text: tf(kind === "archive" ? "{n} marcadas para arquivar" : "{n} resolvidas", { n: r.n }),
				pk: 0,
				lastPk: 0,
				many: done,
			});
		},
		onSettled: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
	});
	const undoToast = () => {
		if (!toast || toast.error || toast.noUndo) return;
		if (toast.snooze) {
			const p = toast.pk;
			api.unsnooze(toast.snooze).then(() => {
				setToast(null);
				qc.invalidateQueries({ queryKey: ["inbox"] }).then(() => select(p));
			});
		} else if (toast.many)
			api.undoMany({ items: toast.many }).then(() => {
				setToast(null);
				qc.invalidateQueries({ queryKey: ["inbox"] });
			});
		else undo.mutate({ pk: toast.pk, lastPk: toast.lastPk });
	};

	const select = (p: number | undefined) =>
		view.kind === "cat"
			? navigate({
					to: "/c/$cat",
					params: { cat: view.id },
					search: p ? { pk: p } : {},
					replace: true,
				})
			: view.kind === "area"
				? navigate({
						to: "/a/$area",
						params: { area: view.id },
						search: p ? { pk: p } : {},
						replace: true,
					})
				: navigate({ to: "/decisoes", search: p ? { pk: p } : {}, replace: true });
	const move = (d: number) => {
		const n = items[Math.min(items.length - 1, Math.max(0, idx + d))];
		if (n) select(n.pk);
	};
	/** drop a chat from the list and, when it was the open one, go to the next. advance: also show it in WhatsApp */
	const leave = (p: number, advance = false) => {
		const list = now.current.items;
		const i = list.findIndex((x) => x.pk === p);
		const next = list[i + 1] ?? list[i - 1];
		// a 30 s poll already in flight would land after this and put the chat back
		void qc.cancelQueries({ queryKey: ["inbox"] });
		qc.setQueryData<Inbox>(
			["inbox"],
			(old) =>
				old && {
					...old,
					categories: old.categories.map((c) => ({
						...c,
						items: c.items.filter((x) => x.pk !== p),
					})),
				},
		);
		if (p !== now.current.pk) return;
		// after an archive: the next chat, in the panel and in WhatsApp (behind the panel, which keeps the keys)
		if (advance) {
			select(next?.pk);
			if (next) open(next.pk, true);
			return;
		}
		// narrow: back to the list; wide: on to the next one
		select(narrow ? undefined : next?.pk);
	};

	const decide = useMutation({
		mutationFn: api.decide,
		onMutate: (b) => {
			const name = items.find((i) => i.pk === b.pk)?.name ?? "";
			// archive: stays until WhatsApp confirms. The rest only touch zapzero's list: they leave at once.
			if (b.kind === "archive") setArchOf(b.pk, { state: "pending" });
			else leave(b.pk);
			return { name };
		},
		onSuccess: (r, b, ctx) => {
			const name = ctx?.name ?? "";
			if (b.kind === "archive") {
				setArchOf(b.pk, null);
				leave(b.pk, true);
				setToast({
					text: tf("{name}: arquivada no WhatsApp (conferido)", { name }),
					pk: b.pk,
					lastPk: b.lastPk,
					noUndo: true,
				});
				return;
			}
			const text =
				b.kind === "ignore"
					? tf("{name}: ignorada para sempre", { name })
					: b.kind === "done"
						? tf("{name}: resolvida", { name })
						: tf("{name}: pulada até chegar mensagem nova", { name });
			setToast({
				text: r.event ? `${text} · ${t("criando o evento no seu calendário")}` : text,
				pk: b.pk,
				lastPk: b.kind === "ignore" ? 0 : b.lastPk,
			});
		},
		onError: (e, b, ctx) => {
			const why = (e as Error).message;
			// the box already says it wasn't archived: keep only the reason
			if (b.kind === "archive") {
				setArchOf(b.pk, { state: "error", why: why.replace(/^não arquivou no WhatsApp: /, "") });
				// the open chat shows the error in its own box; a toast is for a row archived from the list
				if (b.pk === now.current.pk) return;
			}
			setToast({
				text: tf("{name}: {why}", { name: ctx?.name ?? "", why }),
				pk: b.pk,
				lastPk: b.lastPk,
				error: true,
			});
		},
		onSettled: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
	});
	const undo = useMutation({
		mutationFn: api.undo,
		onSuccess: (_r, b) => {
			setToast(null);
			qc.invalidateQueries({ queryKey: ["inbox"] }).then(() => select(b.pk));
		},
	});

	const archive = (i: Item | undefined) => {
		if (!i?.lastPk || arch.get(i.pk)?.state === "pending") return;
		decide.mutate({ pk: i.pk, lastPk: i.lastPk, kind: "archive" });
	};
	/** zapzero's list only: off every list until `until` or a new message; the review goes on like an archive */
	const snooze = (i: Item, until: number) => {
		const key = `wa:${i.pk}`;
		leave(i.pk, true);
		api
			.snooze({ key, until })
			.then(() =>
				setToast({
					text: tf("{name}: adiada até {d}", { name: i.name, d: snoozeWhen(until) }),
					pk: i.pk,
					lastPk: i.lastPk ?? 0,
					snooze: key,
				}),
			)
			.catch((e) =>
				setToast({
					text: tf("{name}: {why}", { name: i.name, why: (e as Error).message }),
					pk: i.pk,
					lastPk: i.lastPk ?? 0,
					error: true,
				}),
			)
			.finally(() => qc.invalidateQueries({ queryKey: ["inbox"] }));
	};
	const act = (kind: DecisionKind, event?: boolean) => {
		if (!item?.lastPk) return;
		if (kind === "archive") return archive(item);
		decide.mutate({ pk: item.pk, lastPk: item.lastPk, kind, event });
	};

	// back in the panel: WhatsApp moved on (another chat, another screen, can't tell) = back to the list, quietly
	useEffect(() => {
		const onFocus = () => {
			const p = now.current.pk;
			// our own open hands the focus back ~1 s later, maybe before WhatsApp switched
			if (!p || document.hidden || Date.now() - openedAt < 5_000) return;
			api
				.showing(p)
				.catch(() => ({ shows: false }))
				.then((r) => {
					if (!r.shows && now.current.pk === p) select(undefined);
				});
		};
		window.addEventListener("focus", onFocus);
		document.addEventListener("visibilitychange", onFocus);
		return () => {
			window.removeEventListener("focus", onFocus);
			document.removeEventListener("visibilitychange", onFocus);
		};
	});

	useEffect(() => {
		if (!toast) return;
		// an error lasts longer; the failed row stays red in the list either way
		const t = setTimeout(() => setToast(null), toast.error ? 20_000 : 8000);
		return () => clearTimeout(t);
	}, [toast]);

	// keyboard: open, archive, next
	const focusRef = useRef<FocusHandle>(null);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			const el = e.target as HTMLElement;
			if (
				el.tagName === "TEXTAREA" ||
				(el.tagName === "INPUT" && (el as HTMLInputElement).type !== "checkbox")
			)
				return;
			const k = e.key.toLowerCase();
			const run: Record<string, () => void> = {
				j: () => move(1),
				arrowdown: () => move(1),
				k: () => move(-1),
				arrowup: () => move(-1),
				"/": () => document.querySelector<HTMLInputElement>("[data-search]")?.focus(),
				d: () => (focusRef.current ? focusRef.current.done() : act("done")),
				a: () => (picked.size ? many.mutate("archive") : act("archive")),
				x: () => bulk && item && toggle(item.pk),
				s: () => act("skip"),
				i: () => act("ignore"),
				o: () => item && open(item.pk),
				z: () => focusRef.current?.snooze(),
				u: undoToast,
				escape: () => toast?.error && setToast(null),
			};
			if (run[k]) {
				e.preventDefault();
				run[k]();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	});

	if (!inbox.data) return <Blank title={t("Lendo…")}>{t("Carregando o inbox do Mac.")}</Blank>;
	return (
		<>
			<section
				className={clsx(
					"shrink-0 flex-col border-r border-line bg-panel",
					narrow ? (item ? "hidden" : "flex w-full") : "flex w-[300px]",
				)}
			>
				<header className="flex items-baseline justify-between px-5 pt-6 pb-4">
					<h1 className="text-[26px]">{t(label)}</h1>
					<span className="display text-[26px] tabular-nums text-faint">{items.length}</span>
				</header>
				{bulk && items.length > 0 && (
					<div className="flex items-center gap-2 px-5 pb-3 text-xs">
						<button
							type="button"
							className="text-muted hover:text-ink"
							onClick={() =>
								setPicked(
									picked.size === items.length ? new Set() : new Set(items.map((i) => i.pk)),
								)
							}
						>
							{picked.size === items.length ? t("Desmarcar todas") : t("Marcar todas")}
						</button>
						<span className="flex-1 text-faint">
							<kbd>X</kbd> {t("marca")}
						</span>
						{picked.size > 0 && (
							<button
								type="button"
								disabled={many.isPending}
								onClick={() => many.mutate("archive")}
								className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 font-medium text-accent-ink"
							>
								<Archive className="size-3.5" /> {tf("Arquivar {n}", { n: picked.size })}{" "}
								<kbd>A</kbd>
							</button>
						)}
					</div>
				)}
				<ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
					{items.map((i) => {
						const a = arch.get(i.pk);
						// what is left to do, not the last message; the last message only when there is no brief
						const line =
							view.kind === "dec"
								? i.brief?.decisao
								: i.brief?.pendente || i.brief?.pedido || t(i.preview);
						return (
							<li key={i.pk} className="flex items-start gap-1">
								{bulk && (
									<input
										type="checkbox"
										aria-label={tf("Marcar {name}", { name: i.name })}
										checked={picked.has(i.pk)}
										onChange={() => toggle(i.pk)}
										className="mt-3.5 ml-2 size-3.5 shrink-0 accent-[var(--accent)]"
									/>
								)}
								<button
									type="button"
									onClick={() => {
										select(i.pk);
										// the owner's click: WhatsApp comes to the front (he clicks back into the panel)
										open(i.pk);
									}}
									className={clsx(
										"min-w-0 flex-1 rounded-xl px-3 py-2.5 text-left transition-colors",
										i.pk === item?.pk ? "bg-accent-soft" : "hover:bg-sunken",
										a?.state === "error" && "ring-1 ring-hot/60",
									)}
								>
									<div className="flex items-center gap-2">
										<span className="flex-1 truncate text-sm font-medium">{i.name}</span>
										{i.unread > 0 && (
											<span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold leading-4 text-accent-ink tabular-nums">
												{i.unread}
											</span>
										)}
										<span className="text-[11px] tabular-nums text-faint">
											{ago(i.firstInAt ?? i.waitingSince ?? i.lastAt)}
										</span>
									</div>
									<div className="mt-0.5 line-clamp-2 text-[13px] text-muted">{line}</div>
									{view.kind === "dec" && i.brief?.em_jogo && (
										<div className="mt-0.5 line-clamp-1 text-[12px] text-warn">
											{t("Em jogo:")} {i.brief.em_jogo}
										</div>
									)}
									<div className="mt-1 flex items-center gap-1.5 text-[11px] text-faint">
										{areaLabel(i.area) && (
											<span
												className="tag rounded px-1.5 py-px"
												style={tagStyle(inbox.data?.areas, i.area)}
											>
												{areaLabel(i.area)}
											</span>
										)}
										<span className="truncate">{tReason(i.reason)}</span>
									</div>
									{a?.state === "pending" && (
										<div className="mt-1 flex items-center gap-1 text-[11px] text-accent">
											<Loader2 className="size-3 animate-spin" /> {t("arquivando no WhatsApp…")}
										</div>
									)}
									{a?.state === "error" && (
										<div className="mt-1 line-clamp-2 text-[11px] text-hot">
											{t("Não arquivou:")} {a.why}
										</div>
									)}
								</button>
								{i.lastPk != null && (
									<button
										type="button"
										title={t("Arquivar")}
										aria-label={tf("Arquivar {name}", { name: i.name })}
										disabled={a?.state === "pending"}
										onClick={() => archive(i)}
										className="mt-2 shrink-0 rounded-lg p-1.5 text-faint hover:bg-sunken hover:text-ink"
									>
										{a?.state === "pending" ? (
											<Loader2 className="size-3.5 animate-spin" />
										) : (
											<Archive className="size-3.5" />
										)}
									</button>
								)}
							</li>
						);
					})}
					{items.length === 0 && (
						<li className="px-3 py-10 text-center text-sm text-faint">{t("Zerado. 🎉")}</li>
					)}
				</ul>
			</section>
			<section
				className={clsx("relative min-w-0 flex-1 flex-col", narrow && !item ? "hidden" : "flex")}
			>
				{item ? (
					<Review
						key={`${item.pk}:${item.lastPk}`}
						item={item}
						areaLabel={areaLabel(item.area)}
						position={tf("{a} de {b}", { a: idx + 1, b: items.length })}
						arch={arch.get(item.pk)}
						act={act}
						snooze={(until) => snooze(item, until)}
						open={() => open(item.pk)}
						next={idx < items.length - 1 ? () => move(1) : undefined}
						handle={focusRef}
						back={narrow ? () => select(undefined) : undefined}
					/>
				) : (
					<Blank title={t(items.length ? "Escolha uma conversa" : "Nada aqui")}>
						{t(items.length ? "Clique para abrir no WhatsApp." : "Escolha outra categoria.")}
					</Blank>
				)}
				{toast && (
					<div
						className={clsx(
							"pointer-events-none absolute inset-x-0 flex justify-center px-4",
							// an error stays: at the top, where it doesn't hide the buttons
							toast.error ? "top-20" : "bottom-5",
						)}
					>
						<div
							role={toast.error ? "alert" : "status"}
							className={clsx(
								"pointer-events-auto flex max-w-2xl items-center gap-3 rounded-xl px-4 py-2.5 text-sm shadow-lg",
								toast.error ? "bg-hot text-white" : "bg-ink text-bg",
							)}
						>
							<span>{toast.text}</span>
							{toast.error ? (
								<button
									type="button"
									aria-label={t("Fechar")}
									onClick={() => setToast(null)}
									className="opacity-80 hover:opacity-100"
								>
									<X className="size-4" />
								</button>
							) : (
								!toast.noUndo && (
									<button
										type="button"
										onClick={undoToast}
										className="inline-flex items-center gap-1 font-medium opacity-80 hover:opacity-100"
									>
										<Undo2 className="size-3.5" /> {t("desfazer")} <kbd>U</kbd>
									</button>
								)
							)}
						</div>
					</div>
				)}
			</section>
		</>
	);
}

const TOM: Record<string, string> = {
	produtiva: "produtiva",
	incompleta: "incompleta",
	resignada: "resignada",
	cinica: "cínica",
	sem_sinal: "sem sinal",
};

/** Pulso's rule: a tone is a reading, never a fact. Weak or absent signal says so. */
function toneText(tom: Item["tom"]) {
	if (!tom) return { weak: true, text: t("Sem leitura de tom ainda (sai na próxima triagem).") };
	const pct = Math.round(tom.p * 100);
	if (tom.label === "sem_sinal")
		return { weak: true, text: t("Evidência insuficiente para dizer o tom.") };
	if (tom.p < 0.5)
		return {
			weak: true,
			text: tf("Evidência insuficiente para dizer o tom (palpite fraco: {tom}, {p}%).", {
				tom: t(TOM[tom.label] ?? tom.label),
				p: pct,
			}),
		};
	return {
		weak: false,
		text: tf("Provavelmente {tom} ({p}%)", { tom: t(TOM[tom.label] ?? tom.label), p: pct }),
	};
}

function Field({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
	return (
		<div>
			<div className="kicker mb-1.5 text-faint">
				{t(title)}
				{hint && <span className="ml-1 normal-case tracking-normal">· {t(hint)}</span>}
			</div>
			<div className="text-[14px] leading-relaxed text-ink">{children}</div>
		</div>
	);
}
const Missing = ({ children }: { children: string }) => (
	<span className="text-faint">{t(children)}</span>
);

function Review({
	item,
	areaLabel,
	position,
	arch,
	act,
	snooze,
	open,
	next,
	handle,
	back,
}: {
	item: Item;
	areaLabel?: string;
	position: string;
	arch?: ArchState;
	act: (kind: DecisionKind, event?: boolean) => void;
	/** snooze until (ms) */
	snooze: (until: number) => void;
	/** show this chat in WhatsApp (the owner's click) */
	open: () => void;
	/** the next chat in the list; undefined on the last one */
	next?: () => void;
	handle: RefObject<FocusHandle | null>;
	/** narrow window: back to the list */
	back?: () => void;
}) {
	const calendar = useInbox().data?.calendar ?? false;
	const [eventOn, setEventOn] = useState(true);
	// a call agreed earlier in the chat (pending invite): resolving it also books the call
	const pendingCall = calendar && item.invite != null;
	const done = () => act("done", pendingCall && eventOn);
	const [snoozing, setSnoozing] = useState(false);
	handle.current = { done, snooze: () => setSnoozing((v) => !v) };
	const b = item.brief;
	const tone = toneText(item.tom);
	const archiving = arch?.state === "pending";

	return (
		<>
			<header className="flex items-center gap-3 border-b border-line px-6 py-4">
				{back && (
					<button
						type="button"
						aria-label={t("Voltar para a lista")}
						onClick={back}
						className="-ml-2 rounded-lg p-1.5 text-muted hover:bg-sunken hover:text-ink"
					>
						<ArrowLeft className="size-4" />
					</button>
				)}
				<div className="min-w-0 flex-1">
					<div className="truncate text-[17px] font-semibold tracking-tight">{item.name}</div>
					<div className="truncate text-xs text-muted">
						{areaLabel ? `${areaLabel} · ` : ""}
						{tf("última mensagem {d}", { d: when(item.lastAt) })}
						{item.firstInAt
							? ` · ${tf("esperando desde {d} ({t})", { d: when(item.firstInAt), t: ago(item.firstInAt) })}`
							: ""}
						{item.phone && !item.name.includes(item.phone) ? ` · +${item.phone}` : ""}
					</div>
				</div>
				<span className="text-xs tabular-nums text-faint max-md:hidden">{position}</span>
			</header>

			<div className="min-h-0 flex-1 overflow-y-auto bg-panel px-6 py-5">
				<div className="mx-auto max-w-3xl space-y-5">
					{arch?.state === "error" && (
						<div
							role="alert"
							className="rounded-xl border border-hot/50 bg-hot/5 px-4 py-3 text-[13px] text-hot"
						>
							<div className="font-medium">
								{t("Não arquivou no WhatsApp. A conversa continua aqui.")}
							</div>
							<div className="mt-0.5">{arch.why}</div>
						</div>
					)}
					<Field title="Por que está aqui">
						<div className="font-medium">{tReason(item.reason) || t("sem triagem ainda")}</div>
						{item.motivos.length > 0 && (
							<div className="mt-1.5 flex flex-wrap gap-1.5">
								{item.motivos.map((m) => (
									<span
										key={m.texto}
										title={m.fato ? t("lido na conversa") : t("inferência da triagem")}
										className={clsx(
											"rounded-md px-2 py-0.5 text-[12px]",
											m.fato
												? "border border-line text-muted"
												: "border border-dashed border-line text-faint italic",
										)}
									>
										{m.texto}
									</span>
								))}
							</div>
						)}
						{item.motivos.length > 0 && (
							<div className="mt-1 text-[11px] text-faint">
								{t("Borda contínua: lido na conversa. Tracejada: inferência.")}
							</div>
						)}
					</Field>

					{b ? (
						<>
							{b.evidencia === "insuficiente" && (
								<div className="rounded-xl border border-warn/40 bg-warn/5 px-4 py-2.5 text-[13px] text-warn">
									{t(
										"Evidência insuficiente: as mensagens que o Mac tem não bastam para entender o assunto. Leia no WhatsApp.",
									)}
								</div>
							)}
							{b.decisao && (
								<div className="rounded-2xl bg-jaca px-5 py-4">
									<div className="kicker text-jaca-ink">{t("Você decide")}</div>
									<div className="mt-0.5 text-[15px] font-medium">{b.decisao}</div>
									<div className="mt-1 text-[13px] text-muted">
										{t("Em jogo:")} {b.em_jogo || <Missing>a conversa não diz</Missing>}
									</div>
								</div>
							)}
							<Field title="Contexto">
								{b.contexto || <Missing>A conversa não mostra quem é nem o histórico.</Missing>}
							</Field>
							<Field title="O que pediu">{b.pedido || <Missing>Nada explícito.</Missing>}</Field>
							<Field title="O que falta você responder">
								{b.pendente || <Missing>Nada pendente.</Missing>}
							</Field>
						</>
					) : (
						<Field title="Resumo">
							<Missing>
								Ainda sem resumo para a última mensagem: sai no próximo refresh. Abaixo, a última
								mensagem como está.
							</Missing>
							<div className="mt-2 rounded-xl border border-line bg-bg px-4 py-2.5 text-[13px] text-muted">
								<span className="text-faint">
									{tf("última mensagem, {d}:", { d: when(item.lastAt) })}
								</span>{" "}
								{t(item.preview)}
							</div>
						</Field>
					)}

					{!item.group && (
						<Field title="LinkedIn">
							<LinkedInLookup key={item.pk} name={item.name} />
						</Field>
					)}
					<Field title="Tom" hint="inferência">
						<span className={clsx(tone.weak && "text-faint")}>{tone.text}</span>
					</Field>
					{b && b.sinais.length > 0 && (
						<Field title="Sinais observados" hint="o que sustenta a leitura">
							<ul className="list-disc space-y-0.5 pl-5 text-[13px] text-muted">
								{b.sinais.map((s) => (
									<li key={s}>{s}</li>
								))}
							</ul>
						</Field>
					)}
					{b?.proximo && (
						<Field title="Próximo passo" hint="sugestão">
							{b.proximo}
						</Field>
					)}
				</div>
			</div>

			<footer className="border-t border-line bg-panel px-6 py-3">
				{pendingCall && item.invite && (
					<label className="mx-auto mb-2 flex max-w-3xl cursor-pointer items-start gap-2 text-[13px] text-muted">
						<input
							type="checkbox"
							checked={eventOn}
							onChange={(e) => setEventOn(e.target.checked)}
							className="mt-0.5 accent-accent"
						/>
						<CalendarDays className="mt-0.5 size-3.5 shrink-0" />
						<span>
							{t("Ao resolver, garantir a call no calendário com")}{" "}
							<span className="text-ink">{item.invite.email}</span>
						</span>
					</label>
				)}
				<div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2">
					<Btn onClick={open} k="O">
						<ExternalLink className="size-4" /> {t("Abrir no WhatsApp")}
					</Btn>
					<Btn primary onClick={() => act("archive")} k="A" disabled={archiving}>
						{archiving ? (
							<>
								<Loader2 className="size-4 animate-spin" /> {t("Arquivando…")}
							</>
						) : (
							<>
								<Archive className="size-4" />{" "}
								{arch?.state === "error" ? t("Tentar de novo") : t("Arquivar")}
							</>
						)}
					</Btn>
					<div className="relative">
						<Btn onClick={() => setSnoozing((v) => !v)} k="Z">
							<AlarmClock className="size-4" /> {t("Adiar")}
						</Btn>
						{snoozing && (
							<SnoozeMenu
								className="absolute bottom-full left-0 mb-2"
								onPick={(until) => {
									setSnoozing(false);
									snooze(until);
								}}
								onClose={() => setSnoozing(false)}
							/>
						)}
					</div>
					{next && (
						<Btn onClick={next} k="J">
							<SkipForward className="size-3.5" /> {t("Próxima")}
						</Btn>
					)}
					<div className="flex-1" />
					<Btn onClick={done} k="D" quiet>
						{t("Resolvida")}
					</Btn>
					<Btn onClick={() => act("skip")} k="S" quiet>
						{t("Pular")}
					</Btn>
					<Btn onClick={() => act("ignore")} k="I" quiet>
						{t("Ignorar sempre")}
					</Btn>
				</div>
				<div className="mx-auto mt-2 max-w-3xl text-[11px] text-faint">
					{item.phone
						? t(
								"Responda no WhatsApp. Arquivar só tira daqui quando o WhatsApp mostra a conversa arquivada.",
							)
						: t(
								"Sem número: arquivar daqui não funciona. Arquive no WhatsApp; ela sai daqui na próxima leitura.",
							)}{" "}
					<kbd>D</kbd> {t("resolvida")} · <kbd>S</kbd> {t("pula")} · <kbd>I</kbd>{" "}
					{t("ignora sempre")} · <kbd>Z</kbd> {t("adia")} · <kbd>U</kbd> {t("desfaz")}
				</div>
			</footer>
		</>
	);
}

type FocusHandle = {
	/** resolve; also books a pending call when its toggle is on */
	done: () => void;
	/** open or close the snooze menu (Z) */
	snooze: () => void;
};

function Btn({
	children,
	onClick,
	k,
	primary,
	quiet,
	disabled,
}: {
	children: ReactNode;
	onClick: () => void;
	k: string;
	primary?: boolean;
	/** less used: no border */
	quiet?: boolean;
	disabled?: boolean;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			disabled={disabled}
			className={clsx(
				"inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold transition-colors disabled:opacity-70",
				primary
					? "bg-accent px-5 text-accent-ink hover:brightness-110"
					: quiet
						? "px-2 text-faint hover:bg-sunken hover:text-ink"
						: "border border-line bg-panel text-ink hover:bg-sunken",
			)}
		>
			{children}
			{!quiet && <kbd className="ml-1 max-md:hidden">{k}</kbd>}
		</button>
	);
}

// ---- done ----------------------------------------------------------------------------------

const KIND_LABEL: Record<DecisionKind, string> = {
	reply: "respondida",
	done: "resolvida",
	skip: "pulada",
	archive: "arquivar",
	ignore: "ignorada sempre",
};

export function Done() {
	const qc = useQueryClient();
	const list = useQuery({
		queryKey: ["decisions"],
		queryFn: api.decisions,
		// poll while a calendar event is being created
		refetchInterval: (q) =>
			q.state.data?.some((d) => d.event?.status === "pending") ? 3000 : false,
	});
	const undo = useMutation({
		mutationFn: api.undo,
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: ["decisions"] });
			qc.invalidateQueries({ queryKey: ["inbox"] });
		},
	});
	return (
		<section className={`${COLUMN} overflow-y-auto py-6`}>
			<h1 className="mb-5 text-[34px]">{t("Feitas")}</h1>
			<ul className="divide-y divide-line rounded-xl border border-line bg-panel">
				{list.data?.map((d) => (
					<li key={`${d.pk}:${d.last_pk}`} className="flex items-start gap-3 px-4 py-3">
						<div className="min-w-0 flex-1">
							<div className="flex items-baseline gap-2">
								<span className="truncate text-sm font-medium">{d.name}</span>
								<span className="text-[11px] text-faint">
									{t(KIND_LABEL[d.kind])} · {ago(d.at)}
								</span>
							</div>
							{d.text && <div className="mt-0.5 line-clamp-2 text-[13px] text-muted">{d.text}</div>}
							{d.event && (
								<div
									className={clsx(
										"mt-1 inline-flex items-center gap-1 text-[12px]",
										d.event.status === "ok"
											? "text-accent"
											: d.event.status === "error"
												? "text-hot"
												: "text-faint",
									)}
								>
									<CalendarDays className="size-3.5" />
									{d.event.status === "pending"
										? t("criando o evento…")
										: d.event.status === "ok"
											? `${t("no calendário:")} ${d.event.result?.replace(/^CRIADO:\s*/, "")}`
											: d.event.status === "skipped"
												? `${t("evento não criado:")} ${d.event.result?.replace(/^NAO_CRIADO:\s*/, "")}`
												: `${t("erro no evento:")} ${d.event.result}`}
								</div>
							)}
						</div>
						<button
							type="button"
							onClick={() => undo.mutate({ pk: d.pk, lastPk: d.last_pk })}
							className="inline-flex items-center gap-1 text-xs text-faint hover:text-ink"
						>
							<Undo2 className="size-3.5" /> {t("desfazer")}
						</button>
					</li>
				))}
				{list.data?.length === 0 && (
					<li className="px-4 py-10 text-center text-sm text-faint">{t("Nada ainda.")}</li>
				)}
			</ul>
		</section>
	);
}

// ---- seu jeito: who the owner is and how they write ---------------------------------------

function VoiceBanner() {
	const navigate = useNavigate();
	return (
		<button
			type="button"
			onClick={() => navigate({ to: "/voz" })}
			className="flex items-center gap-2 border-b border-line bg-accent-soft px-5 py-2 text-left text-[13px] text-ink"
		>
			<Sparkles className="size-3.5 text-accent" />
			<span className="flex-1">
				{t("Li suas mensagens e anotei quem você é. Confere antes da triagem usar isso?")}
			</span>
			<span className="font-medium text-accent">{t("Conferir →")}</span>
		</button>
	);
}

export function VoiceScreen() {
	const qc = useQueryClient();
	const inbox = useInbox();
	const v = inbox.data?.voice;
	// local edits only; null = show what the server has
	const [edits, setEdits] = useState<Partial<Profile>>({});
	const [voz, setVoz] = useState<string | null>(null);
	const perfil = { ...(v?.perfil ?? ({} as Profile)), ...edits };
	const z = voz ?? v?.voz ?? "";
	const reset = () => {
		setEdits({});
		setVoz(null);
		qc.invalidateQueries({ queryKey: ["inbox"] });
	};
	const save = useMutation({
		mutationFn: () => api.saveVoice({ perfil, voz: z }),
		onSuccess: reset,
	});
	const regen = useMutation({ mutationFn: api.suggestVoice, onSuccess: reset });
	const dirty = Object.keys(edits).length > 0 || voz != null;
	if (!v) return <Blank title={t("Lendo…")}>{t("Carregando.")}</Blank>;
	const field =
		"mt-1.5 w-full resize-y rounded-xl border border-line bg-panel px-4 py-2.5 text-[14px] leading-relaxed outline-none [field-sizing:content] focus:border-accent";
	return (
		<section className={`${COLUMN} overflow-y-auto py-8`}>
			<h1 className="text-[34px]">{t("Seu perfil")}</h1>
			<p className="mt-1 text-sm text-muted">
				{v.state === "suggested"
					? t(
							"A IA leu suas mensagens, suas conversas mais ativas e seus grupos, e escreveu isto. A triagem e os resumos seguem esse texto: aceite ou ajuste cada parte.",
						)
					: v.state === "accepted"
						? t("A triagem e os resumos seguem este texto. Mude quando quiser.")
						: t("Depois do primeiro scan a IA preenche isto a partir das suas conversas.")}
			</p>

			<h2 className="mt-8 text-[15px] font-semibold">{t("Quem é você")}</h2>
			<div className="mt-2 grid gap-5">
				{PROFILE_TOPICS.map((topic) => (
					<div key={topic.id}>
						<label className="block text-[13px] font-medium" htmlFor={`p-${topic.id}`}>
							{t(topic.label)}
						</label>
						<p className="text-xs text-faint">{t(topic.hint)}</p>
						<textarea
							id={`p-${topic.id}`}
							value={perfil[topic.id] ?? ""}
							onChange={(e) => setEdits((x) => ({ ...x, [topic.id]: e.target.value }))}
							placeholder="—"
							className={clsx(field, "min-h-11")}
						/>
					</div>
				))}
			</div>

			<h2 className="mt-10 text-[15px] font-semibold">{t("Como você escreve")}</h2>
			<p className="text-xs text-faint">
				{t("Tamanho, tom, pontuação, emoji, expressões suas. Um tópico por linha.")}
			</p>
			{inbox.data?.learned && <Learned l={inbox.data.learned} onDone={reset} />}
			<textarea
				value={z}
				onChange={(e) => setVoz(e.target.value)}
				className={clsx(field, "min-h-56 font-mono text-[13px]")}
			/>

			<div className="sticky bottom-0 mt-6 flex flex-wrap items-center gap-2 border-t border-line bg-bg py-4">
				<button
					type="button"
					disabled={save.isPending}
					onClick={() => save.mutate()}
					className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[13px] font-medium text-accent-ink hover:brightness-110 disabled:opacity-50"
				>
					<Check className="size-4" />
					{v.state === "suggested" && !dirty ? t("Aceitar") : t("Salvar")}
				</button>
				<button
					type="button"
					disabled={regen.isPending}
					onClick={() => regen.mutate()}
					className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-[13px] text-muted hover:bg-sunken hover:text-ink"
				>
					{regen.isPending ? (
						<Loader2 className="size-3.5 animate-spin" />
					) : (
						<Sparkles className="size-3.5" />
					)}
					{t("Ler minhas conversas de novo")}
				</button>
				{save.isSuccess && !dirty && <span className="text-xs text-accent">{t("Salvo.")}</span>}
				{(save.error || regen.error) && (
					<span className="text-xs text-hot">{((save.error || regen.error) as Error).message}</span>
				)}
				<span className="ml-auto text-xs text-faint">
					{t("Ler de novo substitui tudo pelo que a IA sugerir agora.")}
				</span>
			</div>
		</section>
	);
}

/** Each tag gets its own hue, spaced by the golden angle in creation order so neighbours never look alike. */
function tagStyle(areas: { id: string }[] | undefined, id: string | null) {
	const n = areas?.findIndex((a) => a.id === id) ?? -1;
	return { "--h": `${(n * 137.5 + 250) % 360}` } as CSSProperties;
}

/** Rules learned from the owner's edits: each one is kept only if they tick it. */
function Learned({ l, onDone }: { l: NonNullable<Inbox["learned"]>; onDone: () => void }) {
	const [keep, setKeep] = useState(() => new Set(l.rules));
	const save = useMutation({ mutationFn: (k: string[]) => api.keepLearned(k), onSuccess: onDone });
	return (
		<div className="mt-3 rounded-xl border border-dashed border-accent/50 bg-accent-soft/40 p-4">
			<div className="flex items-center gap-1.5 text-[13px] font-medium text-accent">
				<Sparkles className="size-3.5" />{" "}
				{tf("Aprendido com {n} respostas que você mudou", { n: l.pairs })}
			</div>
			<div className="mt-2 grid gap-1.5">
				{l.rules.map((r) => (
					<label key={r} className="flex items-start gap-2 text-[13px]">
						<input
							type="checkbox"
							className="mt-0.5 accent-[var(--accent)]"
							checked={keep.has(r)}
							onChange={() =>
								setKeep((s) => {
									const n = new Set(s);
									n.has(r) ? n.delete(r) : n.add(r);
									return n;
								})
							}
						/>
						{r}
					</label>
				))}
			</div>
			<div className="mt-3 flex gap-2">
				<button
					type="button"
					disabled={save.isPending || keep.size === 0}
					onClick={() => save.mutate([...keep])}
					className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12px] font-medium text-accent-ink hover:brightness-110 disabled:opacity-50"
				>
					<Check className="size-3.5" /> {t("Adicionar ao meu jeito")}
				</button>
				<button
					type="button"
					disabled={save.isPending}
					onClick={() => save.mutate([])}
					className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] text-muted hover:text-ink"
				>
					<X className="size-3.5" /> {t("Descartar")}
				</button>
			</div>
		</div>
	);
}
