# Host Configuration (Ansible)

OpenTofu in `proxmox/` manages what the Proxmox API exposes: VMs and PCI
hardware mappings. This directory manages the operating systems and services
underneath and alongside it: Proxmox nodes (files under `/etc`, kernel command
line options, host services), guest VMs like Frigate, and the Raspberry Pi.

Settings here survive reboots and package upgrades on their own. Re-run the
playbook after reinstalling a node or adding a new one, or to check for drift.

## Requirements

Run from a machine on the home LAN with root SSH access to the nodes. Ansible
doesn't need to be installed; `uvx` runs it on demand:

```sh
cd ansible
uvx --from ansible-core ansible-playbook site.yml --check --diff   # preview
uvx --from ansible-core ansible-playbook site.yml                  # apply
uvx --from ansible-core ansible-playbook site.yml --limit athena   # one node
```

The inventory uses IPs because node hostnames don't resolve on the LAN.
Playbooks that need credentials read them from `ansible/.env` (see
`ansible/.env.example`, loaded automatically with `direnv`).

## Roles

### `pinned_neighbors`

Pins the MAC addresses of the other nodes and the router on each node. Without
it, any device on the LAN that announces a node's IP takes over that node's
traffic for about 9 seconds, long enough for the node to drop out of the
cluster. An unidentified Tuya device did this to zeus several times a day:
whenever it joins the Wi-Fi it claims 192.168.1.80, zeus's IP until 2026-12-24.

- Persistent: `/etc/network/if-up.d/pinned-neighbors` runs whenever `vmbr0`
  comes up.
- Live: runs the same script when a pin is missing. No network restart.

The MAC addresses are `lan_mac` in `inventory.yml`. The role stops if a node's
own MAC doesn't match. After replacing a node or its network card, update
`lan_mac` and run `site.yml --tags pinned_neighbors` on all nodes. Until then
the other nodes can't reach it. To unpin one by hand:
`ip neigh del <ip> dev vmbr0`.

The router is `gateway_ip` and `gateway_mac`. After replacing it, update
`gateway_mac` and run the same command, or the nodes have no internet access.
To stop pinning it, remove `gateway_mac`, run the command and unpin it by hand.

Only the nodes are protected. Guests, phones and laptops still believe a false
announcement.

### `headless_display`

Keeps a display output driven with no monitor attached, so Intel AMT KVM
(remote screen) has an active display pipe to capture. Without it the i915
driver turns every output off on a headless node and AMT shows a black screen.

- Persistent: writes `/etc/default/grub.d/headless-display.cfg`, which appends
  `video=DP-1:1920x1080@60e` to the kernel command line, then runs
  `update-grub`. The trailing `e` forces the output on.
- Live: marks the connector as connected through sysfs, so no reboot is needed.

This only covers Linux. Firmware screens (HP logo, F10 setup, GRUB) need a
DisplayPort EDID dummy plug. If a plug ends up on a port other than DP-1, set
`headless_display_connector` for that host in `inventory.yml`.

On poseidon the iGPU belongs to the Frigate VM while that VM runs, so the node
has no output to force and AMT KVM can't show its screen. AMT power control
still works. The role skips the live step there.

### `virgl_host`

Installs `libgl1` and `libegl1`, which QEMU needs to start a VM with
`vga: virtio-gl` (VirGL: the guest's OpenGL is rendered on the node's iGPU).
They do nothing until a VM uses them; having them on every node lets a VirGL VM
migrate or be restored anywhere.

Only enable `virtio-gl` on desktop VMs. Server VMs gain nothing from it,
and the Windows virtio-gpu driver has no 3D support.

### `proxmorph`

Installs [ProxMorph](https://github.com/IT-BAER/proxmorph), which adds about
two dozen extra themes (UniFi, Dracula, Catppuccin, Nord, Tokyo Night and
others) to the web UI's Color Theme dialog (username menu, top right). Each
node serves its own UI, so every node gets it.

- Downloads the release pinned in `proxmorph_version`, verifies it against the
  release's `SHA256SUMS`, and runs its installer from the extracted files.
- Skips the node when `/opt/proxmorph/.version` already matches and the patches
  to `proxmoxlib.js` and `index.html.tpl` are in place.
- The installer leaves an APT hook (`/etc/apt/apt.conf.d/99proxmorph`) that
  re-applies the patches from `/opt/proxmorph` after Proxmox upgrades, so the
  themes survive `apt upgrade` without re-running the playbook.

It also turns on three optional extras, each controlled by a variable in
`roles/proxmorph/defaults/main.yml`:

- `proxmorph_auto_theme`: "(Auto)" entries in the Color Theme dialog that
  follow the browser's light/dark setting (UniFi, UniFi OLED, Nord, Gruvbox,
  Solarized, Catppuccin).
- `proxmorph_sensors`: CPU and NVMe temperatures plus NUT UPS status on each
  node's Summary page. Installs `lm-sensors` and patches `Nodes.pm` so the node
  status API returns `sensors -j` output. In a cluster the installer offers to
  copy its `Nodes.pm` to the other nodes; the role declines, since every node
  patches its own.
- `proxmorph_font_family` / `proxmorph_font_url`: the UI text font (Inter by
  default). The variable-weight file is downloaded once, checked against
  `proxmorph_font_checksum`, and embedded into a stylesheet, so browsers load
  nothing from the internet. Set the family to `""` to go back to the default.

The APT hook re-applies the sensors patch and font link after upgrades too.

To upgrade, bump `proxmorph_version` in `roles/proxmorph/defaults/main.yml`
and run `uvx --from ansible-core ansible-playbook site.yml --tags proxmorph`. Other subcommands
(`status`, `default-theme <key>`, `auto-theme enable`, `uninstall`) are run on a
node with `/opt/proxmorph/install.sh`.

### `freeze_recovery`

Gets a frozen node running again without someone pressing the power button.
Added after poseidon froze for 7 hours on 2026-12-28 and logged nothing.

- Switches Proxmox's watchdog from `softdog` to the Intel hardware one
  (`iTCO_wdt`), which resets the node even when the whole kernel is stuck.
  Needs a node reboot to take effect.
- Reboots 10 seconds after a kernel panic, and treats a CPU stuck with
  interrupts off as a panic. The kernel saves panics to EFI storage, and systemd
  moves them to `/var/lib/systemd/pstore` at the next boot.

Check: `cat /sys/class/watchdog/watchdog0/identity` prints `iTCO_wdt`.

### `kernel_log_server` (athena) and `kernel_log_client` (the other nodes)

The other nodes send kernel warnings and errors to athena over UDP as they
happen, so the messages before a crash survive even if the node can't write to
its own disk. A small service reads them from `/dev/kmsg`. It can't send the
panic message itself; look in `/var/lib/systemd/pstore` for that. athena's own
messages aren't sent anywhere. Read them on athena:

```sh
journalctl -t kernel-log
```

To test it, run `echo '<3>kernel log test' > /dev/kmsg` on a node.

netconsole doesn't work here: it can't use `vmbr0` while a VM with the firewall
option is attached to it.

### `root_mail`

Builds `/etc/aliases.db`, which was missing on some nodes. Without it, mail to
root (disk warnings from `smartd`, cron errors) stays in the Postfix queue. With
it, Proxmox's notification system gets the mail and sends it to its targets.

The targets are set up by hand under Datacenter > Notifications, because one
needs a password: `proton` (email, using an SMTP token from Proton's settings)
and `proxman` (phone). The built-in `mail-to-root` isn't used: it sends straight
from the home IP, which Gmail rejects.

### `ssh_hardening`

Disables SSH password and keyboard-interactive logins on the Proxmox nodes so
root access requires an SSH key. Drops `/etc/ssh/sshd_config.d/00-key-only.conf`
(`PermitRootLogin prohibit-password`, `PasswordAuthentication no`,
`KbdInteractiveAuthentication no`), validates with `sshd -t`, and reloads `ssh`.

Before changing sshd, the role checks that `/etc/pve/priv/authorized_keys`
exists and is non-empty so a misconfigured node isn't locked out. Check the
active settings on a node with `sshd -T | grep -E '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication)'`.

### `proxmox_firewall`

Run by `firewall.yml`, not `site.yml`. Uses Proxmox's own firewall to limit who
can reach the nodes. It doesn't filter traffic to the VMs.

| Port | Node | Allowed from |
|---|---|---|
| 22, 8006, 3128, 5900-5999, 60000-60050 | all | The nodes and `proxmox_firewall_admins` |
| 5404-5405/udp (corosync) | all | The other nodes (Proxmox adds these) |
| Ping | all | The LAN |
| 3493 (UPS) | zeus | The nodes and `k3s-server-01` |
| 8006 | zeus | Also `k3s-server-01`, for the hub |
| 8007 (backups) | athena | The nodes, the admins and `k3s-server-01` |
| 6666/udp (kernel log) | athena | The nodes |
| Everything on `tailscale0`, 41641/udp | zeus | Anyone the tailnet policy allows |

Everything else is dropped, including DNS (53) and rpcbind (111). The admin
machines in `inventory.yml` need fixed IPs in UniFi. If they change, log in to
zeus over Tailscale and go to the other nodes from there.

Before writing anything, the role compiles the rules in memory with Proxmox's
code and stops on any line it can't read, since Proxmox would skip that line.

`inventory.yml` sets `proxmox_firewall_enable: 1` under `proxmox_nodes`, so
running `firewall.yml` enables the firewall (the role default is `0` as a
safety fallback if that inventory variable is omitted).

On a cluster where the firewall is currently off, you can test rules for about
three minutes by passing a timestamp two minutes ahead. Proxmox treats a time
more than a minute old as off, so it reverts automatically even if the nodes
can't reach each other. Do not run this while the firewall is already enabled,
as it will turn the firewall off after about three minutes:

```sh
uvx --from ansible-core ansible-playbook firewall.yml -e proxmox_firewall_enable=$(($(date +%s) + 120))
```

To turn it off on a node you can still reach: `systemctl stop pve-firewall`.

`frigate` and `akademos` have `firewall=1` on their network cards. That does
nothing until a `/etc/pve/firewall/<vmid>.fw` file with `enable: 1` exists.
Don't add one without rules: it blocks all new connections to the VM.

### `gvt_host` (hosts in `gvt_hosts`: zeus)

Enables Intel GVT-g so the iGPU is split into mediated virtual GPUs (mdev) for
VMs while the host keeps the display for AMT KVM. Adds `i915.enable_gvt=1` to
the kernel command line and loads `kvmgt` at boot. Needs a node reboot to take
effect.

After the reboot, the available types are listed under
`/sys/bus/pci/devices/0000:00:02.0/mdev_supported_types/`. On zeus (256 MB
aperture) that's `i915-GVTg_V5_4` (1 instance) and `i915-GVTg_V5_8` (2). The
k3s VM uses `V5_4` for Jellyfin Quick Sync through the `igpu` mapping in
`../proxmox/hardware-mappings.tf`.

### `nut_server` (zeus) and `nut_client` (the other nodes)

The CyberPower UPS is connected to zeus over USB. zeus runs the NUT driver,
`upsd` and a primary `upsmon`; that base setup predates this playbook and
shuts zeus down at low battery.

- `nut_server` adds a secondary account (`upsmon_remote`) to
  `/etc/nut/upsd.users`. Its password is generated on zeus on the first run
  (`/etc/nut/upsmon_remote.password`) and read back on every run, so it never
  sits in the repo or `.env`.
- `nut_client` installs `nut-client` on apollo, athena, hera and poseidon and
  points `upsmon` at zeus. An `upssched` timer shuts each client down
  `nut_onbatt_shutdown_seconds` (default 300) after the UPS switches to battery,
  and cancels if power comes back. The clients finish shutting down well before
  zeus reaches low battery.

Check: `upsc -c cyberpower` on zeus lists the logged-in clients, and
`upsc cyberpower@192.168.1.11` on any node shows the UPS status (`OL` on mains
power, `OB` on battery).

The nodes don't power back on by themselves when mains power returns, because
the UPS never cut their power. Use AMT to power them on.

### `frigate` (Frigate VM)

`frigate.yml` configures the `frigate` guest VM (camera recorder) and is
separate from `site.yml`, which only covers the nodes:

```sh
uvx --from ansible-core ansible-playbook frigate.yml
```

It logs in as `nverk` with the default SSH key, so unlock that first
(`ssh-add ~/.ssh/id_ed25519`). It installs Docker, formats the recordings disk
if it's blank, and runs the release pinned in
`roles/frigate/defaults/main.yml`.

The recordings disk is a file on poseidon's 2 TB USB drive, next to the media
library. Proxmox knows the folder as the storage `usb-recordings`, which was
added by hand and is only used while the drive is mounted. Without the drive,
the VM doesn't start:

```sh
install -d -m 0700 /mnt/media/frigate
pvesm add dir usb-recordings --path /mnt/media/frigate --content images \
  --nodes poseidon --is_mountpoint /mnt/media
```

Camera logins are not in the repo. Create `/opt/frigate/.env` on the VM (mode
0600, owned by root) with `FRIGATE_DOORBELL_USER` and
`FRIGATE_DOORBELL_PASSWORD`, URL-encoded because they go into stream URLs, and
`FRIGATE_MQTT_PASSWORD` (matching `MQTT_FRIGATE_PASSWORD` for Mosquitto on k3s).
Without it, the playbook's config check fails.

Pressing the doorbell raises a `doorbell` alert in Frigate. The doorbell POSTs
its webhook to the small `doorbell-ring` container on port 8080, which creates
the Frigate event. Its URL is `http://<vm>:8080/ring/<token>`, with the token
from `/opt/frigate/ring.env`. The URL is stored in the doorbell (web interface:
Settings > Surveillance > Push > For developers), so it has to be entered again
after a doorbell reset or a rebuild of the VM. To see what arrives, run
`docker logs doorbell-ring`.

Frigate is patched for this (`files/doorbell-alert.patch`): on its own it only
announces API events when they end, about a minute late, and folds a ring into
any alert already in progress. The patch must fit the pinned release exactly. To
upgrade, bump `frigate_version` and run the playbook. If the patch step fails,
Frigate keeps running the old release; redo the patch against the new
`frigate/review/maintainer.py`, or drop it if Frigate has fixed this.

Frigate publishes events over the LAN to the Mosquitto MQTT broker on
`k3s-server-01` (`192.168.1.21:31883`) using the `frigate` login, where
`homelab-hub` subscribes to doorbell ring events to announce them on the Echo.

Face recognition downloads its models the first time Frigate starts with it
enabled, but only loads them at startup. After a rebuild, restart Frigate once
the files are in `/opt/frigate/config/model_cache/facedet`, or nobody is ever
recognized. The taught faces are in `clips/faces` on the recordings disk.

Phones reach Frigate away from home over Tailscale. The machine is shared with
family members' own Tailscale accounts, so `tailscale-ports.nft` allows only
ports 8971 and 8555 on that interface; SSH works from the LAN only. Signing in
is manual after a rebuild: run
`sudo tailscale up --accept-dns=false --hostname=frigate` on the VM, disable key
expiry in the admin console, and update `FRIGATE_TAILSCALE_IP` in `ansible/.env` if it changed.

The web UI's self-signed certificate lives in `/opt/frigate/certs`. Phone apps
remember it, so replacing it means reconnecting every phone.

Frigate's web UI writes to `/opt/frigate/config/config.yml`, so the role only
creates that file when it's missing. Later edits to `config.yml.j2` don't reach
an existing install.

### `ble_bridge`

Runs the attic diffuser's Bluetooth to MQTT bridge (`apps/hub/plugins/vangogh-diffuser/bridge`)
as a systemd service. It has its own playbook, so `site.yml` doesn't start it.
Needs `pnpm` locally plus `DIFFUSER_MAC` and `MQTT_BLE_BRIDGE_PASSWORD` from `ansible/.env`.

Check that the node can hear the diffuser before moving the bridge there:

```sh
ssh root@192.168.1.13 "bluetoothctl --timeout 20 scan le | grep -i '${DIFFUSER_MAC}'"
```

Then stop the current bridge and deploy:

```sh
systemctl --user disable --now ble-bridge   # on hal9000
uvx --from ansible-core ansible-playbook ble_bridge.yml
```

### `matter_server` (matter-pi) and `matter_backup` (athena)

Run by `matter.yml`. The first runs the Matter server in Podman on the Raspberry Pi
and lets only `k3s-server-01` reach it. The second copies the pairing keys to the
backup server every night.

The firewall goes by IP address, so the first also pins `k3s-server-01`'s MAC address
through a NetworkManager script. If that VM's MAC address changes in
`../proxmox/inventory-k3s.tf`, update `matter_server_client_mac` and run `matter.yml`,
or the hub can't reach the Matter server.

The Pi runs Raspberry Pi OS Lite and needs SSH access and `sudo` for `nverk`. Give
it a fixed IP in UniFi, and power it only with the original Raspberry Pi supply:
others have made it restart.

To use the server from another machine, open a tunnel:
`ssh -L 5580:127.0.0.1:5580 nverk@192.168.1.16`.

To restore the keys after replacing the Pi, run `matter.yml`, then on athena:

```sh
export PBS_REPOSITORY='backup@pbs!pve@localhost:main' PBS_PASSWORD_FILE=/root/backup-tokens/pve
proxmox-backup-client restore host/matter-pi matter-server.pxar /tmp/matter-restore
scp /tmp/matter-restore/matter-server.tar nverk@192.168.1.16:/tmp/
ssh nverk@192.168.1.16 'sudo systemctl stop matter-server &&
  sudo find /var/lib/matter-server -mindepth 1 -delete &&
  sudo tar -xpf /tmp/matter-server.tar -C /var/lib/matter-server &&
  sudo systemctl start matter-server && rm /tmp/matter-server.tar'
rm -r /tmp/matter-restore
```

### `gate_lock_bridge` (matter-pi)

Run by `gate_lock.yml`. Runs the gate lock's Bluetooth bridge (`apps/hub/plugins/gate-lock/bridge`)
on the Raspberry Pi. It needs `MQTT_GATE_BRIDGE_PASSWORD`, `GATE_LOCK_SECRET`, `GATE_LOCK_KEY`
and `GATE_RELAY_KEY` in `ansible/.env`, and reaches the lock through an ESP32 (`apps/hub/plugins/gate-lock/relay`).
To see whether it does:

```sh
ssh nverk@192.168.1.16 'journalctl -u gate-lock -n 20'
```

The key is not backed up from the Pi. Keep a copy of `GATE_LOCK_KEY` somewhere safe.

### `backup_server` (athena) and `backup_client` (zeus)

Run by `backups.yml`. The first installs Proxmox Backup Server with its own
volume; the second adds it to the cluster and schedules the nightly job. To back
up another VM, add its ID to `backup_client_vms`.

Access tokens are created once and stay in `athena:/root/backup-tokens/`. The
`hub` token can only list backups; copy it to `BACKUP_TOKEN` in `kubernetes/.env`.

### `offsite_backup` (athena)

Run by `offsite_backup.yml`. Every day at 06:30, athena uploads the backup
server's datastore and the nightly Postgres dumps to an S3 bucket with
[restic](https://restic.net), so a copy survives if the house or all the nodes
are lost. restic encrypts everything before it leaves athena and only uploads
what changed.

It needs the five `RESTIC_*` variables in `ansible/.env`. Keep a copy of them
outside the house, above all `RESTIC_PASSWORD`: nobody can restore the backups
without it.

athena's AWS key can add files but only delete under `locks/`, so a compromised
athena can't delete old backups. The bucket also needs versioning and Object
Lock, which keep a file that gets overwritten.

The Postgres dumps are first copied from `k3s-server-01` to
`/mnt/backups/postgres` through zeus, which takes root SSH between the nodes. If
that fails, the upload continues with the dumps already there. Either problem
sends a mail to root.

Each run checks that the repository is complete. On Sundays it also downloads 5%
of the stored data to check it, about 10 GB a month. AWS charges for downloads
beyond its monthly free amount, so lower `offsite_backup_check_subset` if the
datastore grows a lot.

#### Look at the backups

On athena, load the settings in a root shell first. The commands below need them:

```sh
set -a; . /etc/restic/offsite.env; set +a
restic snapshots                    # one line per backup, with its ID and date
restic ls latest /mnt/backups/postgres
journalctl -u offsite-backup -n 50  # what the last run did
systemctl start --no-block offsite-backup   # run it now
```

#### Restore a database dump

This downloads only the small dump files, not the whole datastore:

```sh
restic restore latest --target /root/restore --include /mnt/backups/postgres
ls /root/restore/mnt/backups/postgres
gzip -t /root/restore/mnt/backups/postgres/pg_dumpall-<date>.sql.gz   # no output means it's intact
```

Load a dump from a machine with `kubectl`. It replaces the current databases, so
stop the apps that use them first:

```sh
gunzip -c pg_dumpall-<date>.sql.gz | kubectl -n data exec -i postgres-0 -- psql -U postgres
```

Delete `/root/restore` afterwards; the dumps aren't encrypted there.

#### Restore the VMs

If athena is gone, set up a new backup server with `backups.yml`, then install
restic and export the values from your copy of `.env` (`RESTIC_REPOSITORY` is
`s3:https://s3.<region>.amazonaws.com/<bucket>`). Restore the datastore to a disk
with enough room and add it:

```sh
restic restore latest --target /mnt/restore --include /mnt/backups/datastore
chown backup:backup /mnt/restore/mnt/backups/datastore
proxmox-backup-manager datastore create restored /mnt/restore/mnt/backups/datastore --reuse-datastore true
proxmox-backup-manager verify restored
```

Then restore the VMs from it in the Proxmox UI as usual.

#### Delete old backups

athena can't do this, so the bucket grows until someone does. Every few months,
run it from another machine with restic and an AWS key that may delete files.
Never put that key on athena:

```sh
restic forget --group-by host --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune --dry-run
```

Check the list, then run it again without `--dry-run`. With versioning on, S3
keeps the deleted files as old versions. To free the space, the bucket needs a
lifecycle rule that expires noncurrent versions after the 30-day lock.

## Adding a Role

Create `roles/<name>/` with `tasks/main.yml` (plus `defaults/`, `files/`,
`templates/`, `handlers/` as needed) and list it in `site.yml` (or give
standalone roles their own playbook instead of `site.yml`). Keep secrets out of
the repo; read them from environment variables loaded by direnv, as the other
tooling here does.
