import {WindscribeCli, maskAddresses} from './cli.js';
import {parseStatus, parseLocations} from './parser.js';

const cli = new WindscribeCli();

const failures = [];
const check = (condition, message) => {
    if (!condition)
        failures.push(message);
};

const v4 = (...octets) => octets.join('.');
const v6 = (...groups) => groups.join(':');
const version = (...parts) => parts.join('.');

const maskingCases = [
    [`Connection failed: ${v4(203, 0, 113, 42)}`, 'Connection failed: [IP скрыт]'],
    [`Invalid IP ${v6('2001', 'db8', '', '1')}`, 'Invalid IP [IP скрыт]'],
    [
        `Cannot reach vpn.example.com (${v4(198, 51, 100, 7)})`,
        'Cannot reach vpn.example.com ([IP скрыт])',
    ],
    [
        `Peer ${v6('2001', 'db8', '85a3', '', '8a2e', '370', '7334')} closed`,
        'Peer [IP скрыт] closed',
    ],
    [`bound to ${v6('2001', 'db8', '', '1')}/64`, 'bound to [IP скрыт]/64'],
    [
        `mapped ${v6('', '', 'ffff', v4(192, 0, 2, 1))} rejected`,
        'mapped [IP скрыт] rejected',
    ],
    [`socket ${v4(192, 0, 2, 10)}:443`, 'socket [IP скрыт]:443'],
    [`bracket [${v6('2001', 'db8', '', '1')}]:443`, 'bracket [IP скрыт]:443'],
    [`time ${v6('10', '30', '00')} version ${version(2, 25, 8)}`, `time ${v6('10', '30', '00')} version ${version(2, 25, 8)}`],
    [`hardware ${v6('aa', 'bb', 'cc', 'dd', 'ee', 'ff')}`, `hardware ${v6('aa', 'bb', 'cc', 'dd', 'ee', 'ff')}`],
    [`proto ${v6('12', '34', '56')}`, `proto ${v6('12', '34', '56')}`],
    [`public ${v4(8, 8, 8, 8)}.`, 'public [IP скрыт].'],
];

for (const [input, expected] of maskingCases) {
    const actual = maskAddresses(input);
    check(actual === expected, `mask: ${input} -> ${actual}, expected ${expected}`);
}

const status = await cli.run(['status']);
const parsed = parseStatus(status.stdout);
const statusLines = status.stdout.split('\n').filter(line => line.trim() !== '');
const hasConnectionLine = statusLines.some(line =>
    /^(?:\*?\s*)?(?:[^\s:]+\s+){0,2}(?:Connection|Состояние подключения)\s*:/i.test(line) ||
    /^(?:\s*)?(?:Connection|Состояние подключения)\s*:/i.test(line));
check(hasConnectionLine, 'status: connection line present in output');
check(parsed.connection !== '', `status: connection value parsed from "${statusLines.join(' | ')}"`);
check(typeof parsed.connected === 'boolean', 'status: connected is boolean');
check(typeof parsed.loggedIn === 'boolean', 'status: loggedIn is boolean');
console.log('status:', parsed.connected ? 'connected' : 'disconnected', '|', parsed.connection);

const locations = await cli.run(['locations']);
const list = parseLocations(locations.stdout);
check(list.locations.length > 0 || parsed.loggedIn === false, 'locations: list is not empty when logged in');
check(list.locations.every(location => location.target !== ''), 'locations: every location has a target');
console.log(`locations: ${list.locations.length}, best: ${list.best ? 'yes' : 'no'}`);

let favoriteText = '';
try {
    favoriteText = (await cli.run(['locations', 'fav'])).stdout;
} catch (error) {
    check(/нет|no\b/i.test(String(error.message)), `favorites: unexpected error: ${error.message}`);
    favoriteText = String(error.message);
}
const favoriteList = parseLocations(favoriteText);
check(
    favoriteList.locations.every(location => !/^(нет|no)\b/i.test(location.full)),
    'favorites: empty list is not parsed as a location',
);
console.log(`favorites: ${favoriteList.locations.length}`);

if (failures.length > 0) {
    for (const failure of failures)
        printerr(`FAIL ${failure}`);
    throw new Error(`live cli test failed: ${failures.length} check(s)`);
}

console.log('live cli OK');
