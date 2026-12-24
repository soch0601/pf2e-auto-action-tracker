/**
 * Localization helper module for PF2E Auto Action Tracker.
 * Wraps game.i18n.localize and game.i18n.format with module prefixing and fallback safety.
 */

const MODULE_PREFIX = "PF2E_ACTION_TRACKER";

function getI18n(): any {
    const g = typeof game !== "undefined" ? (game as any) : undefined;
    return g?.i18n ?? (globalThis as any).__AAT_TEST_I18N__;
}

function interpolateTemplate(template: string, data: Record<string, string | number | boolean | undefined>): string {
    return Object.entries(data).reduce(
        (acc, [k, v]) => acc.replace(new RegExp(`\\{${k}\\}`, "g"), String(v ?? "")),
        template
    );
}

/**
 * Localizes a key from the AAT's translation dictionary.
 * If key does not start with PF2E_ACTION_TRACKER, it will be automatically prefixed.
 * If data is provided, game.i18n.format is used; otherwise game.i18n.localize is used.
 * Returns the key string itself as fallback if game.i18n is not initialized or key is missing.
 */
export function translate(key: string, data?: Record<string, string | number | boolean | undefined>): string {
    const fullKey = key.startsWith(MODULE_PREFIX) ? key : `${MODULE_PREFIX}.${key}`;
    const i18n = getI18n();
    const testI18n = (globalThis as any).__AAT_TEST_I18N__;

    if (!i18n) {
        return data ? interpolateTemplate(fullKey, data) : fullKey;
    }

    if (data) {
        if (typeof i18n.format === "function") {
            const formatted = i18n.format(fullKey, data);
            if (formatted === fullKey && testI18n && i18n !== testI18n) {
                return testI18n.format(fullKey, data);
            }
            return formatted;
        }
        let raw = typeof i18n.localize === "function" ? i18n.localize(fullKey) : fullKey;
        if (raw === fullKey && testI18n && i18n !== testI18n) {
            raw = testI18n.localize(fullKey);
        }
        return interpolateTemplate(raw, data);
    }

    if (typeof i18n.localize === "function") {
        const res = i18n.localize(fullKey);
        if (res === fullKey && testI18n && i18n !== testI18n) {
            return testI18n.localize(fullKey);
        }
        return res;
    }

    return fullKey;
}

/**
 * Checks if a module translation key exists.
 */
export function hasTranslation(key: string): boolean {
    const fullKey = key.startsWith(MODULE_PREFIX) ? key : `${MODULE_PREFIX}.${key}`;
    const i18n = getI18n();
    if (!i18n || typeof i18n.has !== "function") {
        return false;
    }
    return i18n.has(fullKey);
}

import { resolveSystemI18nKey } from "./systemCompat.ts";

/**
 * Localizes a core PF2e/SF2e system key (e.g. "PF2E.Action.Strike" or "PF2E.Actions.Interact.Title").
 * Useful to avoid re-translating core actions and rules terms that the system already localizes.
 */
export function tSystem(systemKey: string, fallback?: string): string {
    const resolvedKey = resolveSystemI18nKey(systemKey);

    if (typeof game === "undefined" || !(game as any)?.i18n) {
        return fallback || resolvedKey;
    }

    const i18n = (game as any).i18n;

    if (i18n.has(resolvedKey)) {
        return i18n.localize(resolvedKey);
    }
    return fallback || resolvedKey;
}
