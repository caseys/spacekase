//! A window for the game: the one inside the app (inside.rs), where a player's own worlds are and which needs no connection, the
//! online one, or one at another address. It knows nothing of the game but its addresses (app.json), and no page can call anything
//! here: they can only ask to be sent somewhere (orders), and the game inside for a few things of the account (account.rs) and for a
//! door to let friends in by (door.rs).
mod account;
mod door;
mod inside;
mod local;
mod updates;

use std::net::{TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::webview::{Color, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

#[derive(Deserialize)]
struct Settings {
    name: String,
    home: Url,
    own: String,
    hosts: Vec<String>,
    embeds: Vec<String>,
    ports: Vec<u16>,
    link: String,
}

/// Where the player is, and is again the next time.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Place {
    /// The game inside the app.
    Own,
    Online,
    Address(Url),
}

struct Shell {
    settings: Settings,
    /// None: the page of this app, to choose on.
    place: Mutex<Option<Place>>,
    /// Counts the pages that came, so that one that doesn't is noticed.
    came: AtomicU32,
    /// Someone is logging in in the browser: at which address, and since when.
    login: Mutex<Option<(Url, Instant)>>,
    closing: AtomicBool,
    /// It starts again after that.
    again: AtomicBool,
}

const WINDOW: &str = "game";
const ORDERS: &str = "spacekase-go";
/// The app's own page.
const OWN: &str = if cfg!(any(windows, target_os = "android")) {
    "https://tauri.localhost/index.html"
} else {
    "tauri://localhost/index.html"
};
/// How long a page may take to begin before it is asked whether there is a way there at all; three times that, if there is one.
const PATIENCE: Duration = Duration::from_secs(10);
/// How long the game gets to save when the app is closed: this at least, and at most while it is still sending.
const LAST: [Duration; 2] = [Duration::from_secs(1), Duration::from_secs(5)];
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
        Place::Own => Url::parse(inside::AT).expect("an address"),
        Place::Online => settings.home.clone(),
        Place::Address(url) => url.clone(),
    }
}

/// Goes there, and there again the next time.
fn go(app: &AppHandle, place: Place) {
    let shell = shell(app);
    let url = address(&shell.settings, &place);
    if place == Place::Own {
        return go_inside(app, url);
    }
    now_at(app, Some(place));
    if let Some(w) = window(app) {
        let _ = w.navigate(url.clone());
    }
    watch(app, url);
}
/// To a page of the game inside. From the online world settings and designs go along (src/online/carry.ts).
fn go_inside(app: &AppHandle, mut to: Url) {
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(w) = window(&app) else { return };
        if w.url().is_ok_and(|at| at.origin() == shell(&app).settings.home.origin()) {
            account::leave(&app);
            if to.fragment().is_none() {
                to.set_fragment(Some("from=online"));
            }
        }
        now_at(&app, Some(Place::Own));
        let _ = w.navigate(to);
    });
}
fn now_at(app: &AppHandle, place: Option<Place>) {
    let mut at = shell(app).place.lock().unwrap();
    if *at != place {
        if let Some(place) = &place {
            keep(app, place);
        }
        *at = place;
    }
}
/// The game's own links lead from one place to another too.
fn came_to(app: &AppHandle, url: &Url) {
    let shell = shell(app);
    shell.came.fetch_add(1, Ordering::Relaxed);
    door::page_left(app);
    if inside::is(url) {
        now_at(app, Some(Place::Own));
    } else if url.origin() == shell.settings.home.origin() {
        now_at(app, Some(Place::Online));
        account::arrive(app);
    }
}

/// The app's own page, with what there is to choose: also games that run on this computer, for whoever works on one.
fn choose(app: &AppHandle, unreached: bool) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut url = Url::parse(OWN).expect("an address");
        {
            let mut q = url.query_pairs_mut();
            if unreached {
                q.append_pair("unreached", "");
            }
            for f in local::look(&shell(&app).settings.ports) {
                q.append_pair("local", &format!("{} {}", f.port, f.name));
            }
        }
        now_at(&app, None);
        if let Some(w) = window(&app) {
            let _ = w.navigate(url);
        }
    });
}

/// If no page comes and nobody answers there, it is the game inside, which needs no connection; or to choose again, from an address that was typed.
fn watch(app: &AppHandle, url: Url) {
    if inside::is(&url) {
        return;
    }
    let app = app.clone();
    let before = shell(&app).came.load(Ordering::Relaxed);
    std::thread::spawn(move || {
        let stuck = || shell(&app).came.load(Ordering::Relaxed) == before;
        std::thread::sleep(PATIENCE);
        if stuck() && answers(&url) {
            std::thread::sleep(2 * PATIENCE); // (somebody is there, and slow)
        }
        if stuck() {
            if url.origin() == shell(&app).settings.home.origin() && inside::there(&app) {
                let mut to = address(&shell(&app).settings, &Place::Own);
                // Its title says so. (The query makes it another page than the one still shown, which waits for the online one.)
                to.set_query(Some("away"));
                to.set_fragment(Some("login=away"));
                go_inside(&app, to);
            } else {
                choose(&app, true);
            }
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

/// What a page asks for. An address is taken from the app's own page alone.
fn order(app: &AppHandle, order: &Url) {
    match order.host_str() {
        Some("own") => go(app, if inside::there(app) { Place::Own } else { Place::Online }),
        Some("address") if shell(app).place.lock().unwrap().is_none() => {
            let at = order.query_pairs().find(|(k, _)| k == "at").map(|(_, v)| v.into_owned());
            if let Some(url) = at.and_then(|at| typed(&at)) {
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
        inside::SCHEME => inside::is(url),
        "http" | "https" => {
            url.as_str().starts_with(OWN)
                || inside::is(url)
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
    if url.origin() != shell.settings.home.origin() && here != Some(url.origin()) {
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
    if url.scheme() != shell.settings.link {
        return;
    }
    // A friend's invite: the game asks before anything comes of it.
    let invite = url.path().trim_matches('/');
    if url.host_str() == Some("visit") && door::is_invite(invite) && inside::there(app) {
        go_inside(app, Url::parse(inside::AT).and_then(|at| at.join(&format!("visit/{invite}"))).expect("an address"));
        let _ = window(app).map(|w| w.set_focus());
        return;
    }
    if url.host_str() != Some("login") {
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

/// The window goes at once. The game sees that it is out of sight, saves the flight, and sends the world to the account. Then an
/// update goes in, if there is one. asked: for that, and the app starts again.
fn close(app: &AppHandle, asked: bool) {
    let shell = shell(app);
    shell.again.fetch_or(asked, Ordering::Relaxed);
    if shell.closing.swap(true, Ordering::Relaxed) {
        return;
    }
    if let Some(w) = window(app) {
        let _ = w.hide();
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let since = Instant::now();
        let shut = {
            let app = app.clone();
            std::thread::spawn(move || door::shut(&app))
        };
        while since.elapsed() < LAST[0] || ((account::busy(&app) || !shut.is_finished()) && since.elapsed() < LAST[1]) {
            std::thread::sleep(Duration::from_millis(100));
        }
        updates::put_in(&app, asked);
        if self::shell(&app).again.load(Ordering::Relaxed) {
            app.restart();
        }
        app.exit(0);
    });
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
    let at = if inside::is(&url) { WebviewUrl::CustomProtocol(url.clone()) } else { WebviewUrl::External(url.clone()) };
    *shell.place.lock().unwrap() = Some(place);
    let (nav, new) = (app.clone(), app.clone());
    let w = WebviewWindowBuilder::new(app, WINDOW, at)
        .use_https_scheme(true)
        .title(&shell.settings.name)
        .inner_size(1280.0, 800.0)
        .min_inner_size(640.0, 400.0)
        .background_color(Color(5, 7, 13, 255))
        // Every page in it knows that it is in the app, the online one too: the watch's voice, under the GPL, stays out
        // (src/audio/watchVoice.ts).
        .initialization_script("window.spacekaseApp = true;")
        .on_navigation(move |url| {
            if url.scheme() == ORDERS {
                // (not from in here: the page is waiting for the answer)
                let (app, url) = (nav.clone(), url.clone());
                std::thread::spawn(move || order(&app, &url));
                return false;
            }
            // One's own worlds are inside the app, also where the online game sends to their address.
            if url.host_str() == Some(self::shell(&nav).settings.own.as_str()) && inside::there(&nav) {
                go_inside(&nav, inside::same(url));
                return false;
            }
            let stay = stays(self::shell(&nav), url);
            // From the title into the online world: if nobody answers there, the title comes back and says so.
            let shell = self::shell(&nav);
            if url.origin() == shell.settings.home.origin() && *shell.place.lock().unwrap() == Some(Place::Own) {
                watch(&nav, url.clone());
            }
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
                came_to(w.app_handle(), load.url());
            }
        })
        // (To Downloads, under a name nothing has yet. Without this there are none.)
        .on_download(|_, _| true)
        .build()?;
    #[cfg(target_os = "macos")]
    full_rate(&w);
    let closing = app.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::CloseRequested { api, .. } = e {
            api.prevent_close();
            close(&closing, false);
        }
    });
    watch(app, url);
    Ok(())
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let settings: Settings = serde_json::from_str(include_str!("../../app.json")).expect("app.json");
    tauri::Builder::default()
        .runtime(tauri_runtime_wry::Wry::default())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol(inside::SCHEME, |context, asked, answer| {
            let app = context.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                answer.respond(if asked.uri().path().starts_with(account::ASKED) {
                    account::answer(&app, asked)
                } else if asked.uri().path().starts_with(door::ASKED) {
                    door::answer(&app, asked)
                } else {
                    inside::answer(&app, asked.uri().path())
                });
            });
        })
        .setup(|app| {
            let app = app.handle();
            app.manage(updates::Updates::default());
            let item = |id: &str, text: &str, key: &str, on: bool| {
                MenuItem::with_id(app, id, text, on, (!key.is_empty()).then_some(key))
            };
            let play = Submenu::with_items(
                app,
                "Play",
                true,
                &[
                    &item("other", "Another Address…", "", true)?,
                    &PredefinedMenuItem::separator(app)?,
                    &item("reload", "Reload", "CmdOrCtrl+Shift+R", true)?,
                ],
            )?;
            let menu = Menu::default(app)?;
            menu.insert(&play, usize::from(cfg!(target_os = "macos")))?;
            // (A Mac's own way to quit gives nobody any time.)
            #[cfg(target_os = "macos")]
            if let Some(tauri::menu::MenuItemKind::Submenu(first)) = menu.items()?.first() {
                if let Some(last) = first.items()?.len().checked_sub(1) {
                    first.remove_at(last)?;
                }
                if updates::wanted(app) {
                    first.insert(&updates::begin(app)?, 1)?; // (after About)
                }
                first.append(&item("quit", &format!("Quit {}", settings.name), "Cmd+Q", true)?)?;
            }
            #[cfg(not(target_os = "macos"))]
            if updates::wanted(app) {
                play.append_items(&[&PredefinedMenuItem::separator(app)?, &updates::begin(app)?])?;
            }
            app.set_menu(menu)?;
            app.on_menu_event(|app, e| match e.id().as_ref() {
                "other" => choose(app, false),
                "quit" => close(app, false),
                "updates" => updates::asked(app),
                "reload" => {
                    if let Some(w) = window(app) {
                        let _ = w.eval("location.reload()");
                    }
                }
                _ => {}
            });
            app.manage(account::Account::default());
            app.manage(door::Door::default());
            app.manage(Shell {
                settings,
                place: Mutex::new(None),
                came: AtomicU32::new(0),
                login: Mutex::default(),
                closing: AtomicBool::default(),
                again: AtomicBool::default(),
            });
            // The title screen, which has every world. Another address stays the one that was typed.
            let place = match last_place(app) {
                Some(place @ Place::Address(_)) => place,
                _ if inside::there(app) => Place::Own,
                _ => Place::Online,
            };
            open_window(app, place)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the app could not start")
        .run(|app, event| {
            match event {
                RunEvent::Opened { urls } => urls.iter().for_each(|url| handed(app, url)),
                // Opened anew while it is still closing.
                #[cfg(target_os = "macos")]
                RunEvent::Reopen { .. } if shell(app).closing.load(Ordering::Relaxed) => {
                    shell(app).again.store(true, Ordering::Relaxed);
                }
                _ => {}
            }
        });
}
