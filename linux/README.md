# ONYX on Arch Linux (Omarchy and other desktops)

## Install or update

```sh
curl -LO https://github.com/ParkPilot-AI/oled-iptv-stb/releases/download/linux/onyx-tv.pkg.tar.zst
sudo pacman -U onyx-tv.pkg.tar.zst
```

(Download first: pacman only installs unsigned packages from a local file.)

The package pulls in mpv, KWin (only ONYX uses it) and kscreen. ONYX keeps its settings in `~/.config/ONYX`.

## Ways to run it

- **ONYX app on Hyprland (Omarchy).** Start it from the app launcher, or run `onyx-tv`.
  - ONYX runs straight on Hyprland, full screen on the TV (any screen that isn't a laptop's own panel). Your other screens and apps keep working.
  - You get HDR, 4K at 60 Hz and frame-rate matching (Settings → Image).
  - Hyprland 0.55 or newer with the Lua config (Omarchy's). ONYX adds its own window rules while it runs; there's nothing to add to your config.
  - For HDR all the time, put the TV in HDR in `~/.config/hypr/monitors.lua`, for example:
    `hl.monitor({ output = "HDMI-A-1", mode = "3840x2160@60", position = "auto", scale = 2, bitdepth = 10, cm = "hdr" })`.
    Otherwise ONYX switches the TV into HDR while it runs (HDR on the TV: Always on), or only for HDR films (HDR films only).
  - Saved playlist passwords go in your desktop keyring (GNOME Keyring or KWallet's Secret Service) when there is one. Passwords saved by the ONYX TV session, or by an older ONYX under its earlier name (OLED IPTV), can't be read here: Change playlist and type the password again, once.
  - `ONYX_HYPRLAND=0 onyx-tv` runs the old way instead (inside a KWin window, SDR only).
- **ONYX TV session.** Log out, choose **ONYX TV** on the login screen, then log in. You can also run `onyx-tv-session` from a text console (Ctrl+Alt+F3).
  - ONYX runs full screen straight on the graphics card, like the set-top box: HDR, 4K at 60 Hz and frame-rate matching.
  - On a laptop, the built-in screen switches off while a TV is connected.
  - Quit ONYX (Settings → System → Power → Quit) to get back to the login screen.
  - Log out of your desktop first. Started from a text console while Hyprland is still running, KWin can't take over the graphics card ("drmModeListLessees() failed: Permission denied", "EACCESS" in `session.log`). With auto-login there's no login screen to choose it from: use the Hyprland app instead.
- **ONYX app on other desktops** (GNOME, KDE…). Start it from the app launcher, or run `onyx-tv`. ONYX runs in a KWin window (use the desktop's full-screen key); the picture is SDR.

## Add a playlist from your phone (firewall)

The playlist form shows a QR code: your phone opens a page served by ONYX on port **47100**. Omarchy turns on the `ufw` firewall, which drops incoming connections, so let your home network in once:

```sh
sudo ufw allow from 192.168.0.0/16 to any port 47100 proto tcp comment 'ONYX phone login'
```

(Use your own network's range if it isn't 192.168.x.x. `ONYX_PHONE_PORT=… onyx-tv` picks another port.)

## Laptops with Intel and NVIDIA graphics

- Use the NVIDIA driver Omarchy installs (`nvidia-open`). ONYX decodes video on the GPU with mpv (`hwdec=auto`).
- On Hyprland, ONYX decodes with Vulkan video on the NVIDIA card (Stream info, I during playback: *HW decoding: vulkan*). 4K HDR10 HEVC plays with no dropped frames on a T1200.
- If the TV session shows a black screen or won't switch to HDR, set the BIOS to **Discrete graphics**. That drives every port from NVIDIA directly.
- Logs are kept in `~/.local/state/onyx-tv/` (`onyx.log` on Hyprland; `session.log`, `kwin.log` for the KWin ways).
