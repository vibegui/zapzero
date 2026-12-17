import { Head } from "~/components/ui";

/** @titleBy title */
export interface Role {
	/** @title Cargo */
	title: string;
	/** @title Empresa */
	company: string;
	/** @title Período */
	period?: string;
}

/** @titleBy title */
export interface Step {
	/** @title Título */
	title: string;
	/** @title Texto */
	text: string;
}

export interface Props {
	/** @title Rótulo */
	kicker?: string;
	/** @title Título */
	title?: string;
	/** @title Segunda linha (mais clara) */
	dim?: string;
	/** @title Comando no mock */
	call?: string;
	/** @title Nome no mock (fictício) */
	name?: string;
	/** @title Cargo e empresa no mock (fictício) */
	headline?: string;
	/** @title Linha de detalhe no mock (fictício) */
	meta?: string;
	/** @title Título da lista de experiência */
	historyTitle?: string;
	/** @title Experiência no mock (fictícia) */
	history?: Role[];
	/** @title Rodapé do mock */
	footnote?: string;
	/** @title Passos */
	steps?: Step[];
	/** @title Nota final */
	note?: string;
}

/** Browser extension: LinkedIn context on who is in a chat, through the owner's own login. */
export default function Linkedin({
	kicker = "Extensão do navegador",
	title = "",
	dim = "",
	call = "",
	name = "",
	headline = "",
	meta = "",
	historyTitle = "",
	history = [],
	footnote = "",
	steps = [],
	note = "",
}: Props) {
	return (
		<section className="block wrap" id="linkedin">
			<Head kicker={kicker} title={title} dim={dim} />
			<div className="areas">
				<div className="voice-mock li-mock">
					{call ? <p className="li-call">{call}</p> : null}
					<h3>{name}</h3>
					<p className="li-headline">{headline}</p>
					{meta ? <p className="li-meta">{meta}</p> : null}
					{history.length ? <p className="voice-label">{historyTitle}</p> : null}
					<ul className="li-history">
						{history.map((r) => (
							<li key={r.title + r.company}>
								<b>{r.title}</b> · {r.company}
								{r.period ? <span>{r.period}</span> : null}
							</li>
						))}
					</ul>
					{footnote ? <p className="li-foot">{footnote}</p> : null}
				</div>
				<ol className="voice-steps">
					{steps.map((s, i) => (
						<li key={s.title}>
							<span className="num">{String(i + 1).padStart(2, "0")}</span>
							<div>
								<h3>{s.title}</h3>
								<p>{s.text}</p>
							</div>
						</li>
					))}
				</ol>
			</div>
			{note ? <p className="credit">{note}</p> : null}
		</section>
	);
}
