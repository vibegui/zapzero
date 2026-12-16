import { readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	// relative assets: served under any path (tailscale serve --set-path=/zap)
	base: "./",
	plugins: [
		react(),
		tailwindcss(),
		// "Connect to Claude" offline: the agent reads these from the local server (static, no data)
		{
			name: "agent-docs",
			generateBundle() {
				const docs: [string, string][] = [
					["llms.txt", "site/public/llms.txt"],
					["SKILL.md", "skills/zapzero/SKILL.md"],
				];
				for (const [fileName, from] of docs)
					this.emitFile({ type: "asset", fileName, source: readFileSync(from, "utf8") });
			},
		},
	],
	resolve: { alias: { "@": path.resolve(__dirname, "./web") } },
	server: {
		port: 5188,
		proxy: { "/api": "http://127.0.0.1:8810", "/skydive.json": "http://127.0.0.1:8810" },
	},
	build: { outDir: "dist", emptyOutDir: true },
});
