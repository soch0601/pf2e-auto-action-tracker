import { SettingsManager } from "../SettingsManager.ts";
import { getCombatants } from "../combatantHelpers.ts";
import { isAnimalCompanionActor } from "./animalCompanionCompat.ts";
import { isFamiliarActor } from "./familiarCompat.ts";
import { getSummonerInfoFromActor, isEidolonActor } from "./summonCompat.ts";

export const RIDEABLE_MODULE_ID = "Rideable";

/**
 * Checks if Mounts Tracking is enabled in settings and Rideable is active.
 */
export function isMountsTrackingEnabled(): boolean {
    return SettingsManager.isMountsTrackingEnabled();
}

/**
 * Reads Rideable's `RidersFlag` array from a mount TokenDocument.
 */
export function getRideableRiderIds(mountTokenDoc: any): string[] {
    if (!mountTokenDoc) return [];
    const raw =
        mountTokenDoc.getFlag?.(RIDEABLE_MODULE_ID, "RidersFlag") ??
        mountTokenDoc.flags?.[RIDEABLE_MODULE_ID]?.RidersFlag;
    if (!Array.isArray(raw)) return [];
    return raw.filter((id): id is string => typeof id === "string" && id.length > 0);
}

function doesRiderIdMatchToken(riderId: string, tokenDoc: any): boolean {
    if (!riderId || !tokenDoc) return false;
    if (tokenDoc.id && riderId === tokenDoc.id) return true;
    if (tokenDoc.uuid && riderId === tokenDoc.uuid) return true;
    if (tokenDoc.id && riderId.includes(".") && riderId.endsWith(`.${tokenDoc.id}`)) return true;
    return false;
}

function getSceneTokenDocsForMount(combat?: any): any[] {
    const scene =
        combat?.scene ??
        (globalThis as any).canvas?.scene ??
        (globalThis as any).game?.scenes?.active;

    const tokens = scene?.tokens;
    if (tokens) {
        if (Array.isArray(tokens)) return tokens;
        if (Array.isArray(tokens.contents)) return tokens.contents;
        if (typeof tokens.values === "function") return Array.from(tokens.values());
    }

    const placeables = (globalThis as any).canvas?.tokens?.placeables;
    if (Array.isArray(placeables)) {
        return placeables.map((p: any) => p.document ?? p).filter(Boolean);
    }

    return [];
}

/**
 * Finds the rider combatant in `combat` currently riding `mountTokenDoc` via Rideable.
 */
export function findRiderCombatantForMount(mountTokenDoc: any, combat?: any): any | undefined {
    const riderIds = getRideableRiderIds(mountTokenDoc);
    if (riderIds.length === 0) return undefined;

    const activeCombat = combat ?? (globalThis as any).game?.combat;
    if (!activeCombat) return undefined;

    const combatants = getCombatants(activeCombat);
    return combatants.find((c: any) => {
        if (!c || c.isVirtualMinion) return false;
        const cToken = c.token ?? c.tokenDoc ?? (c.tokenId ? { id: c.tokenId } : undefined);
        if (!cToken) return false;
        if (mountTokenDoc.id && cToken.id === mountTokenDoc.id) return false;
        return riderIds.some(rid => doesRiderIdMatchToken(rid, cToken));
    });
}

/**
 * Checks if `riderTokenDoc` is currently mounted on any token in the scene via Rideable.
 */
export function isRiderMounted(riderTokenDoc: any, combat?: any): boolean {
    if (!isMountsTrackingEnabled() || !riderTokenDoc) return false;
    const tokenDocs = getSceneTokenDocsForMount(combat);
    for (const tokenDoc of tokenDocs) {
        if (!tokenDoc || (riderTokenDoc.id && tokenDoc.id === riderTokenDoc.id)) continue;
        const riderIds = getRideableRiderIds(tokenDoc);
        if (riderIds.some(rid => doesRiderIdMatchToken(rid, riderTokenDoc))) {
            return true;
        }
    }
    return false;
}

/**
 * Checks if `mountTokenDoc` is currently carrying at least one rider.
 */
export function isTokenCurrentlyMount(mountTokenDoc: any): boolean {
    if (!isMountsTrackingEnabled() || !mountTokenDoc) return false;
    return getRideableRiderIds(mountTokenDoc).length > 0;
}

/**
 * Checks if an actor/token is an eligible currently-mounted Mount.
 * Supports both Animal Companions (with or without `mount` trait) and regular NPC mounts while mounted.
 */
export function isEligibleMountActor(actor: any, tokenDoc?: any, combat?: any): boolean {
    if (!isMountsTrackingEnabled() || !actor || !tokenDoc) return false;
    if (actor.type === "character" && !isAnimalCompanionActor(actor, tokenDoc)) return false;
    if (isFamiliarActor(actor) || isEidolonActor(actor)) return false;

    const summonerInfo = getSummonerInfoFromActor(actor, tokenDoc);
    if (summonerInfo?.id || summonerInfo?.uuid) return false;

    const riderIds = getRideableRiderIds(tokenDoc);
    if (riderIds.length === 0) return false;

    const activeCombat = combat ?? (globalThis as any).game?.combat;
    if (activeCombat) {
        return Boolean(findRiderCombatantForMount(tokenDoc, activeCombat));
    }

    return true;
}

/**
 * Checks if a mount token is currently controlled (ridden) by `controllerCombatant`.
 */
export function isMountControlledByCombatant(
    actor: any,
    controllerCombatant: any,
    combat?: any,
    tokenDoc?: any
): boolean {
    if (!isEligibleMountActor(actor, tokenDoc, combat) || !controllerCombatant) return false;
    const rider = findRiderCombatantForMount(tokenDoc, combat);
    return Boolean(rider && rider.id === controllerCombatant.id);
}

const prevRideableRidersMap = new Map<string, string[]>();

/**
 * Checks whether a TokenDocument update modifies Rideable's `RidersFlag`.
 */
export function hasRideableRidersUpdate(update: any): boolean {
    const rideableFlags = update?.flags?.[RIDEABLE_MODULE_ID];
    if (!rideableFlags || typeof rideableFlags !== "object") return false;
    return "RidersFlag" in rideableFlags || "-=RidersFlag" in rideableFlags;
}

/**
 * Snapshots the current `RidersFlag` on a token before an update applies.
 */
export function capturePrevRideableRiders(tokenDoc: any): void {
    if (!tokenDoc?.id) return;
    prevRideableRidersMap.set(tokenDoc.id, getRideableRiderIds(tokenDoc));
}

function findCombatantByRiderId(riderId: string, mountTokenDoc: any, combat?: any): any | undefined {
    const activeCombat = combat ?? (globalThis as any).game?.combat;
    if (!activeCombat) return undefined;
    const combatants = getCombatants(activeCombat);
    return combatants.find((c: any) => {
        if (!c || c.isVirtualMinion) return false;
        const cToken = c.token ?? c.tokenDoc ?? (c.tokenId ? { id: c.tokenId } : undefined);
        if (!cToken) return false;
        if (mountTokenDoc?.id && cToken.id === mountTokenDoc.id) return false;
        return doesRiderIdMatchToken(riderId, cToken);
    });
}

/**
 * Computes which rider combatants were added or removed by a Rideable `RidersFlag` update.
 */
export function diffRideableRidersUpdate(
    mountTokenDoc: any,
    combat?: any
): { addedCombatants: any[]; removedCombatants: any[] } {
    const empty = { addedCombatants: [], removedCombatants: [] };
    if (!mountTokenDoc?.id) return empty;

    const prevRiders = prevRideableRidersMap.get(mountTokenDoc.id) ?? [];
    prevRideableRidersMap.delete(mountTokenDoc.id);
    const nextRiders = getRideableRiderIds(mountTokenDoc);

    const addedIds = nextRiders.filter(id => !prevRiders.includes(id));
    const removedIds = prevRiders.filter(id => !nextRiders.includes(id));

    const addedCombatants = addedIds
        .map(id => findCombatantByRiderId(id, mountTokenDoc, combat))
        .filter(Boolean);
    const removedCombatants = removedIds
        .map(id => findCombatantByRiderId(id, mountTokenDoc, combat))
        .filter(Boolean);

    return { addedCombatants, removedCombatants };
}
