import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const COMMAND_TIMEOUT_SECONDS = 60;
export const CONNECT_TIMEOUT_SECONDS = 180;
const RETRY_DELAY_MS = 500;
const MAX_RETRIES = 3;

export const DEFAULT_RETRY_DELAY_MS = RETRY_DELAY_MS;
export const DEFAULT_MAX_RETRIES = MAX_RETRIES;
export const DEFAULT_TIMEOUT_SECONDS = COMMAND_TIMEOUT_SECONDS;

const ADDRESS_RUN = /[0-9A-Za-z:._%\-]+/g;
const BRACKETED_ADDRESS = /\[([0-9A-Za-z:._%\-]+)\](?::\d{1,5})?/g;
const PREFIX_ADDRESS = /\b(IPv6|IPv4|IP):\s*([0-9A-Za-z:._%\-]+)/gi;
const IPV4_ADDRESS = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

function isIpAddress(value) {
    const address = value.replace(/%.*$/, '');
    if (address === '' || address === ':')
        return false;

    try {
        return Gio.InetAddress.new_from_string(address) !== null;
    } catch (error) {
        return false;
    }
}

function splitTrailing(value) {
    const trailingMatch = value.match(/[.,;!?]+$/);
    const trailing = trailingMatch ? trailingMatch[0] : '';
    return {
        core: trailing ? value.slice(0, -trailing.length) : value,
        trailing,
    };
}

function maskAddressRun(run) {
    if (!run.includes(':') || run === ':')
        return run;

    const {core, trailing} = splitTrailing(run);

    for (let start = 0; start < core.length; start++) {
        const candidate = core.slice(start);
        if (candidate === ':' || !candidate.includes(':'))
            continue;
        if (isIpAddress(candidate))
            return `${core.slice(0, start)}[IP скрыт]${trailing}`;
    }

    return run;
}

export function maskAddresses(message) {
    let result = String(message ?? '');

    result = result.replace(
        BRACKETED_ADDRESS,
        (match, inner) => {
            if (!isIpAddress(inner))
                return match;
            const port = match.slice(match.lastIndexOf(']') + 1);
            return `[IP скрыт]${port}`;
        },
    );

    result = result.replace(
        PREFIX_ADDRESS,
        (match, prefix, address) => {
            const {core, trailing} = splitTrailing(address);
            if (!isIpAddress(core))
                return match;
            return `${prefix}:[IP скрыт]${trailing}`;
        },
    );

    result = result.replace(ADDRESS_RUN, run => maskAddressRun(run));
    result = result.replace(IPV4_ADDRESS, '[IP скрыт]');

    return result;
}

export class WindscribeCli {
    constructor(binary = 'windscribe-cli', options = {}) {
        const {
            retryDelayMs = RETRY_DELAY_MS,
            maxRetries = MAX_RETRIES,
        } = options;
        this._binary = binary;
        this._retryDelayMs = retryDelayMs;
        this._maxRetries = maxRetries;
        this._queue = Promise.resolve();
        this._cancelled = false;
    }

    cancel() {
        this._cancelled = true;
    }

    run(args, timeoutSeconds = COMMAND_TIMEOUT_SECONDS) {
        if (this._cancelled)
            return Promise.reject(new Error('windscribe-cli queue cancelled'));
        const job = this._queue.catch(() => {}).then(() => {
            if (this._cancelled)
                throw new Error('windscribe-cli queue cancelled');
            return this._runWithRetry(args, timeoutSeconds);
        });
        this._queue = job.catch(() => {});
        return job;
    }

    _runWithRetry(args, timeoutSeconds) {
        const attempt = retries => {
            if (this._cancelled)
                return Promise.reject(new Error('windscribe-cli queue cancelled'));
            return this._run(args, timeoutSeconds).catch(error => {
            const busy = /already running/i.test(String(error.message || ''));
            if (busy && retries < this._maxRetries) {
                return new Promise(resolve => {
                    GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._retryDelayMs, () => {
                        resolve(attempt(retries + 1));
                        return GLib.SOURCE_REMOVE;
                    });
                });
            }
                throw error;
            });
        };
        return attempt(0);
    }

    _run(args, timeoutSeconds = COMMAND_TIMEOUT_SECONDS) {
        return new Promise((resolve, reject) => {
            let process;
            try {
                process = Gio.Subprocess.new(
                    [this._binary, ...args],
                    Gio.SubprocessFlags.STDOUT_PIPE |
                        Gio.SubprocessFlags.STDERR_PIPE,
                );
            } catch (error) {
                reject(error);
                return;
            }

            let settled = false;
            let timedOut = false;
            let timeoutId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT,
                timeoutSeconds,
                () => {
                    timeoutId = 0;
                    if (!settled) {
                        timedOut = true;
                        process.force_exit();
                    }
                    return GLib.SOURCE_REMOVE;
                },
            );

            process.communicate_utf8_async(null, null, (source, result) => {
                if (settled)
                    return;

                settled = true;
                if (timeoutId) {
                    GLib.Source.remove(timeoutId);
                    timeoutId = 0;
                }

                try {
                    if (timedOut) {
                        reject(new Error(maskAddresses(`windscribe-cli timed out after ${timeoutSeconds}s`)));
                        return;
                    }

                    const [ok, stdout, stderr] = source.communicate_utf8_finish(result);
                    const status = source.get_exit_status();
                    const output = {
                        ok: ok && status === 0,
                        status,
                        stdout: stdout ?? '',
                        stderr: stderr ?? '',
                    };

                    if (output.ok)
                        resolve(output);
                    else if (this._isEmptyList(args, output))
                        resolve(output);
                    else
                        reject(new Error(this._error(output)));
                } catch (error) {
                    reject(new Error(this._decodingError(source, error)));
                }
            });
        });
    }

    _decodingError(source, error) {
        const text = String(error?.message ?? error);
        if (!/invalid utf-8/i.test(text))
            return maskAddresses(text);
        const status = source.get_exit_status();
        return maskAddresses(`windscribe-cli exited with status ${status} (non-UTF-8 output)`);
    }

    _isEmptyList(args, output) {
        if (args[0] !== 'locations')
            return false;

        const text = output.stdout.trim();
        if (args[1] === 'fav')
            return /^(?:нет\s+избранн[а-яё]*|no\s+(?:favorites?|favourites?)\b)/i.test(text);
        if (args[1])
            return false;

        return /^(?:нет\s+(?:[а-яё]+\s+){0,2}локац[а-яё]*|no\s+(?:[a-z]+\s+){0,2}locations?\b)/i
            .test(text);
    }

    _error(result) {
        const message = result.stderr.trim() || result.stdout.trim();
        return maskAddresses(
            message || `windscribe-cli exited with status ${result.status}`,
        );
    }
}
