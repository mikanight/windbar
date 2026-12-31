import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {createRunner} from './test-helpers.js';

const runner = createRunner();

function methodBody(text, name) {
    const match = text.match(new RegExp(`\\n    (?:async )?${name}\\(`));
    if (!match)
        return '';
    const start = match.index + 1;
    const next = text.slice(start + 4).search(/\n    (?:async )?[a-zA-Z_]+[\s(]/);
    return next === -1 ? text.slice(start) : text.slice(start, start + 4 + next);
}
const {test, check, equals} = runner;

const root = GLib.get_current_dir();
const sourceFiles = [
    'extension.js',
    'cli.js',
    'parser.js',
    'prefs.js',
    'constants.js',
    'ui-model.js',
    'i18n.js',
    'stylesheet.css',
    'metadata.json',
    'test.sh',
];
const packagedFiles = [
    'metadata.json',
    'extension.js',
    'prefs.js',
    'cli.js',
    'parser.js',
    'constants.js',
    'ui-model.js',
    'i18n.js',
    'windbar-connected.svg',
    'windbar-disconnected.svg',
    'stylesheet.css',
    'schemas/org.gnome.shell.extensions.windbar.gschema.xml',
];

const readText = path => {
    const [ok, data] = GLib.file_get_contents(`${root}/${path}`);
    check(ok, `cannot read ${path}`);
    return new TextDecoder().decode(data);
};

const md5 = path => {
    const [ok, data] = GLib.file_get_contents(`${root}/${path}`);
    check(ok, `cannot read ${path}`);
    return GLib.compute_checksum_for_data(GLib.ChecksumType.MD5, data);
};

test('sources: нет литеральных IPv4 в исходниках', () => {
    const pattern = new RegExp(`\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b`);
    for (const file of sourceFiles) {
        const text = readText(file);
        const match = text.match(pattern);
        check(match === null, `${file} contains ${match ? match[0] : ''}`);
    }
});

test('sources: нет литеральных IPv6 в исходниках', () => {
    const pattern = /(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}/i;
    for (const file of sourceFiles) {
        const text = readText(file)
            .replace(/gi:\/\//g, '')
            .replace(/resource:\/\//g, '')
            .replace(/https?:\/\//g, '');
        const match = text.match(pattern);
        check(match === null, `${file} contains ${match ? match[0] : ''}`);
    }
});

test('sources: нет учётных данных и токенов', () => {
    const pattern = /(password|passwd|api[_-]?key|auth[_-]?token|secret)\s*[:=]\s*['"][^'"]+['"]/i;
    for (const file of sourceFiles) {
        const match = readText(file).match(pattern);
        check(match === null, `${file} contains secrets`);
    }
});

test('sources: рабочие модули не логируют в системный журнал', () => {
    const pattern = /\b(?:log|logError)\s*\(|console\.(?:log|error|warn)\s*\(|\bprint(?:err)?\s*\(/;
    for (const file of ['extension.js', 'cli.js', 'parser.js', 'prefs.js',
        'ui-model.js', 'constants.js', 'i18n.js']) {
        let text = readText(file);
        text = text.replace(/'(?:\\.|[^'\\])*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""');
        text = text.replace(/^\s*\/\/.*$/gm, '');
        const match = text.match(pattern);
        check(match === null, `${file} logs: ${match ? match[0] : ''}`);
    }
});

test('sources: аудит логирования ловит print и printerr', () => {
    const audit = readText('sources-test.js');
    const line = (audit.match(/const pattern = (\/.*\/);/g) || [])
        .find(candidate => candidate.includes('logError'));
    check(line !== undefined, 'logging pattern not found in sources-test.js');
    const loggingPattern = new RegExp(
        line.replace(/^const pattern = \//, '').replace(/\/;$/, ''),
    );
    check(loggingPattern.test('print("x")'), 'audit catches print(');
    check(loggingPattern.test('printerr("x")'), 'audit catches printerr(');
    check(loggingPattern.test('console.log("x")'), 'audit catches console.log(');
    check(!loggingPattern.test('sprint("x")'), 'audit ignores sprint(');
});

test('sources: в настройки не пишутся IP-адреса', () => {
    const text = readText('extension.js') + readText('prefs.js');
    const writes = text.match(/set_(?:string|strv|int|boolean)\([^)]*\)/g) || [];
    check(writes.length >= 3, `settings writes found: ${writes.length}`);
    for (const key of [
        "set_int('poll-interval'",
        "set_string('panel-position'",
        "set_string('default-protocol'",
        "set_strv('favorite-locations'",
    ])
        check(text.includes(key), `settings key written: ${key}`);
    for (const write of writes) {
        check(!write.includes('ip'), `ip written to settings: ${write}`);
        check(!/192|10\.|172\./.test(write), `address written to settings: ${write}`);
    }
});

test('sources: буфер обмена получает только команду входа', () => {
    const text = readText('extension.js');
    const clipboardCalls = text.match(/set_text\([^)]*\)/g) || [];
    equals(clipboardCalls.length, 1, 'single clipboard write');
    check(clipboardCalls[0].includes('windscribe-cli login'), 'login command only');
});

test('sources: упакованные SVG различаются и содержат W', () => {
    check(md5('windbar-connected.svg') !== md5('windbar-disconnected.svg'), 'svg differ');
    for (const file of ['windbar-connected.svg', 'windbar-disconnected.svg']) {
        const text = readText(file);
        check(text.includes('<svg'), `${file} is svg`);
        check(text.includes('#fff'), `${file} is white`);
        check(/<path[^>]+d="/.test(text), `${file} has path geometry`);
    }
});

test('sources: metadata соответствует схеме и Shell 50/51', () => {
    const metadata = JSON.parse(readText('metadata.json'));
    equals(metadata.uuid, 'windbar@mikanight', 'uuid');
    equals(metadata['settings-schema'], 'org.gnome.shell.extensions.windbar', 'schema');
    equals(metadata['shell-version'], ['50', '51'], 'shell versions');
    check(/^https:\/\/github\.com\/[\w-]+\/[\w-]+$/.test(metadata.url), 'url');
    check(Number.isInteger(metadata.version) && metadata.version >= 2, 'version');
});

test('sources: схема содержит все используемые ключи', () => {
    const schema = readText('schemas/org.gnome.shell.extensions.windbar.gschema.xml');
    for (const key of ['poll-interval', 'default-protocol', 'key-limit', 'favorite-locations', 'panel-position']) {
        check(schema.includes(`name="${key}"`), `schema key ${key}`);
    }
    equals((schema.match(/<schema id=/g) || []).length, 1, 'single schema');
});

test('sources: каждый упакованный файл существует', () => {
    for (const file of packagedFiles)
        check(GLib.file_test(`${root}/${file}`, GLib.FileTest.EXISTS), `missing ${file}`);
});

test('sources: упаковка совпадает с CI и README', () => {
    const workflow = readText('.github/workflows/release.yml');
    const zipBlock = workflow.slice(workflow.indexOf('zip -r'), workflow.indexOf('LICENSE'));
    for (const file of packagedFiles.filter(name => name !== 'test.sh')) {
        if (file.startsWith('schemas/')) {
            check(zipBlock.includes('schemas/'), 'release workflow packs schemas directory');
            continue;
        }
        check(zipBlock.includes(file), `release workflow misses ${file}`);
    }
    for (const readmeFile of ['README.md', 'README.en.md']) {
        const text = readText(readmeFile);
        for (const file of ['cli.js', 'parser.js', 'constants.js', 'ui-model.js', 'i18n.js',
            'windbar-connected.svg', 'windbar-disconnected.svg', 'stylesheet.css'])
            check(text.includes(`--extra-source=${file}`), `${readmeFile} misses --extra-source=${file}`);
    }
});

test('sources: stylesheet загружается расширением', () => {
    const text = readText('stylesheet.css');
    check(text.includes('.windbar-panel-button'), 'panel button class');
    check(text.includes('.system-status-icon'), 'icon class');
    check(readText('extension.js').includes('windbar-panel-button'), 'class applied in code');
});

test('sources: extension.js не использует запрещённые API', () => {
    const text = readText('extension.js');
    for (const forbidden of ['GLib.spawn_command_line_sync', 'eval(', 'child_process'])
        check(!text.includes(forbidden), `forbidden: ${forbidden}`);
});

test('sources: расширение освобождает ресурсы при disable()', () => {
    const text = readText('extension.js');
    const start = text.search(/^    disable\(\) \{/m);
    const end = text.search(/^    _patchActivationErrorNotification\(\)/m);
    check(start !== -1 && end > start, 'disable() block found');
    const disable = text.slice(start, end);
    for (const cleanup of [
        'this._destroyed = true',
        'this._settingsIds',
        'this._unpatchActivationErrorNotification()',
        'this._button?.destroy()',
        'this._status = null',
        'this._locations = []',
        'this._favorites = []',
        'this._best = null',
        'this._favoriteLocations = new Set()',
        'this._cli = null',
        'this._settings = null',
    ]) {
        check(disable.includes(cleanup), `disable() misses ${cleanup}`);
    }
    check(/GLib\.Source\.remove\(this\._pollId\)/.test(disable), 'disable() removes the polling source');
    check(/this\._cli\?\.cancel\(\)/.test(disable), 'disable() cancels CLI commands');
    check(/this\._settings\.disconnect\(id\)/.test(disable), 'disable() disconnects settings handlers');
});

test('sources: глобальный патч Shell снимается внутри disable()', () => {
    const text = readText('extension.js');
    const disable = text.slice(text.indexOf('    disable()'), text.indexOf('    _patchActivationErrorNotification'));
    check(disable.includes('_unpatchActivationErrorNotification()'), 'unpatch called in disable()');
    check(text.includes("typeof proto._onActivationFailed !== 'function'"), 'patch guarded');
});

test('sources: ложное уведомление об ошибке подавлено на всё время операции', () => {
    const text = readText('extension.js');
    const patch = methodBody(text, '_patchActivationErrorNotification');
    check(patch.includes('connectionChangeInProgress'), 'in-progress flag checked in wrapper');
    check(patch.includes('suppressActivationErrorsUntil'), 'grace window checked in wrapper');

    const begin = methodBody(text, '_beginConnectionChange');
    const end = methodBody(text, '_endConnectionChange');
    check(begin.includes('connectionChangeInProgress = true'), 'begin sets flag');
    check(end.includes('connectionChangeInProgress = false'), 'end clears flag');
    check(end.includes('suppressActivationErrorsUntil'), 'end starts grace window');

    for (const method of ['_toggle', '_connect', '_runAction']) {
        const body = methodBody(text, method);
        check(body.includes('_beginConnectionChange()'), `${method} begins suppression`);
        check(/finally \{\s*this\._busy = false;\s*this\._endConnectionChange\(\);/m.test(body),
            `${method} ends suppression in finally`);
    }
});

test('sources: опрос статуса защищён от повторного входа и от залипания ошибки', () => {
    const text = readText('extension.js');
    const refresh = methodBody(text, '_refresh');
    check(refresh !== '', '_refresh found');
    check(refresh.includes('this._refreshPromise'), '_refresh tracks the in-flight promise');
    check(refresh.includes('this._refreshPending'), '_refresh queues a skipped refresh');
    check(refresh.includes('this._refreshWaiters'), '_refresh resolves queued callers');
    check(refresh.includes('Promise.resolve()'), 'early return resolves a promise');
    const once = methodBody(text, '_refreshOnce');
    check(once !== '', '_refreshOnce found');
    check(once.includes('_serviceActive()'), '_refresh checks the service');
    check(/this\._refresh\(true\)/.test(text), 'timer poll passes the timer flag');
    check(!methodBody(text, '_loadLocations').includes('_serviceActive'),
        'menu loads locations without the service guard');
    check(once.includes('this._pollFailures += 1'), '_refresh counts consecutive failures');
    check(once.includes('MAX_CONSECUTIVE_POLL_FAILURES'), '_refresh uses the failure threshold');
    check(once.includes('this._pollFailures = 0'), '_refresh resets the counter');
    check(once.includes('_resetToDisconnected('), '_refresh resets widgets on repeated failure');
    check(once.includes("GLib.find_program_in_path('windscribe-cli')"), '_refresh re-checks installation');
    check(once.indexOf('this._pollFailures += 1') < once.indexOf('MAX_CONSECUTIVE_POLL_FAILURES'),
        'counter grows before the threshold check');

    const reset = methodBody(text, '_resetToDisconnected');
    check(reset !== '', '_resetToDisconnected found');
    for (const part of ['this._status = null', 'label.text = this._strings.connect', 'this._rotateItem.visible = false',
        'this._pinItem.visible = false', 'this._icon.gicon = this._disconnectedIcon', 'this._errorUntil = 0']) {
        check(reset.includes(part), `_resetToDisconnected misses ${part}`);
    }

    const enable = text.slice(text.indexOf('    enable()'), text.indexOf('    disable()'));
    check(enable.includes('this._refreshPromise = null'), 'enable() initialises the refresh promise');
    check(enable.includes('this._refreshPending = null'), 'enable() initialises the pending flag');
    check(enable.includes('this._refreshWaiters = []'), 'enable() initialises the waiters');
    check(enable.includes('this._pollFailures = 0'), 'enable() initialises the failure counter');

    const service = methodBody(text, '_serviceActive');
    check(service !== '', '_serviceActive found');
    check(!service.includes('code !== 3'), 'missing unit is not treated as active');
    check(service.includes('resolve(false)'), 'systemctl failure resolves inactive');
});

test('sources: кнопка панели вставляется в начало области статуса', () => {
    const text = readText('extension.js');
    const position = methodBody(text, '_positionButton');
    check(position !== '', '_positionButton found');
    check(!position.includes('add_child('), '_positionButton does not append with add_child');
    check(position.includes('insert_child_at_index(container, 0)'), '_positionButton inserts at index 0');
    check(text.includes('addToStatusArea(this.uuid, this._button, 0, this._panelBoxName())'),
        'enable() adds the button at index 0');
});

test('sources: загрузка локаций не запускается без CLI и сообщает причину ошибки', () => {
    const text = readText('extension.js');
    const load = methodBody(text, '_loadLocations');
    check(load !== '', '_loadLocations found');
    check(load.includes('!this._installed'), '_loadLocations requires an installed CLI');
    check(load.includes('shortError(locationsError, this._strings)'),
        '_loadLocations reports shortError');
});

test('sources: команды ip проверяются полностью, включая второй аргумент', () => {
    const text = readText('extension.js');
    const allowedSub = {
        ip: new Set(['rotate', 'fav', 'unfav']),
        locations: new Set(['fav']),
    };
    const seen = new Set();
    for (const match of text.matchAll(/\['(ip|locations)', '([a-z]+)'/g)) {
        const [, command, sub] = match;
        check(allowedSub[command].has(sub), `unexpected subcommand: ${command} ${sub}`);
        seen.add(`${command} ${sub}`);
    }
    check(seen.has('ip rotate'), 'ip rotate present');
    check(seen.has('ip fav'), 'ip fav present');
    check(seen.has('ip unfav'), 'ip unfav present');
    check(methodBody(text, '_rotateIp').includes("['ip', 'rotate']"), '_rotateIp uses ip rotate');
    check(methodBody(text, '_pinIp').includes("['ip', 'fav']"), '_pinIp uses ip fav');
    check(methodBody(text, '_unpinIp').includes("['ip', 'unfav', ip]"), '_unpinIp uses ip unfav');
});

test('sources: все CLI-команды соответствуют документации windscribe-cli', () => {
    const text = readText('extension.js');
    check(!/\.run\(\s*\['connect'/.test(text), 'connect never passed as literal');
    const calls = [...text.matchAll(/\.run\(\s*\[([^\]]*)\]/g)].map(m => m[1]);
    const allowed = new Set(['status', 'locations', 'connect', 'disconnect', 'firewall', 'ip', 'keylimit']);
    let checked = 0;
    for (const args of calls) {
        const first = args.match(/'([a-z]+)'/);
        check(first !== null, `cannot parse call args: ${args}`);
        check(allowed.has(first[1]), `unknown command: ${first[1]} in [${args}]`);
        checked++;
    }
    check(checked >= 5, `CLI literal calls found: ${checked}`);

    const extensionText = readText('extension.js');
    check(extensionText.includes('connectArgs(this._protocol'), 'connect goes through connectArgs');
    check(methodBody(text, '_connectCommand').includes("['keylimit', this._keyLimit]"),
        'connect applies the key limit setting');
    check(methodBody(text, '_connectCommand').includes('this._keyLimitApplied !== this._keyLimit'),
        'connect applies key limit only once per session or change');
    check(methodBody(text, '_runAction').includes("args[0] === 'keylimit'"),
        'menu key limit action records the applied value');
    check(methodBody(text, '_rebuildKeyLimit').includes("['keylimit', key]"),
        'key limit menu applies the chosen value');
    check(/\.run\(\s*args\b/.test(extensionText), 'action commands go through _runAction');
    check(/\.run\(\s*connectArgs\(/.test(extensionText), 'connectArgs passed to run');
});

test('sources: избранное и окно ошибки используют общие функции', () => {
    const text = readText('extension.js');
    check(text.includes('favoriteKey(location)'), 'favourite key used');
    check(!/\.add\(location\.full\)/.test(text), 'raw full key not added');
    check(text.includes("set_strv('favorite-locations'"), 'favourites persisted');

    const render = methodBody(text, '_renderStatus');
    check(render !== '', '_renderStatus found');
    check(render.includes('shouldShowError(this._errorUntil'), 'error window honoured in _renderStatus');
    check(render.includes('_updateStatusWidgets(status)'), 'widgets updated in _renderStatus');

    const notice = methodBody(text, '_showNotice');
    check(notice !== '', '_showNotice found');
    check(notice.includes('this._errorUntil = 0'), 'notice clears a stale error window');

    const action = methodBody(text, '_runAction');
    check(action !== '', '_runAction found');
    check(action.includes('shouldBlockConnect(this._busy)'), '_runAction guarded by busy flag');
});

test('sources: избранное перестраивается и при успешной загрузке', () => {
    const text = readText('extension.js');
    const load = methodBody(text, '_loadLocations');
    check(load !== '', '_loadLocations found');
    const successBranch = load.slice(0, load.indexOf('} else {'));
    check(successBranch.includes('this._rebuildFavorites()'),
        'favourites rebuilt after a successful load');
    check(!/this\._locations = \[\]/.test(load),
        'failed load does not wipe cached locations');
});

test('sources: README описывает установку и privacy', () => {
    const text = readText('README.md');
    for (const section of ['## Установка', '## Конфиденциальность', 'gnome-extensions pack'])
        check(text.includes(section), `README misses ${section}`);
    check(text.includes('IP скрыт'), 'README mentions masking');
    check(text.includes('README.en.md'), 'README links the English version');
});

test('sources: обе версии README согласованы', () => {
    const ru = readText('README.md');
    const en = readText('README.en.md');
    check(en.includes('README.md'), 'English README links back to Russian');
    for (const snippet of ['windbar@mikanight.shell-extension.zip', 'gnome-extensions prefs windbar@mikanight'])
        check(ru.includes(snippet) && en.includes(snippet), `same command in both READMEs: ${snippet}`);
    check(ru.includes('2.25.8') && en.includes('2.25.8'), 'both mention tested CLI version');
});

test('sources: PROTOCOLS определён только в constants.js', () => {
    for (const file of ['extension.js', 'prefs.js'])
        check(!readText(file).includes('const PROTOCOLS'), `${file} duplicates PROTOCOLS`);
    check(readText('constants.js').includes('export const PROTOCOLS'), 'constants exports PROTOCOLS');
});

test('sources: constants.js, ui-model.js и i18n.js не зависят от Shell', () => {
    for (const file of ['constants.js', 'ui-model.js', 'i18n.js'])
        check(!readText(file).includes('gi://'), `${file} imports gi`);
});

test('sources: ui-model и i18n покрыты тестами и подключены в test.sh', () => {
    check(readText('test.sh').includes('ui-model-test.js'), 'test.sh runs ui-model-test');
    check(readText('.github/workflows/release.yml').includes('ui-model-test.js'), 'CI runs ui-model-test');
    check(readText('test.sh').includes('i18n-test.js'), 'test.sh runs i18n-test');
    check(readText('.github/workflows/release.yml').includes('i18n-test.js'), 'CI runs i18n-test');
});

test('sources: язык интерфейса определяется автоматически из локали', () => {
    for (const file of ['extension.js', 'prefs.js']) {
        const text = readText(file);
        check(text.includes('detectLanguage(GLib.get_language_names())'), `${file} detects locale language`);
        check(text.includes('stringsFor('), `${file} uses localized strings`);
    }
    check(readText('extension.js').includes('this._strings.ipHidden'), 'extension localizes the IP mask');
});

runner.finish('sources');
