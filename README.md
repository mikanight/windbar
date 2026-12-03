# Windbar

[![Latest release](https://img.shields.io/github/v/release/mikanight/windbar?display_name=tag&logo=github)](https://github.com/mikanight/windbar/releases)
[![GNOME Shell 50 | 51](https://img.shields.io/badge/GNOME%20Shell-50%20%7C%2051-4A86CF?logo=gnome&logoColor=white)](metadata.json)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/mikanight/windbar?style=social)](https://github.com/mikanight/windbar/stargazers)

![Windbar](screenshot.png)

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
- IP rotation and current IP pinning when supported by the account;
- clear states for a missing CLI or an unauthenticated account;
- error messages that stay visible for a few seconds instead of being
  overwritten by the next status poll;
- copy the login command to the clipboard;
- configurable refresh interval, default protocol and panel position;
- serialized CLI calls with a timeout, retry handling for a busy Windscribe CLI
  and a tight panel button that ignores the theme's horizontal padding.

## Requirements

- GNOME Shell 50 or 51;
- `windscribe-cli` installed and available in `PATH`;
- a completed `windscribe-cli login`.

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
- status refresh interval from 5 to 3600 seconds;
- panel position: left, center (next to the clock) or right.

## Notes

When the Windscribe GUI client is running, `windscribe-cli locations` may hand
the request to the GUI and return no location list. In that case, close the GUI
client or use the CLI-only setup.

IP rotation and IP pinning require an active connection and a Windscribe plan
that supports those operations. Only one action runs at a time: pressing
"Сменить IP" while another operation is in progress shows a hint instead of
queuing a second rotation.

An empty `windscribe-cli locations fav` result is a normal condition, not an
error. Windbar accepts the localised empty-list messages of the CLI, so an
account without favorites still shows the full location list.

## Privacy

Windbar reads connection details from the locally installed `windscribe-cli`.
It does not save the VPN IP in GSettings or send it to a Windbar service; the IP
is shown in the status menu only while connected.

Every `windscribe-cli` message shown in the menu is filtered before display:
IPv4 and IPv6 addresses are replaced with `[IP скрыт]`. This covers plain and
bracketed addresses with ports, IPv4-mapped IPv6, addresses with a `%zone`
suffix, IPv4 and IPv6 prefixes and CIDR suffixes, and the same regexes never
touch timestamps, version numbers, MAC-like strings or `host:port` pairs.
Command errors, timeout errors and non-UTF-8 errors all pass through the same
filter.

Addresses are validated with `Gio.InetAddress`, not with a regex, so text that
merely looks like an address is not masked by mistake.

The VPN IP is only rendered in the status line while connected and is cleared
from Windbar's state on disconnect and when the extension is disabled.

Favorites are stored as region, city and nickname, not as the full localised
label, so a language change of the CLI does not lose the star state.

## Development

Run the full test suite from the repository root:

```bash
./test.sh
```

The suite covers:

- `parser.js --self-test` and `parser-test.js` — status and location parsing;
- `mask-test.js` — IP masking, including negative cases and control checks;
- `sources-test.js` — static audit of packaging, settings writes, CLI commands
  and lifecycle;
- `cli-test.js` — queue, timeouts, retries, empty lists and error masking with
  fake binaries;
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
