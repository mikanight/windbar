import {parseStatus, parseLocations} from './parser.js';
import {createRunner} from './test-helpers.js';

const runner = createRunner();
const {test, check, equals} = runner;

test('ru: «Лучшая локация — Warszawa» не считается best', () => {
    const parsed = parseLocations('Лучшая локация — Warszawa');
    equals(parsed.best, null, 'em dash header is not best');
    equals(parsed.locations.length, 1, 'kept as location');
});

test('best: скорость подхватывается из строки с псевдонимом', () => {
    const parsed = parseLocations('Best Location\nBest Location - Vistula (10 Гбит/с)');
    check(parsed.best !== null, 'best found');
    equals(parsed.best.speed, '10 Гбит/с', 'speed merged from alias line');
    equals(parsed.locations.length, 0, 'no phantom locations');
});

test('ru: «Лучшая локация - Vistula» распознаётся как best, а не как локация', () => {
    const parsed = parseLocations('Лучшая локация - Vistula (10 Гбит/с)');
    check(parsed.best !== null, 'best recognised');
    equals(parsed.best.target, 'best', 'best target');
    equals(parsed.best.label, 'Best location', 'best label');
    equals(parsed.best.speed, '10 Гбит/с', 'best speed captured');
    equals(parsed.locations.length, 0, 'not a regular location');

    const full = parseLocations([
        'Лучшая локация - Vistula (10 Гбит/с)',
        'Europe - Poland - Warsaw - Vistula (12 ms)',
    ].join('\n'));
    check(full.best !== null, 'best found with alias');
    equals(full.locations.length, 1, 'regular location kept');
    equals(full.locations[0].region, 'Europe', 'region of regular location');
});

test('status: пустой вывод не считается подключённым', () => {
    const status = parseStatus('');
    equals(status.connected, false, 'empty connected');
    equals(status.loggedIn, false, 'empty loggedIn');
    equals(status.firewallOn, false, 'empty firewall');
    equals(status.location, '', 'empty location');
});

test('status: null и undefined не падают', () => {
    equals(parseStatus(null).connected, false, 'null connected');
    equals(parseStatus(undefined).connected, false, 'undefined connected');
});

test('status: мусорный вывод не падает', () => {
    const status = parseStatus('\u0000\u0001 not a status at all \uFFFD');
    equals(status.connected, false, 'garbage connected');
    equals(status.protocol, '', 'garbage protocol');
});

test('status: JSON-логи игнорируются', () => {
    const status = parseStatus([
        '{"tm":"x","lvl":"info","msg":"Состояние подключения: Подключено"}',
        'Состояние подключения: Отключено',
    ].join('\n'));
    equals(status.connected, false, 'json line skipped');
});

test('status: подключено с локацией', () => {
    const status = parseStatus('Состояние подключения: Подключено: Warsaw - Vistula');
    equals(status.connected, true, 'connected');
    equals(status.location, 'Warsaw - Vistula', 'location');
});

test('status: "Connected to" отделяется от локации', () => {
    const status = parseStatus('Connection state: Connected to Warsaw - Vistula');
    equals(status.connected, true, 'connected');
    equals(status.location, 'Warsaw - Vistula', 'connected to location');
});

test('status: без локации подключено не отдаёт "…"-подобный мусор', () => {
    const status = parseStatus('Состояние подключения: Подключено');
    equals(status.connected, true, 'connected');
    equals(status.location, '', 'no location');
});

test('status: "Not connected" и "Disconnected" не путаются с "Connected"', () => {
    equals(parseStatus('Connection state: Not connected').connected, false, 'not connected');
    equals(parseStatus('Connection state: Disconnected').connected, false, 'disconnected');
    equals(parseStatus('Состояние подключения: Не подключено').connected, false, 'ru not connected');
});

test('status: вход выполнен/не выполнен на обоих языках', () => {
    equals(parseStatus('Состояние входа: Выполнен вход').loggedIn, true, 'ru in');
    equals(parseStatus('Состояние входа: Не выполнен вход').loggedIn, false, 'ru out');
    equals(parseStatus('Login state: Logged in').loggedIn, true, 'en in');
    equals(parseStatus('Login state: Not logged in').loggedIn, false, 'en out');
});

test('status: брандмауэр вкл/выкл', () => {
    equals(parseStatus('Состояние брандмауэра: Вкл.').firewallOn, true, 'ru on');
    equals(parseStatus('Состояние брандмауэра: Выкл.').firewallOn, false, 'ru off');
    equals(parseStatus('Firewall state: On').firewallOn, true, 'en on');
    equals(parseStatus('Firewall state: Off').firewallOn, false, 'en off');
});

test('status: протокол и IP в укороченных форматах', () => {
    const ip = [192, 0, 2, 5].join('.');
    const status = parseStatus([
        'Состояние подключения: Подключено',
        'Протокол: WireGuard:443',
        `VPN IP: ${ip}`,
    ].join('\n'));
    equals(status.protocol, 'WireGuard:443', 'protocol');
    equals(status.ip, ip, 'ip');
});

test('status: формат 2.25.7+ с метками Connection/Login/IP', () => {
    const ip = [198, 51, 100, 7].join('.');
    const status = parseStatus([
        'Login:      Logged in',
        'Connection: Connected to Toronto',
        'Protocol:   WireGuard:443',
        `IP:         ${ip} (VPN)`,
        'Firewall:   On',
    ].join('\n'));
    equals(status.connected, true, 'connected');
    equals(status.loggedIn, true, 'logged in');
    equals(status.location, 'Toronto', 'location');
    equals(status.protocol, 'WireGuard:443', 'protocol');
    equals(status.ip, ip, 'ip suffix stripped');
    equals(status.firewallOn, true, 'firewall');
});

test('status: разделители после Connected и Подключено', () => {
    equals(parseStatus('Connection state: Connected - Warsaw').connected, true, 'dash');
    equals(parseStatus('Connection state: Connected — Warsaw').connected, true, 'em dash');
    equals(parseStatus('Connection state: Connected, Warsaw').connected, true, 'comma');
    equals(parseStatus('Connection state: Connected (Warsaw)').connected, true, 'parenthesis');
    equals(parseStatus('Состояние подключения: Подключено — Warsaw').location, 'Warsaw', 'ru separator stripped');
    equals(parseStatus('Connection state: Connecting to Warsaw').connected, false, 'connecting');
    equals(parseStatus('Connection state: Connection refused').connected, false, 'refused');
});

test('status: реальный вывод windscribe-cli 2.25.8 (отключено)', () => {
    const ip = [93, 170, 185, 149].join('.');
    const status = parseStatus([
        'Login:       Logged in',
        'Connection:  Disconnected',
        `IP:          ${ip} (public)`,
        'Firewall:    Off',
        'Data usage:  28.09 GB / Unlimited',
        'Internet:    Available',
    ].join('\n'));
    equals(status.connected, false, 'disconnected');
    equals(status.loggedIn, true, 'logged in');
    equals(status.firewallOn, false, 'firewall off');
    equals(status.ip, '', 'public ip hidden while disconnected');
});

test('status: реальный вывод 2.25.8 (подключено, near)', () => {
    const ip = [198, 51, 100, 7].join('.');
    const status = parseStatus([
        'Login:       Logged in',
        'Connection:  Connected, near Warsaw',
        `IP:          ${ip} (VPN)`,
        'Firewall:    On',
        'Data usage:  1.2 GB / Unlimited',
    ].join('\n'));
    equals(status.connected, true, 'connected');
    equals(status.location, 'Warsaw', 'near stripped');
    equals(status.ip, ip, 'vpn ip');
    equals(status.firewallOn, true, 'firewall on');
});

test('status: суффикс (public) снимается и при подключении', () => {
    const ip = [203, 0, 113, 9].join('.');
    const status = parseStatus([
        'Connection:  Connected to Warsaw',
        `IP:          ${ip} (public)`,
    ].join('\n'));
    equals(status.ip, ip, 'suffix stripped');
});

test('status: near и скорость одновременно в локации', () => {
    equals(parseStatus('Connection:  Connected, near Warsaw (10 Gbps)').location, 'Warsaw', 'speed stripped');
    equals(parseStatus('Connection:  Connected to Warsaw (12 ms)').location, 'Warsaw', 'latency stripped');
});

test('locations: Pro и Disabled не перетирают друг друга', () => {
    const first = parseLocations('Dallas - BBQ (Disabled) (Pro)').locations[0];
    equals(first.pro, true, 'pro after disabled');
    equals(first.disabled, true, 'disabled kept');
    const second = parseLocations('Dallas - BBQ (Pro) (Disabled) (10 Gbps)').locations[0];
    equals(second.pro, true, 'pro kept');
    equals(second.disabled, true, 'disabled after pro');
    equals(second.speed, '10 Gbps', 'speed kept');
});

test('locations: звёздочка перед Best Location не создаёт локацию', () => {
    const parsed = parseLocations('*Best Location - Vistula (10 Gbps)');
    check(parsed.best !== null, 'best recognised');
    equals(parsed.locations.length, 0, 'no phantom location');
});

test('locations: «City - ab:cd» не считается адресом', () => {
    const loc = parseLocations('Warsaw - ab:cd').locations[0];
    equals(loc.pinnedIp, '', 'not pinned');
    equals(loc.target, 'ab:cd', 'kept as nickname');
});

test('locations: ведущая звёздочка не попадает в регион', () => {
    equals(parseLocations('* US East - New York - Empire').locations[0].region, 'US East', 'star stripped');
    equals(parseLocations('*US East - New York - Empire').locations[0].region, 'US East', 'attached star');
});

test('locations: короткое число не считается адресом', () => {
    const loc = parseLocations('Warsaw - 1.2').locations[0];
    equals(loc.pinnedIp, '', 'not a pinned address');
    equals(loc.target, '1.2', 'kept as nickname');
});

test('locations: формат static «City - IP» не отдаёт адрес в target', () => {
    const ip = [203, 0, 113, 9].join('.');
    const loc = parseLocations(`Toronto - ${ip}`).locations[0];
    equals(loc.target, 'Toronto', 'target is the city');
    equals(loc.pinnedIp, ip, 'address captured');
    equals(loc.full, 'Toronto', 'full without address');
});

test('locations: строка без скорости не портит target', () => {
    const loc = parseLocations('US East - Philadelphia - Fresh Prince').locations[0];
    equals(loc.target, 'Fresh Prince', 'target');
    equals(loc.speed, '', 'no speed');
});

test('status: брандмауэр не путается с «Включённая ошибка»', () => {
    equals(parseStatus('Firewall: On').firewallOn, true, 'on');
    equals(parseStatus('Firewall: Off').firewallOn, false, 'off');
    equals(parseStatus('Firewall: Disabled').firewallOn, false, 'disabled');
    equals(parseStatus('Firewall: Offline').firewallOn, false, 'offline');
    equals(parseStatus('Firewall: Unknown').firewallOn, false, 'unknown');
});

test('status: брандмауэр Always On считается включённым', () => {
    equals(parseStatus('Firewall:    Always On').firewallOn, true, 'english');
    equals(parseStatus('Состояние брандмауэра: Всегда вкл.').firewallOn, true, 'russian');
    equals(parseStatus('Firewall:    Always Off').firewallOn, false, 'always off');
});

test('status: брандмауэр в формах On/Off/Включён', () => {
    equals(parseStatus('Firewall:    On').firewallOn, true, 'on');
    equals(parseStatus('Firewall:    Off').firewallOn, false, 'off');
    equals(parseStatus('Firewall:    Enabled').firewallOn, true, 'enabled');
    equals(parseStatus('Состояние брандмауэра: Включён.').firewallOn, true, 'ru enabled');
});

test('status: ошибка DNS не считается подключением', () => {
    const status = parseStatus('Connect state: Error: Local DNS server is not available. Connected DNS has been set back to Auto');
    equals(status.connected, false, 'not connected');
    equals(status.location, '', 'no location from error');
});

test('status: звёздочка перед меткой старого формата', () => {
    const status = parseStatus('*Состояние подключения: Подключено: Warsaw');
    equals(status.connected, true, 'connected');
    equals(status.location, 'Warsaw', 'location');
});

test('status: IP не отдаётся при отключении', () => {
    const ip = [203, 0, 113, 42].join('.');
    const status = parseStatus([
        'Состояние подключения: Отключено',
        `Публичный IP: ${ip}`,
    ].join('\n'));
    equals(status.connected, false, 'disconnected');
    equals(status.ip, '', 'public ip not exposed');
});

test('status: CRLF и лишние пробелы', () => {
    const status = parseStatus('  Состояние подключения:   Отключено  \r\n\r\n');
    equals(status.connected, false, 'crlf disconnected');
});

test('locations: пустой список', () => {
    equals(parseLocations('').locations.length, 0, 'empty');
    equals(parseLocations('Нет локаций.').locations.length, 0, 'ru empty');
    equals(parseLocations('No locations').locations.length, 0, 'en empty');
    equals(parseLocations('Нет избранного.').locations.length, 0, 'ru empty fav');
    equals(parseLocations('No favourites').locations.length, 0, 'en empty fav');
});

test('locations: "Нет локаций" внутри списка не превращается в локацию', () => {
    const list = parseLocations(['US East - Boston - Harvard (10 Гбит/с)', 'Нет локаций.'].join('\n'));
    equals(list.locations.length, 1, 'mixed list');
});

test('locations: Best Location распознаётся не только первой строкой', () => {
    const list = parseLocations(['Some header', 'Best Location - Vistula (10 Гбит/с)'].join('\n'));
    check(list.best !== null, 'best found');
    equals(list.locations.length, 1, 'best line not counted as location');
});

test('locations: дубликат Thinking Best не создаёт вторую best', () => {
    const list = parseLocations(['Best Location', 'Best Location'].join('\n'));
    check(list.best !== null, 'best');
    equals(list.locations.length, 0, 'no locations');
});

test('locations: формат fav 2.25.8 «City - Nickname [pinned IP]»', () => {
    const ip = [203, 0, 113, 7].join('.');
    const loc = parseLocations(`Warsaw - Vistula [${ip}]`).locations[0];
    equals(loc.target, 'Vistula', 'target without address');
    equals(loc.full, 'Warsaw - Vistula', 'full without address');
    equals(loc.city, '', 'fav lines carry no region');
    equals(loc.pinnedIp, ip, 'pinned address captured');
});

test('locations: английские флаги (Pro) и (Disabled) из 2.25.8', () => {
    const pro = parseLocations('Toronto - Front Street (Pro) (10 Gbps)').locations[0];
    equals(pro.target, 'Front Street', 'pro target');
    equals(pro.pro, true, 'pro flag');
    const dis = parseLocations('Dallas - BBQ (Disabled) (10 Gbps)').locations[0];
    equals(dis.target, 'BBQ', 'disabled target');
    equals(dis.disabled, true, 'disabled flag');
});

test('locations: флаг «Отключено» не попадает в target', () => {
    const loc = parseLocations('US Central - Dallas - BBQ (Отключено) (10 Гбит/с)').locations[0];
    equals(loc.target, 'BBQ', 'target without flag');
    equals(loc.nickname, 'BBQ', 'nickname without flag');
    equals(loc.speed, '10 Гбит/с', 'speed kept');
    equals(loc.disabled, true, 'disabled flag');
    equals(loc.pro, false, 'not pro');
});

test('locations: флаг Pro распознаётся и снимается', () => {
    const loc = parseLocations('US East - New York - Empire (Pro) (10 Гбит/с)').locations[0];
    equals(loc.target, 'Empire', 'target without flag');
    equals(loc.pro, true, 'pro flag');
    equals(loc.disabled, false, 'not disabled');
});

test('locations: выделенный IP выносится из target', () => {
    const ip = [203, 0, 113, 5].join('.');
    const loc = parseLocations(`US Central - Atlanta - Mountain [${ip}] (10 Гбит/с)`).locations[0];
    equals(loc.target, 'Mountain', 'target without address');
    equals(loc.pinnedIp, ip, 'pinned ip captured');
    equals(loc.full, 'US Central - Atlanta - Mountain', 'full without address');
});

test('locations: скорость без единиц остаётся в названии', () => {
    const list = parseLocations('Europe - Poland - Warsaw (Wildcard)');
    equals(list.locations.length, 1, 'parsed');
    equals(list.locations[0].target, 'Warsaw (Wildcard)', 'label keeps parentheses');
    equals(list.locations[0].speed, '', 'no speed');
});

test('locations: скорость с единицами выносится отдельно', () => {
    const list = parseLocations('US Central - Atlanta - Magic City (10 Гбит/с)');
    equals(list.locations[0].target, 'Magic City', 'target');
    equals(list.locations[0].speed, '10 Гбит/с', 'speed');
});

test('locations: двухчастная и трёхчастная форма', () => {
    const two = parseLocations('Asia - Japan - Tokyo (150 ms)').locations[0];
    equals(two.region, 'Asia', 'two region');
    equals(two.city, 'Japan', 'two city');
    equals(two.target, 'Tokyo', 'two target');

    const three = parseLocations('Europe - Poland - Warsaw - Vistula (12 ms)').locations[0];
    equals(three.region, 'Europe', 'three region');
    equals(three.city, 'Poland', 'three city');
    equals(three.target, 'Warsaw - Vistula', 'three target');
});

test('locations: одна часть даёт target=nickname', () => {
    const loc = parseLocations('Tokyo').locations[0];
    equals(loc.target, 'Tokyo', 'single part');
    equals(loc.region, '', 'single region');
});

test('locations: пустые части " - " отбрасываются', () => {
    const list = parseLocations(' - Poland - Warsaw').locations;
    equals(list.length, 1, 'parsed');
    equals(list[0].target, 'Warsaw', 'target from empty leading part');
});

test('locations: строка из одних дефисов не создаёт локацию', () => {
    equals(parseLocations(' -  - ').locations.length, 0, 'all separators');
});

test('locations: 200 строк не теряются', () => {
    const lines = [];
    for (let i = 0; i < 200; i++)
        lines.push(`Region - City - Point ${i} (10 Гбит/с)`);
    const result = parseLocations(lines.join('\n'));
    equals(result.locations.length, 200, 'count');
    equals(result.locations[199].target, 'Point 199', 'last target');
});

test('locations: не-ASCII названия сохраняются', () => {
    const loc = parseLocations('Europe - Poland - Варшава - Вистула (10 Гбит/с)').locations[0];
    equals(loc.target, 'Варшава - Вистула', 'cyrillic target');
});


test('locations: пустые списки в разных локализациях', () => {
    for (const line of [
        'Нет доступных локаций.',
        'No locations available',
        'No favorites yet',
    ]) {
        equals(parseLocations(line).locations.length, 0, line);
    }
});

test('locations: русская «Лучшая локация» распознаётся как best', () => {
    const list = parseLocations('Лучшая локация');
    check(list.best !== null, 'best detected');
    equals(list.locations.length, 0, 'not a location');
    check(parseLocations('Лучшая локация — Warszawa').locations.length === 1, 'header form is a location');
});

test('locations: Мбит/с и Kbps выносятся в скорость', () => {
    const loc = parseLocations('Europe - Poland - Warsaw (100 Мбит/с)').locations[0];
    equals(loc.target, 'Warsaw', 'target');
    equals(loc.speed, '100 Мбит/с', 'speed');
});


test('status: короткие метки брандмауэра', () => {
    equals(parseStatus('Firewall: On').firewallOn, true, 'en short on');
    equals(parseStatus('Брандмауэр: Вкл.').firewallOn, true, 'ru short on');
    equals(parseStatus('Firewall: Off').firewallOn, false, 'en short off');
});


test('locations: full не зависит от единиц скорости', () => {
    const fast = parseLocations('Europe - Poland - Warsaw (12 ms)').locations[0].full;
    const slow = parseLocations('Europe - Poland - Warsaw (100 Мбит/с)').locations[0].full;
    equals(fast, 'Europe - Poland - Warsaw', 'fast full');
    equals(slow, fast, 'speed does not change full');
});

runner.finish('parser');
