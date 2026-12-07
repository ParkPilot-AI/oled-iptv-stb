# ONYX for Android TV (NVIDIA Shield)

The ONYX UI (the same React app as the box) in two WebViews, over a native video
layer:

| Layer          | What                                                                                                            | Where                            |
| -------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Video          | Media3 ExoPlayer on a SurfaceView: hardware decoding, HDR10 / Dolby Vision passthrough, Dolby / DTS passthrough | `PlayerHost.kt`, `VideoLayer.kt` |
| Menus          | `index.html`, see-through where the video shows (mini-player)                                                   | `MainActivity.kt`                |
| Player overlay | `index.html#osd`, on top while a video is full screen                                                           | `MainActivity.kt`                |

The back end (Xtream client, catalogue and TV guide, profiles, favourites, progress,
the player session) is the desktop app's `electron/*.js`, running in the menus page:
`vite --mode android` swaps Node and Electron for small shims (`src/android/shims`)
and the native side (`window.OnyxNative`, `Bridge.kt`):

- files → the app's private storage; passwords → Android Keystore (`SecretBox.kt`);
- network → `https://onyx.local/proxy` (IPTV panels send no CORS headers), images →
  `/img` (downscaled, cached on disk) — both in `WebHost.kt`;
- mpv → `src/android/mpv.js`, which drives ExoPlayer with mpv-style commands and gets
  mpv-style properties back, so `electron/player.js` runs unchanged;
- refresh rate → `DisplayModes.kt` (same rule as the box's `kscreen.js`).

## Build

```sh
npm ci
npm run build:android          # UI → android/app/src/main/assets/web
gradle -p android assembleRelease   # JDK 17, Android SDK 35, Gradle 8.11+
```

CI (`.github/workflows/android.yml`) builds every push; builds of `main` are published
as the release `android-v<version>` and as `android/ONYX.apk` (never the repository's
"latest" release, which the set-top box updater uses).

Signing: the repository secrets `ONYX_KEYSTORE_B64` (base64 of a PKCS#12 keystore with
the key alias `onyx`) and `ONYX_KEYSTORE_PASSWORD`. Android only installs an update
signed with the same key as the installed app, so only builds signed with it are
published; without the secrets CI builds a debug-signed APK as an artifact only.

## Check the UI without a Shield

```sh
node scripts/android-sim.mjs --shots /tmp/onyx-android
```

Runs the Android build in Chromium with a pretend native side and a fake Xtream panel:
login, catalogue, TV guide, Home, live TV and a film in the overlay page, stop.
