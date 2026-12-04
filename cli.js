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

    if (!core.includes(':') || !isIpAddress(core))
        return run;

    return `[IP скрыт]${trailing}`;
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
            const gap = match.slice(prefix.length, match.length - address.length);
            return `${prefix}${gap}[IP скрыт]${trailing}`;
        },
    );

    result = result.replace(ADDRESS_RUN, run => maskAddressRun(run));
    result = result.replace(IPV4_ADDRESS, match => isIpAddress(match) ? '[IP скрыт]' : match);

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
        this._timeoutId = 0;
        this._retryId = 0;
        this._retryReject = null;
        this._process = null;
        this._cancelCurrent = null;
    }

    cancel() {
        this._cancelled = true;

        if (this._retryId) {
            GLib.Source.remove(this._retryId);
            this._retryId = 0;
        }

        if (this._retryReject) {
            const rejectRetry = this._retryReject;
            this._retryReject = null;
            rejectRetry(new Error('windscribe-cli queue cancelled'));
        }

        if (this._cancelCurrent)
            this._cancelCurrent();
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
                return new Promise((resolve, reject) => {
                    this._retryReject = reject;
                    this._retryId = GLib.timeout_add(
                        GLib.PRIORITY_DEFAULT,
                        this._retryDelayMs,
                        () => {
                            this._retryId = 0;
                            this._retryReject = null;
                            resolve(attempt(retries + 1));
                            return GLib.SOURCE_REMOVE;
                        },
                    );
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
            let cancelled = false;
            const started = GLib.get_monotonic_time();
            this._process = process;
            this._cancelCurrent = () => {
                if (settled)
                    return;
                cancelled = true;
                try {
                    process.force_exit();
                } catch (ignored) {
                }
                finish(new Error('windscribe-cli queue cancelled'));
            };

            const finish = error => {
                if (settled)
                    return;
                settled = true;
                if (this._timeoutId) {
                    GLib.Source.remove(this._timeoutId);
                    this._timeoutId = 0;
                }
                if (this._process === process) {
                    this._process = null;
                    this._cancelCurrent = null;
                }
                if (error)
                    reject(error);
            };

            this._timeoutId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT,
                timeoutSeconds,
                () => {
                    this._timeoutId = 0;
                    if (settled)
                        return GLib.SOURCE_REMOVE;
                    timedOut = true;
                    const elapsed = Math.max(
                        timeoutSeconds,
                        Math.round((GLib.get_monotonic_time() - started) / 1e6),
                    );
                    const error = new Error(maskAddresses(
                        `windscribe-cli timed out after ${timeoutSeconds}s`,
                    ));
                    try {
                        process.force_exit();
                    } catch (ignored) {
                    }
                    finish(error);
                    return GLib.SOURCE_REMOVE;
                },
            );

            process.communicate_utf8_async(null, null, (source, result) => {
                if (settled)
                    return;

                try {
                    if (timedOut || cancelled)
                        return;

                    const [ok, stdout, stderr] = source.communicate_utf8_finish(result);
                    const failed = source.get_if_exited() ? source.get_exit_status() : 1;
                    const status = failed;
                    const output = {
                        ok: ok && status === 0,
                        status,
                        stdout: stdout ?? '',
                        stderr: stderr ?? '',
                    };

                    if (output.ok || this._isEmptyList(args, output)) {
                        finish(null);
                        resolve(output);
                    } else {
                        finish(new Error(this._error(output)));
                    }
                } catch (error) {
                    finish(new Error(this._decodingError(source, error)));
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

        const text = (output.stdout || output.stderr).trim();
        if (args[1] === 'fav')
            return /^(?:нет\s+(?:избранн|локац)[а-яё]*|no\s+(?:favorites?|favourites?|locations?)\b)/i.test(text);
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
