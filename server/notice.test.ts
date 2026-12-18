import { expect, test } from "bun:test";
import { TOKEN } from "./env.ts";
import { agentNotice, noticeText, SCREEN } from "./mcp.ts";

test("Skydive notice: URL, token file, config, never the token", () => {
	for (const lang of ["pt", "en"] as const) {
		const s = noticeText(agentNotice(lang, 8810, "~/Library/Application Support/zap/token"));
		expect(s).toContain("http://127.0.0.1:8810/mcp");
		expect(s).toContain("~/Library/Application Support/zap/token");
		expect(s).toContain("[mcp_servers.zapzero]");
		expect(s).toContain("zapzero mcp");
		expect(s).not.toContain(TOKEN);
		expect(s).toContain("/voce");
		expect(s.split("\n").length).toBeLessThanOrEqual(10);
	}
});

test("panel screens: the allowlist", () => {
	for (const ok of ["/agenda", "/c/urgente", "/s/gmail", "/a/familia", "/sessao", "/voce"])
		expect(SCREEN.test(ok)).toBe(true);
	for (const no of ["/", "//evil.com", "/s/x", "https://x", "/agenda?x=1", "/c/../voz"])
		expect(SCREEN.test(no)).toBe(false);
});
