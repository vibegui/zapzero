// The owner's layout: zapzero on the right half of the screen, the app it drives (WhatsApp, deco.chat,
// the browser for Gmail) on the left half of the same screen. Asked for by the owner (Dec 16 2026). One
// bounds change through System Events, never a keystroke or click; only when the window isn't there already.
// Needs the Accessibility permission archiving already uses; without it, nothing happens.

// argv: the app's process name, zapzero's process name (its window picks the screen and the rows). Cocoa's
// screen frames count y from the bottom of the main screen; System Events counts from the top.
const JXA = `
ObjC.import("AppKit");
function run(argv) {
	const se = Application("System Events");
	const app = se.processes.byName(argv[0]);
	if (!app.exists() || app.windows.length === 0) return "SKIP sem janela";
	const screens = $.NSScreen.screens;
	const top = screens.objectAtIndex(0).frame.size.height;
	let screen = $.NSScreen.mainScreen;
	let zap = null;
	const zp = se.processes.byName(argv[1]);
	// the panel is zapzero's biggest window; windows[0] can be the small Parachute HUD
	for (let i = 0; zp.exists() && i < zp.windows.length; i++) {
		const [zx, zy] = zp.windows[i].position();
		const [zw, zh] = zp.windows[i].size();
		if (!zap || zw * zh > zap.w * zap.h) zap = { x: zx, y: zy, w: zw, h: zh };
	}
	if (zap) {
		const { x: zx, y: zy, w: zw, h: zh } = zap;
		const cx = zx + zw / 2, cy = top - (zy + zh / 2);
		for (let i = 0; i < screens.count; i++) {
			const f = screens.objectAtIndex(i).frame;
			if (cx >= f.origin.x && cx < f.origin.x + f.size.width && cy >= f.origin.y && cy < f.origin.y + f.size.height)
				screen = screens.objectAtIndex(i);
		}
	}
	const v = screen.visibleFrame;
	let x = Math.round(v.origin.x), y = Math.round(top - (v.origin.y + v.size.height));
	let w = Math.round(v.size.width / 2), h = Math.round(v.size.height);
	// zapzero on the right of its screen: fill the space to its left, on its rows (a second screen's
	// visibleFrame, read from here, misses that screen's menu bar; zapzero's own window doesn't)
	if (zap && zap.x + zap.w / 2 > v.origin.x + v.size.width / 2 && zap.x - x > 300) {
		w = zap.x - x;
		y = zap.y;
		h = zap.h;
	}
	const win = app.windows[0];
	const [px, py] = win.position();
	const [pw, ph] = win.size();
	const near = (a, b) => Math.abs(a - b) < 4;
	if (near(px, x) && near(py, y) && near(pw, w) && near(ph, h)) return "OK";
	// already on the left of zapzero's screen and clear of the panel: the owner's placement, leave it
	if (zap && px >= v.origin.x - 4 && px + pw <= zap.x + 4 && px + pw / 2 < v.origin.x + v.size.width / 2 && pw > 300) return "OK";
	win.position = [x, y];
	win.size = [w, h];
	return "MOVED";
}`;

/** Puts the app's front window on the left half of zapzero's screen. Quiet: any failure is a no-op. */
export async function placeLeft(app = "WhatsApp"): Promise<string> {
	try {
		const p = Bun.spawn(["osascript", "-l", "JavaScript", "-e", JXA, app, "zapzero"], {
			stdout: "pipe",
			stderr: "ignore",
		});
		const kill = setTimeout(() => p.kill(), 4_000);
		const out = (await new Response(p.stdout).text()).trim();
		clearTimeout(kill);
		return (await p.exited) === 0 ? out : "SKIP";
	} catch {
		return "SKIP";
	}
}

/** After opening a link in another app (deco.chat, the browser): whatever came to the front goes left. */
export async function placeFront(waitMs = 800) {
	await Bun.sleep(waitMs);
	const p = Bun.spawn(["sh", "-c", 'lsappinfo info -only name "$(lsappinfo front)"'], {
		stdout: "pipe",
		stderr: "ignore",
	});
	const name = (await new Response(p.stdout).text()).match(/="([^"]+)"/)?.[1];
	if (name && name !== "zapzero") await placeLeft(name);
}
