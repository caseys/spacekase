//! A window for the game: the online one, or one on this computer. It knows nothing of the game but its addresses (app.json),
//! and the game nothing of it: no page can call anything here, they can only ask to be sent somewhere (orders).
mod local;

use std::collections::HashSet;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use local::Found;
use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::webview::{Color, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Deserialize)]
struct Settings {
    name: String,
    home: Url,
    hosts: Vec<String>,
    embeds: Vec<String>,
    ports: Vec<u16>,
    link: String,
}

/// Where the player is, and is again the next time.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Place {
    Online,
    Local(u16),
    Address(Url),
}

struct Shell {
    settings: Settings,
    /// None: the page of this app, to choose on.
    place: Mutex<Option<Place>>,
    found: Mutex<Vec<Found>>,
    /// Those already offered: once each is enough.
    offered: Mutex<HashSet<u16>>,
    /// Counts the pages that came, so that one that doesn't is noticed.
    came: AtomicU32,
    /// Someone is logging in in the browser: at which address, and since when.
    login: Mutex<Option<(Url, Instant)>>,
    local: MenuItem<tauri::DynRuntime>,
}

const WINDOW: &str = "game";
const ORDERS: &str = "spacekase-go";
/// The app's own page.
const OWN: &str = if cfg!(any(windows, target_os = "android")) {
    "http://tauri.localhost/index.html"
} else {
    "tauri://localhost/index.html"
};
/// How long a page may take to begin before it is asked whether there is a way there at all.
const PATIENCE: Duration = Duration::from_secs(10);
/// How long a login in the browser may take.
const LOGIN: Duration = Duration::from_secs(15 * 60);

fn shell(app: &AppHandle) -> &Shell {
    app.state::<Shell>().inner()
}
fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(WINDOW)
}
fn kept(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join("place.json"))
}
fn last_place(app: &AppHandle) -> Option<Place> {
    serde_json::from_str(&std::fs::read_to_string(kept(app)?).ok()?).ok()
}
fn keep(app: &AppHandle, place: &Place) {
    let Some(file) = kept(app) else { return };
    let _ = file.parent().map(std::fs::create_dir_all);
    if let Ok(text) = serde_json::to_string(place) {
        let _ = std::fs::write(file, text);
    }
}

fn address(settings: &Settings, place: &Place) -> Url {
    match place {
        Place::Online => settings.home.clone(),
        Place::Local(port) => Url::parse(&format!("http://localhost:{port}/")).expect("an address"),
        Place::Address(url) => url.clone(),
    }
}

/// Goes there, and there again the next time.
fn go(app: &AppHandle, place: Place) {
    let shell = shell(app);
    keep(app, &place);
    let url = address(&shell.settings, &place);
    *shell.place.lock().unwrap() = Some(place);
    if let Some(w) = window(app) {
        let _ = w.navigate(url.clone());
    }
    watch(app, url);
}

/// The app's own page, with what there is to choose.
fn choose(app: &AppHandle, unreached: bool) {
    let shell = shell(app);
    let mut url = Url::parse(OWN).expect("an address");
    {
        let mut q = url.query_pairs_mut();
        if unreached {
            q.append_pair("unreached", "");
        }
        for f in shell.found.lock().unwrap().iter() {
            q.append_pair("local", &format!("{} {}", f.port, f.name));
        }
    }
    *shell.place.lock().unwrap() = None;
    if let Some(w) = window(app) {
        let _ = w.navigate(url);
    }
}

/// If no page comes and nobody answers there, the player gets to choose again. (Without a connection the game may still come: it keeps itself.)
fn watch(app: &AppHandle, url: Url) {
    let app = app.clone();
    let before = shell(&app).came.load(Ordering::Relaxed);
    std::thread::spawn(move || {
        std::thread::sleep(PATIENCE);
        let stuck = || shell(&app).came.load(Ordering::Relaxed) == before;
        if stuck() && !answers(&url) && stuck() {
            choose(&app, true);
        }
    });
}
fn answers(url: &Url) -> bool {
    let (Some(host), Some(port)) = (url.host_str(), url.port_or_known_default()) else {
        return false;
    };
    (host, port)
        .to_socket_addrs()
        .is_ok_and(|mut all| all.any(|a| TcpStream::connect_timeout(&a, Duration::from_secs(3)).is_ok()))
}

/// What a page or the menu asks for. A page can only name what the app has found itself; an address is taken from the app's own page alone.
fn order(app: &AppHandle, order: &Url) {
    let shell = shell(app);
    let said = |key: &str| order.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.into_owned());
    match order.host_str() {
        Some("online") => go(app, Place::Online),
        Some("local") => {
            let port = said("port").and_then(|p| p.parse::<u16>().ok());
            let there = shell.found.lock().unwrap().iter().any(|f| Some(f.port) == port);
            if let (Some(port), true) = (port, there) {
                go(app, Place::Local(port));
            }
        }
        Some("address") if shell.place.lock().unwrap().is_none() => {
            if let Some(url) = said("at").and_then(|at| typed(&at)) {
                go(app, Place::Address(url));
            }
        }
        _ => {}
    }
}
/// An address as somebody types it: without http:// it is one on this computer or in the house, else https.
fn typed(at: &str) -> Option<Url> {
    let at = at.trim();
    let url = if at.contains("://") {
        Url::parse(at).ok()?
    } else {
        let host = at.split(['/', ':']).next()?;
        let near = host == "localhost" || host.parse::<std::net::IpAddr>().is_ok();
        Url::parse(&format!("{}://{at}", if near { "http" } else { "https" })).ok()?
    };
    (matches!(url.scheme(), "http" | "https") && url.has_host()).then_some(url)
}

/// Whether an address stays in the window.
fn stays(shell: &Shell, url: &Url) -> bool {
    let under = |hosts: &[String]| {
        url.host_str().is_some_and(|h| {
            hosts.iter().any(|x| h == x || h.strip_suffix(x.as_str()).is_some_and(|rest| rest.ends_with('.')))
        })
    };
    match url.scheme() {
        "about" | "blob" | "data" => true,
        "https" if under(&shell.settings.hosts) || under(&shell.settings.embeds) => true,
        "http" | "https" => {
            url.as_str().starts_with(OWN)
                || match &*shell.place.lock().unwrap() {
                    Some(place) => address(&shell.settings, place).origin() == url.origin(),
                    None => false,
                }
        }
        "tauri" => true,
        _ => false,
    }
}

/// Logging in is done in the browser, as Google does it nowhere else. The online game's server knows how, and only these addresses of
/// it are known here. True: the page doesn't go there.
fn login(app: &AppHandle, url: &Url) -> bool {
    let shell = shell(app);
    let here = shell.place.lock().unwrap().as_ref().map(|p| address(&shell.settings, p).origin());
    if here != Some(url.origin()) {
        return false;
    }
    match url.path() {
        // The server is told that it is the app that asks.
        "/auth/login" if !url.query_pairs().any(|(k, _)| k == "app") => {
            let mut to = url.clone();
            to.query_pairs_mut().append_pair("app", "1");
            let app = app.clone();
            std::thread::spawn(move || window(&app).map(|w| w.navigate(to)));
            true
        }
        "/auth/browser" => {
            *shell.login.lock().unwrap() = Some((url.clone(), Instant::now()));
            let _ = open::that_detached(url.as_str());
            true
        }
        _ => false,
    }
}
/// The browser hands back a login: the window goes on with it where it was begun. Any page can open such a link, so without one
/// begun here, and the window still waiting for it, it is nothing.
fn handed(app: &AppHandle, url: &Url) {
    let shell = shell(app);
    if url.scheme() != shell.settings.link || url.host_str() != Some("login") {
        return;
    }
    let Some((_, code)) = url.query_pairs().find(|(k, _)| k == "code") else { return };
    let Some(w) = window(app) else { return };
    if !w.url().is_ok_and(|at| at.path() == "/auth/login") {
        return;
    }
    let Some((mut to, since)) = shell.login.lock().unwrap().take() else { return };
    if since.elapsed() < LOGIN {
        to.set_path("/auth/app");
        to.query_pairs_mut().clear().append_pair("code", &code);
        let _ = w.navigate(to);
    }
    let _ = w.set_focus();
}

/// Looks for games on this computer for as long as the app runs, and offers one to whoever plays elsewhere.
fn look_out(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            let shell = shell(&app);
            let now = local::look(&shell.settings.ports);
            let changed = {
                let mut found = shell.found.lock().unwrap();
                let changed = *found != now;
                found.clone_from(&now);
                changed
            };
            if changed {
                let first = now.first().map_or("Local game".to_owned(), |f| format!("{} on This Computer", f.name));
                let _ = shell.local.set_text(first);
                let _ = shell.local.set_enabled(!now.is_empty());
            }
            offer(&app, &now);
            std::thread::sleep(Duration::from_secs(4));
        }
    });
}
fn offer(app: &AppHandle, now: &[Found]) {
    let shell = shell(app);
    if shell.came.load(Ordering::Relaxed) == 0 || *shell.place.lock().unwrap() != Some(Place::Online) {
        return;
    }
    let mut offered = shell.offered.lock().unwrap();
    offered.retain(|port| now.iter().any(|f| f.port == *port)); // (one started again is news)
    let Some(f) = now.iter().find(|f| !offered.contains(&f.port)) else { return };
    let what = serde_json::json!({ "port": f.port, "name": f.name });
    if let Some(w) = window(app)
        && w.eval(format!("{}({what})", include_str!("offer.js").trim_end().trim_end_matches(';'))).is_ok()
    {
        offered.insert(f.port);
    }
}

/// WebKit draws 60 frames a second also where the screen has 120, unless told not to. There is no public way to say so.
#[cfg(target_os = "macos")]
fn full_rate(w: &WebviewWindow) {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, NSObjectProtocol};
    use objc2::{ClassType, msg_send, sel};
    use objc2_foundation::{NSArray, NSString};
    use objc2_web_kit::{WKPreferences, WKWebView};
    let _ = w.with_webview(|view| unsafe {
        let Some(view) = view.downcast_ref::<tauri_runtime_wry::Webview>() else { return };
        let view = &*view.inner().cast::<WKWebView>();
        let prefs = view.configuration().preferences();
        let known: bool = msg_send![WKPreferences::class(), respondsToSelector: sel!(_features)];
        if !known || !prefs.respondsToSelector(sel!(_setEnabled:forFeature:)) {
            return;
        }
        let all: Retained<NSArray<AnyObject>> = msg_send![WKPreferences::class(), _features];
        for f in all.iter() {
            let key: Retained<NSString> = msg_send![&*f, key];
            if key.to_string() == "PreferPageRenderingUpdatesNear60FPSEnabled" {
                let _: () = msg_send![&*prefs, _setEnabled: false, forFeature: &*f];
            }
        }
    });
}

fn open_window(app: &AppHandle, place: Place) -> tauri::Result<()> {
    let shell = shell(app);
    let url = address(&shell.settings, &place);
    *shell.place.lock().unwrap() = Some(place);
    let (nav, new) = (app.clone(), app.clone());
    let w = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::External(url.clone()))
        .title(&shell.settings.name)
        .inner_size(1280.0, 800.0)
        .min_inner_size(640.0, 400.0)
        .background_color(Color(5, 7, 13, 255))
        .on_navigation(move |url| {
            if url.scheme() == ORDERS {
                // (not from in here: the page is waiting for the answer)
                let (app, url) = (nav.clone(), url.clone());
                std::thread::spawn(move || order(&app, &url));
                return false;
            }
            let stay = stays(self::shell(&nav), url);
            if stay && login(&nav, url) {
                return false;
            }
            if !stay && matches!(url.scheme(), "http" | "https" | "mailto") {
                let _ = open::that_detached(url.as_str());
            }
            stay
        })
        .on_new_window(move |url, _| {
            if matches!(url.scheme(), "http" | "https" | "mailto") {
                let _ = open::that_detached(url.as_str());
            } else if url.scheme() == ORDERS {
                order(&new, &url);
            }
            NewWindowResponse::Deny
        })
        .on_page_load(|w, load| {
            if load.event() == PageLoadEvent::Started {
                self::shell(w.app_handle()).came.fetch_add(1, Ordering::Relaxed);
            }
        })
        // (To Downloads, under a name nothing has yet. Without this there are none.)
        .on_download(|_, _| true)
        .build()?;
    #[cfg(target_os = "macos")]
    full_rate(&w);
    let _ = w;
    watch(app, url);
    Ok(())
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let settings: Settings = serde_json::from_str(include_str!("../../app.json")).expect("app.json");
    tauri::Builder::default()
        .runtime(tauri_runtime_wry::Wry::default())
        .setup(|app| {
            let app = app.handle();
            let item = |id: &str, text: &str, key: &str, on: bool| {
                MenuItem::with_id(app, id, text, on, (!key.is_empty()).then_some(key))
            };
            let local = item("local", "Local game", "CmdOrCtrl+Shift+L", false)?;
            let play = Submenu::with_items(
                app,
                "Play",
                true,
                &[
                    &item("online", &format!("{} Online", settings.name), "CmdOrCtrl+Shift+O", true)?,
                    &local,
                    &item("other", "Another Address…", "", true)?,
                    &PredefinedMenuItem::separator(app)?,
                    &item("reload", "Reload", "CmdOrCtrl+Shift+R", true)?,
                ],
            )?;
            let menu = Menu::default(app)?;
            menu.insert(&play, usize::from(cfg!(target_os = "macos")))?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, e| match e.id().as_ref() {
                "online" => go(app, Place::Online),
                "local" => {
                    let first = shell(app).found.lock().unwrap().first().map(|f| f.port);
                    if let Some(port) = first {
                        go(app, Place::Local(port));
                    }
                }
                "other" => choose(app, false),
                "reload" => {
                    if let Some(w) = window(app) {
                        let _ = w.eval("location.reload()");
                    }
                }
                _ => {}
            });
            app.manage(Shell {
                settings,
                place: Mutex::new(None),
                found: Mutex::default(),
                offered: Mutex::default(),
                came: AtomicU32::new(0),
                login: Mutex::default(),
                local,
            });
            // Where the player was the last time; a game on this computer only if it is running.
            let place = match last_place(app) {
                Some(Place::Local(port)) if local::ask(port).is_none() => Place::Online,
                Some(place) => place,
                None => Place::Online,
            };
            open_window(app, place)?;
            look_out(app.clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the app could not start")
        .run(|app, event| {
            if let RunEvent::Opened { urls } = event {
                urls.iter().for_each(|url| handed(app, url));
            }
        });
}
