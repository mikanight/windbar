import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {WindscribeCli, maskAddresses} from './cli.js';
import {createRunner, withTimeout} from './test-helpers.js';

const runner = createRunner();
const {testAsync, check, equals} = runner;

const tmpDir = GLib.dir_make_tmp('windbar-cli-test-XXXXXX');
const scripts = [];

function makeScript(name, body) {
    const path = `${tmpDir}/${name}`;
    GLib.file_set_contents(path, `#!/bin/sh\n${body}\n`);
    GLib.chmod(path, 0o755);
    scripts.push(path);
    return path;
}

function makeCli(path, options = {}) {
    return new WindscribeCli(path, {retryDelayMs: 10, maxRetries: 1, ...options});
}

function readFile(path) {
    const [ok, data] = GLib.file_get_contents(path);
    return ok ? new TextDecoder().decode(data) : '';
}

function waitFor(condition, label, attempts = 300) {
    return new Promise((resolve, reject) => {
        let left = attempts;
        const tick = () => {
            if (condition()) {
                resolve();
                return;
            }
            if (left-- <= 0) {
                reject(new Error(`${label}: condition not reached`));
                return;
            }
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 10, () => {
                tick();
                return GLib.SOURCE_REMOVE;
            });
        };
        tick();
    });
}

const queueLog = `${tmpDir}/queue-order.log`;

const okScript = makeScript('ok', 'echo "Connection state: Disconnected"');
const busyOnceScript = makeScript('busy-once', `
MARKER="${tmpDir}/busy-once.marker"
if [ -f "$MARKER" ]; then
  echo "OK"
  exit 0
fi
touch "$MARKER"
echo "Windscribe CLI is already running" >&2
exit 1
`);
const busyAlwaysScript = makeScript('busy-always', `
echo "Windscribe CLI is already running" >&2
exit 1
`);
const failWithIpv4Script = makeScript('fail-ipv4', `
echo "Error: cannot reach $(printf '203.0.113.%s' 42)" >&2
exit 2
`);
const failWithIpv6Script = makeScript('fail-ipv6', `
echo "Error: cannot reach 2001:db8::1" >&2
exit 2
`);
const emptyLocationsScript = makeScript('empty-locations', `
printf 'Нет локаций.\\n'
exit 1
`);
const emptyFavoritesRuScript = makeScript('empty-favorites-ru', `
printf 'Нет избранного.\\n'
exit 1
`);
const emptyFavoritesEnScript = makeScript('empty-favorites-en', `
printf 'No favourites\\n'
exit 1
`);
const emptyFavoritesUsScript = makeScript('empty-favorites-us', `
printf 'No favorites\\n'
exit 1
`);
const noLocationsScript = makeScript('no-locations', `
printf 'No locations available\n'
exit 3
`);
const noLocationsStderrScript = makeScript('no-locations-stderr', `
printf 'No locations.\\n' >&2
exit 1
`);
const noLocationsFavScript = makeScript('no-locations-fav', `
printf 'Нет локаций.\\n'
exit 1
`);
const stderrErrorScript = makeScript('stderr-error', `
printf 'Error: check your network connection\\n' >&2
exit 2
`);
const sleeperScript = makeScript('sleeper', `
sleep 0.3
echo "Connection state: Disconnected"
`);
const invalidUtf8Script = makeScript('invalid-utf8', `
printf 'bad \\377\\376 bytes \\n' >&2
exit 4
`);
const silentFailScript = makeScript('silent-fail', 'exit 7');
const slowScript = makeScript('slow', 'exec sleep 30');
const noisyScript = makeScript('noisy', `
seq 1 300000
`);

await testAsync('cli: успешный запуск возвращает stdout и статус 0', async () => {
    const result = await withTimeout(makeCli(okScript).run(['status']), 10, 'ok run');
    check(result.ok, 'ok flag');
    equals(result.status, 0, 'status');
    check(result.stdout.includes('Disconnected'), 'stdout');
});

await testAsync('cli: несуществующий бинарь даёт ошибку, а не зависание', async () => {
    const cli = makeCli(`${tmpDir}/does-not-exist`);
    let error = null;
    try {
        await withTimeout(cli.run(['status']), 10, 'missing binary');
    } catch (caught) {
        error = caught;
    }
    check(error !== null, 'error raised');
    check(error.message.length > 0, 'error has a message');
});

await testAsync('cli: таймаут прерывает зависший процесс', async () => {
    const cli = makeCli(slowScript);
    const started = GLib.get_monotonic_time();
    let error = null;
    try {
        await withTimeout(cli.run(['status'], 1), 15, 'timeout run');
    } catch (caught) {
        error = caught;
    }
    const elapsed = (GLib.get_monotonic_time() - started) / 1e6;
    check(error !== null, 'timeout error raised');
    check(/timed out/i.test(error.message), `timeout message: ${error.message}`);
    check(elapsed < 5, `timeout resolved promptly (${elapsed.toFixed(2)}s)`);
});

await testAsync('cli: ненулевой exit без stderr содержит код статуса', async () => {
    const cli = makeCli(silentFailScript);
    let error = null;
    try {
        await withTimeout(cli.run(['status']), 10, 'silent fail');
    } catch (caught) {
        error = caught;
    }
    check(error !== null, 'error raised');
    check(/status 7/.test(error.message), `status in message: ${error.message}`);
});

await testAsync('cli: retry на «already running» срабатывает один раз', async () => {
    const cli = makeCli(busyOnceScript, {maxRetries: 3});
    let attempts = 0;
    const original = cli._run.bind(cli);
    cli._run = (...args) => {
        attempts += 1;
        return original(...args);
    };
    const result = await withTimeout(cli.run(['status']), 15, 'busy once');
    check(result.ok, 'recovered after busy');
    equals(attempts, 2, 'exactly one retry');
});

await testAsync('cli: повторные «already running» исчерпывают retry и падают', async () => {
    const cli = makeCli(busyAlwaysScript, {maxRetries: 1});
    let error = null;
    let calls = 0;
    const original = cli._run.bind(cli);
    cli._run = (...args) => {
        calls += 1;
        return original(...args);
    };
    try {
        await withTimeout(cli.run(['status']), 15, 'busy always');
    } catch (caught) {
        error = caught;
    }
    check(error !== null, 'error raised after retries');
    check(/already running/i.test(error.message), 'busy message preserved');
    equals(calls, 2, 'retry attempts (1 + maxRetries)');
});

await testAsync('cli: ошибки с IPv4 маскируются', async () => {
    const cli = makeCli(failWithIpv4Script);
    let error = null;
    try {
        await withTimeout(cli.run(['status']), 10, 'ipv4 fail');
    } catch (caught) {
        error = caught;
    }
    check(error !== null, 'error raised');
    check(!/\d+\.\d+\.\d+\.\d+/.test(error.message), `ipv4 leaked: ${error.message}`);
    check(error.message.includes('[IP скрыт]'), 'placeholder present');
});

await testAsync('cli: ошибки с IPv6 маскируются', async () => {
    const cli = makeCli(failWithIpv6Script);
    let error = null;
    try {
        await withTimeout(cli.run(['status']), 10, 'ipv6 fail');
    } catch (caught) {
        error = caught;
    }
    check(error !== null, 'error raised');
    check(!/2001:db8/.test(error.message), `ipv6 leaked: ${error.message}`);
    check(error.message.includes('[IP скрыт]'), 'placeholder present');
});

for (const [script, name] of [
    [emptyFavoritesRuScript, 'ru'],
    [emptyFavoritesEnScript, 'en-GB'],
    [emptyFavoritesUsScript, 'en-US'],
]) {
    await testAsync(`cli: пустое избранное (${name}) при exit 1 не считается ошибкой`, async () => {
        const result = await withTimeout(makeCli(script).run(['locations', 'fav']), 10, `empty favourites ${name}`);
        equals(result.status, 1, `${name}: status preserved`);
        check(result.stdout.length > 0, `${name}: stdout preserved`);
    });
}

await testAsync('cli: пустое избранное не прощает другие подкоманды locations', async () => {
    let error = null;
    try {
        await withTimeout(makeCli(emptyLocationsScript).run(['locations', 'all']), 10, 'locations all');
    } catch (caught) {
        error = caught;
    }
    check(error !== null, 'unknown subcommand still rejects');
});

await testAsync('cli: пустое избранное не прощает connect и другие команды', async () => {
    let error = null;
    try {
        await withTimeout(makeCli(emptyFavoritesEnScript).run(['connect', 'best']), 10, 'connect after empty favourites');
    } catch (caught) {
        error = caught;
    }
    check(error !== null, 'connect still rejects');
});

await testAsync('cli: «Нет локаций.» при exit 1 не считается ошибкой', async () => {
    const result = await withTimeout(makeCli(emptyLocationsScript).run(['locations']), 10, 'empty locations');
    check(result.ok === false, 'ok reflects exit code');
    equals(result.status, 1, 'status');
    check(result.stdout.includes('Нет локаций'), 'stdout preserved');
});

await testAsync('cli: «Нет локаций.» для избранного при exit 1 резолвится', async () => {
    const result = await withTimeout(makeCli(noLocationsFavScript).run(['locations', 'fav']), 10, 'no locations fav');
    equals(result.status, 1, 'status preserved');
    check(result.stdout.includes('Нет локаций'), 'stdout preserved');
});

await testAsync('cli: пустой список из stderr (CLI 2.25.7+) резолвится', async () => {
    const result = await withTimeout(makeCli(noLocationsStderrScript).run(['locations']), 10, 'no locations stderr');
    equals(result.status, 1, 'status preserved');
    check(result.stderr.includes('No locations'), 'stderr preserved');
});

await testAsync('cli: ошибка в stderr при ненулевом коде не теряется', async () => {
    for (const args of [['locations'], ['locations', 'fav'], ['status']]) {
        let error = null;
        try {
            await withTimeout(makeCli(stderrErrorScript).run(args), 10, `stderr ${args.join(' ')}`);
        } catch (caught) {
            error = caught;
        }
        check(error !== null, `${args.join(' ')}: must reject`);
        check(/check your network connection/.test(error.message),
            `${args.join(' ')}: stderr text lost: ${error.message}`);
    }
});

await testAsync('cli: маскировка не портит неадресные строки', () => {
    const v4 = (...octets) => octets.join('.');
    const version = (...parts) => parts.join('.');

    equals(maskAddresses(`Module::bad ${v4(203, 0, 113, 42)}`), 'Module::bad [IP скрыт]',
        'address after double colon');
    equals(maskAddresses('Module::bad'), 'Module::bad', 'double colon alone');
    equals(maskAddresses(`build ${version(999, 999, 999, 999)}`),
        `build ${version(999, 999, 999, 999)}`, 'invalid octets stay');
    check(maskAddresses(`reach ${v4(203, 0, 113, 42)}`).includes('[IP скрыт]'),
        'valid address still masked');
});

await testAsync('cli: очередь сериализует вызовы в порядке запуска', async () => {
    const cli = makeCli(okScript);
    const order = [];
    const first = cli.run(['status']).then(() => order.push('first'));
    const second = cli.run(['locations']).then(() => order.push('second'));
    const third = cli.run(['locations', 'fav']).then(() => order.push('third'));
    await withTimeout(Promise.all([first, second, third]), 20, 'queue');
    equals(order, ['first', 'second', 'third'], 'execution order');
});

await testAsync('cli: очередь не даёт вызовам пересечься по времени', async () => {
    const cli = makeCli('/bin/sh');
    const script = `sleep 0.05`;
    const started = GLib.get_monotonic_time();
    const marks = [];
    const original = cli._run.bind(cli);
    cli._run = (...args) => {
        marks.push({phase: 'start', at: GLib.get_monotonic_time() - started});
        return original(...args).then(value => {
            marks.push({phase: 'end', at: GLib.get_monotonic_time() - started});
            return value;
        });
    };
    await withTimeout(Promise.all([
        cli.run(['-c', script]),
        cli.run(['-c', script]),
        cli.run(['-c', script]),
    ]), 30, 'queue spacing');
    const starts = marks.filter(m => m.phase === 'start').map(m => m.at);
    const ends = marks.filter(m => m.phase === 'end').map(m => m.at);
    check(starts[1] >= ends[0] && starts[2] >= ends[1],
        `overlap detected: starts=${starts}, ends=${ends}`);
});

await testAsync('cli: ошибка одного вызова не блокирует очередь', async () => {
    const cli = makeCli(okScript);
    let calls = 0;
    const original = cli._run.bind(cli);
    cli._run = (...args) => {
        calls += 1;
        if (calls === 1)
            return Promise.reject(new Error('first fails'));
        return original(...args);
    };
    const first = cli.run(['status']).then(() => 'resolved', () => 'rejected');
    const second = cli.run(['status']).then(() => 'resolved', () => 'rejected');
    const third = cli.run(['status']).then(() => 'resolved', () => 'rejected');
    const results = await withTimeout(Promise.all([first, second, third]), 20, 'queue errors');
    equals(results, ['rejected', 'resolved', 'resolved'], 'only first call failed');
    equals(calls, 3, 'every queued call ran');
});

await testAsync('cli: большой вывод не обрезается и не падает', async () => {
    const result = await withTimeout(makeCli(noisyScript).run(['status']), 20, 'noisy');
    const lines = result.stdout.trim().split('\n');
    check(lines.length >= 300000, `line count: ${lines.length}`);
    equals(lines[lines.length - 1], '300000', 'last line');
});

await testAsync('cli: таймаут не ждёт внука, который держит пайп', async () => {
    const grandchildScript = makeScript('grandchild-pipe', 'sleep 8 & sleep 8');
    const cli = makeCli(grandchildScript);
    const started = GLib.get_monotonic_time();
    let error = null;
    try {
        await withTimeout(cli.run(['x'], 2), 20, 'grandchild timeout');
    } catch (caught) {
        error = caught;
    }
    const elapsed = (GLib.get_monotonic_time() - started) / 1e6;
    check(error !== null, 'timeout raises');
    check(/timed out after 2s/.test(error.message), `timeout message: ${error.message}`);
    check(elapsed < 5, `timeout is a hard bound: ${elapsed.toFixed(2)}s`);
});

await testAsync('cli: отмена во время работы не оставляет процесс', async () => {
    const cli = makeCli(sleeperScript);
    const pending = cli.run(['status']).then(() => 'resolved', () => 'rejected');
    await waitFor(() => cli._process !== null, 'process started');
    const pid = cli._process.get_identifier();
    cli.cancel();
    equals(await withTimeout(pending, 10, 'cancel in flight'), 'rejected', 'call rejected');
    check(cli._cancelCurrent === null, 'cancel hook released');
    const gone = () => !GLib.file_test(`/proc/${pid}`, GLib.FileTest.IS_DIR) ||
        (() => {
            try {
                const [ok, data] = GLib.file_get_contents(`/proc/${pid}/stat`);
                return ok && new TextDecoder().decode(data).split(' ')[2] === 'Z';
            } catch (e) {
                return true;
            }
        })();
    await waitFor(gone, `process ${pid} reaped`);
});

await testAsync('cli: пустые аргументы допустимы', async () => {
    const result = await withTimeout(makeCli(okScript).run([]), 10, 'no args');
    check(result.ok, 'runs without args');
});


await testAsync('cli: locations с «No locations available» при exit 3 резолвится', async () => {
    const result = await withTimeout(makeCli(noLocationsScript).run(['locations']), 10, 'no locations');
    equals(result.status, 3, 'status');
    check(result.stdout.includes('No locations'), 'stdout preserved');
});

await testAsync('cli: connect с «No locations available» при exit 3 падает', async () => {
    let error = null;
    try {
        await withTimeout(makeCli(noLocationsScript).run(['connect', 'best']), 10, 'connect no locations');
    } catch (caught) {
        error = caught;
    }
    check(error !== null, 'connect must reject');
    check(/No locations/.test(error.message), `message preserved: ${error.message}`);
    check(!error.message.includes('[IP скрыт]'), `no masking of plain text: ${error.message}`);
});

await testAsync('cli: cancel() отменяет очередь и новые вызовы', async () => {
    const cli = makeCli(okScript);
    cli.cancel();
    let error = null;
    try {
        await withTimeout(cli.run(['status']), 10, 'cancelled');
    } catch (caught) {
        error = caught;
    }
    check(error !== null, 'run rejects after cancel');
    check(/cancelled/i.test(error.message), `cancel message: ${error.message}`);
});

await testAsync('cli: cancel() во время выполнения отменяет и текущий, и следующий вызов', async () => {
    const cli = makeCli(sleeperScript);
    const first = cli.run(['status']).then(() => 'resolved', () => 'rejected');
    await waitFor(() => cli._process !== null, 'in-flight process started');
    const second = cli.run(['status']).then(() => 'resolved', () => 'rejected');
    cli.cancel();
    const results = await withTimeout(Promise.all([first, second]), 20, 'cancel queue');
    equals(results[0], 'rejected', 'in-flight call is cancelled');
    equals(results[1], 'rejected', 'queued call rejected after cancel');
});

await testAsync('cli: новый экземпляр после cancel() работает', async () => {
    const cli = makeCli(okScript);
    cli.cancel();
    let error = null;
    try {
        await withTimeout(cli.run(['status']), 10, 'after cancel');
    } catch (caught) {
        error = caught;
    }
    check(error !== null, 'cancelled instance rejects');
    const fresh = makeCli(okScript);
    const result = await withTimeout(fresh.run(['status']), 10, 'fresh instance');
    check(result.ok, 'fresh instance works');
});

await testAsync('cli: cancel() прерывает текущий вызов и очередь', async () => {
    const cli = makeCli(sleeperScript);
    const first = cli.run(['status']).then(() => 'resolved', () => 'rejected');

    await waitFor(() => cli._timeoutId !== 0, 'in-flight timeout registered');
    check(cli._timeoutId !== 0, 'timeout id tracked while running');

    const second = cli.run(['status']).then(() => 'resolved', () => 'rejected');
    equals(cli._timeoutId !== 0, true, 'timeout id still tracked while second is queued');

    cli.cancel();
    equals(cli._timeoutId, 0, 'timeout id cleared by cancel');
    equals(cli._retryId, 0, 'retry id cleared by cancel');
    equals(cli._process, null, 'process reference released');

    const started = GLib.get_monotonic_time();
    const results = await withTimeout(Promise.all([first, second]), 20, 'cancel timers');
    const elapsed = (GLib.get_monotonic_time() - started) / 1e6;
    equals(results, ['rejected', 'rejected'], 'in-flight and queued both cancelled');
    check(elapsed < 2, `in-flight stops promptly: ${elapsed.toFixed(2)}s`);
});

await testAsync('cli: cancel() снимает таймер повтора и не подвешивает вызов', async () => {
    const cli = makeCli(busyAlwaysScript, {maxRetries: 3, retryDelayMs: 5000});
    const job = cli.run(['status']).then(() => 'resolved', () => 'rejected');

    await waitFor(() => cli._retryId !== 0, 'retry timer scheduled');
    check(cli._retryId !== 0, 'retry id tracked');

    cli.cancel();
    equals(cli._retryId, 0, 'retry id cleared by cancel');
    equals(cli._timeoutId, 0, 'timeout id cleared by cancel');

    const outcome = await withTimeout(job, 10, 'cancel retry');
    equals(outcome, 'rejected', 'pending retry rejects instead of hanging');
});

await testAsync('cli: невалидный UTF-8 не бросает исключение без сообщения', async () => {
    let outcome = 'resolved';
    let message = '';
    try {
        await withTimeout(makeCli(invalidUtf8Script).run(['status']), 10, 'invalid utf8');
    } catch (caught) {
        outcome = 'rejected';
        message = String(caught.message);
    }
    check(outcome === 'rejected', 'must reject');
    check(message.length > 0, `has message: ${message}`);
    check(/status 4|bad/.test(message), `meaningful message: ${message}`);
});

await testAsync('cli: очередь запускает процессы строго последовательно', async () => {
    if (GLib.file_test(queueLog, GLib.FileTest.EXISTS))
        Gio.File.new_for_path(queueLog).delete(null);
    const cli = makeCli('/bin/sh');
    const script = `printf '%s+' "$0" >> "${queueLog}"; sleep 0.05; printf '%s-' "$0" >> "${queueLog}"`;
    await withTimeout(Promise.all([
        cli.run(['-c', script, 'a']),
        cli.run(['-c', script, 'b']),
        cli.run(['-c', script, 'c']),
    ]), 30, 'queue order');
    equals(readFile(queueLog), 'a+a-b+b-c+c-', 'no overlap between processes');
});

await testAsync('cli: без очереди процессы перекрываются (контроль)', async () => {
    const interleaveLog = `${tmpDir}/interleave.log`;
    if (GLib.file_test(interleaveLog, GLib.FileTest.EXISTS))
        Gio.File.new_for_path(interleaveLog).delete(null);
    const cli = makeCli('/bin/sh');
    const script = `printf '%s+' "$0" >> "${interleaveLog}"; sleep 0.05; printf '%s-' "$0" >> "${interleaveLog}"`;
    try {
        await withTimeout(
            Promise.all(['a', 'b', 'c'].map(tag => cli._run(['-c', script, tag], 10))),
            30,
            'unguarded overlap',
        );
        const log = readFile(interleaveLog);
        const starts = [...log.matchAll(/([a-c])\+/g)].map(m => m[1]);
        const firstEnd = log.indexOf('-');
        const startsBeforeEnd = [...log.slice(0, firstEnd).matchAll(/([a-c])\+/g)].map(m => m[1]);
        equals(startsBeforeEnd.length, starts.length - 0 > 3 ? 3 : startsBeforeEnd.length, 'all starts seen');
        check(starts.length === 3, `three starts: ${log}`);
        check(startsBeforeEnd.length >= 2, `at least two processes started before any finished: ${log}`);
    } finally {
        if (GLib.file_test(interleaveLog, GLib.FileTest.EXISTS))
            Gio.File.new_for_path(interleaveLog).delete(null);
    }
});

await testAsync('cli: временные файлы теста удаляются', async () => {
    const all = [...scripts, `${tmpDir}/busy-once.marker`, queueLog];
    for (const path of all) {
        if (GLib.file_test(path, GLib.FileTest.EXISTS))
            Gio.File.new_for_path(path).delete(null);
    }
    check(!GLib.file_test(tmpDir, GLib.FileTest.EXISTS) || GLib.rmdir(tmpDir) === 0, 'temp dir removed');
    check(!GLib.file_test(tmpDir, GLib.FileTest.IS_DIR), 'temp dir does not exist after cleanup');
    check(scripts.every(path => !GLib.file_test(path, GLib.FileTest.EXISTS)), 'no scripts left');
});

runner.finish('cli');
