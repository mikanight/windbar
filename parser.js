function cleanLines(output) {
    return String(output ?? '')
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line.length > 0 && !line.startsWith('{'));
}

function valueAfterColon(line) {
    const separator = line.indexOf(':');
    return separator === -1 ? '' : line.slice(separator + 1).trim();
}

function findValue(lines, labels) {
    const lower = labels.map(label => label.toLowerCase());
    const line = lines.find(candidate => {
        const text = candidate.replace(/^[\s*•·]+/, '').toLowerCase();
        return lower.some(label => text.startsWith(label));
    });
    return line ? valueAfterColon(line) : '';
}

function isOn(value) {
    const text = String(value ?? '').trim();
    return /^(?:вкл\.?|включ[её]н[аоы]?|on|enabled)(?![\p{L}\p{N}_])/iu.test(text);
}

export function parseStatus(output) {
    const lines = cleanLines(output);
    const connection = findValue(lines, [
        'Состояние подключения:',
        'Connection state:',
        'Connection status:',
        'Connect state:',
        'Connection:',
    ]);
    const connected = CONNECTED_VALUE.test(connection);
    const loggedIn = findValue(lines, [
        'Состояние входа:',
        'Login state:',
        'Login status:',
        'Login:',
    ]);
    const firewall = findValue(lines, [
        'Состояние брандмауэра:',
        'Firewall state:',
        'Firewall status:',
        'Брандмауэр:',
        'Firewall:',
    ]);

    const ip = findValue(lines, [
        'IP-адрес VPN:',
        'VPN IP address:',
        'VPN IP:',
        'Публичный IP:',
        'Public IP:',
        'IP:',
    ]).replace(/\s*\((?:VPN|public|публичный)\)\s*$/i, '').trim();

    return {
        connected,
        connection,
        loggedIn: /выполнен вход|logged in|logged in:/i.test(loggedIn) &&
            !/не\s+выполнен\s+вход|not\s+logged\s+in/i.test(loggedIn),
        location: connected ? cleanLocation(connection.replace(LOCATION_PREFIX, '')) : '',
        firewallOn: isOn(firewall),
        firewall,
        protocol: findValue(lines, ['Протокол:', 'Protocol:']),
        ip: connected ? ip : '',
    };
}

const CONNECTED_VALUE = /^(?:\*?\s*)?(?:подключено|connected)(?:\s+to\s+.+|(?:\s+(?:near|to)\s+.+)|\s*:.*|\s*[,\u2013\u2014-].*|\s*\(.*|\s*)$/i;
const LOCATION_PREFIX = /^(?:\*?\s*)?(?:подключено|connected)(?:\s+to|\s+near)?\s*[:,\u2013\u2014-]*\s*(?:near\s+)?/i;
function cleanLocation(value) {
    return String(value ?? '')
        .trim()
        .replace(/\s*\([^)]*\)\s*$/, '')
        .trim();
}

const FLAG_VALUE = /^(?:pro|disabled|отключено|отключена|недоступно|недоступна)$/i;

const BEST_LOCATION = /^(?:best location|лучшая локация)(?:\s*[-–:]\s*.*)?$/i;
const EMPTY_LIST = /^(?:нет\s+(?:[а-яё]+\s+){0,2}локац[а-яё]*|нет\s+избранн[а-яё]*|no\s+(?:[a-z]+\s+){0,2}locations?\b|no\s+(?:favorites?|favourites?)\b)/i;
const SPEED_VALUE = /^(?:\d+(?:[.,]\d+)?\s*(?:ms|мс|Mbps|Gbps|Kbps|KB\/s|MB\/s|Гбит\/с|Гбит\/c|Мбит\/с|Мбит\/c|Кбит\/с))$/i;

function isBestLine(line) {
    return BEST_LOCATION.test(line);
}

function bestLocationEntry(line) {
    const entry = {target: 'best', label: 'Best location'};
    const speedMatch = String(line).match(/\(([^)]+)\)\s*$/);
    if (speedMatch && SPEED_VALUE.test(speedMatch[1].trim()))
        entry.speed = speedMatch[1].trim();
    return entry;
}

function isEmptyListLine(line) {
    return EMPTY_LIST.test(line);
}

function isPinnedAddress(value) {
    return /^[0-9A-Za-z:._%\-]+$/.test(value) && /[.:]/.test(value);
}

function stripLocationSuffixes(raw) {
    let label = String(raw ?? '').trim().replace(/^[*\s]+/, '');
    let speed = '';
    let pinnedIp = '';
    let pro = false;
    let disabled = false;

    for (;;) {
        const paren = label.match(/\(([^)]*)\)\s*$/);
        if (paren) {
            const value = paren[1].trim();
            if (SPEED_VALUE.test(value)) {
                speed = value;
                label = label.slice(0, paren.index).trim();
                continue;
            }
            if (FLAG_VALUE.test(value)) {
                if (/^pro$/i.test(value))
                    pro = true;
                else
                    disabled = true;
                label = label.slice(0, paren.index).trim();
                continue;
            }
        }

        const bracket = label.match(/\s*\[([^\]]*)\]\s*$/);
        if (bracket && isPinnedAddress(bracket[1].trim())) {
            pinnedIp = bracket[1].trim();
            label = label.slice(0, bracket.index).trim();
            continue;
        }

        break;
    }

    return {label, speed, pinnedIp, pro, disabled};
}

function parseLocationLine(line) {
    const raw = String(line ?? '').trim();
    if (raw === '' || isEmptyListLine(raw))
        return null;

    const {label, speed, pinnedIp, pro, disabled} = stripLocationSuffixes(raw);

    if (label === '' || /^[\s-]+$/.test(label))
        return null;

    const parts = label.split(' - ').map(part => part.trim()).filter(part => part !== '');
    if (parts.length === 0)
        return null;

    let region = '';
    let city = '';
    let nickname = '';

    if (parts.length === 2 && isPinnedAddress(parts[1])) {
        return {
            full: parts[0],
            region: '',
            city: '',
            nickname: parts[0],
            speed,
            pinnedIp: parts[1],
            pro,
            disabled,
            target: parts[0],
        };
    }

    if (parts.length >= 3) {
        region = parts[0];
        city = parts[1];
        nickname = parts.slice(2).join(' - ');
    } else if (parts.length === 2) {
        region = parts[0];
        nickname = parts[1];
    } else {
        nickname = parts[0];
    }

    if (!nickname)
        return null;

    return {
        full: label,
        region,
        city,
        nickname,
        speed,
        pinnedIp,
        pro,
        disabled,
        target: nickname,
    };
}

export function parseLocations(output) {
    const lines = cleanLines(output);
    const locations = [];
    let best = null;

    for (const line of lines) {
        if (isBestLine(line)) {
            const entry = bestLocationEntry(line);
            if (!best)
                best = entry;
            else if (!best.speed && entry.speed)
                best = {...best, speed: entry.speed};
            continue;
        }

        const location = parseLocationLine(line);
        if (location)
            locations.push(location);
    }

    return {best, locations};
}

export function readMode(output) {
    if (/usage:.*--cover/i.test(output))
        return 'cover';
    if (/usage:.*--self-test/i.test(output))
        return 'embedded';
    return 'none';
}

if (readMode(import.meta.url)) {
    const failures = [];
    const check = (condition, message) => {
        if (!condition)
            failures.push(message);
    };

    const status = parseStatus([
        '{"tm": "x", "lvl": "info", "mod": "cli", "msg": "=== Started ==="}',
        'Состояние подключения: Подключено: Warsaw - Vistula',
        'Состояние входа: Выполнен вход',
        'Состояние брандмауэра: Вкл.',
        'Протокол: WireGuard:443',
        'IP-адрес VPN: [скрыто]',
    ].join('\n'));

    check(status.connected, 'status: connected');
    check(status.loggedIn, 'status: logged in');
    check(status.firewallOn, 'status: firewall on');
    check(status.location === 'Warsaw - Vistula', 'status: location');
    check(status.protocol === 'WireGuard:443', 'status: protocol');
    check(status.ip === '[скрыто]', 'status: ip');

    const disconnected = parseStatus([
        'Состояние подключения: Отключено',
        'Состояние брандмауэра: Выкл.',
        'Публичный IP: [скрыто]',
    ].join('\n'));
    check(!disconnected.connected, 'status: disconnected');
    check(!disconnected.firewallOn, 'status: firewall off');
    check(disconnected.ip === '', 'status: public ip is not exposed while disconnected');

    check(!parseStatus('Connection state: Not connected').connected, 'status: en disconnected');
    check(!parseStatus('Login state: Not logged in').loggedIn, 'status: en logged out');
    check(!parseStatus('Состояние входа: Не выполнен вход').loggedIn, 'status: ru logged out');

    const list = parseLocations([
        'Best Location - Vistula (10 Гбит/с)',
        'US Central - Atlanta - Magic City (10 Гбит/с)',
        'Best Location',
        'Europe - Poland - Warsaw - Vistula (12 ms)',
        'North America - USA - New York - Manhattan (90 ms)',
        'Asia - Japan - Tokyo (150 ms)',
    ].join('\n'));

    check(list.best !== null, 'locations: best found after header');
    check(list.locations.length === 4, 'locations: count excludes best');
    check(list.locations[0].region === 'US Central', 'locations: region');
    check(list.locations[0].city === 'Atlanta', 'locations: city');
    check(list.locations[0].target === 'Magic City', 'locations: nickname target');
    check(list.locations[0].speed === '10 Гбит/с', 'locations: speed');
    check(list.locations[1].region === 'Europe', 'locations: three-part region');
    check(list.locations[1].city === 'Poland', 'locations: three-part city');
    check(list.locations[1].target === 'Warsaw - Vistula', 'locations: three-part target');
    check(list.locations[3].target === 'Tokyo', 'locations: two-part target');

    check(parseLocations('Нет локаций.').locations.length === 0, 'locations: ru empty list');
    check(parseLocations('No locations').locations.length === 0, 'locations: en empty list');
    check(parseLocations('Нет избранного.').locations.length === 0, 'locations: ru empty favorites');
    check(parseLocations('No favorites').locations.length === 0, 'locations: en empty favorites');

    if (failures.length > 0) {
        for (const failure of failures)
            printerr(`FAIL ${failure}`);
        throw new Error(`parser self-test failed: ${failures.length} check(s)`);
    }

    print('parser self-test OK');
}
