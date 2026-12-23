export const PROTOCOLS = [
    ['auto', 'Авто'],
    ['wireguard', 'WireGuard'],
    ['udp', 'OpenVPN UDP'],
    ['tcp', 'OpenVPN TCP'],
    ['stealth', 'Stealth'],
    ['wstunnel', 'WStunnel'],
];

export const KEY_LIMITS = [
    ['keep', 'Оставить старый ключ'],
    ['delete', 'Удалить старый ключ'],
];

export const PANEL_POSITIONS = [
    ['center', 'По центру (рядом с часами)'],
    ['left', 'Слева'],
    ['right', 'Справа'],
];

export function isKnownPanelPosition(key) {
    return PANEL_POSITIONS.some(([position]) => position === key);
}
