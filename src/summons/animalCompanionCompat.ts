import { SettingsManager } from "../SettingsManager.ts";
import { getCombatants } from "../combatantHelpers.ts";
import { logInfo, logWarn } from "../logger.ts";
import {
    getSummonerInfoFromActor,
    isEidolonActor,
    isEligibleSummonedMinionActor
} from "./summonCompat.ts";

const warnedOwnershipKeys = new Set<string>();

/**
 * Checks if Animal Companions Tracking is enabled in settings.
 */
export function isAnimalCompanionsTrackingEnabled(): boolean {
    return SettingsManager.isAnimalCompanionsTrackingEnabled();
}

/**
 * Clears cached ownership warnings (e.g., on combat start / combat delete).
 */
export function clearOwnerWarningCache(combatId?: string | null): void {
    if (!combatId) {
        warnedOwnershipKeys.clear();
        return;
    }
    const prefix = `${combatId}:`;
    for (const key of Array.from(warnedOwnershipKeys)) {
        if (key.startsWith(prefix)) {
            warnedOwnershipKeys.delete(key);
        }
    }
}

function warnOwnerIssueOnce(combatId: string | undefined, actorId: string | undefined, message: string): void {
    const key = `${combatId || "global"}:${actorId || "unknown"}:${message}`;
    if (warnedOwnershipKeys.has(key)) return;
    warnedOwnershipKeys.add(key);
    logWarn(message);
}

/**
 * Checks if an actor is an Animal Companion (has the 'minion' trait or animal-companion class,
 * and is neither an Eidolon nor a PF2e Summons Assistant summoned creature).
 */
export function isAnimalCompanionActor(actor: any, tokenDoc?: any): boolean {
    if (!actor) return false;
    if (actor.type === "familiar") return false;
    if (isEidolonActor(actor)) return false;

    const summonerInfo = getSummonerInfoFromActor(actor, tokenDoc);
    if (summonerInfo?.id || summonerInfo?.uuid) return false;

    if (actor.class?.slug === "animal-companion") return true;

    const traits: string[] = actor.system?.traits?.value ?? [];
    return Array.isArray(traits) && traits.includes("minion");
}

/**
 * Checks if Animal Companions Tracking is enabled and the actor is an eligible Animal Companion.
 */
export function isEligibleAnimalCompanionActor(actor: any, tokenDoc?: any): boolean {
    if (!isAnimalCompanionsTrackingEnabled() || !actor) return false;
    return isAnimalCompanionActor(actor, tokenDoc);
}

/**
 * Determines whether an Animal Companion is Mature or higher (Nimble, Savage, Indomitable, Specialized).
 * Mature+ animal companions receive 1 free Stride/Strike action on their controller's turn if not Commanded.
 */
export function isMatureAnimalCompanion(actor: any): boolean {
    if (!actor) return false;

    const itemsRaw = actor.items;
    const items: any[] = Array.isArray(itemsRaw)
        ? itemsRaw
        : (itemsRaw?.contents ?? (typeof itemsRaw?.values === "function" ? Array.from(itemsRaw.values()) : []));

    const matureKeywords = ["mature", "nimble", "savage", "indomitable", "specialized"];

    for (const item of items) {
        if (!item) continue;
        const itemType = item.type;
        if (itemType && itemType !== "feat" && itemType !== "feature") continue;

        const slug = (item.slug || item.system?.slug || "").toLowerCase();
        const name = (item.name || "").toLowerCase();

        if (slug.includes("young") || name.includes("young animal companion")) continue;

        if (matureKeywords.some(kw => slug.includes(kw) || name.includes(kw))) {
            return true;
        }
    }

    return false;
}

function getAllUsers(): any[] {
    const users = (globalThis as any).game?.users;
    if (!users) return [];
    if (Array.isArray(users)) return users;
    if (Array.isArray(users.contents)) return users.contents;
    if (typeof users.values === "function") return Array.from(users.values());
    return [];
}

/**
 * Detects the single controlling non-GM owner user and their controller combatant in `combat`.
 * Priority:
 *  1. Non-GM Players / Trusted Players with OWNER permission (role < ASSISTANT).
 *  2. Assistant GMs with OWNER permission (role === ASSISTANT) if no Player owns it.
 *  3. GMs (role >= GAMEMASTER) are always excluded.
 *  - If 0 owners: returns undefined (excluded).
 *  - If 2+ owners at the active tier (or 2+ controller combatants owned by that user): logs a warning and returns undefined.
 * 
 * Note - feature request to upgrade this later - better detection or manual assigning?
 */
export function detectOwner(
    actor: any,
    combat?: any,
    options?: { preferSummoner?: boolean }
): { user: any; controllerCombatant: any } | undefined {
    if (!actor) return undefined;
    const activeCombat = combat ?? (globalThis as any).game?.combat;
    if (!activeCombat) return undefined;

    const INHERIT_LEVEL = (globalThis as any).CONST?.DOCUMENT_OWNERSHIP_LEVELS?.INHERIT ?? -1;
    const OWNER_LEVEL = (globalThis as any).CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
    const ASSISTANT_ROLE = (globalThis as any).CONST?.USER_ROLES?.ASSISTANT ?? 3;
    const GM_ROLE = (globalThis as any).CONST?.USER_ROLES?.GAMEMASTER ?? 4;

    const getEffectiveOwnership = (ownershipObj: Record<string, number> | undefined, userId: string): number => {
        const defaultLevel = ownershipObj?.default ?? 0;
        const raw = ownershipObj?.[userId];
        return (raw === undefined || raw === INHERIT_LEVEL) ? defaultLevel : raw;
    };

    const ownership = actor.ownership ?? {};
    const users = getAllUsers();

    const playerOwners: any[] = [];
    const assistantOwners: any[] = [];

    for (const user of users) {
        if (!user?.id) continue;
        const role = typeof user.role === "number" ? user.role : 1;
        if (role >= GM_ROLE) continue; // Always exclude GM

        const level = getEffectiveOwnership(ownership, user.id);
        if (level < OWNER_LEVEL) continue;

        if (role < ASSISTANT_ROLE) {
            playerOwners.push(user);
        } else {
            assistantOwners.push(user);
        }
    }

    let ownerUser: any;
    if (playerOwners.length === 1) {
        ownerUser = playerOwners[0];
    } else if (playerOwners.length > 1) {
        warnOwnerIssueOnce(
            activeCombat.id,
            actor.id,
            `Animal Companion "${actor.name || actor.id}" has ${playerOwners.length} player owners (${playerOwners.map(u => u.name || u.id).join(", ")}). Excluding from tracker.`
        );
        return undefined;
    } else if (assistantOwners.length === 1) {
        ownerUser = assistantOwners[0];
    } else if (assistantOwners.length > 1) {
        warnOwnerIssueOnce(
            activeCombat.id,
            actor.id,
            `Animal Companion "${actor.name || actor.id}" has ${assistantOwners.length} assistant GM owners (${assistantOwners.map(u => u.name || u.id).join(", ")}). Excluding from tracker.`
        );
        return undefined;
    } else {
        const key = `${activeCombat.id || "global"}:${actor.id || "unknown"}:no-owner`;
        if (!warnedOwnershipKeys.has(key)) {
            warnedOwnershipKeys.add(key);
            logInfo(`detectOwner | Animal Companion "${actor.name || actor.id}" has 0 non-GM owners (player or assistant GM). Excluding from tracker.`);
        }
        return undefined;
    }

    const combatants = getCombatants(activeCombat);
    const matchingControllers = combatants.filter((c: any) => {
        const cActor = c?.actor;
        if (!cActor || cActor.id === actor.id) return false;
        if (cActor.type === "familiar" || isEidolonActor(cActor) || isAnimalCompanionActor(cActor) || isEligibleSummonedMinionActor(cActor)) return false;
        return getEffectiveOwnership(cActor.ownership, ownerUser.id) >= OWNER_LEVEL;
    });

    if (matchingControllers.length === 1) {
        return { user: ownerUser, controllerCombatant: matchingControllers[0] };
    }

    if (matchingControllers.length > 1 && options?.preferSummoner) {
        const summoners = matchingControllers.filter((c: any) => c?.actor?.class?.slug === "summoner");
        if (summoners.length === 1) {
            return { user: ownerUser, controllerCombatant: summoners[0] };
        }
    }

    if (matchingControllers.length > 1) {
        warnOwnerIssueOnce(
            activeCombat.id,
            actor.id,
            `Owner "${ownerUser.name || ownerUser.id}" of Animal Companion "${actor.name || actor.id}" controls ${matchingControllers.length} combatants in combat. Excluding from tracker.`
        );
    } else {
        const key = `${activeCombat.id || "global"}:${actor.id || "unknown"}:no-controller`;
        if (!warnedOwnershipKeys.has(key)) {
            warnedOwnershipKeys.add(key);
            logInfo(`detectOwner | Owner "${ownerUser.name || ownerUser.id}" of Animal Companion "${actor.name || actor.id}" has no non-minion combatant in the current combat. Excluding from tracker.`);
        }
    }

    return undefined;
}

/**
 * Checks if an Animal Companion actor is controlled by the specified combatant via detectOwner().
 */
export function isAnimalCompanionControlledByCombatant(
    actor: any,
    controllerCombatant: any,
    combat?: any,
    tokenDoc?: any
): boolean {
    if (!isEligibleAnimalCompanionActor(actor, tokenDoc) || !controllerCombatant) return false;
    const detected = detectOwner(actor, combat);
    return Boolean(detected && detected.controllerCombatant?.id === controllerCombatant.id);
}
