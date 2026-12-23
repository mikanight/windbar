import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {PROTOCOLS, KEY_LIMITS, PANEL_POSITIONS} from './constants.js';
import {MIN_POLL_INTERVAL, MAX_POLL_INTERVAL} from './ui-model.js';

export default class WindbarPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage();
        window.add(page);

        const group = new Adw.PreferencesGroup({
            title: 'Подключение',
        });
        page.add(group);

        const protocolRow = new Adw.ComboRow({
            title: 'Протокол по умолчанию',
            subtitle: 'Используется при подключении к локации',
        });
        const model = new Gtk.StringList();
        for (const [, label] of PROTOCOLS)
            model.append(label);
        protocolRow.set_model(model);
        protocolRow.set_selected(Math.max(
            0,
            PROTOCOLS.findIndex(([key]) => key === settings.get_string('default-protocol')),
        ));
        protocolRow.connect('notify::selected', () => {
            const index = protocolRow.get_selected();
            if (index >= 0 && index < PROTOCOLS.length)
                settings.set_string('default-protocol', PROTOCOLS[index][0]);
        });
        group.add(protocolRow);

        const keyLimitRow = new Adw.ComboRow({
            title: 'Лимит ключей WireGuard',
            subtitle: 'Что делать при достижении лимита ключей',
        });
        const keyLimitModel = new Gtk.StringList();
        for (const [, label] of KEY_LIMITS)
            keyLimitModel.append(label);
        keyLimitRow.set_model(keyLimitModel);
        keyLimitRow.set_selected(Math.max(
            0,
            KEY_LIMITS.findIndex(([key]) => key === settings.get_string('key-limit')),
        ));
        keyLimitRow.connect('notify::selected', () => {
            const index = keyLimitRow.get_selected();
            if (index >= 0 && index < KEY_LIMITS.length)
                settings.set_string('key-limit', KEY_LIMITS[index][0]);
        });
        group.add(keyLimitRow);

        const intervalRow = Adw.SpinRow.new_with_range(
            MIN_POLL_INTERVAL,
            MAX_POLL_INTERVAL,
            1,
        );
        intervalRow.set_title('Интервал обновления');
        intervalRow.set_subtitle('Как часто обновлять статус (в секундах)');
        intervalRow.set_value(settings.get_int('poll-interval'));
        intervalRow.connect('notify::value', () => {
            settings.set_int('poll-interval', intervalRow.get_value());
        });
        group.add(intervalRow);

        const positionRow = new Adw.ComboRow({
            title: 'Позиция на панели',
            subtitle: 'Где отображать индикатор в верхней панели',
        });
        const positionModel = new Gtk.StringList();
        for (const [, label] of PANEL_POSITIONS)
            positionModel.append(label);
        positionRow.set_model(positionModel);
        positionRow.set_selected(Math.max(
            0,
            PANEL_POSITIONS.findIndex(([key]) => key === settings.get_string('panel-position')),
        ));
        positionRow.connect('notify::selected', () => {
            const index = positionRow.get_selected();
            if (index >= 0 && index < PANEL_POSITIONS.length)
                settings.set_string('panel-position', PANEL_POSITIONS[index][0]);
        });
        group.add(positionRow);
    }
}
