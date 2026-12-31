import {maskAddresses} from './cli.js';
import {createRunner} from './test-helpers.js';

const runner = createRunner();
const {test, check, equals} = runner;

const v4 = (...octets) => octets.join('.');
const v6 = (...groups) => groups.join(':');
const version = (...parts) => parts.join('.');

test('mask: пустая и невалидная строка', () => {
    equals(maskAddresses(''), '', 'empty');
    equals(maskAddresses(null), '', 'null');
    equals(maskAddresses(undefined), '', 'undefined');
});

test('mask: IPv4 в тексте, скобках и с портом', () => {
    const ip = v4(203, 0, 113, 42);
    equals(maskAddresses(`Connection failed: ${ip}`), 'Connection failed: [IP скрыт]', 'plain');
    equals(maskAddresses(`Cannot reach (${ip})`), 'Cannot reach ([IP скрыт])', 'parentheses');
    equals(maskAddresses(`socket ${ip}:443`), 'socket [IP скрыт]:443', 'port');
    equals(maskAddresses(`public ${ip}.`), 'public [IP скрыт].', 'trailing dot');
});

test('mask: пользовательская подпись для английского интерфейса', () => {
    const ip = v4(203, 0, 113, 42);
    equals(maskAddresses(`Connection failed: ${ip}`, '[IP hidden]'),
        'Connection failed: [IP hidden]', 'custom placeholder');
});

test('mask: IPv6 сжатый, полный и ::', () => {
    const short = v6('2001', 'db8', '', '1');
    const full = v6('2001', 'db8', '85a3', '', '8a2e', '370', '7334');
    equals(maskAddresses(`Invalid IP ${short}`), 'Invalid IP [IP скрыт]', 'short');
    equals(maskAddresses(`Peer ${full} closed`), 'Peer [IP скрыт] closed', 'full');
    equals(maskAddresses(`bound ${short}/64`), 'bound [IP скрыт]/64', 'cidr');
    equals(maskAddresses('unspecified ::'), 'unspecified [IP скрыт]', 'unspecified');
    equals(maskAddresses('loopback ::1'), 'loopback [IP скрыт]', 'loopback');
});

test('mask: IPv6 в скобках, с портом и зоной', () => {
    const short = v6('2001', 'db8', '', '1');
    equals(maskAddresses(`[${short}]:443`), '[IP скрыт]:443', 'bracket port');
    equals(maskAddresses(`http://[${short}]:8080/path`), 'http://[IP скрыт]:8080/path', 'url');
    equals(maskAddresses(`zone ${v6('fe80', '', '1')}%eth0`), 'zone [IP скрыт]', 'zone');
    equals(maskAddresses(`[${v4(192, 0, 2, 1)}]:80`), '[IP скрыт]:80', 'bracket ipv4');
});

test('mask: IPv4-mapped IPv6', () => {
    const mapped = v6('', '', 'ffff', v4(192, 0, 2, 1));
    equals(maskAddresses(`mapped ${mapped}`), 'mapped [IP скрыт]', 'mapped');
});

test('mask: несколько адресов в одной строке', () => {
    const first = v4(192, 0, 2, 1);
    const second = v6('2001', 'db8', '', '2');
    equals(
        maskAddresses(`from ${first} via ${second}`),
        'from [IP скрыт] via [IP скрыт]',
        'multiple',
    );
});

test('mask: уже замаскированный текст не меняется', () => {
    const first = maskAddresses(`failed ${v4(192, 0, 2, 33)}`);
    equals(first, 'failed [IP скрыт]', 'first pass');
    equals(maskAddresses(first), first, 'idempotent');
});

test('mask: повторный проход по уже замаскированному IPv6', () => {
    const once = maskAddresses(`peer ${v6('2001', 'db8', '', '2')} down`);
    equals(once, 'peer [IP скрыт] down', 'first pass');
    equals(maskAddresses(once), once, 'idempotent');
});

test('mask: время, версия, MAC, UUID и host:port не маскируются', () => {
    const time = v6('10', '30', '00');
    const clock = v6('12', '34', '56');
    const mac = v6('aa', 'bb', 'cc', 'dd', 'ee', 'ff');
    const uuid = [
        '123e4567', 'e89b', '12d3', 'a456', '426614174000',
    ].join('-');
    equals(maskAddresses(`time ${time}`), `time ${time}`, 'time');
    equals(maskAddresses(`clock ${clock}`), `clock ${clock}`, 'clock');
    equals(maskAddresses(`version ${version(2, 25, 8)}`), `version ${version(2, 25, 8)}`, 'version');
    equals(maskAddresses(`mac ${mac}`), `mac ${mac}`, 'mac');
    equals(maskAddresses(`uuid ${uuid}`), `uuid ${uuid}`, 'uuid');
    equals(maskAddresses('https://example.com:443/path'), 'https://example.com:443/path', 'host port');
    equals(maskAddresses('host:8080'), 'host:8080', 'host');
});

test('mask: IPv6 перед двоеточием, дефисом и в конце', () => {
    const addr = v6('2001', 'db8', '', '1');
    equals(maskAddresses(`connect to ${addr}: refused`), 'connect to [IP скрыт]: refused', 'colon');
    equals(maskAddresses(`peer ${addr}-wg0 down`), 'peer [IP скрыт]-wg0 down', 'dash');
    equals(maskAddresses(v6('2001', 'db8', '', '')), '[IP скрыт]', 'address ending with ::');
    equals(maskAddresses('Module::bad'), 'Module::bad', 'not an address');
});

test('mask: контроль — маскирование действительно активно', () => {
    const ip = v4(10, 30, 0, 0);
    const v6addr = v6('2001', 'db8', '', '7');
    check(maskAddresses(`peer ${ip}`) !== `peer ${ip}`, 'no-op implementation detected');
    check(maskAddresses(`peer ${v6addr}`).includes('[IP скрыт]'), 'ipv6 mask active');

    const bracketed = maskAddresses(`host [${v6addr}]:443`);
    equals(bracketed, 'host [IP скрыт]:443', 'bracketed form keeps port');

    const prefixed = maskAddresses(`IPv6:${v6addr}`);
    equals(prefixed, 'IPv6:[IP скрыт]', 'prefix form without space');

    const cidr = maskAddresses(`route ${v6addr}/64`);
    equals(cidr, 'route [IP скрыт]/64', 'cidr keeps suffix');
});

test('mask: четырёхчастная версия маскируется по образцу, пробел сохраняется', () => {
    equals(maskAddresses('build 2.25.8.1'), 'build [IP скрыт]', 'four-part version');
    equals(maskAddresses('version 2.25.8'), 'version 2.25.8', 'three-part version kept');
    const ip = v4(192, 0, 2, 33);
    equals(maskAddresses(`IP: ${ip}`), 'IP: [IP скрыт]', 'space after label kept');
    equals(maskAddresses('Module::bad'), 'Module::bad', 'non-address untouched');
});

test('mask: не-адрес в скобках остаётся', () => {
    equals(maskAddresses('[not-an-ip]'), '[not-an-ip]', 'not an ip');
    equals(maskAddresses('[2001:db8::1]'), '[IP скрыт]', 'bare bracketed ipv6');
});

test('mask: префикс IPv6: сохраняется, адрес скрывается', () => {
    const short = v6('2001', 'db8', '', '1');
    equals(maskAddresses(`IPv6:${short}`), 'IPv6:[IP скрыт]', 'prefix');
});

test('mask: адрес в начале и конце строки', () => {
    const ip = v4(198, 51, 100, 7);
    equals(maskAddresses(`${ip} failed`), '[IP скрыт] failed', 'start');
    equals(maskAddresses(`failed ${ip}`), 'failed [IP скрыт]', 'end');
    equals(maskAddresses(`failed ${ip},`), 'failed [IP скрыт],', 'comma');
});

test('mask: фуззинг не бросает исключений', () => {
    let seed = 7;
    const next = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed / 0x7fffffff;
    };
    const alphabet = '0123456789abcdefABCDEF:.[]-_ %\n\t,;!?/';
    for (let index = 0; index < 1000; index++) {
        let text = '';
        const length = Math.floor(next() * 120);
        for (let char = 0; char < length; char++)
            text += alphabet[Math.floor(next() * alphabet.length)];
        const result = maskAddresses(text);
        check(typeof result === 'string', `fuzz result is string at ${index}`);
    }
});

test('mask: адрес в длинной ошибке', () => {
    const ip = v6('2001', 'db8', '', '9');
    const text = `${'x'.repeat(5000)} ${ip} ${'y'.repeat(5000)}`;
    const result = maskAddresses(text);
    check(!result.includes(ip), 'address removed');
    check(result.includes('[IP скрыт]'), 'placeholder present');
});

runner.finish('mask');
