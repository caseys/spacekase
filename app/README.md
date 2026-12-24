# The app

A window for the game, for computers and later for phones, made with Tauri 3 (alpha). It opens SpaceKase Online, looks for a game running on this computer and offers to switch to it. The Play menu goes to either, or to another address. It starts where you were the last time.

```bash
npm install          # in this folder
npm run dev
npm run build        # the app itself: src-tauri/target/release/bundle/
```

It needs Rust 1.95 or newer, and what [Tauri asks for](https://tauri.app/start/prerequisites/). What you build isn't signed: that is for whoever gives it to others.

- `app.json`: the name, the addresses and the ports. Another game needs only this, `src-tauri/tauri.conf.json`, `src-tauri/Info.plist` and the icons (`npx tauri icon <picture>`).
- `src-tauri/src/lib.rs`: the window, what stays in it and what opens in the browser. `local.rs`: finding a game on this computer (its `/manifest.webmanifest` must have "games" in `categories`). `offer.js`: the offer to switch.
- `page/`: the app's own page, to choose where to play.

The game knows nothing of the app, and a page can call nothing in it.

**Logging in** is only for SpaceKase Online. It happens in the browser, as Google refuses it inside an app's window: the browser hands the app a code (`spacekase://login`) that only the window that began the login can use.

Not there yet: signing, updates, phones. Logging in is tried on a Mac only.
