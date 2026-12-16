// The owner's layout: zapzero on the right half of the screen, the app it drives (WhatsApp today; later
// Superhuman, the browser) on the left half of the same screen. Asked for by the owner (Dec 16 2026). One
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
	if (zp.exists() && zp.windows.length) {
		const [zx, zy] = zp.windows[0].position();
		const [zw, zh] = zp.windows[0].size();
		zap = { x: zx, y: zy, w: zw, h: zh };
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

/** After opening a link in another app (a browser, Superhuman): whatever came to the front goes left. */
export async function placeFront(waitMs = 800) {
	await Bun.sleep(waitMs);
	const p = Bun.spawn(["sh", "-c", 'lsappinfo info -only name "$(lsappinfo front)"'], {
		stdout: "pipe",
		stderr: "ignore",
	});
	const name = (await new Response(p.stdout).text()).match(/="([^"]+)"/)?.[1];
	if (name && name !== "zapzero") await placeLeft(name);
}
