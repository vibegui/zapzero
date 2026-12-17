// On zapzero's pairing page (opened by the panel's Pair button): hands the one-time code to the service worker.
const code = new URLSearchParams(location.search).get("code");
const say = (ok, en) => {
	document.body.dataset.zapExt = ok ? "ok" : "error";
	const status = document.getElementById("status");
	if (status) status.textContent = en;
};
chrome.runtime.sendMessage({ pair: code }, (r) =>
	r?.ok
		? say(
				true,
				"Extensão pareada com o zapzero. Pode fechar esta aba. / Paired. You can close this tab.",
			)
		: say(
				false,
				`Não pareou / Not paired: ${r?.error ?? chrome.runtime.lastError?.message ?? "?"}`,
			),
);
