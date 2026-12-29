//! The app keeps itself up to date: it looks when it starts and once a day, fetches what is new unseen, and puts it in when the app is
//! closed, never during a flight. The game is part of the app and comes with it. Each update is signed, together with its version,
//! with a key that only we have: another one, or an old one that says it is new, isn't taken. Where to look and the key's public half
//! are in tauri.conf.json (plugins, updater): without them nothing is looked for, as in an app that somebody builds for themselves.
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult};
use tauri::async_runtime::{self, Mutex as Held};
use tauri::menu::MenuItem;
use tauri::{AppHandle, DynRuntime, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{close, window};

/// The game loads first.
const FIRST: Duration = Duration::from_secs(20);
/// From one look to the next, and to another try when there was no answer. By the clock on the wall: a computer sleeps too.
const DAY: Duration = Duration::from_secs(24 * 3600);
const HOUR: Duration = Duration::from_secs(3600);
const TICK: Duration = Duration::from_secs(600);
/// For the answer, and for the whole of an update.
const ANSWER: Duration = Duration::from_secs(30);
const WHOLE: Duration = Duration::from_secs(3600);

const LOOK: &str = "Check for Updates…";
const LOOKING: &str = "Looking for Updates…";
const READY: &str = "Restart to Update";

#[derive(Default)]
pub struct Updates {
    /// Fetched, and to be put in. Held for as long as one is looked for.
    ready: Held<Option<Update>>,
    item: Mutex<Option<MenuItem<DynRuntime>>>,
}
fn updates(app: &AppHandle) -> &Updates {
    app.state::<Updates>().inner()
}
/// What was fetched lies here until then.
fn kept(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_cache_dir().ok()?.join("update"))
}
pub fn wanted(app: &AppHandle) -> bool {
    // (While it is being worked on, its folder is no app that could be changed for another.)
    !cfg!(debug_assertions) && app.config().plugins.0.get("updater").is_some_and(|c| {
        c["pubkey"].as_str().is_some_and(|k| !k.is_empty()) && c["endpoints"].as_array().is_some_and(|e| !e.is_empty())
    })
}

/// From here on it sees to itself. Gives the menu its item.
pub fn begin(app: &AppHandle) -> tauri::Result<MenuItem<DynRuntime>> {
    let item = MenuItem::with_id(app, "updates", LOOK, true, None::<&str>)?;
    *updates(app).item.lock().unwrap() = Some(item.clone());
    if let Some(old) = kept(app) {
        let _ = std::fs::remove_file(old);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FIRST);
        loop {
            let rest = if async_runtime::block_on(look(&app, false)).is_ok() { DAY } else { HOUR };
            let now = SystemTime::now();
            // (Nor longer if the clock is set back.)
            while (now..now + rest).contains(&SystemTime::now()) {
                std::thread::sleep(TICK);
            }
        }
    });
    Ok(item)
}

/// Is there a newer one? Then it is fetched; unasked only if it can go in unasked too. The version that is ready, if any.
async fn look(app: &AppHandle, asked: bool) -> Result<Option<String>, Box<dyn std::error::Error + Send + Sync>> {
    let mut ready = updates(app).ready.lock().await;
    say(app, LOOKING, false);
    let found = async {
        let Some(mut new) = app.updater_builder().timeout(ANSWER).build()?.check().await? else {
            return Ok(None); // (also when one that was fetched has been taken back)
        };
        let to = kept(app).ok_or("no folder for it")?;
        // (Another copy of the app may have cleared it away.)
        if to.is_file() && ready.as_ref().is_some_and(|r| r.version == new.version && r.signature == new.signature) {
            return Ok(ready.take());
        }
        if !asked && !may_change() {
            return Ok(None);
        }
        new.timeout = Some(WHOLE);
        let all = new.download(|_, _| {}, || {}).await?;
        if let Some(folder) = to.parent() {
            std::fs::create_dir_all(folder)?;
        }
        std::fs::write(to, all)?;
        Ok(Some(new))
    };
    let found: Result<Option<Update>, Box<dyn std::error::Error + Send + Sync>> = found.await;
    let out = match found {
        Ok(new) => {
            *ready = new;
            Ok(ready.as_ref().map(|r| r.version.clone()))
        }
        Err(e) => {
            eprintln!("No update: {e}");
            Err(e)
        }
    };
    say(app, if ready.is_some() { READY } else { LOOK }, true);
    out
}
fn say(app: &AppHandle, text: &str, on: bool) {
    if let Some(item) = &*updates(app).item.lock().unwrap() {
        let _ = item.set_text(text);
        let _ = item.set_enabled(on);
    }
}

/// From the menu: looks now, and says what came of it.
pub fn asked(app: &AppHandle) {
    let app = app.clone();
    async_runtime::spawn(async move {
        let name = app.package_info().name.clone();
        let Some(w) = window(&app) else { return };
        let tell = |title: String, text: &str| AsyncMessageDialog::new().set_parent(&w).set_title(title).set_description(text);
        match look(&app, true).await {
            Ok(Some(version)) => {
                let (now, later) = ("Restart Now", "Later");
                let how = tell(format!("{name} {version} is ready"), "It goes in when you close the app. A flight is saved first.")
                    .set_buttons(MessageButtons::OkCancelCustom(now.into(), later.into()))
                    .show()
                    .await;
                if matches!(how, MessageDialogResult::Ok) || how == MessageDialogResult::Custom(now.into()) {
                    close(&app, true);
                }
            }
            Ok(None) => {
                let is = app.package_info().version.clone();
                tell(format!("{name} is up to date"), &format!("Version {is} is the newest.")).show().await;
            }
            Err(_) => {
                tell("No answer".into(), "Whether there is an update can't be found out just now. Try again later.").show().await;
            }
        }
    });
}

/// The app is closing, out of sight. asked: it is to start again after, and may ask for a password if it has to. In Windows the app
/// ends here, and its installer goes on.
pub fn put_in(app: &AppHandle, asked: bool) {
    // (One is being fetched: the next time.)
    let Some(update) = updates(app).ready.try_lock().ok().and_then(|mut r| r.take()) else { return };
    if !asked && !may_change() {
        return;
    }
    let done = kept(app).ok_or_else(|| "no folder".to_owned()).and_then(|from| {
        let all = std::fs::read(&from).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(from);
        // (It looks at the signature again.)
        update.restart_after_install(asked).install(all).map_err(|e| e.to_string())
    });
    if let Err(e) = done {
        eprintln!("Not updated: {e}");
        if asked {
            let say = AsyncMessageDialog::new()
                .set_title("The update couldn't be put in")
                .set_description(if cfg!(target_os = "macos") {
                    "Move the app to your Applications folder if it isn't there, and try again."
                } else {
                    "Try again later, or get the newest version from the website."
                });
            async_runtime::block_on(say.show());
        }
    }
}
/// Can the app be changed without asking for a password?
#[cfg(unix)]
fn may_change() -> bool {
    use std::os::unix::ffi::OsStrExt;
    let at = if cfg!(target_os = "macos") {
        // (….app/Contents/MacOS/…)
        std::env::current_exe().ok().and_then(|exe| Some(exe.ancestors().nth(3)?.to_owned()))
    } else {
        std::env::var_os("APPIMAGE").map(PathBuf::from)
    };
    let may = |p: &std::path::Path| {
        std::ffi::CString::new(p.as_os_str().as_bytes()).is_ok_and(|p| unsafe { libc::access(p.as_ptr(), libc::W_OK) } == 0)
    };
    at.is_some_and(|at| may(&at) && at.parent().is_some_and(may))
}
#[cfg(not(unix))]
fn may_change() -> bool {
    true
}
