# ONYX set-top box (Arch Linux auto-installer)

This kit builds a USB installer. It erases one of the mini PC's internal disks and installs a minimal Arch Linux system that boots straight into ONYX, with no desktop or login screen. It is built for the **Beelink SER9** (AMD Ryzen AI 7 H 350, Radeon 860M, HDMI 2.1) and only installs what that box needs. Other mini PCs with Radeon 780M/860M/890M graphics (Beelink SER9, GMKtec K12, Minisforum UM870 Slim / UM890 Pro) work too.

**What the finished box runs**

| Layer | Choice | Why |
|---|---|---|
| Boot | UEFI + systemd-boot, `timeout 0`, quiet kernel, `amd-ucode` | No menus or text |
| Login | getty auto-login on tty1 → KWin (Wayland), no display manager or desktop | Fastest path from power-on to the app |
| Session | KWin on its own, ONYX its only app (`onyx-wayland-session`) | HDR, and the see-through player overlay above mpv |
| Picture | 4K at 60 Hz with HDR on (Settings → Picture → HDR on the TV); films switch the refresh rate to match | `kscreen-doctor` sets the TV's mode, refresh rate and HDR |
| Video | mpv (`gpu-next`) + Mesa `radeonsi` VA-API | Hardware decoding of H.264, HEVC 10-bit and AV1, including 4K HDR |
| Audio | PipeWire, switched to the TV's HDMI output at login | Sound comes out of the TV |
| Network | NetworkManager + wpa_supplicant (Intel AX200 Wi-Fi 6, 2.5G RTL8125 Ethernet), systemd-resolved | Boot doesn't wait for the network |
| App | `/opt/oled-iptv`, restarted automatically if it exits or crashes | Behaves like an appliance |

---

## 1. Build the USB (on your Xubuntu PC)

```bash
sudo apt install -y docker.io
cd iptv-player
sudo ./stb/build.sh
```
This takes about 15 minutes and needs internet. It produces `stb/out/oled-iptv-installer-YYYY.MM.DD-x86_64.iso` (about 1.9 GB, including an offline package repository). GitHub Actions publishes the same file on every release, e.g. `oled-iptv-installer-2026.11.28-x86_64.iso`.

Write the ISO to a USB stick (any size, 4 GB or more). **Everything on the stick is erased.** Check the stick's device name with `lsblk` first:
```bash
sudo dd if=stb/out/oled-iptv-installer-*.iso of=/dev/sdX bs=4M status=progress oflag=sync
```
You can also use balenaEtcher.

## 2. Prepare the Beelink SER9 BIOS (press Del at power-on)

- **Secure Boot:** Disabled (normally already off; check under *Security*).
- **Boot mode:** UEFI.
- *Optional:* the power-loss setting (*State After G3* / *AC Power Loss*: **Power On**), so the box starts by itself when power returns.

Plug the TV into the **HDMI** port, and use the 2.5G Ethernet port for 4K streams. The SER9 has two M.2 2280 SSD slots (system and storage); with a second drive fitted, the installer asks which disk to erase.

## 3. Install

1. Plug in the USB stick, a keyboard and the TV. Power on and press **F7**, then pick the USB stick.
2. The installer starts by itself: centred screens in ONYX's colours, driven with the arrow keys, Enter and Esc. It asks for:
   - your **Wi-Fi** network, picked from a list sorted by signal (or *Other...* to type a hidden one), and its password,
   - which **disk to erase**, picked from a list that never includes the USB stick (you then type `YES`),
   - time zone, keyboard layout, box name and the GitHub repo for updates, on one form (defaults: Europe/London, gb, iptv-box),
   - a **password** for the maintenance user `tv`.

   A summary shows every choice before anything is erased.
3. A single progress bar follows the install (about 5–10 minutes). When it's done, remove the USB stick and press Enter to restart.
4. The box reboots into ONYX. Add your provider on the first screen.

If anything fails, an error screen shows what happened and the last lines of the log (`/root/stb-install.log`), with **Try again** or **Open a shell**. From a shell, type `bash /root/stb-install.sh` to try again.

## 4. Living with it

| Task | How |
|---|---|
| Maintenance shell | **Ctrl+Alt+F2**, log in as `tv` (sudo works). **Ctrl+Alt+F1** goes back to the TV |
| System updates | `sudo pacman -Syu` from the maintenance shell, then reboot |
| Restart the app | In the app choose **Settings → Exit app**. It relaunches in 2 seconds |
| Change Wi-Fi | **Settings → System → Wi-Fi**: scan, pick a network, type the password with the remote. (Shell: `nmcli dev wifi connect "NewNetwork" password "..."`.) |
| Keep audio on the headphone jack | `echo STB_AUDIO=analog | sudo tee -a /etc/environment` |
| Logs | `/tmp/oled-iptv.log` (app), `~/.local/state/onyx/wayland-session.log` (KWin; the previous start's is `.1`) |
| Update everything | **Settings → System → Update system**. One button updates the Arch packages (`pacman -Syu`) and the ONYX app (from the newest GitHub release, checksum-verified, old version kept in `/opt/oled-iptv.old`). The app then restarts; a reboot is offered if a new kernel was installed. Log: `/var/log/stb-update.log` |
| Check hardware decoding | Press **I** while playing. *HW decoding* should say `vaapi` |
| Pair a controller | **Settings → Controllers → Pair a controller**. (Shell: `bluetoothctl`.) |

## 5. USB Wi-Fi adapters

Small Realtek USB dongles such as the **TP-Link TL-WN725N** (RTL8188EUS, `rtl8xxxu` driver) are supported. The installer and the box use NetworkManager with wpa_supplicant, because iwd returns empty scans with the `rtl8xxxu` driver. They also:

* turn off scan MAC randomisation;
* turn off Wi-Fi power saving (`wifi.powersave=2`);
* disable USB autosuspend (`usbcore.autosuspend=-1`), so the dongle doesn't disappear.

Plug the dongle in **before** booting the installer. Scans can take up to 20 s.

## 6. Bluetooth controllers

**Packages** (in `packages.txt`, so they're in the offline installer repo too): `bluez` and `bluez-utils`. Controller drivers are in the stock kernel: `xpad` (Xbox USB), `hid-microsoft`/`hid-playstation`/`hid-nintendo` and BlueZ's HID input for Bluetooth pads. The SER9's Bluetooth (Intel AX200) firmware comes from `linux-firmware-intel`; MediaTek cards (other 780M boxes) from `linux-firmware-mediatek`, Realtek USB adapters from `linux-firmware-realtek`.

**Service:** `bluetooth.service` is enabled. **BlueZ config:** `/etc/bluetooth/main.conf` is replaced with ours (BlueZ has no `main.conf.d` drop-ins): dual mode, fast reconnect, *JustWorksRepairing = always* (controllers that lost their pairing can re-pair), device privacy, and adapters power on automatically.

**Root actions** all go through `stb-update` (the only command `tv` may run with sudo):
* `stb-update bt status|scan|pair|connect|disconnect|forget <MAC>` — JSON out; MAC addresses must match `XX:XX:XX:XX:XX:XX` (hex) before they reach `bluetoothctl`.
* `stb-update provision` — installs anything in `packages.txt` that's missing, refreshes the box config files, enables `bluetooth.service`, and removes what's been retired (below).

**Existing boxes.** `stb-update run` provisions automatically, *but* the update that brings 1.2.0 is performed by the old helper, which doesn't know how. So after that first update ONYX asks once — and **Settings → System** shows **Finish installing the update** until it's done — which runs `stb-update provision` (a full `pacman -Syu --needed` with the new packages). Later updates need nothing extra.

**Retired:** boxes set up with 1.2–1.4.3 had NVIDIA's Flatpak app and what only it needed. `stb-update provision` (run by every update) removes the app and its data, the Flatpak remotes, the sign-in hand-off files (`onyx-open-url`, `onyx-games-exit`, `onyx-browser.desktop`, `mimeapps.list`, `portals.conf`) and the packages `flatpak`, `xdg-desktop-portal-gtk`, `vulkan-tools`, `xorg-xprop` and `upower`. Since 2.0 it also removes the Classic (X11) session: `openbox`, `picom`, `xorg-server`, `xorg-xinit`, `xorg-xset`, `xorg-xrandr` and their config files.

**Optional follow-ups, not included:** `xpadneo` (better Xbox One/Series Bluetooth support: rumble, battery, button maps) is a DKMS module, so it isn't installed — the stock driver is enough to navigate ONYX. The Xbox Wireless USB dongle (`xone`) is out of scope; use Bluetooth or a USB cable.

## 7. Box health

## Releases: where the installer is downloaded from

GitHub release files must be under 2 GiB, and the installer ISO is close to that. Each release therefore puts the **ISO in Cloudflare R2** (bucket `onyx-tv`, free downloads) and keeps the **box update files on GitHub** (`oled-iptv-app.tar.zst`, `app-version.txt`, `SHA256SUMS` — "Update system" is unchanged). The release notes link to the ISO. Until R2 is configured, the ISO is still attached to the GitHub release as before.

In the bucket, under `installers/`:

- `onyx-installer-<date>-<time>.iso`: each build. The newest 2 are kept.
- `onyx-installer-latest.iso`: always the newest, so its link never changes.
- `latest.json`: version, file name, links, size and SHA-256 of the newest.

**One-time setup** (GitHub → the repo → Settings → Secrets and variables → Actions):

| Name | Kind | Value |
|---|---|---|
| `R2_ACCOUNT_ID` | Secret | Cloudflare account ID (R2 overview page, right-hand side) |
| `R2_ACCESS_KEY_ID` | Secret | From an R2 API token with **Object Read & Write** on `onyx-tv` |
| `R2_SECRET_ACCESS_KEY` | Secret | The same token's secret |
| `R2_PUBLIC_URL` | Variable | The bucket's public address, e.g. `https://pub-….r2.dev` (or a custom domain) |

**Website (Netlify):** one line in the site's `_redirects` file gives a link on your own domain that always serves the newest installer:

```
/download/onyx-installer.iso  https://pub-….r2.dev/installers/onyx-installer-latest.iso  302
```

The download page can read `…/installers/latest.json` for the version and size.

## The TV session (Wayland, HDR)

ONYX runs in KWin on its own (no desktop), with ONYX as its only app. There is no X11 session any more.

- **HDR on the TV** (Settings → Picture): **Always on** (default: the TV stays in HDR and KWin maps the menus and SDR films into it), **HDR films only** (the TV switches to HDR for HDR10/HLG films, in the same switch as Match frame rate, and back afterwards), or **Off**.
- **4K at 60 Hz:** at start ONYX picks the TV's biggest resolution at 60 Hz, with the menus scaled 2×. Films switch the refresh rate to match (23.976 fps → 23.98 Hz).
- mpv uses `gpu-next` and tells KWin each film's colour space; KWin sends the HDR signal.
- Windows can't position themselves on Wayland, so mpv stays full screen *below* the menus (KWin window rules in `~/.config/kwinrulesrc`), and the mini-player / trailer picture shows through a see-through hole the menus leave for it.
- **If KWin won't start**, the TV shows the end of its log and it tries again every 30 seconds. From a maintenance console: `~/.local/state/onyx/wayland-session.log`.
- **Black or garbled picture:** hold **Back** on the remote for 8 seconds. ONYX forgets KWin's saved screen settings, sets HDR to *HDR films only* and restarts the session.
- **The TV must accept HDR on that input.** On Panasonic TVs, check Menu → Setup → *HDMI HDR Setting* is **On** for the input the box uses. A 2017 TV has HDMI 2.0: 4K at 60 Hz in HDR is 8-bit there; films at 24 Hz get full 10-bit.

**Settings → System → Box health** checks the things that have gone wrong on real boxes and says how to fix each: graphics chip access (the `render` group), hardware video decoding (`vainfo`: HEVC 10-bit and AV1), the picture (4K at 60 Hz, HDR as set), sound over HDMI, password keyring, Bluetooth, clock, free space, compressed swap, internet, mpv/yt-dlp and a pending restart after a kernel update. **Repair** runs `stb-update provision`; **Restart** reboots.

Upkeep the box does by itself: compressed swap in RAM (`zram-generator`, half the RAM up to 4 GB), weekly SSD TRIM (`fstrim.timer`), package cache trimmed to the newest version.

## 8. One-button updates

The installer sets up three things:

* `/usr/local/sbin/stb-update` — a small root helper (`check`, `run`, `provision`, `reboot`, `poweroff`, `wifi …`, `bt …`).
* `/etc/sudoers.d/20-stb-update` — lets the `tv` user run **only** that helper as root, without a password.
* `/etc/stb/update.conf` — where app builds come from: `REPO="owner/repo"`, and `GITHUB_TOKEN=""` if the repo is private. Use a fine-grained token with *Contents: read-only* on that one repo.

Every push to `main` builds a release with the installer ISO, `oled-iptv-app.tar.zst`, `app-version.txt` and `SHA256SUMS`. The updater compares `app-version.txt` with `/opt/oled-iptv/stb-version.txt`.

**A box installed from an older ISO** (before the updater existed): reinstall from a newer ISO, or from the maintenance shell copy `stb/overlay/airootfs/root/stb-files/stb-update` to `/usr/local/sbin/`, then create the sudoers file and config shown above:
```bash
sudo pacman -S --needed pacman-contrib jq
sudo install -m755 stb-update /usr/local/sbin/stb-update
echo 'tv ALL=(root) NOPASSWD: /usr/local/sbin/stb-update' | sudo tee /etc/sudoers.d/20-stb-update && sudo chmod 440 /etc/sudoers.d/20-stb-update
printf 'REPO="ParkPilot-AI/oled-iptv-stb"\nGITHUB_TOKEN="<token>"\n' | sudo install -Dm600 /dev/stdin /etc/stb/update.conf
```

## 9. Status

The scripts pass lint checks and the app build steps are the same ones I tested elsewhere. **The ISO build and the install itself have not been run yet**, because Arch package mirrors aren't reachable from the environment where this kit was written. Expect to need a small fix or two on first use. The log file shows exactly where anything stopped.
