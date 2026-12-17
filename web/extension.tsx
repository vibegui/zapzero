// Extensão do navegador: the zapzero extension in Comet asks LinkedIn with the owner's own session (server/linkedin.ts).
// This screen installs and pairs it; LinkedInLookup is the "Buscar no LinkedIn" action in a chat.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, FolderOpen, Link2, Loader2, Search } from "lucide-react";
import { useState } from "react";
import { ago, api, type Profile, type SearchHit } from "./api.ts";
import { COLUMN } from "./app.tsx";
import { t, tf } from "./i18n.ts";

const BTN =
	"inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] text-muted hover:bg-sunken hover:text-ink disabled:opacity-60";

export function ExtensionScreen() {
	const qc = useQueryClient();
	const s = useQuery({ queryKey: ["ext"], queryFn: api.extStatus, refetchInterval: 3000 }).data;
	const pair = useMutation({
		mutationFn: api.extPair,
		onSuccess: () => qc.invalidateQueries({ queryKey: ["ext"] }),
	});
	const reveal = useMutation({ mutationFn: api.extReveal });
	const [copied, setCopied] = useState(false);
	const state = !s
		? "…"
		: s.connected
			? t("Conectada")
			: s.paired
				? tf("Desconectada · vista há {t}", { t: s.lastSeen ? ago(s.lastSeen) : "—" })
				: t("Não pareada");
	return (
		<section className={`${COLUMN} overflow-y-auto py-8`}>
			<h1 className="text-[34px]">{t("Extensão do navegador")}</h1>
			<p className="mt-1 text-sm text-muted">
				{t(
					"Traz o LinkedIn de quem está na conversa: cargo, empresa, experiência. A extensão faz no seu navegador, com o seu login, as mesmas chamadas que o site do LinkedIn faz, só quando você pede. O cookie fica no navegador; o zapzero recebe só o resultado.",
				)}
			</p>

			<div className="mt-6 rounded-2xl border border-line bg-panel px-5 py-4 text-[13px]">
				<div className="flex flex-wrap items-center gap-x-6 gap-y-1">
					<span>
						<span className="text-faint">{t("Extensão")}:</span> <b>{state}</b>
						{s?.version ? ` · v${s.version}` : ""}
					</span>
					<span>
						<span className="text-faint">LinkedIn:</span>{" "}
						<b>
							{s?.loggedIn == null
								? "—"
								: s.loggedIn
									? t("logado")
									: t("não logado: entre em linkedin.com no Comet")}
						</b>
					</span>
					<span>
						<span className="text-faint">{t("Hoje")}:</span>{" "}
						{tf("{n} de {max} chamadas", { n: s?.today ?? 0, max: s?.perDay ?? 0 })}
					</span>
				</div>
				{s?.backoffUntil && (
					<div className="mt-2 text-hot">
						{tf("LinkedIn pediu para parar: pausado até {t}", {
							t: new Date(s.backoffUntil).toLocaleTimeString(),
						})}
					</div>
				)}
			</div>

			<ol className="mt-6 list-decimal space-y-3 pl-5 text-[14px]">
				<li>
					{t("No Comet, abra")} <code className="rounded bg-sunken px-1">comet://extensions</code>{" "}
					{t("(ou")} <code className="rounded bg-sunken px-1">chrome://extensions</code>
					{t(") e ligue o Modo do desenvolvedor, no canto de cima.")}
				</li>
				<li>
					{t("Clique em Carregar sem compactação (Load unpacked) e escolha a pasta")}{" "}
					<code className="rounded bg-sunken px-1 [overflow-wrap:anywhere]">
						{s?.dir ?? "extension/"}
					</code>
					<div className="mt-2 flex flex-wrap gap-2">
						<button
							type="button"
							className={BTN}
							disabled={!s?.dir}
							onClick={() => reveal.mutate()}
						>
							<FolderOpen className="size-3.5" />
							{t("Mostrar no Finder")}
						</button>
						<button
							type="button"
							className={BTN}
							disabled={!s?.dir}
							onClick={() =>
								navigator.clipboard.writeText(s?.dir ?? "").then(() => {
									setCopied(true);
									setTimeout(() => setCopied(false), 2500);
								})
							}
						>
							<Copy className="size-3.5" />
							{copied ? t("Copiado") : t("Copiar caminho")}
						</button>
					</div>
				</li>
				<li>
					{t(
						"Pareie: o botão abre uma página do zapzero no Comet e a extensão se conecta sozinha.",
					)}
					<div className="mt-2">
						<button
							type="button"
							disabled={pair.isPending}
							onClick={() => pair.mutate()}
							className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-accent-ink hover:brightness-110 disabled:opacity-60"
						>
							<Link2 className="size-3.5" />
							{s?.paired ? t("Parear de novo") : t("Parear")}
						</button>
					</div>
				</li>
				<li>
					{t(
						"Esteja logado no LinkedIn no Comet. Pronto: em cada conversa aparece Buscar no LinkedIn.",
					)}
				</li>
			</ol>

			<p className="mt-6 text-xs text-faint">
				{tf(
					"Para proteger a sua conta: só busca quando você ou o seu agente pede, no máximo 1 chamada a cada 3 s e {max} por dia, guarda as respostas por 7 dias e para por horas se o LinkedIn reclamar.",
					{ max: s?.perDay ?? 100 },
				)}
			</p>
		</section>
	);
}

/** "Buscar no LinkedIn" in a chat: searches the contact's name on click, results inline, a click fetches one profile. */
export function LinkedInLookup({ name }: { name: string }) {
	const [q, setQ] = useState(name);
	const [open, setOpen] = useState(false);
	const search = useMutation({ mutationFn: api.liSearch });
	const profile = useMutation({ mutationFn: api.liProfile });
	if (!open)
		return (
			<button type="button" className={BTN} onClick={() => setOpen(true)}>
				<Search className="size-3.5" />
				{t("Buscar no LinkedIn")}
			</button>
		);
	return (
		<div className="space-y-2 text-[13px]">
			<form
				className="flex gap-2"
				onSubmit={(e) => {
					e.preventDefault();
					profile.reset();
					search.mutate(q);
				}}
			>
				<input
					value={q}
					onChange={(e) => setQ(e.target.value)}
					className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 py-1.5"
				/>
				<button type="submit" className={BTN} disabled={search.isPending || q.trim().length < 2}>
					{search.isPending ? (
						<Loader2 className="size-3.5 animate-spin" />
					) : (
						<Search className="size-3.5" />
					)}
					{t("Buscar no LinkedIn")}
				</button>
			</form>
			{search.error && <div className="text-hot">{search.error.message}</div>}
			{search.data && search.data.data.length === 0 && (
				<div className="text-faint">{t("Ninguém com esse nome.")}</div>
			)}
			{search.data?.data.map((h: SearchHit) => (
				<button
					type="button"
					key={h.url ?? h.name}
					disabled={!h.id || profile.isPending}
					onClick={() => h.id && profile.mutate(h.id)}
					className="block w-full rounded-lg border border-line px-3 py-2 text-left hover:bg-sunken"
				>
					<div className="font-medium">{h.name}</div>
					<div className="text-muted">{[h.headline, h.location].filter(Boolean).join(" · ")}</div>
					{h.mutual != null && (
						<div className="text-faint">{tf("{n} conexões em comum", { n: h.mutual })}</div>
					)}
				</button>
			))}
			{profile.isPending && <Loader2 className="size-4 animate-spin text-faint" />}
			{profile.error && <div className="text-hot">{profile.error.message}</div>}
			{profile.data && <ProfileCard p={profile.data.data} />}
		</div>
	);
}

function ProfileCard({ p }: { p: Profile }) {
	const span = (a: string | null, b: string | null) => `${a ?? "?"} – ${b ?? t("atual")}`;
	return (
		<div className="rounded-xl border border-line bg-bg px-4 py-3">
			<div className="text-[15px] font-medium">
				{p.url ? (
					<a href={p.url} target="_blank" rel="noreferrer" className="hover:underline">
						{p.name}
					</a>
				) : (
					p.name
				)}
			</div>
			<div className="text-muted">
				{[p.headline, p.location, p.industry].filter(Boolean).join(" · ")}
			</div>
			{p.experience.length > 0 && (
				<>
					<div className="kicker mt-3 text-faint">{t("Experiência")}</div>
					<ul className="mt-1 space-y-0.5">
						{p.experience.slice(0, 8).map((r) => (
							<li key={`${r.title}${r.company}${r.start}`}>
								<b>{r.title}</b> · {r.company}{" "}
								<span className="text-faint">{span(r.start, r.end)}</span>
							</li>
						))}
					</ul>
				</>
			)}
			{p.education.length > 0 && (
				<>
					<div className="kicker mt-3 text-faint">{t("Formação")}</div>
					<ul className="mt-1 space-y-0.5">
						{p.education.map((e) => (
							<li key={`${e.school}${e.start}`}>
								<b>{e.school}</b>
								{[e.degree, e.field].filter(Boolean).length
									? ` · ${[e.degree, e.field].filter(Boolean).join(", ")}`
									: ""}{" "}
								<span className="text-faint">{span(e.start, e.end)}</span>
							</li>
						))}
					</ul>
				</>
			)}
		</div>
	);
}
