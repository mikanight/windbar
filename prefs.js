import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {PROTOCOLS, KEY_LIMITS, PANEL_POSITIONS} from './constants.js';
import {detectLanguage, stringsFor} from './i18n.js';
import {MIN_POLL_INTERVAL, MAX_POLL_INTERVAL} from './ui-model.js';

export default class WindbarPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const strings = stringsFor(detectLanguage(GLib.get_language_names()));

        const page = new Adw.PreferencesPage();
        window.add(page);

        const group = new Adw.PreferencesGroup({
            title: strings.prefsConnection,
        });
        page.add(group);

        const protocolRow = new Adw.ComboRow({
            title: strings.prefsDefaultProtocol,
            subtitle: strings.prefsDefaultProtocolSubtitle,
        });
        const model = new Gtk.StringList();
        for (const key of PROTOCOLS)
            model.append(strings.protocols[key]);
        protocolRow.set_model(model);
        protocolRow.set_selected(Math.max(
            0,
            PROTOCOLS.indexOf(settings.get_string('default-protocol')),
        ));
        protocolRow.connect('notify::selected', () => {
            const index = protocolRow.get_selected();
            if (index >= 0 && index < PROTOCOLS.length)
                settings.set_string('default-protocol', PROTOCOLS[index]);
        });
        group.add(protocolRow);

        const keyLimitRow = new Adw.ComboRow({
            title: strings.prefsKeyLimit,
            subtitle: strings.prefsKeyLimitSubtitle,
        });
        const keyLimitModel = new Gtk.StringList();
        for (const key of KEY_LIMITS)
            keyLimitModel.append(strings.keyLimits[key]);
        keyLimitRow.set_model(keyLimitModel);
        keyLimitRow.set_selected(Math.max(
            0,
            KEY_LIMITS.indexOf(settings.get_string('key-limit')),
        ));
        keyLimitRow.connect('notify::selected', () => {
            const index = keyLimitRow.get_selected();
            if (index >= 0 && index < KEY_LIMITS.length)
                settings.set_string('key-limit', KEY_LIMITS[index]);
        });
        group.add(keyLimitRow);

        const intervalRow = Adw.SpinRow.new_with_range(
            MIN_POLL_INTERVAL,
            MAX_POLL_INTERVAL,
            1,
        );
        intervalRow.set_title(strings.prefsPollInterval);
        intervalRow.set_subtitle(strings.prefsPollIntervalSubtitle);
        intervalRow.set_value(settings.get_int('poll-interval'));
        intervalRow.connect('notify::value', () => {
            settings.set_int('poll-interval', intervalRow.get_value());
        });
        group.add(intervalRow);

        const positionRow = new Adw.ComboRow({
            title: strings.prefsPanelPosition,
            subtitle: strings.prefsPanelPositionSubtitle,
        });
        const positionModel = new Gtk.StringList();
        for (const key of PANEL_POSITIONS)
            positionModel.append(strings.panelPositions[key]);
        positionRow.set_model(positionModel);
        positionRow.set_selected(Math.max(
            0,
            PANEL_POSITIONS.indexOf(settings.get_string('panel-position')),
        ));
        positionRow.connect('notify::selected', () => {
            const index = positionRow.get_selected();
            if (index >= 0 && index < PANEL_POSITIONS.length)
                settings.set_string('panel-position', PANEL_POSITIONS[index]);
        });
        group.add(positionRow);
    }
}
