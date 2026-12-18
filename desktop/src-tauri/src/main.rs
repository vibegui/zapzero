// zapzero desktop: starts the local server (a sidecar), shows the panel in a window, and keeps an icon in
// the menu bar with the number of urgent chats (and, first, of confirmed meetings with no calendar event). The server reads WhatsApp's database read-only; give Full
// Disk Access to zapzero.app once and the sidecar inherits it. Nothing here clicks or types in WhatsApp; a chat
// picked in the menu opens in copilot (the panel asks WhatsApp to show that chat).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::webview::NewWindowResponse;
use tauri::{
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry,
};
use tauri_plugin_shell::{process::CommandChild, ShellExt};

struct Server(Mutex<Option<CommandChild>>);

const TRAY: &str = "zap";
/// A Skydive session is on: the menu bar shows its clock instead of the urgent count.
static SESSION: AtomicBool = AtomicBool::new(false);
/// Meetings the owner confirmed in a chat with no calendar event: shown before anything else, session or not.
static MISSED: AtomicUsize = AtomicUsize::new(0);

/// "📅2 " in front of the menu bar title while there are confirmed meetings missing from the calendar.
fn missed_prefix() -> String {
    match MISSED.load(Ordering::Relaxed) {
        0 => String::new(),
        n => format!("📅{n} "),
    }
}

/// Most urgent chats listed in the menu; the count next to the icon is the full number.
const MENU_ITEMS: usize = 8;

fn port() -> u16 {
    std::env::var("ZAP_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8810)
}

fn up(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

fn data_dir() -> String {
    std::env::var("ZAP_DATA").unwrap_or_else(|_| {
        format!(
            "{}/Library/Application Support/zap",
            std::env::var("HOME").unwrap_or_default()
        )
    })
}

fn token() -> Option<String> {
    std::fs::read_to_string(format!("{}/token", data_dir()))
        .ok()
        .map(|t| t.trim().to_string())
}

/// Where the owner left the window: "x y w h" in points (global, top-left origin). Absent = first launch.
fn saved_bounds() -> Option<(f64, f64, f64, f64)> {
    let s = std::fs::read_to_string(format!("{}/window", data_dir())).ok()?;
    let v: Vec<f64> = s.split_whitespace().filter_map(|x| x.parse().ok()).collect();
    match v[..] {
        [x, y, w, h] if w > 0.0 && h > 0.0 => Some((x, y, w, h)),
        _ => None,
    }
}

/// Points, not pixels: a window that moves between a Retina screen and an external one keeps its place.
fn save_bounds(w: &tauri::WebviewWindow) {
    if let (Ok(p), Ok(s), Ok(f)) = (w.outer_position(), w.outer_size(), w.scale_factor()) {
        let (p, s) = (p.to_logical::<f64>(f), s.to_logical::<f64>(f));
        let _ = std::fs::write(
            format!("{}/window", data_dir()),
            format!("{} {} {} {}", p.x, p.y, s.width, s.height),
        );
    }
}

/// The screen's visible area (below the menu bar, above the Dock), in points.
fn work_area(m: &tauri::Monitor) -> (f64, f64, f64, f64) {
    let a = m.work_area();
    let f = m.scale_factor();
    let p = a.position.to_logical::<f64>(f);
    let s = a.size.to_logical::<f64>(f);
    (p.x, p.y, s.width, s.height)
}

/// The owner's last place for the window, if it is still on a screen; else the right half of the screen's
/// visible area. The app opened beside it takes the left half. Returns the window's screen.
fn place(w: &tauri::WebviewWindow) -> Option<tauri::Monitor> {
    if let Some((x, y, width, height)) = saved_bounds() {
        if let Ok(Some(m)) = w.monitor_from_point(x + 40.0, y + 20.0) {
            let _ = w.set_position(tauri::LogicalPosition::new(x, y));
            let _ = w.set_size(tauri::LogicalSize::new(width, height));
            return Some(m);
        }
    }
    let m = match w.current_monitor() {
        Ok(Some(m)) => m,
        _ => w.primary_monitor().ok().flatten()?,
    };
    let (x, y, width, height) = work_area(&m);
    let half = (width / 2.0).round();
    let _ = w.set_position(tauri::LogicalPosition::new(x + half, y));
    let _ = w.set_size(tauri::LogicalSize::new(width - half, height));
    Some(m)
}

/// One request to the local server. HTTP/1.0, so the body is never chunked and ends when the socket closes.
fn call(method: &str, path: &str) -> Option<serde_json::Value> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port()));
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(1)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(10))).ok()?;
    let t = token()?;
    write!(s, "{method} {path} HTTP/1.0\r\nHost: 127.0.0.1\r\nx-zap-token: {t}\r\nContent-Length: 0\r\n\r\n").ok()?;
    let mut buf = Vec::new();
    s.read_to_end(&mut buf).ok()?;
    let at = buf.windows(4).position(|w| w == b"\r\n\r\n")? + 4;
    if !buf.starts_with(b"HTTP/1.1 200") && !buf.starts_with(b"HTTP/1.0 200") {
        return None;
    }
    serde_json::from_slice(&buf[at..]).ok()
}

/// Links leave the app: the default browser opens them (macOS `open`), in its last window, like any other app.
/// Only the panel itself (127.0.0.1) and the loading page stay in the window.
fn external(url: &Url) -> bool {
    let local = matches!(
        url.host_str(),
        Some("127.0.0.1") | Some("localhost") | Some("tauri.localhost")
    );
    let open = matches!(url.scheme(), "http" | "https" | "mailto") && !local;
    if open {
        let _ = std::process::Command::new("/usr/bin/open")
            .arg(url.as_str())
            .spawn();
    }
    open
}

/// Brings the window back and, with a path, opens the panel there (e.g. a chat).
fn show(app: &AppHandle, path: Option<&str>) {
    let Some(w) = app.get_webview_window("main") else {
        return;
    };
    if let Some(p) = path {
        let t = token().unwrap_or_default();
        // the panel routes by hash: /c/… as a real path would load its ./assets from /c/assets and stay blank
        if let Ok(url) = Url::parse(&format!("http://127.0.0.1:{}/?t={t}#{p}", port())) {
            let _ = w.navigate(url);
        }
    }
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
}

/// zapzero://chat/<pk> (a room thread's button, via the server's /open): WhatsApp Desktop on that chat, through
/// the server's /api/open (it knows the number; it never comes here). No number (a group, an @lid contact): the
/// panel on that chat instead.
fn open_link(app: &AppHandle, url: &Url) {
    if url.scheme() != "zapzero" || url.host_str() != Some("chat") {
        return;
    }
    let pk = url.path().trim_start_matches('/').to_string();
    if pk.is_empty() || !pk.bytes().all(|b| b.is_ascii_digit()) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let opened = call("POST", &format!("/api/open/{pk}"));
        if opened.as_ref().map(|r| r["via"] == "chat") != Some(true) {
            show(&app, Some(&format!("/chat/{pk}")));
        }
    });
}

fn items(inbox: &serde_json::Value, id: &str) -> Vec<serde_json::Value> {
    inbox["categories"]
        .as_array()
        .and_then(|cs| cs.iter().find(|c| c["id"] == id))
        .and_then(|c| c["items"].as_array().cloned())
        .unwrap_or_default()
}

fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        return s.to_string();
    }
    format!("{}…", s.chars().take(n - 1).collect::<String>())
}

/// The menu for one read of the inbox. `None` = the server did not answer.
fn menu(app: &AppHandle, inbox: Option<&serde_json::Value>) -> tauri::Result<Menu<Wry>> {
    let m = Menu::new(app)?;
    let sep = || PredefinedMenuItem::separator(app);
    match inbox {
        None => m.append(&MenuItem::with_id(
            app,
            "none",
            "Não consegui ler o zapzero",
            false,
            None::<&str>,
        )?)?,
        Some(inbox) => {
            // first: meetings confirmed in a chat that have no calendar event
            let missed = inbox["semEvento"].as_array().cloned().unwrap_or_default();
            if !missed.is_empty() {
                let head = match missed.len() {
                    1 => "1 confirmado sem evento na agenda".to_string(),
                    n => format!("{n} confirmados sem evento na agenda"),
                };
                m.append(&MenuItem::with_id(app, "head-missed", head, false, None::<&str>)?)?;
                for p in missed.iter().take(MENU_ITEMS) {
                    let name = clip(p["name"].as_str().unwrap_or("?"), 28);
                    // "2026-12-18T15:00" -> "18/12 15:00"
                    let s = p["start"].as_str().unwrap_or("");
                    let when = match (s.get(8..10), s.get(5..7), s.get(11..16)) {
                        (Some(d), Some(mo), Some(t)) => format!("{d}/{mo} {t}"),
                        _ => s.to_string(),
                    };
                    let label = format!("📅 {when} — {name}");
                    m.append(&MenuItem::with_id(app, "missed", label, true, None::<&str>)?)?;
                }
                m.append(&sep()?)?;
            }
            let urgent = items(inbox, "urgente");
            let head = match urgent.len() {
                0 => "Nada urgente agora".to_string(),
                1 => "1 urgente".to_string(),
                n => format!("{n} urgentes"),
            };
            m.append(&MenuItem::with_id(app, "head", head, false, None::<&str>)?)?;
            for i in urgent.iter().take(MENU_ITEMS) {
                let name = clip(i["name"].as_str().unwrap_or("?"), 28);
                let why = i["reason"].as_str().unwrap_or("");
                let label = if why.is_empty() {
                    name
                } else {
                    format!("{name} — {}", clip(why, 40))
                };
                let id = format!("chat:{}", i["pk"]);
                m.append(&MenuItem::with_id(app, id, label, true, None::<&str>)?)?;
            }
            if urgent.len() > MENU_ITEMS {
                let more = format!("Ver todas as {} urgentes…", urgent.len());
                m.append(&MenuItem::with_id(app, "all", more, true, None::<&str>)?)?;
            }
            m.append(&sep()?)?;
            let (week, old) = (items(inbox, "semana").len(), items(inbox, "antigas").len());
            let rest = format!("Semana {week} · Antigas {old}");
            m.append(&MenuItem::with_id(app, "week", rest, true, None::<&str>)?)?;
        }
    }
    m.append(&sep()?)?;
    m.append(&MenuItem::with_id(
        app,
        "open",
        "Abrir zapzero",
        true,
        Some("CmdOrCtrl+O"),
    )?)?;
    m.append(&MenuItem::with_id(
        app,
        "hud",
        "Parachute",
        true,
        None::<&str>,
    )?)?;
    m.append(&MenuItem::with_id(
        app,
        "refresh",
        "Atualizar agora",
        true,
        Some("CmdOrCtrl+R"),
    )?)?;
    m.append(&sep()?)?;
    m.append(&MenuItem::with_id(
        app,
        "quit",
        "Sair do zapzero",
        true,
        Some("CmdOrCtrl+Q"),
    )?)?;
    Ok(m)
}

/// Reads the inbox and redraws the count and the menu.
fn redraw(app: &AppHandle) {
    let inbox = call("GET", "/api/inbox");
    let Some(tray) = app.tray_by_id(TRAY) else {
        return;
    };
    let n = inbox
        .as_ref()
        .map(|b| items(b, "urgente").len())
        .unwrap_or(0);
    let missed = inbox
        .as_ref()
        .and_then(|b| b["semEvento"].as_array().map(|a| a.len()))
        .unwrap_or(0);
    MISSED.store(missed, Ordering::Relaxed);
    if !SESSION.load(Ordering::Relaxed) {
        let title = match (missed, n) {
            (0, 0) => None,
            (0, n) => Some(n.to_string()),
            (_, 0) => Some(missed_prefix().trim_end().to_string()),
            (_, n) => Some(format!("{}· {n}", missed_prefix())),
        };
        let _ = tray.set_title(title);
        let _ = tray.set_tooltip(Some(format!(
            "zapzero: {missed} sem evento na agenda, {n} urgente(s)"
        )));
    }
    if let Ok(m) = menu(app, inbox.as_ref()) {
        let _ = tray.set_menu(Some(m));
    }
}

fn clock(ms: u64) -> String {
    let s = ms / 1000;
    if s >= 3600 {
        format!("{}:{:02}:{:02}", s / 3600, (s % 3600) / 60, s % 60)
    } else {
        format!("{:02}:{:02}", s / 60, s % 60)
    }
}

/// Parachute: every second, the session clock and the week left in the menu bar; the HUD opens when a
/// Skydive session starts and closes when it ends.
fn parachute(app: &AppHandle) {
    let p = call("GET", "/api/parachute");
    let Some(tray) = app.tray_by_id(TRAY) else {
        return;
    };
    let session = p.as_ref().and_then(|p| p["session"].as_object().cloned());
    let was = SESSION.swap(session.is_some(), Ordering::Relaxed);
    let hud = app.get_webview_window("hud");
    match session {
        Some(s) => {
            let ms = s.get("activeMs").and_then(|v| v.as_u64()).unwrap_or(0);
            let left = p.as_ref().and_then(|p| p["quota"]["usedPercent"].as_f64());
            let title = match left {
                Some(u) => format!(
                    "{}⏱ {} · {}%",
                    missed_prefix(),
                    clock(ms),
                    (100.0 - u).max(0.0).round()
                ),
                None => format!("{}⏱ {}", missed_prefix(), clock(ms)),
            };
            let _ = tray.set_title(Some(title));
            let _ = tray.set_tooltip(Some("Parachute: sessão do Skydive"));
            if !was {
                if let Some(w) = &hud {
                    let _ = w.show();
                }
            }
        }
        None if was => {
            if let Some(w) = &hud {
                let _ = w.hide();
            }
            redraw(app);
        }
        None => {}
    }
}

fn show_hud(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("hud") {
        let _ = w.show();
    }
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let port = port();
            let mut child = None;
            // the launchd agent from `bun run setup` serves it: use that one, even when it isn't up yet (at login
            // a sidecar started first kept the port, and launchd's server, with newer code, failed for days)
            let agent = format!(
                "{}/Library/LaunchAgents/dev.zapzero.server.plist",
                std::env::var("HOME").unwrap_or_default()
            );
            if !up(port) && !std::path::Path::new(&agent).exists() {
                let dir = app.path().resource_dir()?;
                let (_rx, c) = app
                    .shell()
                    .sidecar("zapzero-server")?
                    .args(["serve"])
                    .current_dir(dir) // dist/ (the panel) sits next to it
                    .env(
                        "PATH",
                        "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
                    )
                    .spawn()?;
                child = Some(c);
            }
            app.manage(Server(Mutex::new(child)));

            let builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("zapzero")
                    // mobile first: a tall, narrow window that sits beside WhatsApp
                    .inner_size(430.0, 860.0)
                    .min_inner_size(360.0, 520.0)
                    .on_navigation(|url| !external(url))
                    .on_new_window(|url, _| {
                        external(&url);
                        NewWindowResponse::Deny
                    });
            // no title bar: the panel reaches the top, its top bar drags the window (capabilities/panel.json)
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true);
            let window = builder.build()?;
            let screen = place(&window);

            // Parachute's HUD: small, above every window and Space, never takes the keyboard. Opens when a
            // Skydive session starts; closing it hides it until the next one (or the menu's "Parachute")
            let hud = WebviewWindowBuilder::new(app, "hud", WebviewUrl::App("index.html".into()))
                .title("Parachute")
                .inner_size(260.0, 150.0)
                .resizable(false)
                .decorations(false)
                .always_on_top(true)
                .visible_on_all_workspaces(true)
                .skip_taskbar(true)
                .focusable(false)
                .visible(false)
                .on_navigation(|url| !external(url))
                .build()?;
            // top right of zapzero's screen, inside its visible area
            if let Some(m) = screen {
                let (x, y, width, _) = work_area(&m);
                let _ = hud.set_position(tauri::LogicalPosition::new(x + width - 280.0, y + 20.0));
            }
            let hw = hud.clone();
            hud.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = hw.hide();
                }
            });
            // closing the window hides it: the menu bar icon keeps counting
            let w = window.clone();
            let h = app.handle().clone();
            window.on_window_event(move |e| match e {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    save_bounds(&w);
                    let _ = w.hide();
                }
                // the owner moved or resized it: that is its place from now on
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => save_bounds(&w),
                // the owner acted in the panel and went to WhatsApp: the menu drops it now, not in 30 s
                WindowEvent::Focused(false) => {
                    let h = h.clone();
                    std::thread::spawn(move || redraw(&h));
                }
                _ => {}
            });

            let handle = app.handle().clone();
            TrayIconBuilder::with_id(TRAY)
                .icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
                .icon_as_template(true)
                .menu(&menu(&handle, None)?)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, e| match e.id().as_ref() {
                    "open" | "missed" => show(app, None),
                    "all" => show(app, Some("/c/urgente")),
                    "week" => show(app, Some("/c/semana")),
                    "hud" => show_hud(app),
                    "quit" => app.exit(0),
                    "refresh" => {
                        let app = app.clone();
                        std::thread::spawn(move || {
                            let _ = call("POST", "/api/refresh");
                            redraw(&app);
                        });
                    }
                    id => {
                        if let Some(pk) = id.strip_prefix("chat:") {
                            // copilot: the chat opens in WhatsApp, the panel shows only what to do
                            show(app, Some(&format!("/c/urgente?pk={pk}")));
                        }
                    }
                })
                .build(app)?;

            std::thread::spawn(move || {
                let start = Instant::now();
                while !up(port) && start.elapsed() < Duration::from_secs(30) {
                    std::thread::sleep(Duration::from_millis(200));
                }
                let t = token().unwrap_or_default();
                if let Ok(url) = Url::parse(&format!("http://127.0.0.1:{port}/?t={t}")) {
                    let _ = window.navigate(url);
                }
                if let Ok(url) = Url::parse(&format!("http://127.0.0.1:{port}/?t={t}#/parachute")) {
                    let _ = hud.navigate(url);
                }
                let h = handle.clone();
                std::thread::spawn(move || loop {
                    parachute(&h);
                    std::thread::sleep(Duration::from_secs(1));
                });
                loop {
                    redraw(&handle);
                    std::thread::sleep(Duration::from_secs(30));
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("zapzero failed to start");

    app.run(|app, event| match event {
        // a click on the Dock icon brings the hidden window back
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(app, None),
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => urls.iter().for_each(|u| open_link(app, u)),
        RunEvent::Exit => {
            if let Some(c) = app.state::<Server>().0.lock().unwrap().take() {
                let _ = c.kill();
            }
        }
        _ => {}
    });
}
