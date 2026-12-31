import {
    PROTOCOLS,
    KEY_LIMITS,
    PANEL_POSITIONS,
    isKnownPanelPosition,
} from './constants.js';
import {stringsFor} from './i18n.js';
import {clampPollInterval} from './ui-model.js';
import {
    statusSummary,
    toggleLabel,
    shouldShowRotate,
    shouldShowLogin,
    iconKind,
    shouldApplyFirewall,
    shouldNotifyConnected,
    shortError,
    connectArgs,
    shouldBlockConnect,
    formatLocationLabel,
    groupLocationsByRegion,
    localFavoriteLocations,
    accountOnlyFavorites,
    favoriteKey,
    isLocationAvailable,
    locationBadge,
    shouldShowError,
    ERROR_VISIBLE_MS,
} from './ui-model.js';
import {parseLocations} from './parser.js';
import {createRunner} from './test-helpers.js';

const runner = createRunner();
const {test, check, equals} = runner;

const testIp = [203, 0, 113, 7].join('.');

const connected = {
    connected: true,
    location: 'Warsaw - Vistula',
    protocol: 'WireGuard:443',
    ip: testIp,
    loggedIn: true,
    firewallOn: true,
};
const disconnected = {
    connected: false,
    location: '',
    protocol: '',
    ip: '',
    loggedIn: true,
    firewallOn: false,
};

test('constants: протоколы уникальны и содержат auto', () => {
    const keys = PROTOCOLS;
    equals(new Set(keys).size, keys.length, 'unique protocol keys');
    equals(keys[0], 'auto', 'auto first');
    check(keys.includes('wireguard'), 'wireguard present');
    for (const language of ['ru', 'en']) {
        const labels = stringsFor(language).protocols;
        for (const key of PROTOCOLS)
            check(typeof labels[key] === 'string' && labels[key].length > 0,
                `${language} protocol label ${key}`);
    }
});

test('constants: лимит ключей содержит keep и delete', () => {
    const keys = KEY_LIMITS;
    equals(keys, ['keep', 'delete'], 'key limit values');
    for (const language of ['ru', 'en']) {
        const labels = stringsFor(language).keyLimits;
        for (const key of KEY_LIMITS)
            check(typeof labels[key] === 'string' && labels[key].length > 0,
                `${language} key limit label ${key}`);
    }
});

test('constants: позиции панели и валидация', () => {
    const keys = PANEL_POSITIONS;
    equals(keys, ['center', 'left', 'right'], 'positions');
    for (const language of ['ru', 'en']) {
        const labels = stringsFor(language).panelPositions;
        for (const key of PANEL_POSITIONS)
            check(typeof labels[key] === 'string' && labels[key].length > 0,
                `${language} panel position label ${key}`);
    }
    check(isKnownPanelPosition('left'), 'left known');
    check(!isKnownPanelPosition('top'), 'top unknown');
    check(!isKnownPanelPosition(''), 'empty unknown');
    check(!isKnownPanelPosition(undefined), 'undefined unknown');
});


test('ui: недоступные локации помечаются и не кликаются', () => {
    equals(isLocationAvailable({}), true, 'plain location available');
    equals(isLocationAvailable({pro: true}), false, 'pro unavailable');
    equals(isLocationAvailable({disabled: true}), false, 'disabled unavailable');
    equals(locationBadge({pro: true}), 'Pro', 'pro badge');
    equals(locationBadge({disabled: true}), 'Недоступно', 'disabled badge');
    equals(locationBadge({}), '', 'no badge');
});

test('ui: favoriteKey не зависит от языка вывода', () => {
    const ru = {full: 'Лучшая локация - Vistula', nickname: 'Vistula', city: ''};
    const en = {full: 'Best Location - Vistula', nickname: 'Vistula', city: ''};
    equals(favoriteKey(ru), favoriteKey(en), 'same server, different prefix');
    check(!favoriteKey(ru).includes(String.fromCharCode(0)), 'no NUL in key');
    equals(favoriteKey({region: 'R', city: 'C', nickname: 'N'}),
        JSON.stringify(['R', 'C', 'N']), 'key format is stable');
    check(favoriteKey({nickname: 'Magic City', city: 'US Central'}) !==
        favoriteKey({nickname: 'Magic City', city: 'US West'}), 'city disambiguates');
    check(favoriteKey({region: 'Asia', city: '', nickname: 'Tokyo'}) !==
        favoriteKey({region: 'Japan', city: '', nickname: 'Tokyo'}), 'region disambiguates');
    check(favoriteKey({}) !== favoriteKey({nickname: 'X'}), 'empty key differs');
    check(favoriteKey({nickname: 'A'}) !== favoriteKey({nickname: 'B'}), 'different servers differ');
    check(favoriteKey({nickname: 'A', city: 'X'}) !== favoriteKey({nickname: 'A'}), 'city matters');
});

test('ui: избранное находится при смене языка', () => {
    const ru = {full: 'Лучшая локация - Vistula', nickname: 'Vistula', city: '', target: 'Vistula'};
    const en = {full: 'Best Location - Vistula', nickname: 'Vistula', city: '', target: 'Vistula'};
    const keys = new Set([favoriteKey(ru)]);
    equals(localFavoriteLocations([en], keys).length, 1, 'local favourite survives language change');
    equals(accountOnlyFavorites([en], [], keys).length, 0, 'no duplicate in account favourites');
    const legacy = new Set([ru.full]);
    equals(localFavoriteLocations([ru], legacy).length, 1, 'legacy full key still works');
    equals(accountOnlyFavorites([ru], [], legacy).length, 0, 'legacy key suppresses duplicate');
});

test('ui: подменю Windscribe не дублирует локации из списка', () => {
    const local = [
        {full: 'Poland - Warsaw - Vistula', region: 'Poland', city: 'Warsaw', nickname: 'Vistula'},
        {full: 'Mars - Base - Alpha', region: 'Mars', city: 'Base', nickname: 'Alpha'},
    ];
    const favorites = local.slice();
    equals(accountOnlyFavorites(favorites, local, new Set()).length, 0, 'no duplicates');
    equals(accountOnlyFavorites(favorites, [local[0]], new Set()).length, 1, 'missing one shown');
    equals(accountOnlyFavorites(favorites, [], new Set()).length, 2, 'all shown without list');

    const parsedLocal = parseLocations([
        'Poland - Warsaw - Vistula',
        'US Central - Atlanta - Magic City',
    ].join('\n')).locations;
    const parsedFav = parseLocations(['Warsaw - Vistula', 'Atlanta - Magic City'].join('\n')).locations;
    equals(accountOnlyFavorites(parsedFav, parsedLocal, new Set()).length, 0,
        'favourites list format is deduped');

    const otherRegion = parseLocations('Europe - X - Tokyo').locations;
    const accountTokyo = parseLocations('Tokyo').locations;
    equals(accountOnlyFavorites(accountTokyo, otherRegion, new Set()).length, 1,
        'one-part favourite is not hidden by nickname');
});

test('ui: shouldShowError удерживает сообщение только в окне', () => {
    const now = 1000000;
    equals(shouldShowError(now + ERROR_VISIBLE_MS * 1000, now), true, 'inside window');
    equals(shouldShowError(now - 1, now), false, 'expired');
    equals(shouldShowError(0, now), false, 'no error');
    equals(shouldShowError(NaN, now), false, 'invalid');
});

test('ui: clampPollInterval держит диапазон 5–3600', () => {
    equals(clampPollInterval(30), 30, 'normal');
    equals(clampPollInterval(5), 5, 'min');
    equals(clampPollInterval(3600), 3600, 'max');
    equals(clampPollInterval(1), 5, 'below min');
    equals(clampPollInterval(99999), 3600, 'above max');
    equals(clampPollInterval(0), 5, 'zero');
    equals(clampPollInterval(-10), 5, 'negative');
    equals(clampPollInterval('30'), 30, 'numeric string');
    equals(clampPollInterval('abc'), 5, 'invalid');
    equals(clampPollInterval(NaN), 5, 'NaN');
    equals(clampPollInterval(undefined), 5, 'undefined');
    equals(clampPollInterval(30.9), 30, 'truncates');
});

test('ui: сводка статуса подключён', () => {
    const text = statusSummary(connected);
    check(text.includes('Подключено: Warsaw - Vistula'), 'location');
    check(text.includes('WireGuard:443'), 'protocol');
    check(text.includes(`IP ${testIp}`), 'ip');
    check(!text.includes('не выполнен вход'), 'logged in');
});

test('ui: сводка статуса отключён без протокола и IP', () => {
    equals(statusSummary(disconnected), 'Отключено', 'disconnected summary');
});

test('ui: сводка статуса не выводит IP у отключённого', () => {
    const text = statusSummary({...disconnected, ip: testIp});
    check(!text.includes(testIp), 'ip hidden when disconnected');
});

test('ui: сводка статуса без входа', () => {
    const text = statusSummary({...disconnected, loggedIn: false});
    check(text.includes('не выполнен вход'), 'logged out marker');
});

test('ui: сводка устойчива к null/undefined', () => {
    equals(statusSummary(null), 'Отключено', 'null');
    equals(statusSummary(undefined), 'Отключено', 'undefined');
    equals(statusSummary({}), 'Отключено', 'empty object');
});

test('ui: подключено без локации показывает многоточие', () => {
    equals(statusSummary({connected: true, location: '', loggedIn: true}),
        'Подключено: …', 'ellipsis');
});

test('ui: подпись переключателя', () => {
    equals(toggleLabel(connected), 'Отключить', 'connected');
    equals(toggleLabel(disconnected), 'Подключить', 'disconnected');
    equals(toggleLabel(null), 'Подключить', 'null');
    equals(toggleLabel(connected, true), 'Выполняется…', 'busy wins');
    equals(toggleLabel(disconnected, true), 'Выполняется…', 'busy disconnected');
});

test('ui: видимость rotate/pin/logout', () => {
    check(shouldShowRotate(connected), 'rotate when connected');
    check(!shouldShowRotate(disconnected), 'no rotate when disconnected');
    check(!shouldShowRotate(null), 'no rotate null');
    check(shouldShowLogin({loggedIn: false}), 'login shown');
    check(!shouldShowLogin({loggedIn: true}), 'login hidden');
    check(!shouldShowLogin(null), 'login hidden null');
});

test('ui: иконка по статусу', () => {
    equals(iconKind(connected), 'connected', 'connected icon');
    equals(iconKind(disconnected), 'disconnected', 'disconnected icon');
    equals(iconKind(null), 'disconnected', 'null icon');
});

test('ui: брандмауэр синхронизируется только при расхождении', () => {
    check(shouldApplyFirewall(connected, false, 0), 'differs');
    check(!shouldApplyFirewall(connected, true, 0), 'same');
    check(!shouldApplyFirewall(connected, false, 1), 'pending operation');
    check(!shouldApplyFirewall(null, false, 0), 'no status');
    check(!shouldApplyFirewall({firewallOn: false}, false, 0), 'same off');
});

test('ui: уведомление только при успешном подключении', () => {
    check(shouldNotifyConnected({busy: false, succeeded: true, status: connected}), 'notify');
    check(!shouldNotifyConnected({busy: true, succeeded: true, status: connected}), 'busy');
    check(!shouldNotifyConnected({busy: false, succeeded: false, status: connected}), 'failed');
    check(!shouldNotifyConnected({busy: false, succeeded: true, status: disconnected}), 'not connected');
    check(!shouldNotifyConnected({busy: false, succeeded: true, status: null}), 'no status');
    check(!shouldNotifyConnected(), 'no arguments');
});

test('ui: shortError берёт последнюю содержательную строку', () => {
    equals(shortError(new Error('line one\nline two')), 'line two', 'multiline');
    equals(shortError(new Error('')), 'неизвестная ошибка', 'empty message');
    equals(shortError(null), 'неизвестная ошибка', 'null');
    equals(shortError('plain'), 'plain', 'string');
    equals(shortError({message: 'obj'}), 'obj', 'object message');
});

test('ui: аргументы connect', () => {
    equals(connectArgs('auto', 'best'), ['connect', 'best'], 'auto omits protocol');
    equals(connectArgs('wireguard', 'Magic City'), ['connect', 'Magic City', 'wireguard'], 'protocol');
    equals(connectArgs('', 'Tokyo'), ['connect', 'Tokyo'], 'empty protocol');
    equals(connectArgs(undefined, 'Tokyo'), ['connect', 'Tokyo'], 'undefined protocol');
});

test('ui: блокировка подключения только при busy', () => {
    check(shouldBlockConnect(true), 'busy blocks');
    check(!shouldBlockConnect(false), 'idle allows');
    check(!shouldBlockConnect(undefined), 'undefined allows');
});

test('ui: подпись локации', () => {
    equals(formatLocationLabel({city: 'Atlanta', nickname: 'Magic City'}), 'Atlanta — Magic City', 'city');
    equals(formatLocationLabel({city: '', nickname: 'Tokyo'}), 'Tokyo', 'no city');
    equals(formatLocationLabel({city: 'Poland', nickname: ''}), 'Poland — ', 'empty nickname keeps city');
});

test('ui: группировка локаций по регионам', () => {
    const groups = groupLocationsByRegion([
        {region: 'US East', target: 'A'},
        {region: 'Asia', target: 'B'},
        {region: 'US East', target: 'C'},
        {region: '', target: 'D'},
    ]);
    equals(groups.map(([region]) => region), ['Asia', 'US East', 'Другое'], 'sorted regions');
    const east = groups.find(([region]) => region === 'US East')[1];
    equals(east.map(item => item.target), ['A', 'C'], 'group entries');
    equals(groupLocationsByRegion([]).length, 0, 'empty');
    equals(groupLocationsByRegion(null).length, 0, 'null');
});

test('ui: английская локализация сводки, кнопки и подписей', () => {
    const en = stringsFor('en');
    const text = statusSummary({...connected, loggedIn: false}, en);
    check(text.includes('Connected: Warsaw - Vistula'), 'connected prefix');
    check(text.includes('not logged in'), 'not logged in marker');
    equals(statusSummary(disconnected, en), 'Disconnected', 'disconnected summary');
    equals(toggleLabel(connected, false, en), 'Disconnect', 'disconnect label');
    equals(toggleLabel(disconnected, false, en), 'Connect', 'connect label');
    equals(toggleLabel(connected, true, en), 'In progress…', 'busy label');
    equals(shortError(new Error(''), en), 'unknown error', 'unknown error');
    equals(locationBadge({disabled: true}, en), 'Unavailable', 'disabled badge');
    const groups = groupLocationsByRegion([
        {region: 'US East', target: 'A'},
        {region: 'Asia', target: 'B'},
        {region: '', target: 'C'},
    ], en);
    equals(groups.map(([region]) => region), ['Asia', 'US East', 'Other'], 'English fallback group last');
});

test('ui: локальное избранное фильтрует по набору', () => {
    const locations = [
        {full: 'Europe - Poland - Warsaw - Vistula', nickname: 'Warsaw - Vistula'},
        {full: 'Asia - Japan - Tokyo', nickname: 'Tokyo'},
    ];
    const keys = new Set(['Asia - Japan - Tokyo']);
    const local = localFavoriteLocations(locations, keys);
    equals(local.map(item => item.full), ['Asia - Japan - Tokyo'], 'only favourites');
    equals(localFavoriteLocations(null, keys).length, 0, 'null locations');
});

runner.finish('ui');
