import {SUPPORTED_LANGUAGES, detectLanguage, stringsFor} from './i18n.js';
import {createRunner} from './test-helpers.js';

const runner = createRunner();
const {test, check, equals} = runner;

function flattenKeys(value, prefix = '') {
    const keys = [];
    for (const [key, child] of Object.entries(value)) {
        const path = prefix ? `${prefix}.${key}` : key;
        if (child && typeof child === 'object')
            keys.push(...flattenKeys(child, path));
        else
            keys.push(path);
    }
    return keys.sort();
}

test('i18n: определяет русский и английский по локали пользователя', () => {
    equals(SUPPORTED_LANGUAGES, ['ru', 'en'], 'supported languages');
    equals(detectLanguage(['ru_RU.UTF-8', 'ru_RU', 'ru', 'C']), 'ru', 'ru locale');
    equals(detectLanguage(['en_US.UTF-8', 'en_US', 'en', 'C']), 'en', 'en locale');
    equals(detectLanguage(['ru-RU']), 'ru', 'ru hyphen');
    equals(detectLanguage(['en-US']), 'en', 'en hyphen');
    equals(detectLanguage(['de_DE.UTF-8', 'de', 'C']), 'en', 'unsupported locale falls back to en');
    equals(detectLanguage(['C']), 'en', 'C locale');
    equals(detectLanguage(['C.UTF-8']), 'en', 'C.UTF-8 locale');
    equals(detectLanguage([]), 'en', 'empty list');
    equals(detectLanguage(null), 'en', 'null');
    equals(detectLanguage('ru_RU.UTF-8'), 'ru', 'single locale string');
});

test('i18n: оба словаря содержат одинаковые ключи и не пусты', () => {
    const ru = stringsFor('ru');
    const en = stringsFor('en');
    equals(flattenKeys(ru), flattenKeys(en), 'dictionary keys match');
    for (const key of flattenKeys(ru)) {
        const value = key.split('.').reduce((node, part) => node[part], ru);
        const english = key.split('.').reduce((node, part) => node[part], en);
        check(typeof value === 'string' && value.length > 0, `ru ${key}`);
        check(typeof english === 'string' && english.length > 0, `en ${key}`);
        if (key !== 'ipHidden')
            check(!/[А-Яа-яЁё]/.test(english), `en ${key} has no Cyrillic`);
    }
});

test('i18n: английские и русские строки интерфейса различаются', () => {
    const ru = stringsFor('ru');
    const en = stringsFor('en');
    equals(ru.locations, 'Локации', 'ru locations');
    equals(en.locations, 'Locations', 'en locations');
    equals(ru.connect, 'Подключить', 'ru connect');
    equals(en.connect, 'Connect', 'en connect');
    equals(ru.protocols.auto, 'Авто', 'ru auto protocol');
    equals(en.protocols.auto, 'Auto', 'en auto protocol');
    equals(ru.keyLimits.keep, 'Оставить старый ключ', 'ru keep key');
    equals(en.keyLimits.keep, 'Keep the old key', 'en keep key');
    equals(ru.panelPositions.center, 'По центру (рядом с часами)', 'ru center');
    equals(en.panelPositions.center, 'Center (next to the clock)', 'en center');
    equals(stringsFor('fr'), en, 'unknown language falls back to English');
});

runner.finish('i18n');
