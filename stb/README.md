# ONYX set-top box (Arch Linux auto-installer)

This kit builds a USB installer. It erases the mini PC's internal disk (tested on a Dell OptiPlex micro with Intel UHD 630; tuned for the Beelink EQ14 with an Intel N150) and installs a minimal Arch Linux system that boots straight into ONYX, with no desktop or login screen.

**What the finished box runs**

| Layer | Choice | Why |
|---|---|---|
| Boot | UEFI + systemd-boot, `timeout 0`, quiet kernel, `i915.fastboot` | No menus or text, and no flicker when the display mode is set |
| Login | getty auto-login on tty1 → `startx`, no display manager | Fastest path from power-on to the app |
| Session | Xorg + Openbox (no decorations, menus or shortcuts) + picom | picom is needed so the see-through player overlay can sit above mpv |
| Video | mpv + `intel-media-driver` (VA-API) + Mesa | Hardware decoding of HEVC and H.264 (and AV1 on N100/N150), including 4K |
| Audio | PipeWire (+ `sof-firmware`/`alsa-ucm-conf` for N100/N150), switched to the plugged-in HDMI port at login | Sound comes out of the TV, not the headphone jack |
| Low-power boxes | Detected from the processor (N100/N150, Celeron, Pentium Silver) | "High" upscaling uses Standard and menus drop blur, so 4K stays smooth |
| Network | NetworkManager + wpa_supplicant (Wi-Fi and Ethernet), systemd-resolved | Works with Realtek USB dongles. Boot doesn't wait for the network |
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

## 2. Prepare the OptiPlex BIOS (press F2 at power-on)

- **Boot mode:** UEFI (not Legacy).
- **Secure Boot:** Disabled.
- **SATA/NVMe operation:** AHCI (not RAID). Otherwise the installer can't see the disk.
- *Optional:* Power Management → **AC Recovery: Power On**, so the box starts by itself when power returns.

**Beelink EQ14 instead:** press **Del** at power-on for the BIOS (**F7** is the boot menu in step 3, instead of F12). Secure Boot is normally already off; check it under *Security*. *Optional:* *Chipset → PCH-IO Configuration → State After G3: S0 State* starts the box when power returns. Plug the TV into either HDMI port, and use Ethernet (either port) for GeForce NOW. The built-in Wi-Fi 6 (Intel AX101) and Bluetooth work without a dongle. Both HDMI ports are HDMI 2.0: 4K at 60 Hz, with 10-bit HDR at 24/30 Hz (films) rather than 60 Hz.

## 3. Install

1. Plug in the USB stick, a keyboard and the TV. Power on and press **F12**, then pick the USB stick.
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
| Logs | `/tmp/oled-iptv.log` (app), `/tmp/xsession.log` (X) |
| Update everything | **Settings → System → Update system**. One button updates the Arch packages (`pacman -Syu`) and the ONYX app (from the newest GitHub release, checksum-verified, old version kept in `/opt/oled-iptv.old`). The app then restarts; a reboot is offered if a new kernel was installed. Log: `/var/log/stb-update.log` |
| Check hardware decoding | Press **I** while playing. *HW decoding* should say `vaapi` |
| Pair a controller | **Settings → Controllers → Pair a controller**. (Shell: `bluetoothctl`.) |
| Games | **Settings → General → Show Games in sidebar**, then **Games → Play GeForce NOW**. Back to ONYX: **Ctrl+Alt+Home** (or Home on the remote) |

## 5. USB Wi-Fi adapters

Small Realtek USB dongles such as the **TP-Link TL-WN725N** (RTL8188EUS, `rtl8xxxu` driver) are supported. The installer and the box use NetworkManager with wpa_supplicant, because iwd returns empty scans with the `rtl8xxxu` driver. They also:

* turn off scan MAC randomisation;
* turn off Wi-Fi power saving (`wifi.powersave=2`);
* disable USB autosuspend (`usbcore.autosuspend=-1`), so the dongle doesn't disappear.

Plug the dongle in **before** booting the installer. Scans can take up to 20 s.

## 6. Bluetooth controllers and Games

**Packages** (in `packages.txt`, so they're in the offline installer repo too): `bluez` and `bluez-utils`. Controller drivers are in the stock kernel: `xpad` (Xbox USB), `hid-microsoft`/`hid-playstation`/`hid-nintendo` and BlueZ's HID input for Bluetooth pads. Adapter firmware comes from `linux-firmware` (Intel `ibt-*`, Realtek `rtl_bt/*`, MediaTek, Qualcomm/Atheros).

**Service:** `bluetooth.service` is enabled. **BlueZ config:** `/etc/bluetooth/main.conf` is replaced with ours (BlueZ has no `main.conf.d` drop-ins): dual mode, fast reconnect, *JustWorksRepairing = always* (controllers that lost their pairing can re-pair), device privacy, and adapters power on automatically.

**Root actions** all go through `stb-update` (the only command `tv` may run with sudo):
* `stb-update bt status|scan|pair|connect|disconnect|forget <MAC>` — JSON out; MAC addresses must match `XX:XX:XX:XX:XX:XX` (hex) before they reach `bluetoothctl`.
* `stb-update provision` — installs anything in `packages.txt` that's missing, refreshes the box config files, enables `bluetooth.service`, and removes what's been retired (below).

**Existing boxes.** `stb-update run` provisions automatically, *but* the update that brings 1.2.0 is performed by the old helper, which doesn't know how. So after that first update ONYX asks once — and **Settings → System** shows **Finish installing the update** until it's done — which runs `stb-update provision` (a full `pacman -Syu --needed` with the new packages). Later updates need nothing extra.

**Games (GeForce NOW)** play in ONYX itself: NVIDIA's web player (play.geforcenow.com) in a full-screen ONYX window with its own remembered sign-in, decoded by Chromium with VA-API. Nothing extra is installed. **Ctrl+Alt+Home** (or the remote's Home key) closes it and returns to ONYX.

**Retired:** boxes set up with 1.2–1.4.3 had NVIDIA's Flatpak app and what only it needed. `stb-update provision` (run by every update) removes the app and its data, the Flatpak remotes, the sign-in hand-off files (`onyx-open-url`, `onyx-games-exit`, `onyx-browser.desktop`, `mimeapps.list`, `portals.conf`) and the packages `flatpak`, `xdg-desktop-portal-gtk`, `vulkan-tools`, `xorg-xprop` and `upower`.

**Optional follow-ups, not included:** `xpadneo` (better Xbox One/Series Bluetooth support: rumble, battery, button maps) is a DKMS module, so it isn't installed — the stock driver is enough for GeForce NOW. The Xbox Wireless USB dongle (`xone`) is out of scope; use Bluetooth or a USB cable.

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

## Wayland with HDR (experimental)

**Settings → System → Display system** switches the box between *Classic (X11)* and *Wayland · HDR (experimental)*; the box restarts. The first switch downloads the session's packages (`packages-wayland.txt`: KWin, libkscreen, Xwayland — a few minutes, needs internet); they aren't on the installer ISO, which must stay under GitHub's 2 GB limit for release files. The Wayland session runs KWin on its own (no desktop) with ONYX as its only app:

- **HDR films switch the TV into HDR** (Settings → Picture → HDR on the TV) and back afterwards, in the same switch as Match frame rate, so the TV re-syncs once. SDR menus are mapped into HDR while it's on.
- mpv uses `gpu-next` and tells KWin the film's colour space; KWin sends the HDR signal. KWin hides HDR on Intel graphics by default, so the session sets `KWIN_DRM_ALLOW_INTEL_COLORSPACE=1`.
- Windows can't position themselves on Wayland, so mpv stays full screen *below* the menus (KWin window rules in `~/.config/kwinrulesrc`) and the mini-player / trailer preview picture is drawn into a see-through hole the menus leave for it.
- Refresh rate, 1080p for Games, HDR and screen-off use `kscreen-doctor` instead of `xrandr`/`xset`.
- **Safety net:** a Wayland start counts as failed until ONYX sees a key press. After two failed starts the box uses Classic again and Settings says so. If the picture doesn't come back, switch the box off and on at the wall (up to twice). From a maintenance console: `sudo stb-update session x11`.
- Logs: `/tmp/wayland-session.log` (KWin), `/tmp/oled-iptv.log` (ONYX).
- **The TV must accept HDR on that input.** On Panasonic TVs, check Menu → Setup → *HDMI HDR Setting* is **On** for the input the box uses.

**Settings → System → Box health** checks the things that have gone wrong on real boxes and says how to fix each: graphics chip access (the `render` group), hardware video decoding (`vainfo`, including AV1), sound over HDMI, password keyring, Bluetooth, clock, free space, compressed swap, internet, mpv/yt-dlp and a pending restart after a kernel update. **Repair** runs `stb-update provision`; **Restart** reboots.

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
