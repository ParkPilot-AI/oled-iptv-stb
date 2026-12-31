# Changelog

## 2.18.0

- **Live TV in the UK order, like Sky and Freeview.** UK channels now come first, with their Sky numbers: BBC One 101, BBC Two 102, ITV1 103, Channel 4 104, 5 105, then Sky One, Sky Atlantic, Dave, E4 and so on.
  - Film channels are in the 300s, sport in the 400s (Sky Sports Main Event 401), news in the 500s (Sky News 501) and kids in the 600s (CBeebies 608). +1 channels are 100 higher (ITV1+1 203).
  - The number keys tune to these numbers.
  - Each section (Entertainment, Movies, Sports, News, Documentaries, Kids, Music) lists its mainstream UK channels first. The sections are in Sky's order.
  - Where a playlist has several versions of a channel, the best one gets the number: your region (Settings → Library → Regional listings), then HD. The other versions follow from 800, and every other channel from 1000 in your provider's order.
  - The provider's "UK:" prefix is hidden on these channels in the guide. Favourites follow the same numbers.
  - **Settings → Library → Channel order**: Automatic (the UK order for UK playlists), UK: Sky & Freeview numbers, or Your provider's numbers.

## 2.17.0

- **Catch-up TV.** For channels your provider records, the TV guide now goes back a day.
  - Finished programmes show ↺ and **Watch again**. Press OK to watch one from the provider's recordings.
  - While watching one of these channels live, press ≡ → **Watch from the start** to restart the programme on now. From a catch-up programme, ≡ → **Back to live** returns to the channel.
  - Channels without recordings say so instead.
- **Your Shield remote's mic button opens Ask ONYX.** Inside ONYX, the mic or search button on the Shield remote (and other Android TV remotes) now starts Ask ONYX listening, instead of Google Assistant.
- **A broken screen no longer turns the whole app black.** If part of ONYX fails while drawing, only that part shows "Something went wrong here", with **Back to Home**, **Close** or **Try again**. The player overlay hides itself and the video keeps playing. Settings → System → **Error log** shows what went wrong and when. Nothing leaves the device.
- **Faster start.** Screens other than Home now load when first opened, so ONYX has a quarter less to load before Home appears (335 KB instead of 431 KB). The rest load quietly in the background once Home is up, so opening them still feels instant.

## 2.16.5

- **Fix: the start-up animation now plays.** It used to show only a still logo. The animation only ran on the first "Starting…" screen, which lasts a split second, and the "Loading playlist…" screen after it showed the finished logo. It's now a single animation over the whole start-up. It always plays through, then fades into Home, the profile picker or the login screen. It also keeps moving smoothly while the app is busy loading the playlist.
- **Longer descriptions in the spotlight.** The description at the top of Home, Movies and TV Shows now shows up to 4 lines above the Featured buttons (5 where there are none), instead of 2. It's set a little narrower so it stays easy to read and never runs into the buttons or rows.

## 2.16.4

- **A start-up animation in place of the spinner.** When ONYX opens:
  1. The "O" fades up out of black.
  2. The rest of the name slides out of it.
  3. A warm gleam sweeps across the letters.
  4. A thin line draws underneath. While the playlist loads, a soft shimmer travels along the line and the loading text fades in.
  - It plays once each time ONYX starts. Later loading screens, such as after switching playlist, show the finished logo. With reduced motion on, the logo shows without animating.

## 2.16.3

- **◀ at the start of a row goes to the side menu.** It used to jump up into the row above when a card there sat further left. ◀ and ▶ now always stay on the same row, and ◀ from its first card opens the side menu at the section you're in.
- **▶ from the side menu goes back to where you were**, for example Home's Featured tab. The open menu covers the left of the page, so it used to skip past Featured to the next button (Continue Watching).
- **"My List" is now "Favourites"** on the spotlight button and in the remote hints.
- **Extra TV guides from your phone.** Settings → Paste API keys and TV guides from your phone now has a box for extra TV guide addresses (one per line). They're saved to Settings → Library → Extra TV guides, and the guide reloads.

## 2.16.2

- **Search starts empty each time you open it.** Leaving Search clears the box, the filter and any Ask ONYX answer, so it's fresh next time. Coming back to ONYX after 15 minutes or more away also clears it. What you searched for is still under Recent searches. Opening a film or series from the results and pressing Back still returns you to your results.

## 2.16.1

- **Fix: Cast & crew photos now load.** The photos on film and series pages, and on a person's page, were loaded straight from TMDB. Every other picture in ONYX goes through its own image cache, and these now do too, so they load and stay saved on the device. A photo that can't load shows the person's initials instead of a blank circle.

## 2.16.0

- **Open from the Lumen launcher (Android TV).** Lumen's Continue watching row and its "What shall we watch?" picks can open ONYX straight to a film or episode (resuming where you left off), a series page, or a search. Other apps send ONYX the `tv.onyx.app.action.OPEN` intent with an `item` (film, episode or series from your own playlist, known fields only) or a `query`.

## 2.15.1

- **Fix: sync across devices now works when devices were set up with different server addresses.** Devices used to share only if the provider's address had been entered exactly the same way. Providers often give more than one address (http and https, different ports, backup domains), so two TVs on the same account could each sync only with themselves. Devices now share by provider username and household profile.
  - Once updated, each device sends what it has again on its next sync, so nothing is lost.
  - **Syncing as** (Settings → System → Sync across devices) shows the account and profile each device uses. Both devices need the same profile selected.

## 2.15.0

- **A more accurate TV guide.**
  - **Channels find their listings by name.** Many playlists give channels a wrong guide id, or none at all. ONYX now reads the guide's own channel list and matches channels by name and country. "BBC One HD", "BBC 1" and "BBC One London" all find the same channel, and so do "ITV" and "ITV1" or "Channel 5" and "5". A +1 channel gets its own +1 listings.
  - **Freeview listings for UK channels (on by default).** The Freeview guide covers the UK free-to-air channels, including the regional ones, with the broadcasters' own times for the next 7 days. Where it covers a channel well, the guide uses it in place of the provider's. Settings → Library has the switch and **Regional listings**, which picks the BBC One, ITV and Channel 4 region (London by default).
  - **Guides that run early or late are put right.** If the provider's guide for a channel runs a whole hour out (common around the clock change), the times are shifted to match Freeview.
  - **Gaps are filled live.** When the guide has nothing on now for a channel, ONYX asks the provider for its live now-and-next.
  - **Claude matches the rest** (when AI is on). Channels the names couldn't match are sent with a few likely guide channels each, and Claude picks the same channel or none. It never sees or invents programme times. Each channel is only asked about once.
  - **Fix one channel yourself.** In Live TV, highlight a channel, press ≡, then choose **Fix TV guide for this channel**. Pick the right guide channel (what's on now is shown to help), or choose Automatic to undo.
  - **Extra guides.** Settings → Library → Extra TV guides takes your own XMLTV addresses. The best guide is chosen for each channel.
  - **Cleaner listings.** Titles lose clutter like "(HD)", "[S]" and "New:". Live broadcasts show a red LIVE marker. Films, sport, news, kids' programmes and series each get a coloured stripe, with a key at the top of the guide and a label above the title.
  - **A line about blank programmes** (when AI is on). If the guide has no description for the programme you're on, Claude writes one line, marked AI.
  - **Guide status.** Settings → Library shows the guide sources, how many channels were matched, and any guides that were put right.

## 2.14.1

- **Hyprland: video no longer disappears when a title starts (sound kept playing over the desktop).** With NVIDIA's 620 driver, its Vulkan layer and mpv both attached HDR colour information to the video window, and Hyprland closed mpv's display connection over it. mpv now draws with OpenGL on Wayland, so only mpv sends colour information; HDR10 still reaches the TV and hardware decoding stays on.

## 2.14.0

- **Search and Ask ONYX are one page.** The separate Ask ONYX menu entry and pop-up are gone.
  - **Searching:** type in the search box and results appear as you go, as before.
  - **Asking:** press **Ask** (the keyboard's last key) for a request like "a funny film under 90 minutes" or "what football's on tonight?".
  - **Speaking:** the **Speak** button (Shield / Google TV) listens through the remote; **Phone** (Fire TV, box, laptop) opens the phone page.
  - **Answers:** they appear at the top of the results (picks with reasons, what's on with reminders, or a short reply), with ✕ to clear. Typing something new clears them too.
  - The remote's Search / voice key, the phone page and requests made while watching all open Search with the answer.
  - Without an AI key, Search looks exactly as it did.

## 2.13.0

- **Resume anywhere: sync across devices.** Stop a film on the Shield and carry on from the same minute on the laptop or the box. Favourites and programme reminders follow you too.
  - **Turning it on:** Settings → System → Sync across devices → Start syncing on one device. It shows a household sync code. On each other device, choose Join another TV and enter the code with the remote, or by scanning and typing it on your phone.
  - **What's shared:** each playlist (provider account) and household profile syncs separately. Kids' progress stays the kids'.
  - **When:** when a playlist opens, every minute, when playback stops, and a few seconds after a favourite or reminder changes. Where two devices changed the same thing, the newer change wins.
  - **Stopping:** Stop syncing on this TV turns it off on that device only, and keeps everything already there.
  - **Where it's stored:** your own Supabase project, "ONYX Sync" (London). It holds only what you watched, favourited and set reminders for: no logins, passwords or API keys. Devices can only reach it through two database functions that need the sync code, and the database keeps only a fingerprint of the code.
- Fix (2.12.0): reminders and the new-episodes notice are now saved properly.

## 2.12.0

- **Programme reminders.**
  - **Setting one:** in the TV guide, press OK on a programme that hasn't started yet. A ⏰ marks it, and OK again forgets it. Ask ONYX's "what's on" list works the same way.
  - **When it's about to start:** a "Starting now" prompt appears in the menus, or a banner over what you're watching. OK switches to the channel.
- **Sport reminders.** Add your teams in Settings → General → Sport reminders (e.g. "Arsenal, England rugby"). ONYX finds their matches in the TV guide for the next 36 hours and reminds you before kick-off. Only listings that look like sport count, so "Made in Chelsea" doesn't remind a Chelsea fan.
- **New episodes.** When your provider adds episodes to a series you watch, it's checked against the series' episode list, so a changed poster doesn't count. Home then gets a "New Episodes" row ("New: S2E5"), and you see a one-off notice.
- Rows that explain themselves now say why under the poster: New Episodes, and Complete the Collection ("Next in …").

## 2.11.0

- **Cast & crew.** Film and series pages list the cast (with character names) and key crew: director, writers and creators. Choose a person to see their page: a photo, a short biography, and every film and series of theirs that's in your playlist, with their role.
- **Complete the collection.** A film's page shows the rest of its series (e.g. a trilogy), with the ones you've watched ticked. Home gains a "Complete the Collection" row with the next part you haven't seen, for film series you've started.
- **Catch me up / What's it about?** (needs an AI key)
  - On a series page: a spoiler-free recap of the story up to the episode you're about to watch.
  - In the player's ≡ menu: Catch me up for episodes, What's it about? for films, and What's this? for the live programme on now (from the guide).
- **Under 100 Minutes.** A new Movies row of well-liked films of 70–100 minutes, for when it's already late.

## 2.10.0

- **Ask ONYX: say what you want.** Use Ask ONYX in the side menu, or the remote's Search / voice key on Android. For example:
  - "Put on BBC One"
  - "Carry on with Severance"
  - "Something like Heat but newer"
  - "A funny film under 90 minutes"
  - "What football's on tonight?"
  - "Films on after 9"

  Claude works out what you mean. ONYX then changes channel, opens or resumes the title, shows picks from your playlist (with a reason for each), or lists matching programmes from the TV guide. Choosing a programme that's on now tunes to it.
  - **Where you can speak:** on Shield and Google TV, ONYX listens through the remote's microphone using Android's speech recogniser. On Fire TV (whose mic belongs to Alexa), the box and desktops, scan the code and speak with your phone keyboard's microphone; that page stays open for more requests. You can also type on the TV.
  - **While watching:** "subtitles on", "back 30 seconds", "next episode", "switch audio", "sleep in 30 minutes" and "put on Sky News" work without leaving the player. Anything else opens in the menus.
  - **Without an AI key,** what you say becomes a normal search.
  - It only ever offers things your provider carries.

## 2.9.0

- **Skip Intro and Skip Recap.** During a series episode's intro or "previously on…", a button appears: OK skips it, and ▲ skips that series' intros automatically from then on. You can also switch that per series in the player's ≡ menu.
  - Timings come from two free community databases, TheIntroDB and IntroDB, looked up by the series' TMDB/IMDb id. IMDb lookups need your TMDB key.
  - Each timing is checked against the episode's length, so a copy cut differently doesn't get a wrong button.
  - When a show isn't in either database, ONYX learns from you: skip forward early in an episode, and the next episode of that season offers Skip Intro at the same point.
- **Up Next at the credits.** When a credits timing is known, the next-episode card appears as the credits start, not 30 seconds before the end.
- **Sleep timer** (player ≡ menu): 15, 30, 60 or 90 minutes, or the end of this episode or film. A one-minute warning appears before it ends. Then ONYX does the same as Settings → Power → Sleep: it stops playback, and turns the picture off where it can.
## 2.8.3

- **Fix: the player overlay on the set-top box and Linux desktop.** Since 2.8.0, the overlay listened for two Android-only messages (fast channel changes and typed channel numbers). The box and desktop bridge refuses messages it doesn't know, which stopped the overlay from drawing. Both are now allowed.
- The test that should have caught this was broken itself (it overflowed and checked nothing new); it's fixed and checks every channel again.

## 2.8.2

- **Android: the ONYX icon now shows on Fire TV.** Fire TV's home screen has a bug with sideloaded apps: it only finds an icon that's a plain picture stored under its usual name. The release build was scrambling resource names to save space, and 2.8.1's layered (adaptive) icon wasn't a plain picture. The APK now keeps normal names and uses the picture icon on every device. CI checks this for every build.

## 2.8.1

- **Android: a proper ONYX icon.** A white O with a Cinema Amber bar on a charcoal tile, which stands out on dark TV home screens and installers. It comes sharp at every screen size, shaped to the device's style (Android 8+), with a single-colour version for themed icons (Android 13+). The Android TV banner gets the same look.
- **Android: an app description.** Shown in Android's app details, and on the download page that Downloader opens, along with install steps.

## 2.8.0

- **Instant channel changes on Android TV.** Channel ± and the number keys go from the remote straight to the player, rather than through the on-screen overlay first. Holding Channel + now jumps several channels in one go, instead of starting and abandoning a stream for each one.
- **No more black screen while a channel starts.** A card shows the channel's logo or initials, its name and "Connecting…" until the picture arrives.
- **Silent reconnect (Android).** A dropped connection is retried quietly: 5 times, waiting longer each time, from half a second up to 8 seconds. The overlay says "Reconnecting… (2/5)", and you only see an error if all of those fail. Live streams that fall behind rejoin at the live point straight away.
- **Stream badges and health in the player bar:** for example ● Good connection · 4K · HDR10 · 5.1 Surround, or Dolby Vision, 1080p, 50fps, Stereo. A dot shows whether the connection is good, weak or reconnecting.
- **Your audio and subtitle picks carry over.** Choose French 5.1 or subtitles off in the player, and the next channel, the next episode and the next session do the same. This lasts until you change the language settings.
- **Smoother seeking.** Held ◀▶ presses add up on the bar straight away and are sent as a single seek.
- **Channel logos never leave a blank.** A tinted monogram (initials) shows until the logo has loaded, and stays if the logo fails or takes more than 8 seconds. Logos from GitHub (tv-logos) fall back to the jsDelivr CDN when GitHub is slow or rate-limits. Cached logos older than 30 days are shown straight away and refreshed in the background. A logo that failed isn't asked for again for 6 hours. Favourites' logos are fetched ahead of time.
- **Your region first.** In the TV guide, your country's categories (from the device language, e.g. "UK | …" for en-GB) come right after the genre groups. The guide opens on Favourites if you have any.
- **Never lost focus.** If the selected item disappears, the nearest one is selected at once. A direction or OK press with nothing selected now selects something rather than doing nothing.
- **High-contrast focus** (Settings → General): a ring and glow round the selected item, on top of the usual accent bar.

## 2.7.1

- **Adult channel detection is more accurate.** "Adult Swim" and "Young Adult" are no longer hidden as adult content, and names with "+18", "18 +" or 🔞 are now caught (the old pattern never matched "18+" because of the "+").
- **Switching Adult channels to Shown says what it revealed:** how many channels and titles, that your provider's playlist has none, or that the current profile is a Kids profile.

## 2.7.0

- **AI upscaling: Settings → Picture → Upscaling → AI (adaptive).** Each stream gets its own upscaler, chosen from what it really is and what's in it:
  - mpv reports the stream's real size, HDR type and frame rate. 4K streams aren't upscaled. 1080p, 720p and SD are upscaled by a small neural network running on the graphics chip: **FSRCNNX** for live action and sport, **Anime4K** for animation. SD and 720p also get debanding.
  - What's in it: live channels go by their genre (Kids → animation, Sports → sport). Claude is asked about films and series, once per title and cached, when you've added an Anthropic key. Without a key they're treated as live action.
  - Where it starts depends on how much time each frame allows (the larger network only for SD at 25 fps; 1080p uses the lighter one). If the picture drops frames, ONYX steps down to a lighter network, then to the classic scalers, and remembers that for similar streams (`upscale-perf.json`). Low-power boxes stay on Standard.
  - Stream info shows the stream as it really is (e.g. "1080p SDR", "4K HDR10") and which upscaler is in use and why. Channels whose names claim 4K or HDR but aren't get flagged: "Labelled 4K, actually 1080p".
  - The shaders ship in `resources/shaders` with their licences (FSRCNNX: LGPL-3.0; Anime4K: MIT).

## 2.6.0

- **Hyprland (Omarchy): HDR, 4K at 60 Hz and frame-rate matching in your desktop.** The ONYX app no longer runs inside a KWin window on Hyprland (SDR only); it runs straight on Hyprland, full screen on the TV.
  - ONYX adds its own window rules while it runs (and again after Hyprland reloads its config): the video stays full screen underneath, the menus and player overlay float above it, and nothing needs adding to your Hyprland config.
  - Settings → Image now has **Match frame rate** and **HDR on the TV** on Hyprland too. Films switch the TV to a refresh rate that suits them (23.976 fps → 23.98 Hz) and back afterwards; HDR films turn the TV's HDR on if it's off. Quitting ONYX puts the TV back as it was.
  - The video player stays open between titles (black while nothing plays), so playback starts sooner and the desktop's bar never shows over the menus.
  - Sleep switches off only the TV.
  - Saved passwords use your desktop keyring when there is one.
- **The player overlay window is called "ONYX overlay" again.** The page's own title renamed it "ONYX", so window rules and focus calls looking for the overlay could find the menus instead.
- **Add a playlist from your phone works with a firewall on.** The phone form now always uses port 47100 (another free port if that one's taken; `ONYX_PHONE_PORT` sets it), so a firewall can let it in. Before, it took a random port each time, which a firewall that drops incoming connections (Omarchy turns ufw on) always blocked, so the phone couldn't open the page. When ufw is on, the QR panel says which port to allow. The address shown is now always the home network's, not a Docker, VPN or VM bridge.
- **Settings → Library → Paste API keys from your phone no longer blanks the screen.** Its event wasn't on the preload bridge's list, so opening the QR code threw an error that took the whole interface down until ONYX was closed. A test now checks every event the interface listens for is allowed.
- Linux README: why the ONYX TV session fails when started from a text console while another desktop is still running.

## 2.5.2

- **Linux desktop: ONYX no longer sticks on "Connecting…".** Reading the saved password waited for a keyring in the same way. On Linux ONYX now reads it directly. If a saved password can't be read, ONYX says so and asks you to enter it again, rather than waiting.
- **Linux desktop on a laptop: ONYX goes to the TV.** In the ONYX TV session, newer KDE versions describe screens in a different layout, so the TV wasn't recognised and ONYX stayed on the laptop screen. Both layouts are read now, and `session.log` records which screen was picked. Started from the app launcher on Hyprland, ONYX opens on the TV rather than on whichever screen has focus.

## 2.5.1

- **Linux desktop: ONYX no longer sticks on "Starting…".** It waited for a password keyring that isn't there in ONYX's own session. It now keeps logins the same way as the box, and stops waiting for a keyring after a few seconds anywhere.
- Install notes: download the package first, then `sudo pacman -U onyx-tv.pkg.tar.zst` (pacman won't install an unsigned package straight from a URL).

## 2.5.0

- **ONYX for Arch Linux desktops (Omarchy and others)**: an Arch package (`onyx-tv`). It installs two ways to start ONYX:
  - **ONYX TV** on the login screen: ONYX full screen on the TV, like the set-top box. It has HDR, 4K at 60 Hz and frame-rate matching. A laptop's own screen goes off while a TV is connected. Quitting ONYX goes back to the login screen.
  - **ONYX** in the app launcher: ONYX in a window on your desktop, full screen by itself on Hyprland. This way there's no HDR.
  - On a laptop, picture settings (HDR, frame rate) now apply to the TV, not the laptop's built-in screen.

## 2.4.0

- **Settings in seven groups**: General (theme, playback), Picture, Sound (output, listening), Subtitles, Library (playlist, artwork, AI), Parental and System (updates, power). The box also keeps Controllers.
- **The power menu is Sleep or Quit** — from Settings → System and from Back on the first screen. Quit closes ONYX (on the box it starts again by itself); there's no power off or restart in the menus any more.

## 2.3.1

- **Android: the amber border around the player is gone.** It was the system's focus ring in the app's accent colour; the pages no longer draw it and the app no longer has an amber accent for Android to use.

## 2.3.0

- **Simpler Settings**: one short page per topic — Theme, Playback, Parental, Image, Output, Listening, Subtitles, Playlist, Artwork, AI, Updates and Quit (Power on the box, which also keeps Controllers for Bluetooth pairing).
  - Gone: Start in fullscreen, Custom mpv path, picture sliders, controller rumble and the About page (the version is under Updates). On the box, Wi-Fi, Box health and the remote's button pages are under Updates and Playback.
  - Android shows only what its player supports: no mpv picture or sound options; Match frame rate, Subtitles size and background work there now.
- **Android: Settings → Updates → Check for updates** downloads the newest ONYX and opens Android's installer (it installs over the old one; the first time, allow ONYX to install apps).
- **Android: Settings → Quit** closes ONYX and goes back to the home screen.

## 2.2.1

- **Android: no more border around the screen.** Android TV drew its own focus highlight around the whole menus and player overlay; ONYX shows focus itself, so it's off now.

## 2.2.0

- **Paste API keys from your phone**: Settings → Library → **Paste API keys from your phone** shows a QR code. Scan it on a phone on the same Wi-Fi, paste the TMDB and/or Anthropic key there and press Send: the TV checks the keys and saves them. No more typing long keys with the remote.
- **Android (Shield, Fire TV): "Type it on your phone"** now works there too, for adding a playlist as well as for the keys.

## 2.1.2

- **Android: saving works.** Adding a playlist stopped at "Couldn't write …/profiles.json": the app's storage check compared two spellings of the same folder (Android's /data/user/0 is a link to /data/data) and refused every file.

## 2.1.1

- **Android: installs on older Fire TV Sticks** (Fire OS 6, Android 7.1) and other Android 7.1+ TV boxes; before, those showed "There was a problem parsing the package". The UI is also built for older built-in browser engines.

## 2.1.0 — ONYX for Android TV (NVIDIA Shield)

- **New: an Android TV app**, built for the NVIDIA Shield (Pro). Same menus as the box: profiles and "Who's watching?", Home, Live TV with the TV guide, Films, Series, search, favourites and Continue Watching, plus the player overlay with audio and subtitle choice.
  - Video plays in Media3 ExoPlayer: hardware decoding, HDR10 and Dolby Vision to the TV, Dolby and DTS passed to the TV or receiver, and the TV's refresh rate matched to each film.
  - Remote, Shield controller and TV remote (HDMI-CEC) buttons work as on the box. Volume stays with the Shield.
  - Install: on the Shield, open the Downloader app and enter `github.com/ParkPilot-AI/oled-iptv-stb/releases/download/android/ONYX.apk`. New builds install over the old one.
  - Not in this version: trailers, downloads and phone login, and the box-only settings (updates, Wi-Fi, Bluetooth, button mapping, Box health, screen fit).
- Developers: `npm run build:android` builds the UI into `android/`; the Gradle app is in `android/`. `scripts/android-sim.mjs` checks the Android UI in Chromium with a pretend native side.

## 2.0.0 — built for the Minisforum AI X1 Pro

ONYX's box is now the **Minisforum AI X1 Pro** (AMD Ryzen AI 9 HX 370, Radeon 890M, HDMI 2.1), and it always runs on Wayland with HDR. Install it from the new ISO. Other mini PCs with Radeon 780M/860M/890M graphics (Beelink SER8 / SER9, GMKtec K12, Minisforum UM870 Slim / UM890 Pro) work too.

- **Wayland only.** The Classic (X11) session, Settings → System → Display system and the fallback to Classic are gone. Updates remove Openbox, picom and Xorg from existing boxes.
  - If KWin can't start, the TV shows why and tries again every 30 seconds.
  - **Hold Back for 8 seconds** now resets the picture instead: KWin's saved screen settings are forgotten, HDR goes to *HDR films only* and the session restarts.
- **HDR on the TV: Always on** is the new default (Settings → Picture → HDR on the TV: Always on · HDR films only · Off). It applies at once, and at every start.
- **4K at 60 Hz** at start, even when KWin picks 4K at 24 or 30 Hz. Films still switch the refresh rate to match.
- **AMD only.** The image installs `amd-ucode`, Mesa's Radeon VA-API driver (H.264, HEVC 10-bit and AV1 in hardware) and RADV, and the firmware for the AI X1 Pro's Radeon, MediaTek Wi-Fi 7 / Bluetooth and Realtek 2.5G Ethernet (plus Intel, for the Beelink SER8 / SER9). Intel graphics drivers, Intel HDR workarounds and the N100 sound firmware are no longer installed. KWin is on the ISO now (no download when first used).
- **Box health** checks the picture (4K at 60 Hz, HDR as set, and why not: TV input setting or cable) and warns when the graphics can't decode HEVC 10-bit (4K HDR films would stutter).
- The keyboard layout chosen at install now applies in KWin too.

## 1.12.0

- **Playback quality**: Settings → Picture → **Playback quality** (Best available · Up to 1080p · Up to 720p). Films and channels your provider lists in several qualities play the best version allowed, everywhere (rows, search, live TV). Higher versions stay as fallbacks if the chosen one won't play.
  - A film's page starts on that version too; **Version** still lets you pick another for that viewing.
  - Needs Settings → General → **Duplicate titles: best quality only** on (it groups the versions). A title that only comes in 4K still plays in 4K.

## 1.11.2

- **Smoother 4K when the graphics chip's frames can't go straight to the screen.** "Auto" hardware decoding now falls back to decoding on the graphics chip and copying the frames back, instead of quietly decoding on the processor (which drops frames at 4K).
- **Stream info says why** when HW decoding is "no", with a Decoder note from the player.

## 1.11.1

- **Mapped buttons now work in the player.** Buttons set in Button mapping by their key (such as Volume +/− and ≡ Menu) only worked in the menus; the player's controls now use the same mapping, and pick up changes straight away.
- **The ONYX remote's mapping is now the default**: Volume + / − (`=` / `-`), ≡ Menu (`c`) and Home (`Escape`) work out of the box. Boxes with nothing mapped yet get it on update; **Reset all** returns to it.

## 1.11.0

- **Button mapping**: Settings → General → **Button mapping** lists every function (arrows, OK, Back, Home, Info, ≡, Play/Pause, Stop, Volume +/−, Mute, Channel +/−, Guide, Subtitles, Audio track). Choose one, press the remote button that should do it, and it's saved. **Reset all** returns to the remote's own buttons.
  - ONYX saves the remote's own input code where it can read it, so the mapping works everywhere, including the player.
- **Remote buttons** (the tester) can also teach a button it doesn't recognise, straight after you press it.
- **More remote buttons are read.** Many remotes send their volume and media buttons from their "mouse" or "consumer control" part, which ONYX used to skip. It now reads every input device that has buttons (game controllers excepted).

## 1.10.4

- **Remote volume buttons work everywhere.** Vol +/− and mute are now also read straight from the remote, like Info and ≡. They change the volume whichever window has focus, and even when the display system keeps the media keys to itself. A key that arrives both ways only counts once.

## 1.10.3

- **Way out of a black Wayland screen: hold Back for 8 seconds.** The box switches to Classic (X11) and restarts. The button is read straight from the remote, so it works even when nothing shows.
- **The automatic fallback to Classic is harder to defeat by accident.** It still triggers after two Wayland starts without a working picture, but now only a key press that ONYX's window really received counts as "working". Buttons read straight from the remote (Info, ≡…) arrive even on a black screen, so they no longer count.

## 1.10.2

- **Update system restarts the box when it finishes**, after a 5-second countdown (**Restart box now** / **Later**), instead of restarting only the app. Everything starts fresh: the app, the display session, and any new kernel or drivers.
- **Settings → System → Power → Restart** reboots the box (with a confirmation).

## 1.10.1

- **The remote works after an update without a reboot** (Wayland). When ONYX restarts after Update system, the whole display session now restarts with it (a few seconds), instead of only the app. A new ONYX inside the old session could come up without the remote's key presses.
- **Film and series pages match the rest of the menus with Screen fit on.** Once pixel shift had moved the menus (after a couple of minutes), the detail pages applied the Screen fit margin twice and came out smaller and offset. They now line up exactly, before and after.

## 1.10.0

- **Games removed.** The Games section and GeForce NOW are gone: the side-menu item, its settings (Show Games in sidebar, Games resolution), the full-screen web player, the switch to 1080p while playing, and the Home-to-exit handling. Chromium's hardware video decoding flags, which only the web player used, are gone too (video plays in mpv). Controllers still drive the menus.

## 1.9.7

- **Screen fit is now separate for the menus and the player.** Settings → Picture has **Screen fit: menus** (the old setting, kept as it was) and **Screen fit: player** (the playback overlay and its ≡ menu). The player starts at Full screen, so shrinking the menus no longer shrinks the player.

## 1.9.6

- **The remote never loses its place.**
  - If the highlighted button disappears (for example, a row redraws while artwork or titles update), the nearest button is selected again within a second.
  - If keyboard focus ends up on no window at all (after a video, trailer or GeForce NOW closes on Wayland), ONYX takes it back, so the remote keeps working.

## 1.9.5

- **Wayland: menus no longer overflow the screen.** The menu window was framed, and a framed see-through window on Wayland gets space for decorations and a shadow, which made it larger than the screen. The player overlay, which is frameless, was always the right size. The menu window is now frameless too.
- Settings → System → About shows **Screen**: the TV's resolution, the menus' size against the screen's, and the scale. It says "fits" when they match.

## 1.9.4

- **Update system copes with weak Wi-Fi.** The ~90 MB app download used to fail with "App download failed" if the connection dropped or stalled. It now resumes from where it stopped, up to 6 times.

## 1.9.3

- **English audio by default.** Settings → Sound → Audio language now starts on English, and boxes still on "Stream default" switch to English once. Tracks that are only *named* English ("English 5.1", "ENG") count too, and commentary or audio-description tracks are only chosen when nothing else is English. Pick "Stream default" to go back.
- **No mouse pointer at start-up or when ONYX restarts** (Wayland). KWin's hide-cursor effect now hides the pointer a second after it last moved, on top of the invisible cursor theme. The page also hides the cursor from its very first frame.

## 1.9.2

- **Wayland: menus the same size as the player overlay.** The menus opened before the TV was switched to 4K, kept that first size, and came out about 7% too big. The overlay was sized correctly, so shrinking the screen to compensate made the overlay too small. The TV is now switched before the windows open, and the menus refit whenever the screen's size or scale changes. Set Settings → Picture → Screen fit back to **Full screen** after updating.

## 1.9.1

- **Row navigation on Home, Movies and TV Shows.** ▲▼ go to the previous / next row, never skipping one or jumping into the spotlight while the rows slide; the card picked is the one in the same column (or the one you were last on in that row, if it's on screen). ◀▶ go card by card and stop at the end of a row; ◀ at the start still opens the side menu. ▲ from the first row goes to the spotlight buttons.
- **4K Ultra HD rows:** Home (films and shows mixed), Movies and TV Shows. Titles count as 4K when their name or category says 4K, UHD or 2160p. Newest first.
- **Live TV in the corner (Wayland):** Back from live TV now shows the picture in the corner again, not just the sound. The menus no longer hide and reappear around a full-screen video (which lost their see-through corner); they stay up but invisible.
- **≡ menu while watching** opens reliably: a remote button that reaches the player twice (from the window and from the remote itself) only counts once, so the menu no longer opens and closes in the same instant.
- GeForce NOW at 1080p (Wayland): if KWin refuses the mode and scale change together, they're applied one after the other; the outcome is logged.

## 1.9.0

- **≡ (Menu) is now an options menu.**
  - **While watching:** Add to / Remove from Favourites (the series, for an episode), every audio track, and subtitles (Off or any track). ▲▼ choose, OK select, Back or ≡ close.
  - **On a poster or channel:** Play / Watch, Add to / Remove from Favourites, and Details.
  - Anywhere else, ≡ still jumps between the side menu and the page.

## 1.8.5

- Stream info's **HDR to the TV** now tells the TV and the box apart. It reads the TV's own capabilities (its EDID): if the TV offers HDR10 and the box still can't switch, it says the box's video output is the limit instead of pointing at the TV's settings.

## 1.8.4

- Stream info shows **HDR to the TV** for HDR films: On, or why not: the TV isn't offering HDR on this HDMI input, the TV refused the switch, the setting is off, or the box is on Classic (X11).
- If HDR can't be switched on, the refresh rate still changes on its own (it used to be skipped along with HDR).

## 1.8.3

- GeForce NOW: **Home** on the remote goes back to ONYX, whichever name the remote gives its Home key, and even if the game page swallows the key (it's also read straight from the remote).
- Removed the "Remote logo button" setting and the logo-learning option: the logo on this remote is printed, not a button.

## 1.8.2

- Settings → Picture → Screen fit now goes in 2.5% steps (2.5%, 5%, 7.5%, 10%, 12.5%, 15%).

## 1.8.1

- Wayland: no mouse pointer flashing in the middle of the screen while ONYX starts. The Wayland session now uses an invisible pointer theme. Classic (X11) already started X without a cursor.

## 1.8.0

- **AI (Claude), with your own Anthropic API key**: Settings → Library → AI (Claude).
  - **English titles:** film and series names from the provider are shown in British English, using the official UK title where there is one and keeping language and quality tags. Each name is translated once in the background and cached, so afterwards only new additions cost anything.
  - **English descriptions:** TMDB's British English overview is used first (now fetched as en-GB). A provider description that isn't English is translated when you open it.
  - **Search suggestions:** a "Suggested" row appears as you type. It handles typos, half a title, the plot, an actor or a director, and shows only titles your playlist has.
  - **Picked For You:** a Home row of picks based on what you've watched and favourited, refreshed twice a day.
- Without a key, nothing changes. Titles you watch and favourite are sent to Anthropic, and only to make picks.

## 1.7.8

- **Wayland: 4K picture.** KWin starts the TV at the mode its EDID marks "preferred", which on Panasonic TVs is 1080p, so 4K films played at 1080p (only the refresh rate was matched). ONYX now switches the TV to its biggest resolution at 60 Hz when it starts, with the interface scaled 2× so it looks the same, just sharper; films then switch to 4K at 24 Hz. Games still drop to 1080p at 1:1 and come back to 4K afterwards.

## 1.7.7

- **Wayland works on TVs hit by KDE bug 529143.** Until Arch ships KWin 6.8.4, switching to Wayland installs Arch's KWin 6.8.3-3 with the upstream fix applied (built by a new GitHub workflow, `kwin-hotfix`, from Arch's own PKGBUILD). Its version (6.8.3-3.1) is just above Arch's, so KWin 6.8.4 replaces it in a normal Update system.

## 1.7.6

- Wayland: KWin 6.8.3 crashes on start with TVs that offer interlaced modes (KDE bug 529143, fixed in KWin 6.8.4). The session now recognises this crash, stops retrying setups that can't help, and Settings says plainly that KWin 6.8.4 fixes it — run Update system once Arch ships it, then switch to Wayland again.

## 1.7.5

- **TV remote support: every button does something.** Home opens the Home screen (a playing video moves to the mini-player). ≡ jumps between the side menu and the page, and while watching opens an audio & subtitle menu. ▷‖ on a poster or channel plays it. ■ stops. i shows stream info / trailer preview. The logo button opens Search by default — choose Live TV, Favourites, Settings or Sleep in Settings → General.
- Buttons X11 never delivers (Info, Guide, the logo key, codes above 247) are read directly from the remote's input device and de-duplicated against the window's own key events.
- Settings → General → **Remote buttons**: what each button does, a live "last button pressed" tester, and learning of an unrecognised logo button.

## 1.7.4

### Removed
- **Trailer autoplay in the Movies spotlight.** Trailers no longer start by themselves
  when you rest on a film in the spotlight. Trailers are still one press away: Info (Y on a
  controller) on a poster, or the Trailer button on a film's page.

## 1.7.3

### Fixed
- **Wayland crashed at start on the box** (KWin 6.8.3 stopped within a second, every time).
  The Wayland start now tries safer setups one after another and remembers the first that
  runs: with Xwayland and HDR, then HDR without Xwayland (ONYX doesn't need it), then
  without HDR, then with KDE's default settings. Each crash's stack trace goes into the log,
  and Settings → System shows the outcome. If it only runs without HDR, Display system says
  "no HDR on this box".

## 1.7.2

### Changed
- **Why didn't Wayland start?** The Wayland session's log is now kept in the TV user's
  home folder, where it survives a power cycle (the previous attempt is kept too).
  When the box falls back to Classic, Settings → System shows the last error lines under
  "Wayland didn't start".

## 1.7.1

### Fixed
- **Settings → System → Display system seemed to do nothing.** Choosing Wayland first
  downloads the new display system (about 400 MB), and the only sign of that was a toast
  that disappeared after a few seconds, so the box looked idle for minutes, and an error
  went unseen. It now opens the same progress window as "Finish installing the update":
  what it's doing, the download as it happens, any error, and **Restart box now** when it's
  ready.

## 1.7.0

### New
- **USB & Media: play films and shows from USB drives.** Plug in a USB stick or hard disk
  and *USB & Media* appears in the side menu.
  - Drives mount by themselves (exFAT, FAT32, NTFS, ext4 and more), and **Eject** makes
    them safe to unplug.
  - Folders and videos as posters, with artwork from TMDB and the title, year, episode and
    quality (4K, HDR, 1080p) read from the file names, plus file size.
  - OK opens a folder, Back goes up. OK on a video plays the folder from there; episode
    files play on into the next one.
  - Plays through mpv, the same as streams: **4K HDR**, HEVC/AV1, lossless audio,
    subtitle files next to the video. With the Wayland session, HDR films switch the TV
    into HDR; Match frame rate applies too.
  - Resume points and Continue Watching work for files.

### Box
- New packages: udisks2, ntfs-3g (installed by "Finish installing the update").
- A polkit rule lets only the TV user mount, unmount and power off drives.

## 1.6.4

### New
- **No more duplicate listings.** When your provider lists the same film, show or channel
  several times ("Dune (2021) 4K", "Dune (2021) FHD", "Dune (2021)"; "UK: BBC One FHD / HD /
  SD"), ONYX shows it once: the best quality (4K, then 1080p, HD, unmarked, SD; HDR and HEVC
  break ties). It appears in every category any version was in, and Favourites saved for
  any version still match.
  - Language/region prefixes (EN -, FR |), years, +1 channels and regional variants stay
    separate.
  - **Automatic fallback:** if the best version won't play, the next best plays instead.
  - **Choose a version** on a film's page (*Version: 4K · 3 available*); the quality also
    shows next to the year.
  - Settings → General → *Duplicate titles: best quality only* (on by default) turns it off.

## 1.6.3

### Installer
- **A polished, centred installer.** The USB installer's text prompts are replaced by centred
  windows in ONYX's colours (the console palette is re-mapped to Onyx, Stratum, Seam, Bone
  and Lustre while it runs):
  - Welcome screen with *Install* / *Shell*.
  - **Wi-Fi from a list** sorted by signal, with *Rescan*, *Skip* and *Other…* for hidden
    networks; a password box; clear "couldn't connect" screens.
  - **Disk from a list** (never the USB stick), then a red "will be erased" confirmation.
  - **One settings form** (time zone, keyboard, box name, updates repo) with checks and
    plain-English messages.
  - **Summary** of every choice before anything is erased.
  - **One progress bar** for the whole install, following pacstrap package by package.
  - **Done** screen, and an error screen with the last log lines plus *Try again* /
    *Open a shell*.
  - Command output goes to `/root/stb-install.log` instead of scrolling over the screens.

## 1.6.2

### Fixed
- **Release build failed** (1.6.0 and 1.6.1 were never published): the Wayland session's
  packages made the installer ISO larger than GitHub's 2 GB limit for release files. They're
  now in `packages-wayland.txt`, downloaded the first time you choose Wayland in
  Settings → System → Display system (a few minutes, needs internet), so the ISO and normal
  updates are back to their usual size. Classic boxes never download them.
- The release workflow checks file sizes before publishing and warns when the ISO is close
  to the limit.

Includes everything in 1.6.0 and 1.6.1.

## 1.6.1

### Fixed
- **Clock screensaver behind a film.** The menus' idle timer kept running while a video
  played (the remote talks to the player then), so after a long film Back showed the
  screensaver and needed a second Back. No screensaver while a video plays full screen or
  in the mini-player; the timer starts afresh when you return.
- **"Finish installing the update" never went away.** It still looked for a package only the
  old GeForce NOW app used. It now checks what the latest update actually needs (the
  packages in its list that aren't installed, and Bluetooth), says what it will install,
  and disappears once done.

## 1.6.0

### New
- **Wayland with HDR (experimental)** — Settings → System → Display system. A second display
  system for the box, alongside Classic (X11), so HDR10/HLG films can be shown in real HDR:
  - HDR films switch the TV into HDR (and the right refresh rate) in one re-sync, and back
    afterwards. Settings → Picture → **HDR on the TV**: on (default) or Off (convert to SDR).
  - Everything else works as on Classic: overlay, mini-player and trailer previews (mpv stays
    below the menus, which leave a see-through hole for the picture), Match frame rate,
    1080p for Games, screen-off sleep.
  - Safety net: if the new session doesn't come up twice, the box returns to Classic by itself
    and Settings says so.
  - Best on the Beelink EQ14 (N150). Intel HDR on Linux is still young, so colours may need
    checking on your TV.

### Box
- New packages: kwin, libkscreen, xorg-xwayland (installed by the next update; Classic is
  unchanged and stays the default).
- New `stb-update session status|x11|wayland`.
- The console login script (`~/.bash_profile`) is now kept current by updates.

## 1.5.2

### Fixed
- **4K HDR films stutter.** mpv converts HDR to normal colour on the box (the TV isn't sent
  HDR yet), and by default it measured every frame's brightness to do so — too much for
  Intel graphics at 4K. That's now off: Settings → Picture → HDR brightness: *Standard*
  (default, smooth) or *Scene by scene* (the old behaviour, more GPU).

### New
- **Match frame rate** (box): films and episodes switch the TV to a refresh rate their
  frame rate divides into — 23.976 fps → 23.98 Hz, 25 fps → 25/50 Hz — so slow pans no
  longer judder, and the TV goes back to its usual rate when you stop or switch to live TV.
  The TV takes a second to re-sync at the start. Settings → Picture → Match frame rate:
  *Films and episodes* (default) or *Off*. The resolution never changes.
- **Stream info** (Info during playback) shows the TV's refresh rate and dropped frames.

## 1.5.1

### New
- **Tuned for the Beelink EQ14 (Intel N150) and other N100/N150 mini PCs.**
  - **Sound over HDMI** on these boxes: their audio chip needs `sof-firmware` and
    `alsa-ucm-conf` (installed by the next update; restart once afterwards). The box picks
    the HDMI port the TV is plugged into, and Settings → Audio output lists each HDMI port
    and the headphone jack.
  - **Low-power tuning**, detected from the processor (N100/N150, Celeron, Pentium Silver,
    i3-N): "High" upscaling uses Standard so 4K doesn't drop frames, the menus skip the blur
    effect, and the Movies trailer preview waits a little longer before it starts.
  - Settings → System shows the box (model, processor, memory) and whether low-power
    tuning is on.
- **Box health** checks sound over HDMI and shows AV1 hardware decoding where the chip has
  it (N100/N150 do; the OptiPlex's UHD 630 doesn't).

### Docs
- Beelink EQ14 setup: BIOS keys (Del / F7), power-on after a power cut, which ports to use,
  and what its HDMI 2.0 ports can do.

## 1.5.0

### New
- **New layout for Home, Movies and TV Shows** (needs a TMDB key).
  - **Spotlight** with **Resume** / **Watch now** and a **My List** toggle (Info opens the
    title's page). Home leads with new episodes of shows you watch, then the biggest new
    releases; Movies adds age rating and runtime and plays the trailer muted beside the text
    after a moment; TV Shows shows *All episodes streaming* or *New episodes Fridays*.
  - **Home:** Continue Watching, Top 10 Today (numbered), Because You Watched, New & Noteworthy
    (or On Live Now).
  - **Movies:** Trending (or Continue Watching Movies), Critically Acclaimed, a daily mood shelf
    from your taste, Hidden Gems.
  - **TV Shows:** Continue Watching with the exact episode (S2:E4 “The Aftermath”),
    Binge-Worthy Seasons, Popular Right Now, Limited Series & Mini-Series.
  - Continue Watching cards show time left. The spotlight title isn't repeated in the first
    two rows. New viewers see Most Popular and Staff Picks until they've watched something.
  - Honest labels: Top 10 is TMDB's daily trending (no per-country charts); Critically
    Acclaimed is top rated with many votes (no awards data).

### Changed
- The per-genre rows on the Discover tabs are replaced by the mood shelf; genre tabs stay.

## 1.4.7

### New
- **Games at 1080p.** On the box, the TV switches to 1080p (60 Hz) while GeForce NOW is open
  and back to its usual mode (e.g. 4K) when you return to ONYX — lighter on the box's graphics,
  and the stream itself is at most 1440p in the web player. Settings → General → Games
  resolution: *1080p while playing* (default) or *Same as the TV*.

### Box
- New package: xorg-xrandr (installed by the next update).

## 1.4.6

### New
- **Next episode suggested after you finish one.** Stop an episode near the end (or let it
  finish) and its next episode — the next in the season, or the first of the next season —
  goes to the front of **Continue Watching**, marked **Next**, with a short "Up next: S01 • E04"
  message. OK on it starts that episode. It never replaces an episode you've already started.

### Fixed
- **Bold themes: side-menu icons are white** like every other theme. The current section's
  icon was drawn in the theme colour, so it vanished on the coloured highlight when focused.

## 1.4.5

### Changed
- **GeForce NOW is web-only.** Games always opens NVIDIA's web player inside ONYX; NVIDIA's
  Linux app, its install/update, the sign-in hand-off and the Windows launcher are gone.
  Ctrl+Alt+Home (or Home on the remote) is handled by ONYX's window directly.
- **Box clean-up:** updating removes NVIDIA's Flatpak app and its data, the Flatpak remotes,
  the sign-in hand-off files, and the packages only it needed (flatpak,
  xdg-desktop-portal-gtk, vulkan-tools, xorg-xprop, upower). The openbox rules and keys for
  the app are removed too.
- Box health no longer checks the app's Vulkan decoder, the portal or web-link hand-off.

## 1.4.4

### Changed
- **Grey highlights in every theme**, as in Cinema Amber: the selected tab (pill) is neutral
  grey rather than a darker shade of the theme colour.
- **Focused menu rows** (settings, lists, episodes, text fields, profiles, the TV guide) sit on
  grey with a **solid outline** in the theme colour, so toggle switches and badges inside them
  stay clearly visible. Buttons and keyboard keys still fill with the colour; cards keep the
  solid bar. Still no glows.

## 1.4.3

### Changed
- **Flat, solid accents in every theme.** No glows, outline rings or tinted backgrounds:
  focused rows, settings, buttons, keyboard keys, profile tiles and the TV-guide selection are
  filled with the solid theme colour (text switches to black or white to stay readable), and a
  focused poster or channel card gets a solid colour bar along its bottom edge.

## 1.4.2

### Changed
- **GeForce NOW plays inside ONYX** on the box, using NVIDIA's web player
  (play.geforcenow.com) in a full-screen window. Signing in happens in that same window — no
  hand-off to a browser — and is remembered. NVIDIA's Linux app stays available from the
  Games page ("Use NVIDIA's app instead" / "Install NVIDIA's app").
- Chromium hardware video decoding (VA-API) is switched on for the box, so game streams
  aren't decoded on the processor.
- Ctrl+Alt+Home / Home closes either version and returns to ONYX.

## 1.4.1

### New
- **Box health** (Settings → System): checks graphics access, hardware video decoding,
  GeForce NOW's video decoding, the sign-in link hand-off, Bluetooth, clock, storage, memory,
  internet and pending restarts, explains each in plain English, and offers **Repair** and
  **Restart**.

### Box
- Compressed swap in RAM (zram, half the RAM up to 4 GB) so the app, the player and GeForce
  NOW together don't run out of memory. Active after the next restart.
- Weekly SSD TRIM; old Flatpak runtimes removed after GeForce NOW updates.
- New packages: vulkan-tools, xorg-xprop, upower, zram-generator.

## 1.4.0

### New
- **Button hints** for the focused item (bottom right), named for the device you're using —
  "OK · Back · Info" on a remote, coloured "A · B · Y" on a controller — fading out after 5 s.
  **Navigation sounds** and **controller rumble** (row edges, dialogs), both switchable.
- **Smoother channel changes:** the last picture stays up, dimmed, with a small "Tuning to…"
  spinner until the next channel starts — no black screen. Typing a number shows
  "104 — BBC One HD" and tunes after 1.2 s.
- **Mini-player:** Back from live TV or a trailer keeps it playing in a corner while you
  browse; Play/Pause returns to full screen, Stop or Back from the side menu closes it.
- **Add a playlist from your phone:** scan the QR code on the playlist form and type the
  details on your phone.
- **Who's watching?** Household profiles with their own favourites, Continue Watching, recent
  searches and theme; Kids profiles without adult content; optional PIN per profile.
- **Up next** card in the last 30 s of an episode, with a 10-second countdown.
- **Trailer preview:** Info (Y) on any film or series poster plays the trailer in a floating
  window beside the grid.
- **Search shortcuts:** Trending tonight, Live sports, 4K movies, Recently added, plus recent
  searches.
- **Sleep:** stops playback (freeing the provider connection) and switches the picture off;
  any key wakes. Power/Standby keys and the Power-off dialog offer it too.
- **Background updates** (playlist, TV guide, logos) are shown in Settings → Library, and
  briefly after start-up.

### Changed
- Controller: **Y** is now Info / trailer preview and **Menu** is Favourite.
- Only one stream is ever open (full screen, mini-player or preview), so single-connection
  accounts are safe.
- The playlist picker is titled "Choose a playlist".

## 1.3.0

### New
- **Bold themes** (Settings → General → Theme): **Studio Red**, **Arena Green**, **Royal Blue**,
  **Stream Purple** and **Molten Orange**. Deeper, saturated colours with a stronger glow and a
  thicker focus ring; the current menu icon and selected tab take the colour, and a very dark
  wash of it sits behind the menus (kept near black to be kind to the OLED panel). The original
  five themes are unchanged.

## 1.2.4

### Fixed
- **GeForce NOW ran without the graphics chip** (stuck on its splash screen; log: "Could not
  get DRI3 device", "software renderer: llvmpipe"). The TV user wasn't in the `render` group
  that owns the GPU's render node. The update adds it and asks for a restart.

## 1.2.3

### Fixed
- **GeForce NOW *Log in* still did nothing.** The desktop portal that passes GeForce NOW's
  sign-in link on couldn't reach the TV display ("cannot open display"). The X session now
  shares its display with those background services, and updating fixes a running box too.

## 1.2.2

### Fixed
- **Box files arrive with the update that brings them.** The updater replaces itself during an
  update, but the old copy carried on and only installed the files it knew about — so new box
  files (such as the GeForce NOW sign-in handler in 1.2.1) only appeared on the *next* update.
  The old copy now hands over to the new one to finish.

## 1.2.1

### New
- **Use a game controller in ONYX.** Any controller the box can see — USB or Bluetooth —
  moves around the menus and controls playback: D-pad or left stick to move, **A** = OK
  (hold for Favourites), **B** = Back, **LB / RB** = previous / next tab or channel,
  **X** = play/pause, **Y** = favourite, **Menu** = info. Ignored while GeForce NOW is open.
- **USB controllers are recognised.** Settings → Controllers lists every connected controller
  under *Connected now*, the Games page shows it, and plugging one in shows a toast.

### Fixed
- **GeForce NOW sign-in on the box.** GeForce NOW signs in through the web browser, and the
  box has none, so *Log in* did nothing. Web links now open in a full-screen ONYX sign-in
  window that closes by itself once you're signed in (Esc closes it any time).
- "Finish installing the update" on a box whose updater is too old now says how to fix it
  instead of "Updater exited with code 2".

## 1.2.0

### New
- **Games (GeForce NOW).** Settings → General → *Show Games in sidebar* (off by default) adds
  **Games** between TV Shows and Favourites. **Play GeForce NOW** opens NVIDIA's official app
  full screen; playback stops and the screensaver pauses while it runs, and ONYX comes back,
  focused on Games, when you quit. On the box, **Install GeForce NOW** downloads NVIDIA's
  Flatpak with live progress and *Update system* keeps it current. On Windows it launches the
  installed app or opens NVIDIA's download page. Emergency exit: **Ctrl+Alt+Home** (or Home on
  the remote).
- **Bluetooth controllers.** Settings → Controllers pairs, connects, disconnects and forgets
  controllers with the remote, gamepads listed first. A toast says when a controller connects
  or disconnects, with its battery level. Without a Bluetooth adapter the options are greyed
  out; they switch on within seconds of plugging one in.

### Box
- New packages: bluez, bluez-utils, flatpak, xdg-desktop-portal-gtk; `bluetooth.service`
  enabled; BlueZ configured for controllers (`/etc/bluetooth/main.conf`).
- `stb-update` gains `provision`, `bt …` and `games …`. Boxes updated from 1.1.0 show
  **Finish installing the update** once (and in Settings → System) to add the new packages.

## 1.1.0

### New
- **Trailers.** Film and TV show pages get a **Trailer** button when TMDB lists an official
  trailer. It plays full screen in mpv in a second or two, straight from the video servers
  (via yt-dlp) — no YouTube page, no ads. Back, or the end of the trailer, returns to the page.
  Trailers don't count as watched and never appear in Continue Watching.
  Settings → Library → Trailers turns them off.
- **Adult channels hidden by default.** Settings → General → Parental: *Adult channels:
  Hidden / Shown*, with an optional 4-digit PIN needed to show them. When hidden they're gone
  from the guide, its channel types, All channels, Search, Home rows, Favourites and channel
  surfing, along with adult film/series categories.
- **Hold OK to favourite.** Holding OK on any channel, film or series card adds it to (or
  removes it from) Favourites, so a remote without an F key can do it too.
- **Named audio and subtitle tracks.** A and S now say what you switched to, e.g.
  "Audio: English · AC3 5.1 (2/3)" or "Subtitles: Off". A no longer switches the sound off.

### Changed
- **OK pauses films and episodes** (and shows the bar). Live TV is unchanged.
- **F on an episode** adds its series to Favourites instead of asking you to go to the
  series page.
- "Favourites" spelt the British way everywhere.
- Settings: *Refresh TV guide*, *Re-match channel logos* and *Clear cached data* show that
  they're working, ignore repeat presses and report errors. Version, mpv and yt-dlp are
  read-only lines that focus skips.
- The app is called **ONYX** throughout, including the Windows installer
  (`ONYX-1.1.0-x64.exe`). Your playlists, passwords, settings, favourites and watch progress
  stay where they were.

### Under the hood
- Releases are only published after the tests, lint and a renderer build pass; pull
  requests run the same checks.
- The demo data used for browser development is no longer shipped inside the app.
- The set-top box installs `yt-dlp`.
