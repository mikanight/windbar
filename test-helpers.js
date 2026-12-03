import GLib from 'gi://GLib';

export function createRunner() {
    const failures = [];
    const results = [];

    const record = (name, error) => {
        failures.push({name, error});
        results.push({name, ok: false, error});
    };

    const test = (name, fn) => {
        if (fn.constructor.name === 'AsyncFunction') {
            record(name, new Error('async test registered with test(), use testAsync'));
            return;
        }
        try {
            fn();
            results.push({name, ok: true});
        } catch (error) {
            record(name, error);
        }
    };

    const testAsync = async (name, fn) => {
        try {
            await fn();
            results.push({name, ok: true});
        } catch (error) {
            record(name, error);
        }
    };

    const check = (condition, message) => {
        if (!condition)
            throw new Error(message || 'check failed');
    };

    const equals = (actual, expected, message) => {
        if (actual instanceof Set || expected instanceof Set ||
            actual instanceof Map || expected instanceof Map)
            throw new Error(`${message}: equals cannot compare Set/Map; use sizes or arrays`);
        const actualText = JSON.stringify(actual);
        const expectedText = JSON.stringify(expected);
        if (actualText !== expectedText)
            throw new Error(`${message}: expected ${expectedText}, got ${actualText}`);
    };

    const finish = label => {
        for (const failure of failures)
            printerr(`FAIL [${label}] ${failure.name}: ${failure.error.message}`);
        if (failures.length > 0)
            throw new Error(`${label}: ${failures.length} of ${results.length} test(s) failed`);
        print(`${label}: ${results.length} test(s) passed`);
    };

    return {test, testAsync, check, equals, finish, results};
}

export function withTimeout(promise, seconds, label) {
    let timeoutId = 0;

    const timeout = new Promise((resolve, reject) => {
        timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            timeoutId = 0;
            reject(new Error(`${label}: watchdog timeout after ${seconds}s`));
            return GLib.SOURCE_REMOVE;
        });
    });

    return Promise.race([promise, timeout]).finally(() => {
        if (timeoutId) {
            GLib.Source.remove(timeoutId);
            timeoutId = 0;
        }
    });
}
