// Você (#/voce): everything about the owner and the setup, one page instead of a popover. Seu perfil, the
// browser extension, Parachute, Claude, the last read of WhatsApp, the AI spend, the tags and the agent's note.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { clsx } from "clsx";
import {
	Bot,
	ChartLine,
	ChevronDown,
	ChevronRight,
	Copy,
	Plug,
	Puzzle,
	RefreshCw,
	Tag,
	UserRound,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { ago, api, type Inbox } from "./api.ts";
import { AREA_SOURCES, COLUMN, tagStyle, useInbox } from "./app.tsx";
import { lang, t, tf } from "./i18n.ts";
import parachute from "./parachute.png";
import { usePerfHeadline } from "./stats.tsx";

const row =
	"flex items-center gap-3 px-4 py-3 text-[14px] text-ink hover:bg-sunken first:rounded-t-xl last:rounded-b-xl";

function Group({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section aria-label={title} className="mt-8">
			<h2 className="mb-2 text-[13px] font-semibold text-muted">{title}</h2>
			<div className="divide-y divide-line rounded-xl border border-line bg-panel">{children}</div>
		</section>
	);
}

export function YouScreen() {
	const inbox = useInbox().data;
	const qc = useQueryClient();
	const refresh = useMutation({
		mutationFn: api.refresh,
		onSuccess: () => setTimeout(() => qc.invalidateQueries({ queryKey: ["inbox"] }), 1500),
	});
	const perf = usePerfHeadline();
	const cost = inbox?.spend24h.reduce((s, x) => s + x.cost, 0) ?? 0;
	const dot = inbox?.voice.state === "suggested" || !!inbox?.learned;
	const go = (Icon: typeof Plug | string, label: string, sub: string, extra?: ReactNode) => (
		<>
			{typeof Icon === "string" ? (
				<img src={Icon} alt="" className="size-4 shrink-0" />
			) : (
				<Icon className="size-4 shrink-0 text-muted" />
			)}
			<span className="min-w-0 flex-1">
				<span className="block">{label}</span>
				<span className="block truncate text-[12.5px] text-muted">{sub}</span>
			</span>
			{extra}
			<ChevronRight className="size-4 shrink-0 text-faint" />
		</>
	);
	return (
		<section aria-labelledby="you-title" className="min-w-0 flex-1 overflow-y-auto">
			<div className={clsx(COLUMN, "py-8")}>
				<h1 id="you-title" className="text-[34px]">
					{t("Você")}
				</h1>
				<p className="mt-1 text-sm text-muted">
					{t("Seu perfil, a extensão, o Parachute, o Claude e como o zapzero está lendo.")}
				</p>

				<Group title={t("Você e o zapzero")}>
					<Link to="/voz" className={row}>
						{go(
							UserRound,
							t("Seu perfil"),
							t("quem você é e como escreve: a triagem segue isso"),
							dot && <span className="size-2 rounded-full bg-accent" title={t("novo")} />,
						)}
					</Link>
					<Link to="/desempenho" className={row}>
						{go(
							ChartLine,
							t("Desempenho"),
							t("contatos respondidos em 24 h"),
							perf && <span className="display text-[17px] text-accent tabular-nums">{perf}</span>,
						)}
					</Link>
					<Link to="/extensao" className={row}>
						{go(Puzzle, t("Extensão do navegador"), t("LinkedIn com a sua sessão"))}
					</Link>
				</Group>

				<Group title={t("Agentes")}>
					<Link to="/sessao" className={row}>
						{go(parachute, "Parachute", t("sua sessão com o Skydive: tempo e cota da semana"))}
					</Link>
					<ConnectClaude className={row} />
					<SkydiveNotice />
				</Group>

				<Group title={t("Leitura")}>
					<div className="flex items-center gap-3 px-4 py-3 text-[14px]">
						<RefreshCw
							className={clsx(
								"size-4 shrink-0 text-muted",
								(inbox?.refreshing || refresh.isPending) && "animate-spin",
							)}
						/>
						<span className="min-w-0 flex-1">
							<span className="block">
								{inbox?.refreshing
									? t("atualizando…")
									: inbox?.snapshotAt
										? tf("lido há {t}", { t: ago(inbox.snapshotAt) })
										: t("sem leitura")}
							</span>
							{inbox?.last && !inbox.last.ok && (
								<span className="block text-[12.5px] text-hot">{inbox.last.log.at(-1)}</span>
							)}
						</span>
						<button
							type="button"
							onClick={() => refresh.mutate()}
							className="rounded-full border border-line px-3 py-1.5 text-[13px] font-semibold hover:bg-sunken"
						>
							{t("Ler o WhatsApp de novo")}
						</button>
					</div>
					<div className="flex items-center gap-3 px-4 py-3 text-[14px]">
						<span className="flex-1">{t("IA nas últimas 24 h")}</span>
						<span className="tabular-nums text-muted">${cost.toFixed(3)}</span>
					</div>
				</Group>

				<Tags inbox={inbox} />
			</div>
		</section>
	);
}

/** The areas the triage tagged, with what is waiting in each: each opens its list (/a/<id>). */
function Tags({ inbox }: { inbox?: Inbox }) {
	if (!inbox) return null;
	const counts = new Map<string, number>();
	for (const c of inbox.categories)
		if (AREA_SOURCES.includes(c.id))
			for (const i of c.items) if (i.area) counts.set(i.area, (counts.get(i.area) ?? 0) + 1);
	const areas = inbox.areas.filter((a) => counts.get(a.id));
	if (!areas.length) return null;
	return (
		<Group title={t("Tags")}>
			{areas.map((a) => (
				<Link key={a.id} to="/a/$area" params={{ area: a.id }} className={row}>
					<Tag className="tag-dot size-4 shrink-0" style={tagStyle(inbox.areas, a.id)} />
					<span className="flex-1 truncate">{t(a.label)}</span>
					<span className="text-[13px] tabular-nums text-muted">{counts.get(a.id)}</span>
					<ChevronRight className="size-4 shrink-0 text-faint" />
				</Link>
			))}
		</Group>
	);
}

/** Copies a prompt for the owner's Claude: read llms.txt and install the skill. No token, nothing to run. */
function ConnectClaude({ className }: { className: string }) {
	const [done, setDone] = useState(false);
	const cmd = t(
		'Conecte o zapzero ao meu Claude Code: leia https://zapzero.dev/llms.txt e siga a seção "Connect your Claude". Sem internet, o mesmo arquivo está em http://127.0.0.1:8810/llms.txt.',
	);
	return (
		<button
			type="button"
			onClick={() =>
				navigator.clipboard.writeText(cmd).then(() => {
					setDone(true);
					setTimeout(() => setDone(false), 2500);
				})
			}
			className={clsx(className, "w-full text-left")}
		>
			<Plug className="size-4 shrink-0 text-muted" />
			<span className="min-w-0 flex-1">
				<span className="block">
					{done ? t("Copiado: cole no Claude Code") : t("Conectar ao Claude")}
				</span>
				<span className="block truncate text-[12.5px] text-muted">
					{t("Copia um pedido para o seu Claude. Cole no Claude Code.")}
				</span>
			</span>
			<Copy className="size-4 shrink-0 text-faint" />
		</button>
	);
}

type Notice = {
	title: string;
	url: string;
	auth: string;
	config: string;
	cli: string;
	can: string;
	screens?: string;
};

/** "Para o agente Skydive": plain text an agent reads off the screen (OCR or accessibility). Paths, never the token. */
export function SkydiveNotice({ open = false }: { open?: boolean }) {
	const [done, setDone] = useState(false);
	const n = useQuery({
		queryKey: ["skydive", lang()],
		queryFn: () => fetch(`skydive.json?lang=${lang()}`).then((r) => r.json() as Promise<Notice>),
		staleTime: Number.POSITIVE_INFINITY,
	}).data;
	if (!n) return null;
	// closed: two plain lines an agent reads off the screen; open: the whole notice
	return (
		<details
			open={open}
			aria-label={n.title}
			className="group px-4 py-3 text-[12.5px] leading-snug text-muted"
		>
			<summary className="flex cursor-pointer list-none items-start gap-3 select-text">
				<Bot className="mt-px size-4 shrink-0 text-accent" />
				<span className="flex-1 [overflow-wrap:anywhere]">
					<span className="block text-[14px] text-ink">{n.title}</span>
					{n.url}
					<span className="group-open:hidden">
						{" · "}
						{t("instruções em")} /skydive.txt
					</span>
				</span>
				<ChevronDown className="mt-px size-4 shrink-0 text-faint group-open:rotate-180" />
			</summary>
			<div className="mt-2 space-y-1.5 pl-7 select-text">
				<p className="[overflow-wrap:anywhere]">{n.auth}</p>
				<pre className="overflow-x-auto rounded-md bg-sunken px-2 py-1.5 font-mono text-[11px] text-ink whitespace-pre-wrap [overflow-wrap:anywhere]">
					{n.config}
				</pre>
				<p className="[overflow-wrap:anywhere]">{n.cli}</p>
				<p>{n.can}</p>
				{n.screens && <p className="[overflow-wrap:anywhere]">{n.screens}</p>}
				<button
					type="button"
					onClick={() =>
						navigator.clipboard
							.writeText(
								[n.title, n.url, n.auth, n.config, n.cli, n.can, n.screens]
									.filter(Boolean)
									.join("\n"),
							)
							.then(() => {
								setDone(true);
								setTimeout(() => setDone(false), 2500);
							})
					}
					className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-2.5 py-1 text-[12px] font-medium text-accent-ink hover:brightness-110"
				>
					<Copy className="size-3" />
					{done ? t("Copiado") : t("Copiar instruções")}
				</button>
			</div>
		</details>
	);
}
