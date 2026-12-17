// zapzero extension: runs, on the owner's request only, the GETs LinkedIn's own web app makes (Voyager), with the
// owner's logged-in session, and posts the JSON back to zapzero on this Mac. The session cookie is read here and
// sent to linkedin.com only, never to zapzero. zapzero decides what to ask and enforces the caps; this file only
// fetches GET https://www.linkedin.com/voyager/api/… and stops at the first sign LinkedIn wants it to slow down.

const ZAP = "http://127.0.0.1:8810";
const LI = "https://www.linkedin.com";
const VERSION = chrome.runtime.getManifest().version;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- pairing -----------------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
	if (!msg?.pair) return;
	fetch(`${ZAP}/ext/pair`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ code: msg.pair }),
	})
		.then((r) => r.json())
		.then(async (j) => {
			if (!j.token) throw new Error(j.error ?? "no token");
			await chrome.storage.local.set({ token: j.token });
			reply({ ok: true });
			loop();
		})
		.catch((e) => reply({ ok: false, error: String(e.message ?? e) }));
	return true; // async reply
});

// ---- the long poll ---------------------------------------------------------------------------------

let looping = false;
async function loop() {
	if (looping) return;
	looping = true;
	try {
		for (;;) {
			// an extension API call each round keeps the service worker alive while it polls
			const { token } = await chrome.storage.local.get("token");
			if (!token) return;
			const li = (await cookie("li_at")) ? 1 : 0;
			const r = await fetch(`${ZAP}/ext/poll?li=${li}&v=${VERSION}`, {
				headers: { "x-zap-ext": token },
			}).catch(() => null);
			if (!r) {
				await sleep(10_000); // zapzero is not running
				continue;
			}
			if (r.status === 401) {
				await chrome.storage.local.remove("token"); // paired again elsewhere: pair again
				return;
			}
			if (r.status !== 200) continue;
			const job = await r.json();
			const out = await run(job);
			await fetch(`${ZAP}/ext/result`, {
				method: "POST",
				headers: { "x-zap-ext": token, "content-type": "application/json" },
				body: JSON.stringify({ id: job.id, ...out }),
			}).catch(() => {});
		}
	} finally {
		looping = false;
	}
}

chrome.runtime.onStartup.addListener(loop);
chrome.runtime.onInstalled.addListener(loop);
chrome.alarms.create("zapzero", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(loop);
loop();

// ---- LinkedIn ------------------------------------------------------------------------------------

const cookie = async (name) => (await chrome.cookies.get({ url: LI, name }))?.value ?? null;

/** job: { paths: ["/voyager/api/…"], gapMs }. Tries each in order; stops at the first answer that is not "gone". */
async function run(job) {
	const csrf = (await cookie("JSESSIONID"))?.replaceAll('"', "");
	if (!csrf || !(await cookie("li_at"))) return { status: 0, requests: 0, error: "not_logged_in" };
	let requests = 0;
	let last = { status: 0, requests: 0, error: "network" };
	for (const path of job.paths) {
		if (typeof path !== "string" || !path.startsWith("/voyager/api/")) break;
		if (requests > 0) await sleep(job.gapMs);
		requests++;
		let r = await get(path, csrf);
		// LinkedIn may refuse a request that does not come from its own page: retry once from an open linkedin.com tab
		if (r.status === 403) {
			const tab = (await chrome.tabs.query({ url: `${LI}/*` }))[0];
			if (tab) {
				await sleep(job.gapMs);
				requests++;
				r = await inTab(tab.id, path, csrf);
			}
		}
		last = { ...r, requests };
		// only "this endpoint is gone / malformed" moves on to the next path
		if (![400, 404, 410].includes(r.status) || r.error === "network") break;
	}
	return { ...last, requests };
}

const HEADERS = (csrf) => ({
	"csrf-token": csrf,
	"x-restli-protocol-version": "2.0.0",
	accept: "application/vnd.linkedin.normalized+json+2.1",
});

/** the status -> what zapzero reads; JSON only on a 2xx JSON answer */
function judge(status, type, redirected, data) {
	if (status === 429 || status === 999) return { status, error: "rate_limited" };
	if (redirected || (status === 200 && !type.includes("json")))
		return { status, error: "challenge" };
	if (status === 401) return { status, error: "not_logged_in" };
	if (status === 403) return { status, error: "forbidden" };
	if (status < 200 || status >= 300) return { status, error: `http_${status}` };
	return { status, data };
}

async function get(path, csrf) {
	try {
		const r = await fetch(LI + path, { credentials: "include", headers: HEADERS(csrf) });
		const type = r.headers.get("content-type") ?? "";
		const redirected = r.redirected && !new URL(r.url).pathname.startsWith("/voyager/api/");
		return judge(r.status, type, redirected, type.includes("json") ? await r.json() : undefined);
	} catch {
		return { status: 0, error: "network" };
	}
}

/** the same GET, made by the linkedin.com page itself (same origin) */
async function inTab(tabId, path, csrf) {
	try {
		const [res] = await chrome.scripting.executeScript({
			target: { tabId },
			world: "MAIN",
			args: [path, HEADERS(csrf)],
			func: async (p, headers) => {
				const r = await fetch(p, { credentials: "include", headers });
				const type = r.headers.get("content-type") ?? "";
				return {
					status: r.status,
					type,
					redirected: r.redirected && !new URL(r.url).pathname.startsWith("/voyager/api/"),
					data: type.includes("json") ? await r.json() : undefined,
				};
			},
		});
		const v = res.result;
		return judge(v.status, v.type, v.redirected, v.data);
	} catch {
		return { status: 0, error: "network" };
	}
}
