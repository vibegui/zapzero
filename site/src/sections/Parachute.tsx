export interface Point {
	/** @title Título */
	title: string;
	/** @title Texto */
	body: string;
}

export interface Props {
	/** @title Rótulo acima do título */
	eyebrow?: string;
	/** @title Título */
	title?: string;
	/** @title Subtítulo */
	subtitle?: string;
	/** @title Timer de exemplo (mm:ss) */
	clock?: string;
	/** @title Linha da cota (exemplo) */
	quota?: string;
	/** @title Alerta de exemplo (caju) */
	alert?: string;
	/** @title Botão principal */
	ctaLabel?: string;
	/** @title Link do botão principal */
	ctaHref?: string;
	/** @title Nota abaixo do botão */
	ctaNote?: string;
	/** @title Link para o zapzero: rótulo */
	homeLabel?: string;
	/** @title Link para o zapzero */
	homeHref?: string;
	/** @title O que ele faz */
	points?: Point[];
	/** @title Garantias */
	promises?: string[];
}

/** Parachute's page: the giant timer in Phudu on forest, the week's %, caju for the alert. */
export default function Parachute({
	eyebrow = "",
	title = "Seu Skydive dura a semana toda.",
	subtitle = "",
	clock = "47:12",
	quota = "",
	alert = "",
	ctaLabel = "Baixar pro Mac",
	ctaHref = "",
	ctaNote = "",
	homeLabel = "",
	homeHref = "",
	points = [],
	promises = [],
}: Props) {
	return (
		<main className="pc">
			<div className="wrap">
				<nav className="pc-top">
					<span className="pc-brand">
						<img src="/parachute.png" alt="" width="28" height="28" />
						Parachute
					</span>
					{homeLabel && homeHref ? (
						<a href={homeHref} className="pc-home">
							{homeLabel}
						</a>
					) : null}
				</nav>
				<section className="pc-hero">
					{eyebrow ? <p className="pc-eyebrow">{eyebrow}</p> : null}
					<h1 className="pc-title">{title}</h1>
					{subtitle ? <p className="pc-sub">{subtitle}</p> : null}
					<div className="pc-hud" aria-hidden="true">
						<div className="pc-clock">{clock}</div>
						{quota ? <p className="pc-quota">{quota}</p> : null}
						{alert ? <p className="pc-alert">{alert}</p> : null}
					</div>
					{ctaHref ? (
						<a className="pc-cta" href={ctaHref}>
							{ctaLabel}
						</a>
					) : null}
					{ctaNote ? <p className="pc-note">{ctaNote}</p> : null}
				</section>
				{points.length ? (
					<section className="pc-points">
						{points.map((p) => (
							<article key={p.title}>
								<h2>{p.title}</h2>
								<p>{p.body}</p>
							</article>
						))}
					</section>
				) : null}
				{promises.length ? (
					<ul className="pc-promises">
						{promises.map((p) => (
							<li key={p}>{p}</li>
						))}
					</ul>
				) : null}
			</div>
		</main>
	);
}
