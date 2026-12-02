#!/usr/bin/env bash
# ONYX set-top box installer (runs in the live USB environment).
# Wipes ONE chosen disk and installs: minimal Arch + Intel VA-API + mpv +
# X11/Openbox/picom kiosk session that auto-starts the app on boot.
#
# The screens are centred `dialog` windows in ONYX's colours (the console's
# 16-colour palette is re-mapped while the installer runs). Everything else a
# command prints goes to the log, never over the screens.
set -uo pipefail

FILES=/root/stb-files
PAYLOAD=/opt/stb-payload/oled-iptv.tar.zst
REPO_DIR=/opt/stb-repo # offline package repository shipped on the USB stick
MNT=/mnt
LOG=/root/stb-install.log
TTY=${STB_TTY:-/dev/tty}
# UTF-8 so dialog draws solid box lines on the console (text stays plain ASCII).
export LANG=C.UTF-8 LC_ALL=C.UTF-8

# Big, readable console font on 4K TVs (dialog centres its windows, so TVs that
# crop the picture edges don't cut anything off).
setfont ter-v32b 2>/dev/null || setfont ter-v28b 2>/dev/null || true

# ---------------------------------------------------------------- look
# ONYX strata palette on the Linux console (ESC ] P n RRGGBB). dialog only knows
# the 8 basic colours, so each one is re-mapped to a brand colour:
#   black > Onyx #000000 (screen)      blue   > Stratum #15110E (windows)
#   yellow > Seam #3A322B (borders)    white  > Bone #EFE9DF (text)
#   cyan  > Lustre #BCD0E2 (focus)     red / green > warnings / success
palette() {
  [[ ${TERM:-} == linux ]] || return 0
  printf '\e]P0000000\e]P1E5484D\e]P26FCF97\e]P33A322B\e]P415110E\e]P5221C17\e]P6BCD0E2\e]P7EFE9DF'
  printf '\e]P89A9187\e]P9FF6B6F\e]PA8FE3B0\e]PB5A4E43\e]PC221C17\e]PD3A322B\e]PEDCE8F2\e]PFFFFFFF'
  printf '\e[40m\e[2J\e[H'
}
unpalette() { [[ ${TERM:-} == linux ]] && printf '\e]R'; printf '\e[0m\e[2J\e[H'; }

export DIALOGRC=/tmp/onyx.dialogrc
cat > "$DIALOGRC" <<'RC'
use_shadow = OFF
use_colors = ON
screen_color = (WHITE,BLACK,OFF)
dialog_color = (WHITE,BLUE,OFF)
title_color = (WHITE,BLUE,ON)
border_color = (YELLOW,BLUE,ON)
border2_color = (YELLOW,BLUE,ON)
button_active_color = (BLACK,CYAN,OFF)
button_inactive_color = (WHITE,BLUE,OFF)
button_key_active_color = (BLACK,CYAN,OFF)
button_key_inactive_color = (WHITE,BLUE,OFF)
button_label_active_color = (BLACK,CYAN,OFF)
button_label_inactive_color = (WHITE,BLUE,ON)
inputbox_color = (WHITE,BLUE,OFF)
inputbox_border_color = (YELLOW,BLUE,ON)
inputbox_border2_color = (YELLOW,BLUE,ON)
searchbox_color = (WHITE,BLUE,OFF)
searchbox_title_color = (WHITE,BLUE,ON)
searchbox_border_color = (YELLOW,BLUE,ON)
position_indicator_color = (CYAN,BLUE,OFF)
menubox_color = (WHITE,BLUE,OFF)
menubox_border_color = (YELLOW,BLUE,ON)
menubox_border2_color = (YELLOW,BLUE,ON)
item_color = (WHITE,BLUE,OFF)
item_selected_color = (BLACK,CYAN,OFF)
tag_color = (WHITE,BLUE,ON)
tag_selected_color = (BLACK,CYAN,OFF)
tag_key_color = (WHITE,BLUE,ON)
tag_key_selected_color = (BLACK,CYAN,OFF)
check_color = (WHITE,BLUE,OFF)
check_selected_color = (BLACK,CYAN,OFF)
uarrow_color = (CYAN,BLUE,ON)
darrow_color = (CYAN,BLUE,ON)
itemhelp_color = (WHITE,BLACK,OFF)
form_active_text_color = (BLACK,CYAN,OFF)
form_text_color = (WHITE,BLUE,ON)
form_item_readonly_color = (WHITE,BLUE,OFF)
gauge_color = (CYAN,BLUE,ON)
RC

W=72 # window width (columns)
D=(dialog --backtitle "O N Y X   |   set-top box installer" --no-collapse --cr-wrap)
# dialog draws on the console; answers come back on fd 3; any other output > log.
dlg() { "${D[@]}" --output-fd 3 "$@" 3>&1 >"$TTY"; }

exec >>"$LOG" 2>&1 # from here on, command output only goes to the log
echo "==== $(date -u) installer started"
palette >"$TTY"
trap 'unpalette >"$TTY"; trap - EXIT' EXIT
trap 'exit 130' INT TERM

info()  { "${D[@]}" --title " $1 " --infobox "\n$2" 7 "$W" >"$TTY"; }
# Window height for a text (dialog's auto-size miscounts \n-separated text).
hfor() {
  local t=${1//\\n/$'\n'} line n=0
  while IFS= read -r line; do n=$((n + 1 + ${#line} / (W - 8))); done <<<"$t"
  echo $((n + ${2:-6}))
}
msg()   { dlg --title " $1 " --ok-label "${3:-Continue}" --msgbox "\n$2" "$(hfor "\n$2")" "$W"; }
online() { ping -c1 -W3 archlinux.org >/dev/null 2>&1; }

GAUGE_FD=""
gauge_close() {
  if [[ -n $GAUGE_FD ]]; then
    exec {GAUGE_FD}>&-
    GAUGE_FD=""
    sleep 0.3
  fi
}
# Progress screen (one bar for the whole install): step <percent> <text>
step() {
  echo "==> [$1%] $2"
  if [[ -z $GAUGE_FD ]]; then
    exec {GAUGE_FD}> >("${D[@]}" --title " Installing ONYX " --gauge "" 9 "$W" 0 >"$TTY")
  fi
  printf 'XXX\n%d\n\n%s\n\nKeep the box switched on.\nXXX\n' "$1" "$2" >&"$GAUGE_FD"
}
# pacstrap output > log, and "( 12/345) installing ..." lines > the progress bar (12-76 %).
pacstrap_progress() {
  local line n t
  while IFS= read -r line; do
    printf '%s\n' "$line"
    if [[ $line =~ \(\ *([0-9]+)/([0-9]+)\)\ installing\ ([^ ]+) ]]; then
      n=${BASH_REMATCH[1]} t=${BASH_REMATCH[2]}
      (( t > 0 )) && step $((12 + n * 64 / t)) "Installing system packages ($n of $t): ${BASH_REMATCH[3]}"
    fi
  done
}

die() {
  echo "ERROR: $*"
  gauge_close
  local tail_
  tail_=$(grep -v -e '^\s*$' -e '^ERROR: ' -e '^==== ' "$LOG" | tail -n 4 | cut -c1-$((W - 6)))
  if dlg --title " Something went wrong " --yes-label "Try again" --no-label "Open a shell" \
    --yesno "\n$*\n\nLast lines of the log ($LOG):\n\n$tail_" "$(hfor "\n$*\n\nLast lines:\n\n$tail_")" "$W"; then
    unpalette >"$TTY"
    exec bash "$0" <"$TTY" >"$TTY" 2>&1
  fi
  unpalette >"$TTY"
  printf 'Log: %s\nType  bash /root/stb-install.sh  to try again.\n' "$LOG" >"$TTY"
  exit 1
}

# ---------------------------------------------------------------- welcome
dlg --colors --title " Welcome " --yes-label "Install" --no-label "Shell" --yesno "
\Zb               O   N   Y   X\ZB

   This turns this PC into a dedicated TV box that boots
   straight into ONYX.

   One disk will be erased. You'll choose which one, and
   nothing is changed until you confirm.

   Use the arrow keys and Enter. Esc goes back." 16 "$W" || {
  unpalette >"$TTY"
  echo "Type  bash /root/stb-install.sh  to start the installer." >"$TTY"
  exit 0
}
OFFLINE=0
[[ -f $REPO_DIR/stb.db ]] && OFFLINE=1

# ---------------------------------------------------------------- checks
[[ -d /sys/firmware/efi/efivars ]] || die "This PC started in legacy BIOS mode. In the BIOS set Boot Mode to UEFI, turn Secure Boot off, and start from the USB stick again."
[[ -f $PAYLOAD ]] || die "The app is missing from the USB stick ($PAYLOAD)."

# ---------------------------------------------------------------- network
info "Network" "Looking for network adapters..."
# Wi-Fi goes through NetworkManager (wpa_supplicant). iwd cannot scan with some
# Realtek USB dongles (rtl8xxxu, e.g. TP-Link TL-WN725N); this stack can.
# USB dongles must never be power-suspended either.
echo -1 > /sys/module/usbcore/parameters/autosuspend 2>/dev/null || true
for f in /sys/bus/usb/devices/*/power/control; do echo on > "$f" 2>/dev/null || true; done
systemctl stop iwd systemd-networkd 2>/dev/null || true
has_wifi() { for d in /sys/class/net/*; do [[ -d $d/wireless ]] && return 0; done; return 1; }
# If iwd ran earlier it may have removed the interface: reload the USB Wi-Fi drivers.
if ! has_wifi; then
  for m in rtl8xxxu r8188eu rtw88_8821cu rtw88_8822bu mt7601u mt76x2u ath9k_htc; do
    if lsmod | grep -q "^$m "; then modprobe -r "$m" 2>/dev/null; modprobe "$m" 2>/dev/null; fi
  done
  for _ in $(seq 1 10); do has_wifi && break; sleep 1; done
fi
install -Dm644 "$FILES/nm-stb.conf" /etc/NetworkManager/conf.d/stb.conf
systemctl restart NetworkManager 2>/dev/null || true
for _ in $(seq 1 20); do nmcli -t general status >/dev/null 2>&1 && break; sleep 1; done
nmcli radio wifi on 2>/dev/null || true
sleep 3
WIFI_DEV=$(for d in /sys/class/net/*; do [[ -d $d/wireless ]] && basename "$d"; done | head -n1)

# Networks as dialog menu items: tag = list index, label = name, signal, security.
NETS=()
scan_networks() {
  info "Wi-Fi" "Scanning for networks..."
  nmcli dev wifi rescan ifname "$WIFI_DEV" >/dev/null 2>&1
  sleep 8
  NETS=()
  local ssid sig sec seen=$'\n'
  while IFS=: read -r ssid sig sec; do
    [[ -z $ssid || $seen == *$'\n'"$ssid"$'\n'* ]] && continue
    seen+="$ssid"$'\n'
    NETS+=("$ssid" "$(printf '%3s%%  %s' "$sig" "${sec:-open}")")
  done < <(nmcli -t -e no -f SSID,SIGNAL,SECURITY dev wifi list ifname "$WIFI_DEV" --rescan no 2>/dev/null | sort -t: -k2,2nr)
  ((${#NETS[@]} > 0))
}

SSID=""
if [[ -n $WIFI_DEV ]]; then
  for attempt in 1 2 3 4 5 6; do
    scan_networks
    head="Choose the box's Wi-Fi network."
    online && head="You're already online (Ethernet). Choose a Wi-Fi network for the box, or skip."
    [[ $OFFLINE == 1 ]] && head+="\nEverything installs from the USB stick; Wi-Fi is for the box itself."
    ((${#NETS[@]})) || head="No networks found yet. Rescan, or type the name."
    SSID=$(dlg --title " Wi-Fi " --ok-label "Select" --cancel-label "Skip" --extra-button --extra-label "Rescan" \
      --menu "\n$head" 20 "$W" 10 "${NETS[@]}" "Other..." "Type a network name") ; rc=$?
    case $rc in
      1 | 255) SSID=""; break ;; # Skip / Esc
      3) continue ;;            # Rescan
    esac
    if [[ $SSID == "Other..." ]]; then
      SSID=$(dlg --title " Wi-Fi " --inputbox "\nNetwork name (exactly as it is, upper and lower case):" 10 "$W") || continue
      [[ -z $SSID ]] && continue
    fi
    PSK=$(dlg --title " Wi-Fi: $SSID " --insecure --passwordbox "\nPassword (leave empty for an open network):" 10 "$W") || continue
    info "Wi-Fi" "Connecting to \"$SSID\"..."
    nmcli connection delete id "$SSID" >/dev/null 2>&1 || true
    if [[ -n $PSK ]]; then nmcli dev wifi connect "$SSID" password "$PSK" ifname "$WIFI_DEV"
    else nmcli dev wifi connect "$SSID" ifname "$WIFI_DEV"; fi
    for _ in $(seq 1 25); do online && break; sleep 1; done
    if online; then info "Wi-Fi" "Connected to \"$SSID\"."; sleep 1; break; fi
    msg "Wi-Fi" "Couldn't connect to \"$SSID\" (attempt $attempt of 6).\n\nCheck the password and try again." "Try again"
    SSID=""
  done
else
  online || msg "Network" "No Wi-Fi adapter was found.\n\nPlug in an Ethernet cable now, or plug the USB Wi-Fi adapter in and start the installer again."
fi
# Ethernet (if plugged in) is handled by NetworkManager automatically.
info "Network" "Checking the internet connection..."
for _ in $(seq 1 15); do online && break; sleep 1; done
if ! online; then
  if [[ $OFFLINE == 1 ]]; then
    msg "Network" "No internet right now. That's fine: everything installs from the USB stick.\n\nYou can connect the box later in ONYX (Settings > System > Wi-Fi)."
  else
    die "No internet connection. Plug in Ethernet, or check the Wi-Fi details and try again."
  fi
fi

# The live USB picks mirrors at boot, before Wi-Fi was up: make sure we have some
# (used for the online fallback and copied to the box for future updates).
if online && ! grep -q '^Server' /etc/pacman.d/mirrorlist; then
  info "Network" "Choosing fast download mirrors..."
  systemctl stop reflector.service 2>/dev/null || true
  timeout 90 reflector --protocol https --latest 15 --sort rate --save /etc/pacman.d/mirrorlist 2>/dev/null || true
  grep -q '^Server' /etc/pacman.d/mirrorlist ||
    echo 'Server = https://geo.mirror.pkgbuild.com/$repo/os/$arch' > /etc/pacman.d/mirrorlist
fi
timedatectl set-ntp true 2>/dev/null || true

# ---------------------------------------------------------------- disk
# The USB stick we booted from must never be offered: find it via the mounted
# boot medium, or via the ISO label passed on the kernel command line.
boot_part=$(findmnt -no SOURCE /run/archiso/bootmnt 2>/dev/null)
if [[ -z $boot_part ]]; then
  label=$(sed -n 's/.*archisolabel=\([^ ]*\).*/\1/p' /proc/cmdline)
  [[ -n $label ]] && boot_part=$(blkid -L "$label" 2>/dev/null)
fi
BOOT_DEV=$( [[ -n $boot_part ]] && lsblk -no PKNAME "$boot_part" 2>/dev/null | head -n1 )
[[ -z $BOOT_DEV && -n $boot_part ]] && BOOT_DEV=$(basename "$boot_part")
mapfile -t DISKS < <(lsblk -dpno NAME,TYPE,RM | awk '$2=="disk"{print $1}' | grep -v -e "^/dev/${BOOT_DEV:-none}$" -e '/dev/zram' -e '/dev/loop')
[[ ${#DISKS[@]} -gt 0 ]] || die "No internal disk was found. In the BIOS, set SATA/NVMe mode to AHCI (not RAID)."
disk_label() { printf '%7s  %s' "$(lsblk -dno SIZE "$1" | xargs)" "$(lsblk -dno MODEL "$1" | xargs)"; }
while true; do
  ITEMS=()
  for d in "${DISKS[@]}"; do ITEMS+=("$d" "$(disk_label "$d")"); done
  DISK=$(dlg --title " Disk " --ok-label "Select" --no-cancel \
    --menu "\nChoose the disk to install ONYX on. Everything on it will be erased.\n(The USB stick isn't listed.)" 16 "$W" 6 "${ITEMS[@]}") || continue
  CONFIRM=$(dlg --colors --title " Erase $DISK? " --ok-label "Erase" --cancel-label "Back" --inputbox \
    "\n\Z1\ZbEverything on this disk will be permanently erased:\Zn\n\n   $DISK  $(disk_label "$DISK")\n\nType YES to confirm." 14 "$W") || continue
  [[ $CONFIRM == YES ]] && break
  msg "Disk" "Nothing was erased. Type YES (in capitals) to confirm." "Back"
done

# ---------------------------------------------------------------- settings
DEFAULT_REPO=$(cat /root/stb-files/update-repo 2>/dev/null)
TZ_=Europe/London KB=gb HOST=iptv-box UPD_REPO=$DEFAULT_REPO
while true; do
  out=$(dlg --title " Settings " --ok-label "Next" --no-cancel --form \
    "\nChange anything that's different for you (Up/Down to move between fields)." 15 "$W" 4 \
    "Time zone"      1 2 "$TZ_"      1 20 46 64 \
    "Keyboard"       2 2 "$KB"       2 20 46 16 \
    "Box name"       3 2 "$HOST"     3 20 46 63 \
    "Updates from"   4 2 "$UPD_REPO" 4 20 46 128) || continue
  mapfile -t f <<<"$out"
  TZ_=${f[0]:-Europe/London} KB=${f[1]:-gb} HOST=${f[2]:-iptv-box} UPD_REPO=${f[3]:-}
  err=""
  [[ -f /usr/share/zoneinfo/$TZ_ ]] || err+="- \"$TZ_\" isn't a time zone (e.g. Europe/London).\n"
  [[ $KB =~ ^[a-z]{2,8}(-[a-z0-9]+)?$ ]] || err+="- \"$KB\" isn't a keyboard layout (e.g. gb, us, de).\n"
  [[ $HOST =~ ^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$ ]] || err+="- The box name can use letters, numbers and - only.\n"
  [[ -z $UPD_REPO || $UPD_REPO =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || err+="- Updates come from a GitHub repo written as owner/name.\n"
  [[ -z $err ]] && break
  msg "Settings" "$err" "Fix"
done
UPD_TOKEN=""
if [[ -n $UPD_REPO ]]; then
  UPD_TOKEN=$(dlg --title " Updates " --insecure --passwordbox \
    "\nIf $UPD_REPO is PRIVATE, paste a read-only GitHub token (fine-grained, Contents: read).\n\nLeave empty for a public repo." 13 "$W") || UPD_TOKEN=""
fi
while true; do
  PW1=$(dlg --title " Maintenance login " --insecure --no-cancel --passwordbox \
    "\nChoose a password for the maintenance user 'tv'\n(Ctrl+Alt+F2 on the box)." 12 "$W") || continue
  PW2=$(dlg --title " Maintenance login " --insecure --no-cancel --passwordbox "\nType the password again." 10 "$W") || continue
  [[ -n $PW1 && $PW1 == "$PW2" ]] && break
  msg "Maintenance login" "The passwords are empty or don't match. Try again." "Try again"
done

# ---------------------------------------------------------------- summary
net="Ethernet"; [[ -n $SSID ]] && net="Wi-Fi \"$SSID\""; online || net="offline (set up later in ONYX)"
src="from the USB stick"; [[ $OFFLINE == 1 ]] || src="downloaded"
dlg --colors --title " Ready to install " --yes-label "Install" --no-label "Cancel" --defaultno --yesno "
   Disk        $DISK  $(disk_label "$DISK")  \Z1(erased)\Zn
   Network     $net
   Time zone   $TZ_
   Keyboard    $KB
   Box name    $HOST
   Updates     ${UPD_REPO:-off}$([[ -n $UPD_TOKEN ]] && echo ' (private, token set)')
   Packages    $src

   This takes about 5-10 minutes." 16 "$W" || die "Cancelled. Nothing was changed."

# ---------------------------------------------------------------- partition
step 3 "Preparing the disk ($DISK)"
umount -R "$MNT" 2>/dev/null || true
wipefs -af "$DISK" >/dev/null || die "wipefs failed"
sgdisk -Z "$DISK" >/dev/null
sgdisk -n1:0:+1G -t1:ef00 -c1:STB_EFI -n2:0:0 -t2:8300 -c2:STB_ROOT "$DISK" >/dev/null || die "Partitioning failed"
partprobe "$DISK"; udevadm settle; sleep 2
EFI_PART=/dev/disk/by-partlabel/STB_EFI
ROOT_PART=/dev/disk/by-partlabel/STB_ROOT
[[ -e $EFI_PART && -e $ROOT_PART ]] || die "New partitions did not appear."
mkfs.fat -F32 -n STB_EFI "$EFI_PART" >/dev/null || die "mkfs.fat failed"
mkfs.ext4 -F -L STB_ROOT "$ROOT_PART" >/dev/null || die "mkfs.ext4 failed"
mount -o noatime "$ROOT_PART" "$MNT"
mount --mkdir "$EFI_PART" "$MNT/boot"

# ---------------------------------------------------------------- packages
mapfile -t PKGS < <(grep -v '^[[:space:]]*#' "$FILES/packages.txt" | tr -s ' \t' '\n' | grep -v '^$')
if [[ $OFFLINE == 1 ]]; then
  step 8 "Installing system packages from the USB stick"
  # Packages were downloaded and signature-checked when the ISO was built.
  cat > /tmp/pacman-offline.conf <<CONF
[options]
Architecture = auto
SigLevel = Never
[stb]
Server = file://$REPO_DIR
CONF
  if ! pacstrap -C /tmp/pacman-offline.conf -K "$MNT" "${PKGS[@]}" 2>&1 | pacstrap_progress; then
    echo "Offline install failed, trying to download instead."
    online || die "Installing from the USB stick failed and there is no internet connection."
    step 8 "Downloading system packages instead"
    pacstrap -K "$MNT" "${PKGS[@]}" 2>&1 | pacstrap_progress || die "Downloading packages failed (network or mirror problem)."
  fi
else
  step 8 "Downloading system packages (depends on your connection)"
  pacstrap -K "$MNT" "${PKGS[@]}" 2>&1 | pacstrap_progress || die "Downloading packages failed (network or mirror problem)."
fi
[[ -x $MNT/usr/bin/pacman ]] || die "The system packages didn't install correctly."
# Future updates (Settings → Update system) need online mirrors on the box.
if grep -q '^Server = http' /etc/pacman.d/mirrorlist; then
  cp /etc/pacman.d/mirrorlist "$MNT/etc/pacman.d/mirrorlist"
else
  printf '%s\n' 'Server = https://geo.mirror.pkgbuild.com/$repo/os/$arch' 'Server = https://mirror.rackspace.com/archlinux/$repo/os/$arch' > "$MNT/etc/pacman.d/mirrorlist"
fi

# ---------------------------------------------------------------- app
step 80 "Installing ONYX"
mkdir -p "$MNT/opt/oled-iptv"
tar -C "$MNT/opt/oled-iptv" -I zstd -xf "$PAYLOAD" || die "Could not unpack the app"
chown -R root:root "$MNT/opt/oled-iptv"
chown root:root "$MNT/opt/oled-iptv/chrome-sandbox" && chmod 4755 "$MNT/opt/oled-iptv/chrome-sandbox"
ln -sf /opt/oled-iptv/oled-iptv-player "$MNT/usr/local/bin/oled-iptv-player"

# ---------------------------------------------------------------- configure
step 86 "Setting up the box"
genfstab -U "$MNT" >> "$MNT/etc/fstab"
echo "$HOST" > "$MNT/etc/hostname"
printf 'KEYMAP=%s\nFONT=ter-v32b\n' "${KB/gb/uk}" > "$MNT/etc/vconsole.conf"
mkdir -p "$MNT/etc/X11/xorg.conf.d"
cat > "$MNT/etc/X11/xorg.conf.d/00-keyboard.conf" <<EOF
Section "InputClass"
    Identifier "keyboard"
    MatchIsKeyboard "on"
    Option "XkbLayout" "$KB"
EndSection
EOF

# Network: NetworkManager handles Wi-Fi (wpa_supplicant) and Ethernet; DNS via
# systemd-resolved. The Wi-Fi profile made in the installer is copied over.
install -Dm644 "$FILES/nm-stb.conf" "$MNT/etc/NetworkManager/conf.d/stb.conf"
# Bluetooth game controllers (BlueZ has no drop-in dir, so this is main.conf).
install -Dm644 "$FILES/bluetooth-main.conf" "$MNT/etc/bluetooth/main.conf"
install -Dm644 "$FILES/zram-generator.conf" "$MNT/etc/systemd/zram-generator.conf"
# USB & Media: the TV user may mount and eject USB drives (udisks2).
install -Dm644 "$FILES/50-onyx-udisks.rules" "$MNT/etc/polkit-1/rules.d/50-onyx-udisks.rules"
mkdir -p "$MNT/etc/NetworkManager/system-connections"
cp -a /etc/NetworkManager/system-connections/*.nmconnection "$MNT/etc/NetworkManager/system-connections/" 2>/dev/null || true
chmod 600 "$MNT"/etc/NetworkManager/system-connections/* 2>/dev/null || true
# The live system calls the adapter wlan0; the installed box uses a predictable
# name (wlp0s…). Don't tie saved networks to an interface name.
sed -i '/^interface-name=/d' "$MNT"/etc/NetworkManager/system-connections/*.nmconnection 2>/dev/null || true

# Auto-login on tty1, no login banner.
install -Dm644 "$FILES/getty-autologin.conf" "$MNT/etc/systemd/system/getty@tty1.service.d/autologin.conf"

step 90 "Setting up the box: users, services and the bootloader"
ROOT_UUID=$(blkid -s PARTUUID -o value "$ROOT_PART")
arch-chroot "$MNT" /bin/bash -e <<EOF
ln -sf /usr/share/zoneinfo/$TZ_ /etc/localtime
hwclock --systohc
sed -i 's/^#en_GB.UTF-8/en_GB.UTF-8/; s/^#en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen
locale-gen >/dev/null
echo 'LANG=en_GB.UTF-8' > /etc/locale.conf

# render: /dev/dri/renderD* (GPU for apps — GeForce NOW, hardware video decoding).
useradd -m -G wheel,video,render,audio,input -s /bin/bash tv
echo '%wheel ALL=(ALL:ALL) ALL' > /etc/sudoers.d/10-wheel
chmod 440 /etc/sudoers.d/10-wheel

systemctl enable NetworkManager bluetooth systemd-resolved systemd-timesyncd fstrim.timer >/dev/null 2>&1
systemctl mask NetworkManager-wait-online.service systemd-networkd-wait-online.service >/dev/null 2>&1

bootctl install >/dev/null 2>&1
EOF
[[ $? -eq 0 ]] || die "System configuration failed"
printf 'tv:%s\n' "$PW1" | arch-chroot "$MNT" chpasswd || die "Setting password failed"
ln -sf /run/systemd/resolve/stub-resolv.conf "$MNT/etc/resolv.conf"

# Bootloader: no menu, quiet boot straight into the box.
install -Dm644 "$FILES/loader.conf" "$MNT/boot/loader/loader.conf"
cat > "$MNT/boot/loader/entries/iptv.conf" <<EOF
title   ONYX
linux   /vmlinuz-linux
initrd  /initramfs-linux.img
options root=PARTUUID=$ROOT_UUID rw quiet loglevel=3 rd.udev.log_level=3 systemd.show_status=false vt.global_cursor_default=0 i915.fastboot=1 nowatchdog usbcore.autosuspend=-1
EOF
# Older mkinitcpio without the microcode hook: load it explicitly.
if ! grep -Eq '^HOOKS=.*\bmicrocode\b' "$MNT/etc/mkinitcpio.conf"; then
  sed -i 's|^initrd  /initramfs-linux.img|initrd  /intel-ucode.img\ninitrd  /initramfs-linux.img|' "$MNT/boot/loader/entries/iptv.conf"
fi
# Hide kernel messages on the console.
echo 'kernel.printk = 3 3 3 3' > "$MNT/etc/sysctl.d/20-quiet-printk.conf"

step 96 "Setting up the TV session"
# Kiosk session for user tv.
H="$MNT/home/tv"
install -Dm644 "$FILES/bash_profile" "$H/.bash_profile"
install -Dm644 "$FILES/xinitrc" "$H/.xinitrc"
install -Dm755 "$FILES/openbox-autostart" "$H/.config/openbox/autostart"
install -Dm644 "$FILES/openbox-rc.xml" "$H/.config/openbox/rc.xml"
install -Dm644 "$FILES/picom.conf" "$H/.config/picom/picom.conf"
install -Dm755 "$FILES/stb-audio.sh" "$MNT/usr/local/bin/stb-audio"
# Experimental Wayland session (off until chosen in Settings → System).
install -Dm755 "$FILES/onyx-wayland-session" "$MNT/usr/local/bin/onyx-wayland-session"
install -Dm755 "$FILES/onyx-wayland-apps" "$MNT/usr/local/bin/onyx-wayland-apps"
for f in kwinrulesrc kwinrc kdeglobals kscreenlockerrc; do install -Dm644 "$FILES/$f" "$H/.config/$f"; done
# Invisible pointer for the Wayland session (KWin shows one until ONYX starts).
install -Dm644 "$FILES/blank-cursor.theme" "$H/.local/share/icons/onyx-blank/index.theme"
for f in default left_ptr arrow pointer hand2 text xterm wait watch progress left_ptr_watch crosshair; do install -Dm644 "$FILES/blank-cursor" "$H/.local/share/icons/onyx-blank/cursors/$f"; done

# One-button updater: root helper, a sudo rule that allows only it, and its config.
install -Dm755 -o root -g root "$FILES/stb-update" "$MNT/usr/local/sbin/stb-update"
install -Dm440 /dev/stdin "$MNT/etc/sudoers.d/20-stb-update" <<'SUDO'
tv ALL=(root) NOPASSWD: /usr/local/sbin/stb-update
SUDO
install -Dm600 /dev/stdin "$MNT/etc/stb/update.conf" <<CONF
# Used by /usr/local/sbin/stb-update (Settings → Update system).
REPO="$UPD_REPO"
GITHUB_TOKEN="$UPD_TOKEN"
CONF
touch "$H/.hushlogin"
arch-chroot "$MNT" chown -R tv:tv /home/tv

sync
umount -R "$MNT"

step 100 "Done"
gauge_close
dlg --colors --title " ONYX is installed " --ok-label "Restart" --msgbox "
   \Zb\Z2All done.\Zn

   1. Remove the USB stick.
   2. Press Enter to restart.

   The box starts straight into ONYX: add your provider on
   the first screen.

   Maintenance: Ctrl+Alt+F2, log in as 'tv' (Ctrl+Alt+F1 returns)." 15 "$W"
unpalette >"$TTY"
reboot
