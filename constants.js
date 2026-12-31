export const PROTOCOLS = [
    'auto',
    'wireguard',
    'udp',
    'tcp',
    'stealth',
    'wstunnel',
];

export const KEY_LIMITS = [
    'keep',
    'delete',
];

export const PANEL_POSITIONS = [
    'center',
    'left',
    'right',
];

export function isKnownPanelPosition(key) {
    return PANEL_POSITIONS.includes(key);
}
