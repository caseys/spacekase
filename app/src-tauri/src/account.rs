//! The account, for the game inside the app (inside.rs). That game may run anybody's mods, so it never has the login: it asks here,
//! at an address of its own (keep/), and the answer comes back without a name or an address. On the web a page out of sight does it:
//! these are the same eight things, each only so often. Both go by the game's own lists (LISTS), which it brings only if it has an
//! online part: an open game has none, and then nothing here answers.
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};
use std::sync::mpsc::channel;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{Map, Value, json};
use tauri::http::{HeaderValue, Method, Request, Response, StatusCode};
use tauri::webview::Cookie;
use tauri::webview::cookie::time::OffsetDateTime;
use tauri::{AppHandle, Manager, Url};

use crate::{inside, shell, window};

/// Under this the game inside asks.
pub const ASKED: &str = "/keep/";
/// It says that it is the game which asks: another site's page can't add it without asking first, and nobody answers that.
const MARK: &str = "x-keep";
/// Why there is no answer of the server's.
const NO: &str = "x-no";
const WIRE: &str = "x-wire";
/// The game's lists, put in by ../../game.mjs: how often and how big, and the settings and designs that go along.
const LISTS: [&str; 2] = ["keep/orders.json", "keep/carried.json"];

struct Lists {
    orders: Value,
    carried: Vec<String>,
}
#[derive(Default)]
pub struct Account {
    lists: OnceLock<Option<Lists>>,
    client: OnceLock<reqwest::blocking::Client>,
    /// What is left of each, and since when.
    left: Mutex<HashMap<String, (f64, Instant)>>,
    /// The online page's storage can only be written when it is there: what is to be done in it then, the last of each order.
    to_do: Mutex<BTreeMap<&'static str, String>>,
    /// What came along from it.
    came: Mutex<Option<Map<String, Value>>>,
    /// Asked for and not answered yet.
    open: AtomicU32,
    /// Bytes of what is being sent.
    held: AtomicUsize,
}

type Answer = Result<Response<Vec<u8>>, &'static str>;
/// Bytes that may be on their way at once: the biggest zip, and what else there is meanwhile.
const HELD: usize = 300_000_000;
const UNREACHED: &str = "The online address can't be reached";

fn account(app: &AppHandle) -> &Account {
    app.state::<Account>().inner()
}
fn lists(app: &AppHandle) -> Option<&Lists> {
    let read = || {
        let [orders, carried] = LISTS.map(|f| std::fs::read(inside::folder(app)?.join(f)).ok());
        Some(Lists { orders: serde_json::from_slice(&orders?).ok()?, carried: serde_json::from_slice(&carried?).ok()? })
    };
    account(app).lists.get_or_init(read).as_ref()
}
pub fn plain(status: u16, body: Vec<u8>) -> Response<Vec<u8>> {
    let mut r = Response::new(body);
    *r.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
    let h = r.headers_mut();
    h.insert("content-type", HeaderValue::from_static("application/octet-stream"));
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert("cache-control", HeaderValue::from_static("no-store"));
    r
}
pub fn said(what: &Value) -> Answer {
    Ok(plain(200, what.to_string().into_bytes()))
}

/// The game is still sending something.
pub fn busy(app: &AppHandle) -> bool {
    account(app).open.load(Ordering::Relaxed) > 0
}
pub fn answer(app: &AppHandle, asked: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Account { open, held, .. } = account(app);
    // (Settings and designs are taken apart here, which takes many times their size.)
    let size = asked.body().len() * if asked.uri().path().ends_with("/carry") { 16 } else { 1 };
    open.fetch_add(1, Ordering::Relaxed);
    let full = held.fetch_add(size, Ordering::Relaxed) + size > HELD && size > 0;
    let taken = match lists(app) {
        Some(lists) if is_ours(app, &asked) => {
            if full { Ok(plain(429, Vec::new())) } else { order(app, lists, asked) }
        }
        _ => Err("No"),
    };
    held.fetch_sub(size, Ordering::Relaxed);
    open.fetch_sub(1, Ordering::Relaxed);
    taken.unwrap_or_else(refused)
}
pub fn refused(why: &'static str) -> Response<Vec<u8>> {
    let mut r = plain(504, Vec::new());
    r.headers_mut().insert(NO, HeaderValue::from_static(why));
    r
}
/// Only the game inside, while it is what the window shows.
pub fn is_ours(app: &AppHandle, asked: &Request<Vec<u8>>) -> bool {
    let from = asked.headers().get("origin");
    asked.headers().contains_key(MARK)
        && from.is_none_or(|o| o.as_bytes() == inside::AT.trim_end_matches('/').as_bytes())
        && window(app).and_then(|w| w.url().ok()).is_some_and(|at| inside::is(&at))
}

fn order(app: &AppHandle, lists: &Lists, asked: Request<Vec<u8>>) -> Answer {
    let uri = asked.uri().clone();
    let rest = uri.path().strip_prefix(ASKED).ok_or("No")?;
    let (what, path) = rest.split_once('/').map_or((rest, ""), |(what, _)| (what, &rest[what.len()..]));
    let query = uri.query();
    let method = asked.method().clone();
    // Which messages the game that asks speaks (src/online/speaks.ts): the server refuses one that is too old.
    let wire = asked.headers().get(WIRE).cloned();
    let may = |which: &[&str]| account(app).may(&lists.orders, which);
    let must = |which: &str| if may(&[which]) { Ok(()) } else { Err("Too often") };
    let most = |at: &str| lists.orders.pointer(at).and_then(Value::as_u64).unwrap_or(0) as usize;
    // (All but the two that hand on what the server says are one address and one method.)
    if !matches!(what, "worlds" | "mods") && (!path.is_empty() || query.is_some() || method != Method::POST) {
        return Err("No");
    }
    match what {
        // Is somebody logged in, and could they be, and which terms they agreed to? Not what they are called, or where they
        // play. The account's number is given: what the game inside knows of kept worlds is filed by it.
        "who" => {
            must("who")?;
            let r = send(app, Method::GET, "/api/me", None, wire, Vec::new())?;
            let me: Value = match serde_json::from_slice(r.body()) {
                Ok(me) if r.status().is_success() => me,
                _ => return said(&Value::Null),
            };
            let mut out = json!({ "who": null, "test": false, "systems": [] });
            for k in ["account", "login", "person", "terms"] {
                if let Some(v) = me.get(k) {
                    out[k] = v.clone();
                }
            }
            said(&out)
        }
        // The backups of their worlds. An earlier version can be read, and nothing else.
        "worlds" => {
            let id = path.strip_prefix('/');
            let older = query.map(|q| q.strip_prefix("older=").filter(|n| is_number(n)).ok_or("No")).transpose()?;
            let good = match method {
                Method::GET => id.is_none_or(|id| is_word(id, 40)),
                Method::PUT | Method::DELETE => older.is_none() && id.is_some_and(|id| is_word(id, 40)),
                _ => false,
            };
            if !good {
                return Err("No");
            }
            let meta = asked.headers().get("x-world").cloned();
            if method == Method::PUT {
                let meta = meta.as_ref().ok_or("No")?;
                if asked.body().len() > most("/worlds/PUT/body") || meta.len() > most("/worlds/PUT/meta") {
                    return Ok(plain(413, Vec::new()));
                }
            }
            if !may(&[&format!("worlds {method}")]) {
                return Ok(plain(429, Vec::new()));
            }
            let to = format!("/api/worlds{path}{}", older.map_or(String::new(), |n| format!("?older={n}")));
            let meta = meta.filter(|_| method == Method::PUT);
            send(app, method, &to, meta, wire, asked.into_body())
        }
        // The KSP mods they have added, with the zips. Nothing else of the account can be reached by it.
        "mods" => {
            if !matches!(method, Method::GET | Method::PUT | Method::POST | Method::DELETE) || !is_mods(path, query) {
                return Err("No");
            }
            let zip = method == Method::PUT && path.starts_with("/zip/");
            if asked.body().len() > most(if zip { "/mods/zip/body" } else { "/mods/body" }) {
                return Ok(plain(413, Vec::new()));
            }
            if !may(if zip { &["mods", "mods zip"] } else { &["mods"] }) {
                return Ok(plain(429, Vec::new()));
            }
            let to = format!("/api/modset{path}{}", query.map_or(String::new(), |q| format!("?{q}")));
            send(app, method, &to, None, wire, asked.into_body())
        }
        // An invite into a world of theirs. The worst it can be used for is to let somebody into the visit it is for.
        "visit" => {
            if !may(&["visit"]) {
                return Ok(plain(429, Vec::new()));
            }
            send(app, Method::POST, "/api/visit", None, wire, Vec::new())
        }
        // Log out, everywhere here. The worst it can be used for is to log somebody out.
        "out" => {
            must("out")?;
            let r = send(app, Method::POST, "/api/logout", None, wire, Vec::new())?;
            if r.status().is_success() {
                // (what this browser knew of the online world: app/online.ts)
                account(app).then(
                    "out",
                    r#"localStorage.removeItem("spacerace.agency.v1");
                    if (localStorage.getItem("spacerace.world.v1") === "online") localStorage.removeItem("spacerace.world.v1");"#
                        .to_owned(),
                );
            }
            Ok(r)
        }
        // What goes along to the game inside: put by when the window left the online page (leave).
        "take" => {
            must("take")?;
            said(&account(app).came.lock().unwrap().take().ok_or("Nothing came")?.into())
        }
        // The invite a login was started from, kept for the way back to it after, and used for nothing else.
        "back" => {
            let code = std::str::from_utf8(asked.body()).unwrap_or_default();
            // (what an invite's code looks like)
            if code.len() != 9 || !code.bytes().all(|b| b.is_ascii_uppercase() && !b"AEIOUY".contains(&b)) {
                return Err("No");
            }
            must("back")?;
            account(app).then(
                "back",
                format!(r#"localStorage.setItem("spacerace.visit-back", JSON.stringify({{ code: "{code}", at: Date.now() }}));"#),
            );
            said(&Value::Null)
        }
        // What comes along from it: put by, for the game there to check.
        "carry" => {
            if asked.body().len() > 4 * most("/carry/chars") {
                return Err("Too much");
            }
            must("carry")?;
            let what: Map<String, Value> = serde_json::from_slice(asked.body()).map_err(|_| "No")?;
            let all = Value::from(lists.only(what)).to_string();
            if all.encode_utf16().count() > most("/carry/chars") {
                return Err("Too much");
            }
            account(app).then("carry", format!(r#"localStorage.setItem("spacerace.carried", {});"#, Value::from(all)));
            said(&Value::Null)
        }
        _ => Err("No"),
    }
}

impl Lists {
    fn only(&self, what: Map<String, Value>) -> Map<String, Value> {
        what.into_iter().filter(|(k, v)| v.is_string() && self.carried.contains(k)).collect()
    }
}
impl Account {
    /// Is there room for one more of each? Then it is counted. rate: so many a minute, and as many at once after a quiet minute.
    fn may(&self, orders: &Value, which: &[&str]) -> bool {
        let mut all = self.left.lock().unwrap();
        let now = Instant::now();
        let left: Vec<f64> = which
            .iter()
            .map(|k| {
                let rate = orders.pointer(&format!("/{}/rate", k.replace(' ', "/"))).and_then(Value::as_f64).unwrap_or(0.0);
                all.get(*k).map_or(rate, |(n, at)| rate.min(n + (now - *at).as_secs_f64() * rate / 60.0))
            })
            .collect();
        let room = left.iter().all(|n| *n >= 1.0);
        if room {
            for (k, n) in which.iter().zip(left) {
                all.insert((*k).to_owned(), (n - 1.0, now));
            }
        }
        room
    }
    fn then(&self, order: &'static str, js: String) {
        self.to_do.lock().unwrap().insert(order, js);
    }
}

fn is_word(s: &str, most: usize) -> bool {
    (1..=most).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}
fn is_number(s: &str) -> bool {
    (1..=16).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}
fn is_sum(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}
/// The addresses there are for mods, the same ones as on the web.
fn is_mods(path: &str, query: Option<&str>) -> bool {
    let parts: Vec<&str> = path.split('/').skip(1).collect();
    let mod_of = |q: &str| q.strip_prefix("mod=").is_some_and(|m| is_word(m, 80));
    match (parts.as_slice(), query) {
        ([] | ["have"], None) => true,
        (["fetch" | "zip", sum], None) => is_sum(sum),
        (["zip", sum], Some(q)) => is_sum(sum) && mod_of(q),
        (["mod", id], None) => is_word(id, 80),
        (["prove", sum], Some(q)) => {
            let token = |t: &str| {
                (1..=400).contains(&t.len())
                    && t.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b',' | b'%' | b'-'))
            };
            is_sum(sum)
                && q.strip_prefix("token=")
                    .and_then(|q| q.split_once('&'))
                    .is_some_and(|(t, rest)| token(t) && mod_of(rest))
        }
        _ => false,
    }
}

/// To the server, with the login that the window keeps for its address.
fn send(
    app: &AppHandle,
    method: Method,
    path: &str,
    meta: Option<HeaderValue>,
    wire: Option<HeaderValue>,
    body: Vec<u8>,
) -> Answer {
    let home = &shell(app).settings.home;
    let to = home.join(path).map_err(|_| "No")?;
    let client = account(app).client.get_or_init(|| {
        reqwest::blocking::Client::builder()
            .user_agent(format!("SpaceKase/{}", app.package_info().version))
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(600))
            .build()
            .expect("a client")
    });
    let mut ask = client.request(method, to).header("origin", home.origin().ascii_serialization());
    let login = login(app, home);
    if !login.is_empty() {
        let all: Vec<String> = login.iter().map(|c| format!("{}={}", c.name(), c.value())).collect();
        ask = ask.header("cookie", all.join("; "));
    }
    if let Some(meta) = meta {
        ask = ask.header("x-world", meta);
    }
    if let Some(wire) = wire {
        ask = ask.header(WIRE, wire);
    }
    let r = ask.body(body).send().map_err(|_| UNREACHED)?;
    for c in r.headers().get_all("set-cookie") {
        if let Some(c) = c.to_str().ok().and_then(|c| Cookie::parse(c.to_owned()).ok()) {
            renew(app, home, &login, c);
        }
    }
    let status = r.status().as_u16();
    let more = ["x-rev", WIRE].map(|k| (k, r.headers().get(k).cloned()));
    let mut out = plain(status, r.bytes().map_err(|_| UNREACHED)?.to_vec());
    for (k, v) in more {
        if let Some(v) = v {
            out.headers_mut().insert(k, v);
        }
    }
    Ok(out)
}
/// The two cookies of the login, by the names they have at that address.
fn login(app: &AppHandle, home: &Url) -> Vec<Cookie<'static>> {
    let before = if home.scheme() == "https" { "__Host-" } else { "" };
    let ours = |c: &Cookie| c.name().strip_prefix(before).is_some_and(|n| matches!(n, "session" | "who"));
    let all = window(app).and_then(|w| w.cookies_for_url(home.clone()).ok()).unwrap_or_default();
    all.into_iter().filter(ours).collect()
}
/// The server gave the login more time, or ended it. Only one that is still as it was sent: by now they may have logged out, or in
/// as somebody else.
fn renew(app: &AppHandle, home: &Url, sent: &[Cookie<'static>], mut new: Cookie<'static>) {
    let Some(w) = window(app) else { return };
    let now = login(app, home);
    let same = |c: &&Cookie| c.name() == new.name();
    let (Some(old), Some(was)) = (now.iter().find(same), sent.iter().find(same)) else { return };
    if old.value() != was.value() {
        return;
    }
    let age = new.max_age().unwrap_or_default();
    if age.is_positive() {
        new.set_domain(home.host_str().unwrap_or_default().to_owned());
        new.set_expires(OffsetDateTime::now_utc() + age);
        new.set_max_age(None);
        let _ = w.set_cookie(new);
    } else {
        let _ = w.delete_cookie(old.clone());
    }
}

/// The online page is there: what was put by for it goes into its storage, before the game there reads that. (If it comes too late,
/// it is found there the next time.)
pub fn arrive(app: &AppHandle) {
    let all = account(app).to_do.lock().unwrap().clone();
    let Some(w) = window(app).filter(|_| !all.is_empty()) else { return };
    let home = Value::from(shell(app).settings.home.origin().ascii_serialization());
    let js: String = all.values().map(|js| format!("try {{ {js} }} catch {{}}\n")).collect();
    let app = app.clone();
    // Another page may have come in between: it is done only when the right one says so.
    let _ = w.eval_with_callback(
        format!("(() => {{ if (location.origin !== {home}) return false;\n{js}return true; }})()"),
        move |done| {
            if done == "true" {
                account(&app).to_do.lock().unwrap().retain(|order, js| all.get(order) != Some(js));
            }
        },
    );
}
/// The window is about to leave the online page for the game inside: what goes along is put by. Waits for the page, so never on the
/// main thread.
pub fn leave(app: &AppHandle) {
    let (Some(lists), Some(w)) = (lists(app), window(app)) else { return };
    let home = Value::from(shell(app).settings.home.origin().ascii_serialization());
    let keys = Value::from(lists.carried.clone());
    let (tell, told) = channel();
    let js = format!(
        r#"(() => {{
            if (location.origin !== {home}) return null;
            const what = {{}};
            for (const k of {keys}) {{
                const v = localStorage.getItem(k);
                if (v !== null) what[k] = v;
            }}
            try {{ localStorage.setItem("spacerace.handed", JSON.stringify(what)); }} catch {{}}
            return what;
        }})()"#
    );
    let asked = w.eval_with_callback(js, move |said| {
        let _ = tell.send(said);
    });
    if asked.is_err() {
        return;
    }
    let what = told.recv_timeout(Duration::from_secs(2)).ok().and_then(|said| serde_json::from_str(&said).ok());
    if let Some(Value::Object(what)) = what {
        *account(app).came.lock().unwrap() = Some(lists.only(what));
    }
}
