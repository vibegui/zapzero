import { DecoRootLayout } from "@decocms/tanstack";
import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, useRouterState } from "@tanstack/react-router";
// Inlined: no render-blocking stylesheet request.
import appCss from "../styles/app.css?inline";

// Self-hosted Phudu (titles) and Inter (text), both OFL, as on decocms.com; Archivo stays for the panel mock. Kept out of app.css: Vite rewrites url() inside
// ?inline CSS and the SSR build chokes on a public-dir path there (same as circulei).
const FONT =
	'@font-face{font-family:Archivo;font-style:normal;font-weight:300 900;font-stretch:62% 125%;font-display:swap;src:url(/fonts/archivo-latin.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}' +
	'@font-face{font-family:"Inter Variable";font-style:normal;font-weight:100 900;font-display:swap;src:url(/fonts/inter-latin.woff2) format("woff2")}' +
	'@font-face{font-family:Phudu;font-style:normal;font-weight:300 900;font-display:swap;src:url(/fonts/phudu-latin.woff2) format("woff2")}';

const TITLE = "zapzero · Todos os seus inboxes numa fila só";
const DESCRIPTION =
	"Centraliza, classifica e ordena as conversas de todos os seus inboxes: WhatsApp, Gmail e deco.chat. Feito pro Skydive, com o Parachute junto.";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
	head: ({ matches }) => {
		// Parachute's page is forest end to end: iOS paints its bars from theme-color and html/body.
		const forest = matches.some((m) => m.pathname.endsWith("/parachute"));
		return {
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
			{ title: TITLE },
			{ name: "description", content: DESCRIPTION },
			// iOS paints its bars from this and from html/body (see app.css).
			...(forest
				? [{ name: "theme-color", content: "#07401a" }]
				: [
						{ name: "theme-color", content: "#faf7ea", media: "(prefers-color-scheme: light)" },
						// TanStack's head keeps one meta per name (the last); HTML compares theme-color without case,
						// so a second spelling keeps both the light and the dark one.
						{ name: "Theme-Color", content: "#0a0a09", media: "(prefers-color-scheme: dark)" },
					]),
			{ property: "og:title", content: TITLE },
			{ property: "og:description", content: DESCRIPTION },
		],
		links: [
			{
				rel: "preload",
				href: "/fonts/phudu-latin.woff2",
				as: "font",
				type: "font/woff2",
				crossOrigin: "anonymous",
			},
			{
				rel: "icon",
				href: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#07401a"/><circle cx="16" cy="16" r="7" fill="none" stroke="#d0ec1a" stroke-width="3"/></svg>')}`,
			},
		],
		styles: [
			{ children: FONT + appCss },
			...(forest ? [{ children: "html,body{background:#07401a;color:#faf7ea;color-scheme:dark}" }] : []),
		],
		};
	},
	component: Root,
});

function Root() {
	const path = useRouterState({ select: (s) => s.location.pathname });
	return <DecoRootLayout siteName="zapzero" lang={path.startsWith("/en") ? "en" : "pt-BR"} />;
}
