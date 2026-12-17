import { expect, test } from "bun:test";
import {
	blocked,
	gapWait,
	image,
	LIMIT0,
	type LiCfg,
	mutualCount,
	normalizeProfile,
	normalizeSearch,
	profileId,
	Queue,
	record,
	searchPaths,
} from "./linkedin.ts";

// Made-up people and companies only.
const cfg: LiCfg = { gapMs: 3000, perDay: 3, backoffMs: 6 * 3_600_000, ttlMs: 1 };

test("limiter: the gap, the daily cap, and hours of backoff after LinkedIn pushes back", () => {
	const t0 = new Date(2026, 0, 10, 12).getTime();
	let l = LIMIT0;
	expect(blocked(l, t0, cfg)).toBeNull();
	l = record(l, t0, 1, false, cfg);
	expect(gapWait(l, t0 + 1000, cfg)).toBe(2000);
	expect(gapWait(l, t0 + 5000, cfg)).toBe(0);
	l = record(l, t0 + 5000, 2, false, cfg);
	expect(blocked(l, t0 + 6000, cfg)).toContain("daily cap");
	// the next local day starts from zero
	expect(blocked(l, t0 + 86_400_000, cfg)).toBeNull();
	const hit = record(LIMIT0, t0, 1, true, cfg);
	expect(blocked(hit, t0 + 5 * 3_600_000, cfg)).toContain("rate limited");
	expect(blocked(hit, t0 + 7 * 3_600_000, cfg)).toBeNull();
});

test("queue: one job at a time, the result reaches the caller, a late result is dropped", async () => {
	const q = new Queue();
	const a = q.add(["/voyager/api/a"], 3000);
	const b = q.add(["/voyager/api/b"], 3000);
	const ja = q.take()!;
	expect(ja.paths).toEqual(["/voyager/api/a"]);
	expect(q.take()).toBeUndefined(); // a is still running
	expect(q.finish(ja.id, { status: 200, requests: 1, data: { x: 1 } })).toBe(true);
	expect(await a).toEqual({ status: 200, requests: 1, data: { x: 1 } });
	const jb = q.take()!;
	expect(q.finish(jb.id, { status: 429, requests: 1, error: "rate_limited" })).toBe(true);
	expect((await b).error).toBe("rate_limited");
	expect(q.finish(jb.id, { status: 200, requests: 1 })).toBe(false);
	const late = await new Queue().add(["/voyager/api/c"], 0, 10);
	expect(late.error).toBe("timeout");
});

test("paths: keywords are escaped for Rest.li, only /voyager/api", () => {
	const [p] = searchPaths("Ana (Lima), CEO", "people");
	expect(p).toStartWith("/voyager/api/graphql?");
	expect(p).toContain("keywords:Ana%20%28Lima%29%2C%20CEO,");
	expect(p).toContain("List(PEOPLE)");
	expect(searchPaths("Acme", "companies")[0]).toContain("List(COMPANIES)");
});

test("profileId: url, vanity name or member id; anything else is refused", () => {
	expect(profileId("https://www.linkedin.com/in/ana-exemplo-123/?trk=x")).toBe("ana-exemplo-123");
	expect(profileId("ana-exemplo")).toBe("ana-exemplo");
	expect(profileId("urn:li:fsd_profile:ACoAAFakeId")).toBe("ACoAAFakeId");
	expect(profileId("../../etc")).toBeNull();
	expect(profileId("a b")).toBeNull();
});

test("mutualCount reads the insight line", () => {
	expect(mutualCount("2 mutual connections")).toBe(2);
	expect(mutualCount("Bruno Teste and 12 other mutual connections")).toBe(13);
	expect(mutualCount("Bruno Teste is a mutual connection")).toBe(1);
	expect(mutualCount("Bruno Teste e mais 3 conexões em comum")).toBe(4);
	expect(mutualCount("Followed by 300")).toBeNull();
});

const SEARCH = {
	data: { data: {} },
	included: [
		{ $type: "com.linkedin.voyager.dash.search.SearchClusterViewModel", title: { text: "People" } },
		{
			$type: "com.linkedin.voyager.dash.search.EntityResultViewModel",
			title: { text: "Ana Exemplo" },
			primarySubtitle: { text: "Head of Growth at Fictícia SA" },
			secondarySubtitle: { text: "São Paulo, Brasil" },
			navigationUrl: "https://www.linkedin.com/in/ana-exemplo?miniProfileUrn=urn",
			insightsResolutionResults: [
				{ simpleInsight: { title: { text: "Bruno Teste and 4 other mutual connections" } } },
			],
		},
		{
			$type: "com.linkedin.voyager.dash.search.EntityResultViewModel",
			title: { text: "Ana Exemplo Souza" },
			primarySubtitle: { text: "Designer" },
			navigationUrl: "https://www.linkedin.com/in/ana-souza-0",
		},
		{
			title: { text: "Fictícia SA" },
			navigationUrl: "https://www.linkedin.com/company/ficticia/",
		},
	],
};

test("normalizeSearch: people from the search page", () => {
	const hits = normalizeSearch(SEARCH, "people");
	expect(hits).toEqual([
		{
			name: "Ana Exemplo",
			headline: "Head of Growth at Fictícia SA",
			location: "São Paulo, Brasil",
			url: "https://www.linkedin.com/in/ana-exemplo",
			id: "ana-exemplo",
			mutual: 5,
			mutualText: "Bruno Teste and 4 other mutual connections",
			photo: null,
		},
		{
			name: "Ana Exemplo Souza",
			headline: "Designer",
			location: null,
			url: "https://www.linkedin.com/in/ana-souza-0",
			id: "ana-souza-0",
			mutual: null,
			mutualText: null,
			photo: null,
		},
	]);
	expect(normalizeSearch(SEARCH, "companies").map((h) => h.id)).toEqual(["ficticia"]);
	expect(normalizeSearch(SEARCH, "people", 1)).toHaveLength(1);
});

test("normalizeSearch: the typeahead's mini profiles when there is no search page", () => {
	const raw = {
		included: [
			{
				firstName: "Caio",
				lastName: "Inventado",
				occupation: "Engineer",
				publicIdentifier: "caio-inv",
			},
		],
	};
	expect(normalizeSearch(raw, "people")[0]).toMatchObject({
		name: "Caio Inventado",
		headline: "Engineer",
		id: "caio-inv",
	});
	expect(normalizeSearch({}, "people")).toEqual([]);
});

const PROFILE = {
	data: { data: { "*elements": ["urn:li:fsd_profile:ACoAAFake1"] } },
	included: [
		{ entityUrn: "urn:li:fsd_geo:100", defaultLocalizedName: "Rio de Janeiro, Brasil" },
		{
			$type: "com.linkedin.voyager.dash.identity.profile.Profile",
			entityUrn: "urn:li:fsd_profile:ACoAAFake1",
			publicIdentifier: "ana-exemplo",
			firstName: "Ana",
			lastName: "Exemplo",
			headline: "Head of Growth at Fictícia SA",
			geoLocation: { geoUrn: "urn:li:fsd_geo:100" },
		},
		// someone else the page shows (people also viewed): not hers
		{
			entityUrn: "urn:li:fsd_profile:ACoAAOther",
			publicIdentifier: "outra-pessoa",
			firstName: "Outra",
			lastName: "Pessoa",
			headline: "Not her",
		},
		{
			entityUrn: "urn:li:fsd_position:(ACoAAFake1,1)",
			title: "Analyst",
			companyName: "Empresa Antiga",
			dateRange: { start: { year: 2015, month: 2 }, end: { year: 2019, month: 12 } },
		},
		{
			entityUrn: "urn:li:fsd_position:(ACoAAFake1,2)",
			title: "Head of Growth",
			companyName: "Fictícia SA",
			locationName: "Rio de Janeiro",
			dateRange: { start: { year: 2020, month: 1 } },
		},
		{
			entityUrn: "urn:li:fsd_position:(ACoAAOther,9)",
			title: "CEO",
			companyName: "Outra Coisa",
			dateRange: { start: { year: 2021 } },
		},
		{
			entityUrn: "urn:li:fsd_education:(ACoAAFake1,3)",
			schoolName: "Universidade Imaginária",
			degreeName: "Bacharelado",
			fieldOfStudy: "Economia",
			dateRange: { start: { year: 2010 }, end: { year: 2014 } },
		},
	],
};

test("normalizeProfile: the asked person, her roles newest first, current role, education", () => {
	expect(normalizeProfile(PROFILE, "ana-exemplo")).toEqual({
		name: "Ana Exemplo",
		headline: "Head of Growth at Fictícia SA",
		location: "Rio de Janeiro, Brasil",
		industry: null,
		url: "https://www.linkedin.com/in/ana-exemplo/",
		id: "ana-exemplo",
		photo: null,
		current: { title: "Head of Growth", company: "Fictícia SA" },
		experience: [
			{
				title: "Head of Growth",
				company: "Fictícia SA",
				location: "Rio de Janeiro",
				start: "2020-01",
				end: null,
			},
			{
				title: "Analyst",
				company: "Empresa Antiga",
				location: null,
				start: "2015-02",
				end: "2019-12",
			},
		],
		education: [
			{
				school: "Universidade Imaginária",
				degree: "Bacharelado",
				field: "Economia",
				start: "2010",
				end: "2014",
			},
		],
	});
	expect(normalizeProfile(PROFILE, "ACoAAFake1")?.name).toBe("Ana Exemplo");
	expect(normalizeProfile({ included: [] }, "x")).toBeNull();
});

test("normalizeProfile: the older profileView schema (timePeriod, locationName)", () => {
	const raw = {
		included: [
			{
				entityUrn: "urn:li:fs_profile:ACoAAFake2",
				firstName: "Caio",
				lastName: "Inventado",
				headline: "Engineer",
				locationName: "Brasil",
				industryName: "Software",
				miniProfile: "urn:li:fs_miniProfile:ACoAAFake2",
			},
			{
				entityUrn: "urn:li:fs_position:(ACoAAFake2,7)",
				title: "Engineer",
				companyName: "Firma Fictícia",
				timePeriod: { startDate: { year: 2022, month: 5 } },
			},
		],
	};
	expect(normalizeProfile(raw, "caio-inv")).toMatchObject({
		name: "Caio Inventado",
		location: "Brasil",
		industry: "Software",
		current: { title: "Engineer", company: "Firma Fictícia" },
		experience: [{ start: "2022-05", end: null }],
	});
});

test("normalizeProfile: with several ongoing roles, the current one is the one the headline names", () => {
	const side = {
		entityUrn: "urn:li:fsd_position:(ACoAAFake1,7)",
		title: "Conselheira",
		companyName: "Fundo Imaginário",
		dateRange: { start: { year: 2024, month: 5 } },
	};
	const p = { ...PROFILE, included: [...PROFILE.included, side] };
	expect(normalizeProfile(p, "ana-exemplo")?.current).toEqual({
		title: "Head of Growth",
		company: "Fictícia SA",
	});
});

const IMG = (n: string) => ({
	rootUrl: `https://media.example.test/${n}/`,
	artifacts: [
		{ width: 800, fileIdentifyingUrlPathSegment: "800.jpg?e=1&t=x" },
		{ width: 100, fileIdentifyingUrlPathSegment: "100.jpg?e=1&t=x" },
		{ width: 400, fileIdentifyingUrlPathSegment: "400.jpg?e=1&t=x" },
	],
});

test("image: largest artifact up to 400px, else the smallest; follows urns, skips backgrounds", () => {
	expect(image(IMG("a"), [])).toBe("https://media.example.test/a/400.jpg?e=1&t=x");
	const big = {
		rootUrl: "r/",
		artifacts: [
			{ width: 900, fileIdentifyingUrlPathSegment: "9" },
			{ width: 600, fileIdentifyingUrlPathSegment: "6" },
		],
	};
	expect(image(big, [])).toBe("r/6");
	expect(image({ backgroundImage: IMG("bg") }, [])).toBeNull();
	// the private original comes first in the real answer; the display one is the public URL
	expect(
		image(
			{
				originalImageReference: { vectorImage: IMG("prv") },
				displayImageReference: { vectorImage: IMG("pub") },
			},
			[],
		),
	).toBe("https://media.example.test/pub/400.jpg?e=1&t=x");
	// search: empty rootUrl, absolute segment
	expect(
		image(
			{
				vectorImage: {
					rootUrl: "",
					artifacts: [
						{ width: 100, fileIdentifyingUrlPathSegment: "https://media.example.test/s/100.jpg" },
					],
				},
			},
			[],
		),
	).toBe("https://media.example.test/s/100.jpg");
	expect(image(null, [])).toBeNull();

	// search page: the hit's image points at a profile in `included`
	const raw = {
		included: [
			{
				entityUrn: "urn:li:fsd_profile:ACoAAFake1",
				backgroundPicture: { displayImageReference: { vectorImage: IMG("bg") } },
				profilePicture: { displayImageReference: { vectorImage: IMG("ana") } },
			},
			{
				title: { text: "Ana Exemplo" },
				navigationUrl: "https://www.linkedin.com/in/ana-exemplo",
				image: {
					attributes: [{ detailData: { profilePicture: "urn:li:fsd_profile:ACoAAFake1" } }],
				},
			},
			{
				title: { text: "Fictícia SA" },
				navigationUrl: "https://www.linkedin.com/company/ficticia/",
				image: {
					attributes: [{ detailData: { nonEntityCompanyLogo: { vectorImage: IMG("logo") } } }],
				},
			},
		],
	};
	expect(normalizeSearch(raw, "people")[0]?.photo).toBe(
		"https://media.example.test/ana/400.jpg?e=1&t=x",
	);
	expect(normalizeSearch(raw, "companies")[0]?.logo).toBe(
		"https://media.example.test/logo/400.jpg?e=1&t=x",
	);

	// profile, dash schema and the older one (picture on the mini profile)
	const dash = {
		included: [
			{
				...PROFILE.included[1],
				profilePicture: { displayImageReference: { vectorImage: IMG("p") } },
			},
		],
	};
	expect(normalizeProfile(dash, "ana-exemplo")?.photo).toBe(
		"https://media.example.test/p/400.jpg?e=1&t=x",
	);
	const old = {
		included: [
			{
				entityUrn: "urn:li:fs_profile:ACoAAFake2",
				firstName: "Caio",
				headline: "Engineer",
				miniProfile: "urn:li:fs_miniProfile:ACoAAFake2",
			},
			{
				entityUrn: "urn:li:fs_miniProfile:ACoAAFake2",
				backgroundImage: { "com.linkedin.common.VectorImage": IMG("bg") },
				picture: { "com.linkedin.common.VectorImage": IMG("old") },
			},
		],
	};
	expect(normalizeProfile(old, "caio")?.photo).toBe(
		"https://media.example.test/old/400.jpg?e=1&t=x",
	);
});
