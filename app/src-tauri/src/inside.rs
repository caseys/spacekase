//! The game inside the app (../../game.mjs puts it there): its files, handed to the window at an address of their own. No server
//! runs for it and nothing is asked of the network. What a player keeps, the window keeps for that address: it can never change.
use std::path::{Component, Path, PathBuf};

use tauri::http::{HeaderName, HeaderValue, Response, StatusCode};
use tauri::{AppHandle, Manager, Url};

pub const SCHEME: &str = "game";
pub const AT: &str = if cfg!(any(windows, target_os = "android")) {
    "https://game.localhost/"
} else {
    "game://localhost/"
};
/// A site's rules for its files, as Cloudflare and Netlify read them: the game brings its own.
const RULES: &str = "_headers";

pub fn is(url: &Url) -> bool {
    url.as_str().starts_with(AT)
}
/// The same page of the game inside.
pub fn same(url: &Url) -> Url {
    let mut to = Url::parse(AT).expect("an address");
    to.set_path(url.path());
    to.set_query(url.query());
    to.set_fragment(url.fragment());
    to
}

pub fn folder(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().resource_dir().ok()?.join("game"))
}
/// An app built without a game is only a window.
pub fn there(app: &AppHandle) -> bool {
    folder(app).is_some_and(|f| f.join("index.html").is_file())
}

pub fn answer(app: &AppHandle, path: &str) -> Response<Vec<u8>> {
    folder(app).and_then(|f| file(&f, path)).unwrap_or_else(|| {
        let mut none = Response::new(Vec::new());
        *none.status_mut() = StatusCode::NOT_FOUND;
        none
    })
}
fn file(folder: &Path, asked: &str) -> Option<Response<Vec<u8>>> {
    let path = asked.trim_matches('/');
    // Down into the folder only.
    if !Path::new(path).components().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    let is_page = !path.rsplit('/').next()?.contains('.');
    let names = if path.is_empty() {
        vec!["index.html".to_owned()]
    } else if path.starts_with("api/") || path.starts_with("auth/") {
        return None; // a server's
    } else if is_page {
        vec![format!("{path}.html"), "index.html".to_owned()]
    } else {
        vec![path.to_owned()]
    };
    let (name, body) = names.into_iter().find_map(|n| Some((n.clone(), std::fs::read(folder.join(&n)).ok()?)))?;
    let mut answer = Response::new(body);
    let headers = answer.headers_mut();
    let rules = std::fs::read_to_string(folder.join(RULES)).unwrap_or_default();
    for (key, value) in rules_for(&rules, &format!("/{path}")) {
        if let (Ok(key), Ok(value)) = (HeaderName::try_from(key), HeaderValue::from_str(value)) {
            headers.insert(key, value);
        }
    }
    headers.insert("content-type", HeaderValue::from_static(kind(&name)));
    // The game's page is cross-origin isolated, as on the server (deploy/worker.js), and its workers' files say so too.
    headers.insert("cross-origin-opener-policy", HeaderValue::from_static("same-origin"));
    headers.insert("cross-origin-embedder-policy", HeaderValue::from_static("require-corp"));
    Some(answer)
}

/// A line that isn't set in is the address the ones after it are for, with a * at its end for all under it; "! Name" takes one away.
fn rules_for<'a>(rules: &'a str, path: &str) -> Vec<(&'a str, &'a str)> {
    let mut all: Vec<(&str, &str)> = Vec::new();
    let mut ours = false;
    for line in rules.lines().filter(|l| !l.trim_start().starts_with('#') && !l.trim().is_empty()) {
        if !line.starts_with(char::is_whitespace) {
            let at = line.trim();
            ours = at.strip_suffix('*').map_or(at == path, |start| path.starts_with(start));
        } else if !ours {
        } else if let Some(name) = line.trim().strip_prefix('!') {
            all.retain(|(k, _)| !k.eq_ignore_ascii_case(name.trim()));
        } else if let Some((name, value)) = line.trim().split_once(':') {
            all.push((name.trim(), value.trim()));
        }
    }
    all
}

fn kind(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "webmanifest" => "application/manifest+json",
        "wasm" => "application/wasm",
        "txt" | "md" | "ts" => "text/plain; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "glb" => "model/gltf-binary",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}
