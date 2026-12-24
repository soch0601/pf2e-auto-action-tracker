/**
 * System compatibility helpers for supporting both Pathfinder 2e (pf2e) and Starfinder 2e (sf2e).
 */

export type SystemNamespace = "pf2e" | "sf2e";

/**
 * Returns the active Foundry system ID (defaults to "pf2e" in unit test environments).
 */
export function getSystemId(): string {
    return (typeof game !== "undefined" ? (game as any)?.system?.id : undefined) || "pf2e";
}

/**
 * Returns true if the active Foundry system is Starfinder 2e ("sf2e").
 */
export function isSF2e(): boolean {
    return getSystemId() === "sf2e";
}

/**
 * Returns the CONFIG namespace key ("SF2E" or "PF2E") present on global CONFIG.
 */
export function getSystemConfigKey(): "SF2E" | "PF2E" {
    const cfg = typeof CONFIG !== "undefined" ? (CONFIG as any) : undefined;
    if (isSF2e() && cfg?.SF2E) {
        return "SF2E";
    }
    return "PF2E";
}

/**
 * Returns the global game namespace key ("sf2e" or "pf2e") present on global `game`.
 */
export function getSystemGlobalKey(): SystemNamespace {
    const g = typeof game !== "undefined" ? (game as any) : undefined;
    if (isSF2e() && g?.sf2e) {
        return "sf2e";
    }
    return "pf2e";
}

/**
 * Returns the flag namespace ("sf2e" or "pf2e") for a document, preferring its existing flags
 * and falling back to the active system ID.
 */
export function getSystemFlagsNamespace(doc?: any): SystemNamespace {
    const sysId = getSystemId();
    if (doc?.flags) {
        if (doc.flags[sysId] !== undefined) {
            return sysId === "sf2e" ? "sf2e" : "pf2e";
        }
        if (doc.flags.sf2e !== undefined) return "sf2e";
        if (doc.flags.pf2e !== undefined) return "pf2e";
    }
    return sysId === "sf2e" ? "sf2e" : "pf2e";
}

/**
 * Reads system flags (`flags.pf2e` or `flags.sf2e`) from a Foundry document (e.g. ChatMessage, Actor, Item).
 */
export function getSystemFlags(doc: any): any {
    if (!doc?.flags) return undefined;
    const sysId = getSystemId();
    if (doc.flags[sysId] !== undefined) return doc.flags[sysId];
    return sysId === "sf2e" ? doc.flags.pf2e : doc.flags.sf2e;
}

/**
 * Checks whether a document update payload touches system flags (`flags.pf2e` or `flags.sf2e`).
 */
export function hasSystemFlagsUpdate(updateData: any): boolean {
    return Boolean(updateData?.flags?.pf2e || updateData?.flags?.sf2e);
}

/**
 * Resolves a system localization key (e.g. "PF2E.Actions.Stride"), preferring "SF2E.*" when
 * running in SF2e and that key exists in `game.i18n`, otherwise returning the original key.
 */
export function resolveSystemI18nKey(systemKey: string): string {
    if (isSF2e() && systemKey.startsWith("PF2E.")) {
        const sf2eKey = `SF2E.${systemKey.slice(5)}`;
        const i18n = typeof game !== "undefined" ? (game as any)?.i18n : undefined;
        if (i18n?.has?.(sf2eKey)) {
            return sf2eKey;
        }
    }
    return systemKey;
}
