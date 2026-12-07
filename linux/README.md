# ONYX on Arch Linux (Omarchy and other desktops)

## Install or update

```sh
curl -LO https://github.com/ParkPilot-AI/oled-iptv-stb/releases/download/linux/onyx-tv.pkg.tar.zst
sudo pacman -U onyx-tv.pkg.tar.zst
```

(Download first: pacman only installs unsigned packages from a local file.)

The package pulls in mpv, KWin (only ONYX uses it) and kscreen. ONYX keeps its settings in `~/.config/ONYX`.

## Two ways to run it

- **ONYX TV session (best on a TV).** Log out, choose **ONYX TV** on the login screen, then log in. You can also run `onyx-tv-session` from a text console (Ctrl+Alt+F3).
  - ONYX runs full screen straight on the graphics card, like the set-top box.
  - You get HDR, 4K at 60 Hz and frame-rate matching.
  - On a laptop, the built-in screen switches off while a TV is connected.
  - Quit ONYX (Settings → System → Power → Quit) to get back to the login screen.
- **ONYX app (in your desktop).** Start it from the app launcher, or run `onyx-tv`.
  - ONYX runs in its own window. On Hyprland that window goes full screen automatically.
  - The picture is SDR: HDR and frame-rate matching only work in the ONYX TV session.

## Laptops with Intel and NVIDIA graphics

- Use the NVIDIA driver Omarchy installs (`nvidia-open`). ONYX decodes video on the GPU with mpv (`hwdec=auto`).
- If the TV session shows a black screen or won't switch to HDR, set the BIOS to **Discrete graphics**. That drives every port from NVIDIA directly.
- Logs are kept in `~/.local/state/onyx-tv/` (`session.log`, `onyx.log`, `kwin.log`).
