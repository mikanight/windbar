export const PROTOCOLS = [
    ['auto', 'Авто'],
    ['wireguard', 'WireGuard'],
    ['udp', 'OpenVPN UDP'],
    ['tcp', 'OpenVPN TCP'],
    ['stealth', 'Stealth'],
    ['wstunnel', 'WStunnel'],
];

export const PANEL_POSITIONS = [
    ['center', 'По центру (рядом с часами)'],
    ['left', 'Слева'],
    ['right', 'Справа'],
];

export function isKnownPanelPosition(key) {
    return PANEL_POSITIONS.some(([position]) => position === key);
}
