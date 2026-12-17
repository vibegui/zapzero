// LinkedIn through the owner's own browser: the zapzero extension (extension/) runs the GETs LinkedIn's web app makes
// (Voyager), with the owner's session, and posts the JSON back. This file is the pure part: which paths to ask for,
// the limiter that protects the owner's account, the job queue, and the JSON -> plain fields normalization.
// The cookie never comes here: the extension reads it and sends it to linkedin.com only.

export const LI_CFG = {
	/** at least this long between two LinkedIn requests */
	gapMs: Number(process.env.ZAP_LINKEDIN_GAP_MS ?? 3000),
	/** LinkedIn requests per local day */
	perDay: Number(process.env.ZAP_LINKEDIN_PER_DAY ?? 300),
	/** after a 429 / 999 / challenge, nothing goes to LinkedIn for this long */
	backoffMs: Number(process.env.ZAP_LINKEDIN_BACKOFF_H ?? 6) * 3_600_000,
	/** cached answers are reused this long */
	ttlMs: Number(process.env.ZAP_LINKEDIN_TTL_DAYS ?? 7) * 86_400_000,
};
export type LiCfg = typeof LI_CFG;

// ---- limiter: pure state, persisted by the caller --------------------------------------------

export type Limit = { day: string; count: number; lastAt: number; backoffUntil: number };
export const LIMIT0: Limit = { day: "", count: 0, lastAt: 0, backoffUntil: 0 };
const dayOf = (ms: number) => new Date(ms).toLocaleDateString("sv"); // local YYYY-MM-DD

/** why nothing may go to LinkedIn now (null = it may), for `need` more requests */
export function blocked(l: Limit, now: number, cfg: LiCfg, need = 1): string | null {
	if (now < l.backoffUntil)
		return `rate limited: LinkedIn asked to slow down, zapzero pauses until ${new Date(l.backoffUntil).toLocaleString("sv")}`;
	const used = l.day === dayOf(now) ? l.count : 0;
	if (used + need > cfg.perDay) return `rate limited: daily cap reached (${used}/${cfg.perDay})`;
	return null;
}

/** ms to wait before the next request (the gap) */
export const gapWait = (l: Limit, now: number, cfg: LiCfg) =>
	Math.max(0, l.lastAt + cfg.gapMs - now);

/** n requests went out; `limited` = LinkedIn answered 429 / 999 / challenge */
export function record(l: Limit, now: number, n: number, limited: boolean, cfg: LiCfg): Limit {
	const day = dayOf(now);
	return {
		day,
		count: (l.day === day ? l.count : 0) + n,
		lastAt: n > 0 ? now : l.lastAt,
		backoffUntil: limited ? now + cfg.backoffMs : l.backoffUntil,
	};
}

// ---- queue: jobs wait for the extension's long poll ------------------------------------------

/** What the extension runs: GET each path on https://www.linkedin.com in order, stop at the first 2xx. */
export type Job = { id: string; paths: string[]; gapMs: number };
/** What it posts back. error: not_logged_in | rate_limited | challenge | forbidden | http_<n> | network */
export type JobResult = { status: number; requests: number; data?: unknown; error?: string };

type Waiting = { job: Job; done: (r: JobResult) => void; timer: ReturnType<typeof setTimeout> };

export class Queue {
	pending: Waiting[] = [];
	running = new Map<string, Waiting>();

	/** resolves with the extension's result, or { error: "timeout" } */
	add(paths: string[], gapMs: number, timeoutMs = 90_000): Promise<JobResult> {
		const job = { id: crypto.randomUUID(), paths, gapMs };
		return new Promise((resolve) => {
			const w: Waiting = {
				job,
				done: resolve,
				timer: setTimeout(() => {
					this.pending = this.pending.filter((x) => x !== w);
					this.running.delete(job.id);
					resolve({ status: 0, requests: 0, error: "timeout" });
				}, timeoutMs),
			};
			this.pending.push(w);
		});
	}

	/** next job for the extension (one at a time: none while one runs) */
	take(): Job | undefined {
		if (this.running.size > 0) return undefined;
		const w = this.pending.shift();
		if (w) this.running.set(w.job.id, w);
		return w?.job;
	}

	/** false = unknown or timed-out job */
	finish(id: string, r: JobResult): boolean {
		const w = this.running.get(id);
		if (!w) return false;
		this.running.delete(id);
		clearTimeout(w.timer);
		w.done(r);
		return true;
	}
}

// ---- paths ---------------------------------------------------------------------------------

/** Rest.li wants ( ) , : escaped inside values too: encodeURIComponent leaves ( ) ! ' * as they are. */
const rli = (s: string) =>
	encodeURIComponent(s).replace(
		/[!'()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
	);

// The id of LinkedIn's own search query changes when they ship; override without a rebuild.
const SEARCH_QUERY_ID =
	process.env.ZAP_LINKEDIN_SEARCH_QUERY_ID ??
	"voyagerSearchDashClusters.b0928897b71bd00a5a7291755dcd64f0";

export type Kind = "people" | "companies";

/** search: the web app's search page query, then the typeahead if that one is gone */
export function searchPaths(q: string, kind: Kind): string[] {
	const type = kind === "people" ? "PEOPLE" : "COMPANIES";
	return [
		`/voyager/api/graphql?variables=(start:0,origin:GLOBAL_SEARCH_HEADER,query:(keywords:${rli(q)},flagshipSearchIntent:SEARCH_SRP,queryParameters:List((key:resultType,value:List(${type}))),includeFiltersInResponse:false))&queryId=${SEARCH_QUERY_ID}`,
		`/voyager/api/typeahead/hitsV2?keywords=${rli(q)}&origin=OTHER&q=type&type=${kind === "people" ? "PEOPLE" : "COMPANY"}`,
	];
}

/** a profile URL, a vanity name (/in/<this>) or a member id (ACoAA…) -> the id; null = not a person */
export function profileId(input: string): string | null {
	const s = input.trim();
	const m = s.match(/linkedin\.com\/in\/([^/?#]+)/i);
	const id = m ? decodeURIComponent(m[1]!) : s.replace(/^urn:li:fsd?_?profile:/, "");
	return /^[\w\-À-ÿ%.]{2,100}$/.test(id) ? id : null;
}

/** one profile, with positions and education in the same answer; the older endpoint if that one is gone */
export const profilePaths = (id: string) => [
	`/voyager/api/identity/dash/profiles?q=memberIdentity&memberIdentity=${rli(id)}&decorationId=com.linkedin.voyager.dash.deco.identity.profile.FullProfileWithEntities-93`,
	`/voyager/api/identity/profiles/${rli(id)}/profileView`,
];

// ---- normalization -------------------------------------------------------------------------
// Voyager answers {data, included[]} (normalized JSON). Entities are told apart by their fields, not by $type,
// so both the dash and the older schema read the same.

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
const txt = (x: unknown) => (isObj(x) ? str(x.text) : str(x));
const included = (raw: unknown): Obj[] =>
	isObj(raw) && Array.isArray(raw.included) ? raw.included.filter(isObj) : [];

export type SearchHit = {
	name: string;
	headline: string | null;
	location: string | null;
	url: string | null;
	/** what linkedin_profile takes */
	id: string | null;
	mutual: number | null;
	mutualText: string | null;
	/** people: profile photo URL (signed, expires) */
	photo?: string | null;
	/** companies: logo URL (signed, expires) */
	logo?: string | null;
};

// originalImageReference is the private upload (www.linkedin.com/dms/prv, 401 without the cookie): skip it too
const BG = /background|cover|original/i;
/** The first Voyager vectorImage {rootUrl, artifacts} under x, following urn references into `included` (but not
 * into background/cover/original images), as a URL: the largest artifact up to 400px wide, else the smallest one above. */
export function image(x: unknown, all: Obj[], seen = new Set<unknown>()): string | null {
	if (typeof x === "string") {
		const e = x.startsWith("urn:li:") ? all.find((i) => i.entityUrn === x) : undefined;
		return e ? image(e, all, seen) : null;
	}
	if (!x || typeof x !== "object" || seen.has(x)) return null;
	seen.add(x);
	if (Array.isArray(x)) {
		for (const y of x) {
			const u = image(y, all, seen);
			if (u) return u;
		}
		return null;
	}
	const o = x as Obj;
	// search answers rootUrl "" with absolute segments
	const root = typeof o.rootUrl === "string" ? o.rootUrl : null;
	if (root != null && Array.isArray(o.artifacts)) {
		const arts = o.artifacts
			.filter((a): a is Obj => isObj(a) && typeof a.width === "number")
			.sort((a, b) => (a.width as number) - (b.width as number));
		const a = arts.filter((a) => (a.width as number) <= 400).at(-1) ?? arts[0];
		const seg = a && str(a.fileIdentifyingUrlPathSegment);
		return seg ? root + seg : null;
	}
	for (const [k, v] of Object.entries(o)) {
		if (k === "entityUrn" || BG.test(k)) continue;
		const u = image(v, all, seen);
		if (u) return u;
	}
	return null;
}
const pic = (kind: Kind, url: string | null) =>
	kind === "people" ? { photo: url } : { logo: url };

const vanity = (url: string | null) => url?.match(/\/(?:in|company)\/([^/?#]+)/)?.[1] ?? null;
const clean = (url: unknown) => str(url)?.split("?")[0] ?? null;

/** "2 mutual connections", "Ana and 12 other mutual connections", "Ana e mais 12 conexões em comum" */
export function mutualCount(t: string | null): number | null {
	const n = t?.match(/(\d+)/)?.[1];
	if (!t || !/mutual|comum|en común/i.test(t)) return null;
	if (!n) return 1; // "Ana is a mutual connection"
	return Number(n) + (/other|outr|mais|más/i.test(t) ? 1 : 0);
}

export function normalizeSearch(raw: unknown, kind: Kind, limit = 10): SearchHit[] {
	const path = kind === "people" ? "/in/" : "/company/";
	const all = included(raw);
	// search page: one view model per hit (title, subtitles, link, insights)
	let hits: SearchHit[] = all
		.filter((e) => txt(e.title) && str(e.navigationUrl)?.includes(path))
		.map((e) => {
			const url = clean(e.navigationUrl);
			const insights = Array.isArray(e.insightsResolutionResults)
				? e.insightsResolutionResults.filter(isObj)
				: [];
			const mutualText =
				insights
					.map((i) => (isObj(i.simpleInsight) ? txt(i.simpleInsight.title) : null))
					.find((x) => x && mutualCount(x) != null) ?? null;
			return {
				name: txt(e.title)!,
				headline: txt(e.primarySubtitle),
				location: txt(e.secondarySubtitle),
				url,
				id: vanity(url),
				mutual: mutualCount(mutualText),
				mutualText,
				...pic(kind, image(e.image, all)),
			};
		});
	// typeahead: mini profiles / mini companies
	if (hits.length === 0)
		hits = all
			.map((e): SearchHit | null => {
				if (kind === "people" && str(e.firstName) && str(e.publicIdentifier)) {
					const id = str(e.publicIdentifier)!;
					return {
						name: [str(e.firstName), str(e.lastName)].filter(Boolean).join(" "),
						headline: str(e.occupation) ?? str(e.headline),
						location: null,
						url: `https://www.linkedin.com/in/${id}/`,
						id,
						mutual: null,
						mutualText: null,
						photo: image(e.picture, all),
					};
				}
				if (kind === "companies" && str(e.name) && str(e.universalName)) {
					const id = str(e.universalName)!;
					return {
						name: str(e.name)!,
						headline: null,
						location: null,
						url: `https://www.linkedin.com/company/${id}/`,
						id,
						mutual: null,
						mutualText: null,
						logo: image(e.logo, all),
					};
				}
				return null;
			})
			.filter((x): x is SearchHit => x != null);
	const seen = new Set<string>();
	return hits
		.filter((h) => !seen.has(h.url ?? h.name) && seen.add(h.url ?? h.name))
		.slice(0, limit);
}

export type Role = {
	title: string | null;
	company: string | null;
	location: string | null;
	start: string | null;
	end: string | null;
};
export type School = {
	school: string | null;
	degree: string | null;
	field: string | null;
	start: string | null;
	end: string | null;
};
export type Profile = {
	name: string;
	headline: string | null;
	location: string | null;
	industry: string | null;
	url: string | null;
	id: string | null;
	/** profile photo URL (signed, expires) */
	photo: string | null;
	current: { title: string | null; company: string | null } | null;
	experience: Role[];
	education: School[];
};

/** {year, month} -> "2021-03" */
const ym = (d: unknown) => {
	if (!isObj(d) || typeof d.year !== "number") return null;
	return typeof d.month === "number"
		? `${d.year}-${String(d.month).padStart(2, "0")}`
		: String(d.year);
};
const range = (e: Obj) => {
	const r = isObj(e.dateRange) ? e.dateRange : isObj(e.timePeriod) ? e.timePeriod : {};
	return { start: ym(r.start ?? r.startDate), end: ym(r.end ?? r.endDate) };
};
/** urn:li:fsd_profile:ACoAAB -> ACoAAB; their positions' urns carry it: urn:li:fsd_position:(ACoAAB,123) */
const member = (urn: unknown) => str(urn)?.split(":").at(-1) ?? null;

export function normalizeProfile(raw: unknown, wanted: string): Profile | null {
	const all = included(raw);
	const w = wanted.toLowerCase();
	const people = all.filter(
		(e) => str(e.firstName) && (str(e.headline) || str(e.publicIdentifier)),
	);
	const p =
		people.find(
			(e) =>
				str(e.publicIdentifier)?.toLowerCase() === w ||
				str(e.entityUrn)?.toLowerCase().endsWith(`:${w}`),
		) ?? people[0];
	if (!p) return null;
	const mine = member(p.entityUrn);
	const own = (e: Obj) => !mine || !str(e.entityUrn) || str(e.entityUrn)!.includes(mine);
	const geo = all.find((e) => isObj(p.geoLocation) && e.entityUrn === p.geoLocation.geoUrn);
	const experience = all
		.filter((e) => str(e.title) && "companyName" in e && own(e))
		.map((e) => ({
			title: str(e.title),
			company: str(e.companyName),
			location: str(e.locationName),
			...range(e),
		}))
		.sort(
			(a, b) =>
				(b.end == null ? 1 : 0) - (a.end == null ? 1 : 0) ||
				(b.start ?? "").localeCompare(a.start ?? ""),
		);
	const education = all
		.filter((e) => str(e.schoolName) && own(e))
		.map((e) => ({
			school: str(e.schoolName),
			degree: str(e.degreeName),
			field: str(e.fieldOfStudy),
			...range(e),
		}))
		.sort((a, b) => (b.start ?? "").localeCompare(a.start ?? ""));
	const id = str(p.publicIdentifier);
	// several ongoing roles (a board seat, a donation): the main one is the one the headline names
	const ongoing = experience.filter((r) => r.end == null);
	const head = (str(p.headline) ?? "").toLowerCase();
	const named = (c: string | null) => {
		const w = (c ?? "")
			.toLowerCase()
			.replace(/\.(com|io|cx|ai)\b/g, "")
			.trim();
		return w.length > 1 && head.includes(w);
	};
	const now = ongoing.find((r) => named(r.company)) ?? ongoing[0];
	return {
		name: [str(p.firstName), str(p.lastName)].filter(Boolean).join(" "),
		headline: str(p.headline),
		location:
			str(p.locationName) ??
			str(p.geoLocationName) ??
			(geo
				? (str(geo.defaultLocalizedName) ?? str(geo.defaultLocalizedNameWithoutCountryName))
				: null),
		industry: str(p.industryName),
		url: id ? `https://www.linkedin.com/in/${id}/` : null,
		id: id ?? mine,
		photo: image([p.profilePicture, p.picture, p.miniProfile, p["*miniProfile"]], all),
		current: now ? { title: now.title, company: now.company } : null,
		experience,
		education,
	};
}

/** the extension's error -> what the owner and the agent read */
export function errorText(e: string): string {
	if (e === "not_connected")
		return "extension not connected: open Comet with the zapzero extension installed and paired (panel: Extensão do navegador)";
	if (e === "not_logged_in")
		return "not logged in to LinkedIn: log in at linkedin.com in Comet, then try again";
	if (e === "rate_limited" || e === "challenge")
		return "rate limited: LinkedIn asked to slow down (429/999/challenge); zapzero stops asking LinkedIn for a few hours";
	if (e === "timeout") return "the extension did not answer in time (is Comet open?)";
	if (e === "forbidden")
		return "LinkedIn refused the request (403): open linkedin.com in a Comet tab and try again";
	return `LinkedIn error: ${e}`;
}
