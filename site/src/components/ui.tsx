import type { ReactNode } from "react";

/** Section opener: small label, big title, optional second line in a quieter tone. */
export function Head({
	kicker,
	title,
	dim,
	id,
}: {
	kicker?: string;
	title: string;
	dim?: string;
	id?: string;
}) {
	return (
		<header className="head" id={id}>
			{kicker ? <p className="kicker">{kicker}</p> : null}
			<h2 className="title">
				{title}
				{dim ? <span className="dim"> {dim}</span> : null}
			</h2>
		</header>
	);
}

export function Key({ children, big }: { children: ReactNode; big?: boolean }) {
	return <kbd className={big ? "key big" : "key"}>{children}</kbd>;
}

export function Logo() {
	return (
		<span className="logo">
			<img src="/favicon.svg?v=3" alt="" width="28" height="28" />
			zapzero
		</span>
	);
}
