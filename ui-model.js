import {stringsFor} from './i18n.js';


export const MIN_POLL_INTERVAL = 5;
export const MAX_POLL_INTERVAL = 3600;

export function clampPollInterval(value) {
    const number = Number(value);
    if (!Number.isFinite(number))
        return MIN_POLL_INTERVAL;
    return Math.min(MAX_POLL_INTERVAL, Math.max(MIN_POLL_INTERVAL, Math.trunc(number)));
}

export function statusSummary(status, strings = stringsFor('ru')) {
    const value = status ?? {};
    const parts = [];
    if (value.connected)
        parts.push(`${strings.connected}: ${value.location || '…'}`);
    else
        parts.push(strings.disconnected);
    if (value.protocol)
        parts.push(value.protocol);
    if (value.connected && value.ip)
        parts.push(`IP ${value.ip}`);
    if (value.loggedIn === false)
        parts.push(strings.notLoggedIn);
    return parts.join('  ·  ');
}

export function toggleLabel(status, busy = false, strings = stringsFor('ru')) {
    if (busy)
        return strings.working;
    return status?.connected ? strings.disconnect : strings.connect;
}

export function shouldShowRotate(status) {
    return status?.connected === true;
}

export function shouldShowLogin(status) {
    return status?.loggedIn === false;
}

export function iconKind(status) {
    return status?.connected ? 'connected' : 'disconnected';
}

export function shouldApplyFirewall(status, itemState, pending) {
    if (!status || pending > 0)
        return false;
    return itemState !== status.firewallOn;
}

export function shouldNotifyConnected({busy, succeeded, status} = {}) {
    return !busy && succeeded === true && status?.connected === true;
}

export function shortError(error, strings = stringsFor('ru')) {
    return String(error?.message ?? error ?? '').split('\n').filter(Boolean).pop() ||
        strings.unknownError;
}

export function connectArgs(protocol, target) {
    const args = ['connect', target];
    if (protocol && protocol !== 'auto')
        args.push(protocol);
    return args;
}

export function shouldBlockConnect(busy) {
    return busy === true;
}

export function isLocationAvailable(location) {
    const value = location ?? {};
    return value.pro !== true && value.disabled !== true;
}

export function locationBadge(location, strings = stringsFor('ru')) {
    const value = location ?? {};
    if (value.pro === true)
        return 'Pro';
    if (value.disabled === true)
        return strings.unavailable;
    return '';
}

export function formatLocationLabel(location) {
    if (location.city)
        return `${location.city} — ${location.nickname}`;
    return location.nickname;
}

export function groupLocationsByRegion(locations, strings = stringsFor('ru')) {
    const byRegion = new Map();
    const fallback = strings.other;
    for (const location of locations ?? []) {
        const region = location.region || fallback;
        if (!byRegion.has(region))
            byRegion.set(region, []);
        byRegion.get(region).push(location);
    }
    return [...byRegion.keys()]
        .sort((a, b) => {
            if (a === fallback)
                return 1;
            if (b === fallback)
                return -1;
            return a.localeCompare(b);
        })
        .map(region => [region, byRegion.get(region)]);
}

export const ERROR_VISIBLE_MS = 5000;

export function favoriteKey(location) {
    const value = location ?? {};
    return JSON.stringify([
        String(value.region ?? ''),
        String(value.city ?? ''),
        String(value.nickname ?? ''),
    ]);
}

function matchesFavorite(location, favoriteKeys) {
    return favoriteKeys.has(favoriteKey(location)) || favoriteKeys.has(location.full);
}

export function shouldShowError(errorUntil, now) {
    if (!Number.isFinite(errorUntil) || errorUntil === 0)
        return false;
    return Number(now) < errorUntil;
}

export function localFavoriteLocations(locations, favoriteKeys) {
    const local = new Map();
    for (const location of locations ?? []) {
        if (matchesFavorite(location, favoriteKeys))
            local.set(location.full, location);
    }
    return [...local.values()];
}

function sameServer(location, locals) {
    const city = location.city || location.region;
    if (!city)
        return false;
    return locals.some(local => local.nickname === location.nickname &&
        (local.city === city || local.region === city));
}

export function accountOnlyFavorites(favorites, localLocations, favoriteKeys) {
    const locals = localLocations ?? [];
    return (favorites ?? []).filter(location =>
        !matchesFavorite(location, favoriteKeys) && !sameServer(location, locals));
}
