# Windbar

[![Latest release](https://img.shields.io/github/v/release/mikanight/windbar?display_name=tag&logo=github)](https://github.com/mikanight/windbar/releases)
[![GNOME Shell 50 | 51](https://img.shields.io/badge/GNOME%20Shell-50%20%7C%2051-4A86CF?logo=gnome&logoColor=white)](metadata.json)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/mikanight/windbar?style=social)](https://github.com/mikanight/windbar/stargazers)

![Windbar](screenshot.png)

[Русский](README.md) · **English**

Windbar is a GNOME Shell extension for controlling Windscribe from the desktop
panel through `windscribe-cli`.

It provides a quick way to check the VPN state and perform common actions
without opening the Windscribe application or a terminal. Windbar is an
independent project and is not affiliated with Windscribe.

## Features

- monochrome shield icon in the panel: filled when connected, outlined when
  disconnected;
- current connection state, location, protocol and VPN IP;
- connect to the best location and disconnect;
- desktop notification when the connection is established;
- locations grouped under region headers, with the best location on top;
- favorite locations toggled with a star directly in the locations menu;
- Windscribe account favorites in a separate submenu;
- firewall on/off control;
- protocol selection: Auto, WireGuard, OpenVPN UDP/TCP, Stealth and WStunnel;
- WireGuard key limit behaviour: keep the oldest key or delete it and connect;
- IP rotation plus pinning and unpinning the current IP when supported by the account;
- clear states for a missing CLI or an unauthenticated account;
- error messages that stay visible for a few seconds instead of being
  overwritten by the next status poll;
- copy the login command to the clipboard;
- interface automatically switches between Russian and English based on the
  user's system locale;
- configurable refresh interval, default protocol and panel position;
- serialized CLI calls with a timeout, retry handling for a busy Windscribe CLI
  and a tight panel button that ignores the theme's horizontal padding.

## Requirements

- GNOME Shell 50 or 51;
- `windscribe-cli` installed and available in `PATH`;
- a completed `windscribe-cli login`.

Tested against `windscribe-cli` 2.24.12, 2.25.8 and 2.26.9. Both output formats are
parsed: the older `Состояние подключения:` / `Connection state:` labels and the
padded `Login:` / `Connection:` / `IP:` table introduced in 2.25.7.

GJS and GLib/Gio come with GNOME Shell; the extension has no third-party
runtime dependencies.

## Installation

Install and authenticate Windscribe CLI according to its documentation first:

```bash
windscribe-cli login
```

### From a release

Download the latest `windbar@mikanight.shell-extension.zip` from the
[Releases](https://github.com/mikanight/windbar/releases) page and install it
without repackaging:

```bash
gnome-extensions install --force windbar@mikanight.shell-extension.zip
gnome-extensions enable windbar@mikanight
```

Releases are built automatically by GitHub Actions every time a tag is pushed.

### Build from source

Clone and package Windbar:

```bash
git clone https://github.com/mikanight/windbar.git
cd windbar

gnome-extensions pack -f -o /tmp \
  --extra-source=cli.js \
  --extra-source=parser.js \
  --extra-source=constants.js \
  --extra-source=ui-model.js \
  --extra-source=i18n.js \
  --extra-source=windbar-connected.svg \
  --extra-source=windbar-disconnected.svg \
  --extra-source=stylesheet.css \
  .

gnome-extensions install --force /tmp/windbar@mikanight.shell-extension.zip
gnome-extensions enable windbar@mikanight
```

If GNOME does not discover the extension immediately on Wayland, log out and
back in once. The `schemas/` directory is compiled automatically during
installation.

## Configuration

Open the preferences window with:

```bash
gnome-extensions prefs windbar@mikanight
```

Available settings:

- default connection protocol;
- WireGuard key limit behaviour;
- status refresh interval from 5 to 3600 seconds;
- panel position: left, center (next to the clock) or right.

## Notes

When the Windscribe GUI client is running, `windscribe-cli locations` may hand
the request to the GUI and return no location list. In that case, close the GUI
client or use the CLI-only setup.

IP rotation and IP pinning require an active connection and a Windscribe plan
that supports those operations. Only one action runs at a time: pressing
"Rotate IP" while another operation is in progress shows a hint instead of
queuing a second rotation.

An empty `windscribe-cli locations fav` result is a normal condition, not an
error. Windbar accepts the localised empty-list messages of the CLI, so an
account without favorites still shows the full location list.

## Privacy

Windbar reads connection details from the locally installed `windscribe-cli`.
It does not save the VPN IP in GSettings or send it to a Windbar service; the IP
is shown in the status menu only while connected.

Error messages from `windscribe-cli` are filtered before display: IPv4 and
IPv6 addresses are replaced with `[IP hidden]`. The IP in the status line is
shown on purpose while a connection is active. This covers plain and
bracketed addresses with ports, IPv4-mapped IPv6, addresses with a `%zone`
suffix, addresses behind an `IP`/`IPv4`/`IPv6` label, and addresses in CIDR
notation. For a CIDR the address is masked and the prefix length stays. The
filter never touches timestamps, MAC-like strings, UUIDs or `host:port` pairs.

The filter treats the two address families differently. IPv6 addresses are
validated with `Gio.InetAddress`, so text that merely looks like an address is
not masked by mistake. IPv4 addresses are matched by pattern, so a four-part
version number such as `2.25.8.1` is masked like an IPv4 address would be.
Three-part versions such as `2.25.8` are left alone. Command errors, timeout
errors and non-UTF-8 errors all pass through the same filter.

Text is masked as matched, not as parsed, so masking errs on the side of hiding
a candidate address rather than of surfacing it.

The VPN IP is rendered in the status line only while a connection is active.
Windbar does not store the IP in GSettings, but the last parsed status, which
may contain an IP, can stay in memory until the extension is disabled and GNOME
Shell unloads it.

Favorites are stored as region, city and nickname, not as the full localised
label, so a language change of the CLI does not lose the star state.

## Development

Run the full test suite from the repository root:

```bash
./test.sh
```

The suite covers:

- `parser-test.js` — status and location parsing;
- `mask-test.js` — IP masking, including negative cases and control checks;
- `sources-test.js` — static audit of packaging, settings writes, CLI commands
  and lifecycle;
- `cli-test.js` — queue, timeouts, retries, empty lists and error masking with
  fake binaries;
- `i18n-test.js` — locale-based language detection and Russian/English string
  completeness;
- `ui-model-test.js` — pure UI decisions extracted into `ui-model.js`;
- `test-live.js` — live CLI smoke test, skipped without `windscribe-cli`;
- schema check — `glib-compile-schemas --strict --dry-run schemas`.

Everything except the live CLI smoke test runs without a Windscribe account and
without network access. Tests fail loudly when a check does not find what it
expects; passing counts are never trusted blindly.

The live test requires an installed, authenticated, usable `windscribe-cli`.

## Releases

Releases are built and attached automatically by GitHub Actions when a tag is
pushed. To publish a new release:

```bash
git tag -a 1.0.0 -m "Release 1.0.0"
git push origin 1.0.0
```

## Contributing

Issues and pull requests are very welcome. Bug reports, compatibility fixes,
UI improvements and support for additional GNOME Shell versions are especially
useful.

For bug reports, include the GNOME Shell version, `windscribe-cli` version and
relevant logs. Do not include account credentials, tokens or private network
information.

## License

Windbar is distributed under the GNU General Public License version 3 or later
(GPL-3.0-or-later). See [LICENSE](LICENSE).
