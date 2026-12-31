import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as NetworkStatus from 'resource:///org/gnome/shell/ui/status/network.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {WindscribeCli, CONNECT_TIMEOUT_SECONDS} from './cli.js';
import {parseStatus, parseLocations} from './parser.js';
import {PROTOCOLS, KEY_LIMITS, isKnownPanelPosition} from './constants.js';
import {detectLanguage, stringsFor} from './i18n.js';
import {
    clampPollInterval,
    statusSummary,
    toggleLabel,
    shouldShowRotate,
    shouldShowLogin,
    iconKind,
    shouldApplyFirewall,
    shouldNotifyConnected,
    shouldShowError,
    ERROR_VISIBLE_MS,
    favoriteKey,
    shortError,
    connectArgs,
    shouldBlockConnect,
    formatLocationLabel,
    isLocationAvailable,
    locationBadge,
    groupLocationsByRegion,
    localFavoriteLocations,
    accountOnlyFavorites,
} from './ui-model.js';

const ACTIVATION_ERROR_GRACE_SECONDS = 3;
const MAX_CONSECUTIVE_POLL_FAILURES = 3;

let suppressActivationErrorsUntil = 0;
let connectionChangeInProgress = false;

export default class WindbarExtension extends Extension {
    enable() {
        this._destroyed = false;
        this._busy = false;
        connectionChangeInProgress = false;
        suppressActivationErrorsUntil = 0;
        this._firewallSyncing = false;
        this._firewallPending = 0;
        this._loadingLocations = false;
        this._refreshPromise = null;
        this._refreshPending = null;
        this._refreshWaiters = [];
        this._pollFailures = 0;
        this._errorUntil = 0;
        this._settingsIds = [];
        this._settings = this.getSettings();
        this._strings = stringsFor(detectLanguage(GLib.get_language_names()));
        this._cli = new WindscribeCli('windscribe-cli', {
            maskPlaceholder: this._strings.ipHidden,
        });
        this._installed = GLib.find_program_in_path('windscribe-cli') !== null;
        this._status = null;
        this._locations = [];
        this._favorites = [];
        this._favoriteLocations = new Set(this._settings.get_strv('favorite-locations'));
        this._patchActivationErrorNotification();
        this._best = null;
        this._locationsLoaded = false;
        this._protocol = this._settings.get_string('default-protocol');
        this._keyLimit = this._settings.get_string('key-limit');
        this._keyLimitApplied = null;
        this._connectedIcon = Gio.FileIcon.new(
            Gio.File.new_for_path(`${this.path}/windbar-connected.svg`),
        );
        this._disconnectedIcon = Gio.FileIcon.new(
            Gio.File.new_for_path(`${this.path}/windbar-disconnected.svg`),
        );

        this._button = new PanelMenu.Button(0.0, this.metadata.name, false);
        this._button.add_style_class_name('windbar-panel-button');
        this._icon = new St.Icon({
            gicon: this._disconnectedIcon,
            style_class: 'system-status-icon',
        });
        this._button.add_child(this._icon);

        this._buildMenu();
        Main.panel.addToStatusArea(this.uuid, this._button, 0, this._panelBoxName());

        this._button.menu.connect('open-state-changed', (_menu, open) => {
            if (!open || this._destroyed)
                return;
            this._refresh();
            if (!this._locationsLoaded)
                this._loadLocations();
        });

        this._refresh();
        this._restartPolling();

        this._settingsIds.push(
            this._settings.connect('changed::default-protocol', () => {
                if (this._destroyed || !this._settings)
                    return;
                const protocol = this._settings.get_string('default-protocol');
                if (protocol === this._protocol)
                    return;
                this._protocol = protocol;
                this._rebuildProtocols();
            }),
            this._settings.connect('changed::key-limit', () => {
                if (this._destroyed || !this._settings)
                    return;
                const keyLimit = this._settings.get_string('key-limit');
                if (keyLimit === this._keyLimit)
                    return;
                this._keyLimit = keyLimit;
                this._rebuildKeyLimit();
            }),
            this._settings.connect('changed::poll-interval', () => this._restartPolling()),
            this._settings.connect('changed::panel-position', () => this._positionButton()),
        );
    }

    disable() {
        this._destroyed = true;
        this._busy = false;
        this._loadingLocations = false;
        const waiters = this._refreshWaiters ?? [];
        this._refreshWaiters = [];
        for (const resolve of waiters)
            resolve();
        this._refreshPromise = null;
        this._refreshPending = null;
        this._keyLimitApplied = null;
        this._pollFailures = 0;
        this._firewallSyncing = false;
        this._firewallPending = 0;
        this._errorUntil = 0;
        suppressActivationErrorsUntil = 0;
        connectionChangeInProgress = false;

        if (this._pollId) {
            GLib.Source.remove(this._pollId);
            this._pollId = 0;
        }

        if (this._settings) {
            for (const id of this._settingsIds)
                this._settings.disconnect(id);
        }
        this._settingsIds = [];

        this._unpatchActivationErrorNotification();

        this._cli?.cancel();
        this._button?.destroy();
        this._button = null;
        this._statusItem = null;
        this._toggleItem = null;
        this._locationsItem = null;
        this._favoritesItem = null;
        this._accountFavoritesItem = null;
        this._protocolItem = null;
        this._keyLimitItem = null;
        this._firewallItem = null;
        this._rotateItem = null;
        this._pinItem = null;
        this._unpinItem = null;
        this._loginItem = null;
        this._refreshItem = null;
        this._status = null;
        this._locations = [];
        this._favorites = [];
        this._favoriteLocations = new Set();
        this._best = null;
        this._cli = null;
        this._strings = null;
        this._settings = null;
    }

    _patchActivationErrorNotification() {
        const proto = NetworkStatus.Indicator.prototype;
        if (proto._windbarOnActivationFailed)
            return;
        if (typeof proto._onActivationFailed !== 'function')
            return;

        proto._windbarOnActivationFailed = proto._onActivationFailed;
        proto._onActivationFailed = function() {
            if (connectionChangeInProgress ||
                GLib.get_monotonic_time() / GLib.USEC_PER_SEC < suppressActivationErrorsUntil)
                return;
            proto._windbarOnActivationFailed.call(this);
        };
    }

    _unpatchActivationErrorNotification() {
        const proto = NetworkStatus.Indicator.prototype;
        if (!proto._windbarOnActivationFailed)
            return;
        proto._onActivationFailed = proto._windbarOnActivationFailed;
        delete proto._windbarOnActivationFailed;
    }

    _beginConnectionChange() {
        connectionChangeInProgress = true;
    }

    _endConnectionChange() {
        connectionChangeInProgress = false;
        suppressActivationErrorsUntil =
            GLib.get_monotonic_time() / GLib.USEC_PER_SEC +
            ACTIVATION_ERROR_GRACE_SECONDS;
    }

    _panelBoxName() {
        if (!this._settings)
            return 'right';
        const name = this._settings.get_string('panel-position');
        return isKnownPanelPosition(name) ? name : 'right';
    }

    _positionButton() {
        if (this._destroyed || !this._button)
            return;
        const boxes = {
            left: Main.panel._leftBox,
            center: Main.panel._centerBox,
            right: Main.panel._rightBox,
        };
        const box = boxes[this._panelBoxName()] || Main.panel._rightBox;
        const container = this._button.container;
        const parent = container.get_parent();
        if (parent === box)
            return;
        if (parent)
            parent.remove_child(container);
        box.insert_child_at_index(container, 0);
    }

    _restartPolling() {
        if (this._destroyed || !this._settings)
            return;
        if (this._pollId) {
            GLib.Source.remove(this._pollId);
            this._pollId = 0;
        }
        this._pollId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            clampPollInterval(this._settings.get_int('poll-interval')),
            () => {
                this._refresh(true);
                return GLib.SOURCE_CONTINUE;
            },
        );
    }

    _buildMenu() {
        const strings = this._strings;
        this._statusItem = new PopupMenu.PopupMenuItem(strings.statusChecking, {
            reactive: false,
        });
        this._button.menu.addMenuItem(this._statusItem);
        this._button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._toggleItem = new PopupMenu.PopupMenuItem(strings.connect);
        this._toggleItem.connect('activate', () => this._toggle());
        this._button.menu.addMenuItem(this._toggleItem);

        this._locationsItem = new PopupMenu.PopupSubMenuMenuItem(strings.locations, false);
        this._button.menu.addMenuItem(this._locationsItem);

        this._favoritesItem = new PopupMenu.PopupSubMenuMenuItem(strings.favorites, false);
        this._button.menu.addMenuItem(this._favoritesItem);

        this._accountFavoritesItem = new PopupMenu.PopupSubMenuMenuItem(strings.windscribeFavorites, false);
        this._accountFavoritesItem.visible = false;
        this._button.menu.addMenuItem(this._accountFavoritesItem);

        this._button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._protocolItem = new PopupMenu.PopupSubMenuMenuItem(strings.protocol, false);
        this._button.menu.addMenuItem(this._protocolItem);
        this._rebuildProtocols();

        this._keyLimitItem = new PopupMenu.PopupSubMenuMenuItem(strings.keyLimit, false);
        this._button.menu.addMenuItem(this._keyLimitItem);
        this._rebuildKeyLimit();

        this._firewallItem = new PopupMenu.PopupSwitchMenuItem(strings.firewall, false);
        this._firewallItem.connect('toggled', item => {
            if (this._firewallSyncing || this._destroyed)
                return;
            this._setFirewall(item.state);
        });
        this._button.menu.addMenuItem(this._firewallItem);

        this._rotateItem = new PopupMenu.PopupMenuItem(strings.rotateIp);
        this._rotateItem.visible = false;
        this._rotateItem.connect('activate', () => this._rotateIp());
        this._button.menu.addMenuItem(this._rotateItem);

        this._pinItem = new PopupMenu.PopupMenuItem(strings.pinIp);
        this._pinItem.visible = false;
        this._pinItem.connect('activate', () => this._pinIp());
        this._button.menu.addMenuItem(this._pinItem);

        this._unpinItem = new PopupMenu.PopupMenuItem(strings.unpinIp);
        this._unpinItem.visible = false;
        this._unpinItem.connect('activate', () => this._unpinIp());
        this._button.menu.addMenuItem(this._unpinItem);

        this._loginItem = new PopupMenu.PopupMenuItem(strings.copyLoginCommand);
        this._loginItem.visible = false;
        this._loginItem.connect('activate', () => this._copyLoginCommand());
        this._button.menu.addMenuItem(this._loginItem);

        this._button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._refreshItem = new PopupMenu.PopupMenuItem(strings.refresh);
        this._refreshItem.connect('activate', () => {
            this._locationsLoaded = false;
            this._refresh();
            this._loadLocations();
        });
        this._button.menu.addMenuItem(this._refreshItem);
    }

    _refresh(fromTimer = false) {
        if (this._destroyed || !this._statusItem)
            return Promise.resolve();

        if (this._refreshPromise) {
            this._refreshPending = this._refreshPending === null
                ? fromTimer
                : this._refreshPending && fromTimer;
            return new Promise(resolve => this._refreshWaiters.push(resolve));
        }

        this._refreshPromise = Promise.resolve().then(async () => {
            try {
                let next = fromTimer;
                while (next !== null) {
                    await this._refreshOnce(next);
                    next = this._refreshPending;
                    this._refreshPending = null;
                }
            } finally {
                this._refreshPromise = null;
                const waiters = this._refreshWaiters;
                this._refreshWaiters = [];
                for (const resolve of waiters)
                    resolve();
            }
        });
        return this._refreshPromise;
    }

    async _refreshOnce(fromTimer = false) {
        if (this._destroyed || !this._statusItem)
            return;

        if (!this._installed)
            this._installed = GLib.find_program_in_path('windscribe-cli') !== null;

        if (!this._installed) {
            this._resetToDisconnected(this._strings.cliMissing);
            return;
        }

        if (fromTimer && !await this._serviceActive()) {
            this._resetToDisconnected(this._strings.serviceNotRunning);
            return;
        }

        let status = null;
        try {
            const result = await this._cli.run(['status']);
            if (this._destroyed)
                return;
            status = parseStatus(result.stdout);
        } catch (error) {
            if (this._destroyed || !this._statusItem)
                return;
            this._pollFailures += 1;
            this._showError(`Windscribe: ${shortError(error, this._strings)}`);
            if (this._pollFailures >= MAX_CONSECUTIVE_POLL_FAILURES) {
                this._pollFailures = 0;
                this._resetToDisconnected(this._statusItem.label.text);
            }
            return;
        }

        this._pollFailures = 0;
        this._status = status;
        this._renderStatus();
    }

    _serviceActive() {
        return new Promise(resolve => {
            let process;
            try {
                process = Gio.Subprocess.new(
                    ['systemctl', '--user', 'is-active', '--quiet', 'windscribe'],
                    Gio.SubprocessFlags.NONE,
                );
            } catch (error) {
                resolve(true);
                return;
            }
            process.wait_check_async(null, (source, result) => {
                try {
                    resolve(source.wait_check_finish(result));
                } catch (error) {
                    resolve(false);
                }
            });
        });
    }

    _resetToDisconnected(message) {
        if (this._destroyed || !this._statusItem)
            return;
        this._status = null;
        this._errorUntil = 0;
        this._toggleItem.label.text = this._strings.connect;
        this._rotateItem.visible = false;
        this._pinItem.visible = false;
        this._unpinItem.visible = false;
        this._loginItem.visible = false;
        this._icon.gicon = this._disconnectedIcon;
        if (message)
            this._statusItem.label.text = message;
    }

    async _loadLocations() {
        if (this._destroyed || this._loadingLocations || !this._installed)
            return;

        this._loadingLocations = true;
        try {
            let locationsOk = false;
            let locationsError = null;
            try {
                const locations = await this._cli.run(['locations']);
                if (this._destroyed)
                    return;
                const parsed = parseLocations(locations.stdout);
                this._locations = parsed.locations;
                this._best = parsed.best;
                locationsOk = true;
            } catch (error) {
                if (this._destroyed)
                    return;
                locationsOk = false;
                locationsError = error;
            }

            if (locationsOk) {
                try {
                    const favorites = await this._cli.run(['locations', 'fav']);
                    if (this._destroyed)
                        return;
                    this._favorites = parseLocations(favorites.stdout).locations;
                } catch (error) {
                    if (this._destroyed)
                        return;
                    this._showError(`${this._strings.loadFavoritesFailed}: ${shortError(error, this._strings)}`);
                }
            }

            if (this._destroyed)
                return;
            this._locationsLoaded = locationsOk;
            if (locationsOk) {
                this._rebuildLocations();
                this._rebuildFavorites();
            } else {
                this._rebuildLocations();
                this._showError(`${this._strings.loadLocationsFailed}: ${shortError(locationsError, this._strings)}`);
            }
        } finally {
            this._loadingLocations = false;
        }
    }

    async _toggle() {
        if (this._destroyed || shouldBlockConnect(this._busy))
            return;

        this._busy = true;
        const wasConnected = this._status?.connected === true;
        let notify = false;
        this._toggleItem.reactive = false;
        this._toggleItem.label.text = toggleLabel(this._status, true, this._strings);
        this._beginConnectionChange();

        try {
            if (wasConnected) {
                await this._cli.run(['disconnect']);
            } else {
                await this._connectCommand('best');
                notify = true;
            }
        } catch (error) {
            if (!this._destroyed)
                this._showError(`${this._strings.error}: ${shortError(error, this._strings)}`);
        } finally {
            this._busy = false;
            this._endConnectionChange();
        }

        if (this._destroyed)
            return;
        this._toggleItem.reactive = true;
        await this._refresh();
        if (!this._destroyed && shouldNotifyConnected({busy: this._busy, succeeded: notify, status: this._status}))
            Main.notify('Windbar', this._strings.connectedNotification);
    }

    async _connect(target) {
        if (this._destroyed)
            return;

        if (shouldBlockConnect(this._busy)) {
            this._showNotice(this._strings.connectionInProgress);
            return;
        }

        this._busy = true;
        let succeeded = false;
        this._beginConnectionChange();
        try {
            await this._connectCommand(target);
            succeeded = true;
        } catch (error) {
            if (!this._destroyed)
                this._showError(`${this._strings.error}: ${shortError(error, this._strings)}`);
        } finally {
            this._busy = false;
            this._endConnectionChange();
        }

        if (this._destroyed)
            return;
        await this._refresh();
        if (!this._destroyed && shouldNotifyConnected({busy: false, succeeded, status: this._status}))
            Main.notify('Windbar', this._strings.connectedNotification);
    }

    async _connectCommand(target) {
        if (this._keyLimitApplied !== this._keyLimit) {
            try {
                await this._cli.run(['keylimit', this._keyLimit]);
                this._keyLimitApplied = this._keyLimit;
            } catch (ignored) {
            }
        }
        return this._cli.run(connectArgs(this._protocol, target), CONNECT_TIMEOUT_SECONDS);
    }

    async _setFirewall(on) {
        if (this._destroyed)
            return;

        this._firewallPending += 1;
        try {
            await this._cli.run(['firewall', on ? 'on' : 'off']);
        } catch (error) {
            if (!this._destroyed)
                this._showError(`${this._strings.error}: ${shortError(error, this._strings)}`);
        } finally {
            this._firewallPending = Math.max(0, this._firewallPending - 1);
        }

        if (this._destroyed)
            return;
        await this._refresh();
    }

    async _rotateIp() {
        await this._runAction(['ip', 'rotate'], this._strings.rotateIpBusy);
    }

    async _pinIp() {
        await this._runAction(['ip', 'fav'], this._strings.pinIpBusy);
    }

    async _unpinIp() {
        const ip = this._status?.ip;
        if (!ip) {
            this._showError(this._strings.noIpToUnpin);
            return;
        }
        await this._runAction(['ip', 'unfav', ip], this._strings.unpinIpBusy);
    }

    async _runAction(args, busyText) {
        if (this._destroyed || !this._statusItem)
            return;

        if (shouldBlockConnect(this._busy)) {
            this._showNotice(this._strings.operationInProgress);
            return;
        }

        this._busy = true;
        this._beginConnectionChange();
        this._setStatusText(busyText);
        try {
            await this._cli.run(args);
            if (args[0] === 'keylimit')
                this._keyLimitApplied = args[1];
        } catch (error) {
            if (!this._destroyed && this._statusItem)
                this._showError(`${this._strings.error}: ${shortError(error, this._strings)}`);
        } finally {
            this._busy = false;
            this._endConnectionChange();
        }

        if (this._destroyed)
            return;
        await this._refresh();
    }

    _copyLoginCommand() {
        if (this._destroyed || !this._statusItem)
            return;
        const clipboard = St.Clipboard.get_default();
        clipboard.set_text(St.ClipboardType.CLIPBOARD, 'windscribe-cli login');
        this._showNotice(this._strings.loginCopied);
    }

    _rebuildKeyLimit() {
        if (this._destroyed || !this._keyLimitItem)
            return;

        this._keyLimitItem.menu.removeAll();
        for (const key of KEY_LIMITS) {
            const item = new PopupMenu.PopupMenuItem(this._strings.keyLimits[key]);
            item.setOrnament(key === this._keyLimit
                ? PopupMenu.Ornament.DOT
                : PopupMenu.Ornament.NONE);
            item.connect('activate', () => {
                if (this._destroyed)
                    return;
                this._keyLimit = key;
                this._settings.set_string('key-limit', key);
                this._rebuildKeyLimit();
                if (this._installed)
                    this._runAction(['keylimit', key], this._strings.keyLimitBusy);
            });
            this._keyLimitItem.menu.addMenuItem(item);
        }
    }

    _rebuildProtocols() {
        if (this._destroyed || !this._protocolItem)
            return;

        this._protocolItem.menu.removeAll();
        for (const key of PROTOCOLS) {
            const item = new PopupMenu.PopupMenuItem(this._strings.protocols[key]);
            item.setOrnament(key === this._protocol
                ? PopupMenu.Ornament.DOT
                : PopupMenu.Ornament.NONE);
            item.connect('activate', () => {
                if (this._destroyed)
                    return;
                this._protocol = key;
                this._rebuildProtocols();
                this._settings.set_string('default-protocol', key);
            });
            this._protocolItem.menu.addMenuItem(item);
        }
    }

    _rebuildLocations() {
        if (this._destroyed || !this._locationsItem)
            return;

        this._locationsItem.menu.removeAll();

        if (this._best) {
            this._locationsItem.menu.addAction(this._strings.bestLocation, () => this._connect('best'));
            this._locationsItem.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        }

        if (this._locations.length === 0) {
            this._locationsItem.menu.addAction(
                this._locationsLoaded ? this._strings.noData : this._strings.loadFailed,
                () => {},
            );
            return;
        }

        for (const [region, regionLocations] of groupLocationsByRegion(this._locations, this._strings)) {
            const regionItem = new PopupMenu.PopupMenuItem(region, {reactive: false});
            this._locationsItem.menu.addMenuItem(regionItem);

            for (const location of regionLocations)
                this._locationsItem.menu.addMenuItem(this._createLocationItem(location));
        }
    }

    _createLocationItem(location) {
        const available = isLocationAvailable(location);
        const item = new PopupMenu.PopupBaseMenuItem({reactive: available});
        if (available)
            item.connect('activate', () => this._connect(location.target));

        const badge = locationBadge(location, this._strings);
        const label = new St.Label({
            text: badge
                ? `${formatLocationLabel(location)} (${badge})`
                : formatLocationLabel(location),
            x_expand: true,
        });
        item.add_child(label);

        const starIcon = new St.Icon({
            style_class: 'popup-menu-icon',
            reactive: true,
        });
        const updateStar = () => {
            const starred = this._favoriteLocations.has(location.full) ||
                this._favoriteLocations.has(favoriteKey(location));
            starIcon.icon_name = starred ? 'starred-symbolic' : 'non-starred-symbolic';
        };
        starIcon.connect('button-release-event', (actor, event) => {
            if (this._destroyed)
                return Clutter.EVENT_STOP;
            if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;
            this._toggleFavorite(location);
            updateStar();
            return Clutter.EVENT_STOP;
        });
        updateStar();
        item.add_child(starIcon);

        return item;
    }

    _rebuildFavorites() {
        if (this._destroyed || !this._favoritesItem)
            return;

        this._favoritesItem.menu.removeAll();

        const local = localFavoriteLocations(this._locations, this._favoriteLocations);

        if (local.length === 0) {
            this._favoritesItem.menu.addAction(this._strings.noFavorites, () => {});
        } else {
            for (const location of local) {
                this._favoritesItem.menu.addAction(
                    location.full || location.nickname,
                    () => this._connect(location.target),
                );
            }
        }

        if (!this._accountFavoritesItem)
            return;
        this._accountFavoritesItem.menu.removeAll();
        const account = accountOnlyFavorites(
            this._favorites,
            this._locations,
            this._favoriteLocations,
        );
        this._accountFavoritesItem.visible = account.length > 0;
        for (const location of account) {
            this._accountFavoritesItem.menu.addAction(
                location.full || location.nickname,
                () => this._connect(location.target),
            );
        }
    }

    _toggleFavorite(location) {
        if (this._destroyed || !this._settings)
            return;

        const keys = [location.full, favoriteKey(location)];
        const starred = keys.some(key => this._favoriteLocations.has(key));
        if (starred) {
            for (const key of keys)
                this._favoriteLocations.delete(key);
        } else {
            this._favoriteLocations.add(favoriteKey(location));
        }

        this._settings.set_strv('favorite-locations', [...this._favoriteLocations]);
        this._rebuildFavorites();
    }

    _renderStatus() {
        const status = this._status;
        if (!status || this._destroyed || !this._statusItem)
            return;

        if (!shouldShowError(this._errorUntil, GLib.get_monotonic_time())) {
            this._errorUntil = 0;
            this._statusItem.label.text = statusSummary(status, this._strings);
        }

        this._updateStatusWidgets(status);
    }

    _updateStatusWidgets(status) {
        if (!this._busy)
            this._toggleItem.label.text = toggleLabel(status, false, this._strings);
        if (shouldApplyFirewall(status, this._firewallItem.state, this._firewallPending)) {
            this._firewallSyncing = true;
            try {
                this._firewallItem.setToggleState(status.firewallOn);
            } finally {
                this._firewallSyncing = false;
            }
        }
        this._rotateItem.visible = shouldShowRotate(status);
        this._pinItem.visible = shouldShowRotate(status);
        this._unpinItem.visible = shouldShowRotate(status);
        this._loginItem.visible = shouldShowLogin(status);
        this._icon.gicon = iconKind(status) === 'connected'
            ? this._connectedIcon
            : this._disconnectedIcon;
    }

    _setStatusText(message) {
        if (this._destroyed || !this._statusItem)
            return;
        this._errorUntil = 0;
        this._statusItem.label.text = message;
    }

    _showNotice(message) {
        if (this._destroyed || !this._statusItem)
            return;
        this._errorUntil = 0;
        this._statusItem.label.text = message;
    }

    _showError(message) {
        if (this._destroyed || !this._statusItem)
            return;
        this._statusItem.label.text = message;
        this._errorUntil = GLib.get_monotonic_time() + ERROR_VISIBLE_MS * 1000;
    }
}
