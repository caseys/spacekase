# Licensing

Copyright (C) 2026 the SpaceKase authors.

The code of SpaceKase is free software: you can redistribute it and modify it under the terms of the GNU Affero General Public License, version 3, as published by the Free Software Foundation, with the two additional permissions below. The full text is in [LICENSE](LICENSE). It comes without any warranty.

In short: play it, change it, share it, even sell it. If you share your version, or run it as a website, offer its source to the people who use it, under the same license. Only LICENSE and the terms below are binding; this paragraph is a summary.

## Additional permissions

These are additional permissions under section 7 of the GNU Affero General Public License, version 3.

**1. Mods.** A "mod" is a work that extends SpaceKase through its plugin interfaces, as described in `plugins/README.md`, and that contains no code from SpaceKase apart from what is needed to use those interfaces and the example mods. You may convey a mod, by itself or together with SpaceKase, under terms of your choice, whether or not it would otherwise be a work based on SpaceKase. This does not change the terms for SpaceKase itself.

**2. App stores.** You may convey SpaceKase, or a work based on it, through an app store or a similar service for distributing software, even if the terms or technical measures of that service place restrictions on recipients that this license would not otherwise allow. You may do so only if the complete Corresponding Source of what you convey is also available to everyone, at no charge, from a public network server, under this license without those restrictions, and the app or its store page says where.

The example mods, in `plugins/example/` and `public/modding/`, are there to be copied: use them in your own mods in any way you like, with no conditions.

## What is not covered

**Name and logo.** The license above gives no right to the name SpaceKase, or to the SpaceKase logo and icons. This is what you may do with them:

- **An unchanged copy** may be called SpaceKase and show the logo. You may put it on a website for anybody to play, and pass it on in any other way. Changing its address in `game.json`, or leaving out or adding mods, doesn't count as a change.
- **A changed version** that you share with others, or run for them, needs a name, a logo and icons of its own. `game.json` says where the name is set. You may say truthfully that it is based on SpaceKase.
- **A mod** may say that it is for SpaceKase.
- **SpaceKase Online** is the name of the official online game alone. No copy or version may be called that.
- Nothing may look as if it came from the makers of SpaceKase, or had their approval, when it doesn't.

These rules are about the name. They take nothing away from what the license lets you do with the code.

**Art, sounds and songs.** Unless a file or folder says otherwise, the files in `public/`, the models, images and recordings in `plugins/`, and the icons in `app/`, are not under the license above, and all rights in them are reserved. They come with the game: you may share them as they are in an unchanged copy of SpaceKase, and use them to run the game from its source and to work on contributions to it. You may not use them in anything else. A changed version that you release needs its own.

**Voices.** The spoken lines in `public/voice/` were made with a voice from ElevenLabs, under a license that is ours and that we can't pass on.

- You may share them as they are in an unchanged copy of SpaceKase, and use them to run the game from its source and to work on contributions to it.
- A changed version that you release needs voices of its own, or none: without `public/voice/` the game plays on without them. To make your own, get your own license from ElevenLabs; `scripts/gen-voice.mjs` records the lines.
- Nobody may clone the voice, make new lines from these recordings, or train anything on them.

**The watch's voice.** The voice model that the watch speaks in is our own. It is not in this repository (the site serves it at `/tts/`), is not under the license above, and all rights in it are reserved: it comes with our site alone. Don't copy it, pass it on, clone the voice or train anything on it. A changed version needs a voice of its own, or none: without `/tts/` the game plays on without one.

**Work by others.** Some parts are by other people, under their own licenses:

- The open sea (`src/render/nearOcean.ts`) is based on web-ocean, and the shoreline (`src/render/shore.ts`) on Shoreline. Both are under the MIT license; the notices are in those files and have to stay there.
- The petals of the meadows (`src/render/petals/petals.webp`) and their shapes in `src/render/flowers.ts` are from Inkwell WebGPU Flowers, under the MIT license; the notice is in `src/pages/licenses/inkwell-flowers.txt`.
- The libraries listed in `package.json` have their own licenses.
- The watch's voice turns words into sounds with eSpeak NG, under the GNU General Public License, version 3 or later, which section 13 of both licenses lets go with this code. It is no part of the build: a file of its own at `/tts/`, loaded by `src/audio/espeakWorker.ts`. Additional permission 2 doesn't cover it, so a copy conveyed through an app store is without it, as ours is.
- A folder with a `CREDITS.md` or `LICENSES.md` says there what it contains.
