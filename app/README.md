# The app

A window for the game, for computers and later for phones, made with Tauri 3 (alpha). The game is inside it, so worlds of your own need no connection and nothing else to run. The online world is the website, in the same window. There is one title screen, the one inside the app, with all worlds on it, the online one among them. The Play menu goes to another address: that page also lists games running on this computer, for whoever works on one.

```bash
npm install          # in this folder
npm run dev          # with the game as it was last put inside: node game.mjs brings it up to date
npm run build        # the game, and the app with it inside: src-tauri/target/release/bundle/
```

It needs Rust 1.95 or newer, and what [Tauri asks for](https://tauri.app/start/prerequisites/). What you build runs on your own computer. To give it to others on a Mac, sign it with a Developer ID (`security find-identity -v -p codesigning` lists yours), and let Apple check it too, or their Mac refuses to open it:

```bash
APPLE_SIGNING_IDENTITY="Developer ID Application: …" npm run build
```

With an App Store Connect key in `APPLE_API_KEY`, `APPLE_API_ISSUER` and `APPLE_API_KEY_PATH` as well, the build also sends it to Apple to be checked (notarized).

- `app.json`: the name, the addresses and the ports. Another game needs only this, `src-tauri/tauri.conf.json`, `src-tauri/Info.plist` and the icons (`npx tauri icon <picture>`).
- `src-tauri/src/lib.rs`: the window, what stays in it and what opens in the browser. `inside.rs`: the game inside, at an address that is only there (`game://localhost`). `local.rs`: finding a game on this computer (its `/manifest.webmanifest` must have "games" in `categories`).
- `src-tauri/src/account.rs`: the account, for the game inside. That may run anybody's mods, so it never gets the login: it asks for one of eight things at `/keep/…`, the app adds the login and gives back the answer, without name or email. What there is to ask, how often and how big is in the game's own `orders.json`. A game without an online part has none, and then nothing answers there.
- `game.mjs`: builds the game and puts it in `game/`, from where it goes into the app.
- `page/`: the app's own page, to choose where to play.

A page can call nothing in the app, but for those eight things, and only the game inside.

When the window is closed it goes at once, and the app stays a second or a few more: the game saves, and sends the world to the account.

**Never change the address of the game inside:** the window keeps players' worlds by it.

**Logging in** is only for SpaceKase Online, and for keeping one's own worlds and mods with the account. It happens in the browser, as Google refuses it inside an app's window: the browser hands the app a code (`spacekase://login`) that only the window that began the login can use.

## Updates

The app looks when it starts and once a day (`src-tauri/src/updates.rs`), fetches what is new unseen, and puts it in when it is closed. The menu has "Check for Updates…", which becomes "Restart to Update". An update is signed together with its version: one with another key, changed on the way, or old but said to be new isn't taken. If the app's folder can only be changed with a password, it waits until the player asks for the update.

It is off as long as `pubkey` is empty in `src-tauri/tauri.conf.json`. The key is made once, with a password, and never put into this folder:

```bash
npx tauri signer generate -w ~/.tauri/spacekase.key
```

What is then in `~/.tauri/spacekase.key.pub` goes into `pubkey`. **Keep the other file and its password in two safe places:** apps that are out there take updates from this key alone. Without it they can never be updated again.

A new version: put its number into `package.json`, then

```bash
TAURI_SIGNING_PRIVATE_KEY=~/.tauri/spacekase.key npm run release
```

It asks for the password first, and makes `release/<version>/`: the app, the update and `updates.json`, the list that apps look at. The files belong where `downloads` in `app.json` says, and the list at the address in `endpoints`. That address, too, can't change once the app is given out.

With `npm run release -- --draft` the files also go to GitHub, as a draft of the release `v<version>`: look at it there, then publish it. On a Mac it wants the app signed and checked by Apple first (above). The address in `endpoints` leads to the list in the newest release, and GitHub doesn't count one marked as a pre-release as that. Then run the workflow App there, for Windows and Linux, and when it is done `npm run release -- --finish`, with the same key: it signs those two and completes the list.

**Friends** come into a world of one's own with no server in between (`src-tauri/src/door.rs`): the app asks the player, then the router, and makes an invite with an address and a key. Without a router that lets them through, it works in the same home, or the friend's app opens the door instead. A Mac asks once whether the app may use the local network.

**Windows and Linux** are built on GitHub: Actions, App, Run workflow (`.github/workflows/app.yml` in the open repository).

Not there yet: giving the app out, phones (Android gives an app's own addresses no body of a request, so `/keep/` needs another way there). Logging in is tried on a Mac only.
