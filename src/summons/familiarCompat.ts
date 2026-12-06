import { SettingsManager } from "../SettingsManager.ts";
import { getCombatants } from "../combatantHelpers.ts";
import { detectOwner } from "./animalCompanionCompat.ts";

/**
 * Checks if Familiars Tracking is enabled in settings.
 */
export function isFamiliarsTrackingEnabled(): boolean {
    return SettingsManager.isFamiliarsTrackingEnabled();
}

/**
 * Checks if an actor is a PF2e Familiar (`actor.type === "familiar"`).
 */
export function isFamiliarActor(actor: any): boolean {
    return Boolean(actor && actor.type === "familiar");
}

/**
 * Checks if Familiars Tracking is enabled and the actor is an eligible Familiar.
 */
export function isEligibleFamiliarActor(actor: any, _tokenDoc?: any): boolean {
    if (!isFamiliarsTrackingEnabled() || !actor) return false;
    return isFamiliarActor(actor);
}

/**
 * Determines whether a Familiar has the Independent ability, which grants
 * 1 free action at the start of its master's turn if not Commanded.
 */
export function isIndependentFamiliar(actor: any): boolean {
    if (!actor) return false;

    const itemsRaw = actor.items;
    const items: any[] = Array.isArray(itemsRaw)
        ? itemsRaw
        : (itemsRaw?.contents ?? (typeof itemsRaw?.values === "function" ? Array.from(itemsRaw.values()) : []));

    for (const item of items) {
        if (!item) continue;
        const itemType = item.type;
        if (itemType && itemType !== "action" && itemType !== "feat" && itemType !== "feature" && itemType !== "effect") {
            continue;
        }

        const slug = (item.slug || item.system?.slug || "").toLowerCase();
        const name = (item.name || "").toLowerCase().trim();
        if (slug === "independent" || name === "independent" || slug.includes("independent")) {
            return true;
        }
    }

    return false;
}

/**
 * Finds the controlling combatant for a Familiar in `combat`.
 * Checks PF2e's native `actor.master` reference first, then falls back to `detectOwner()`.
 */
export function findFamiliarController(actor: any, combat?: any): any | undefined {
    if (!isFamiliarActor(actor)) return undefined;
    const activeCombat = combat ?? (globalThis as any).game?.combat;
    if (!activeCombat) return undefined;

    const masterId = actor.master?.id ?? actor.system?.master?.id;
    if (masterId) {
        const combatants = getCombatants(activeCombat);
        const masterCombatant = combatants.find((c: any) => !c.isVirtualMinion && c?.actor?.id === masterId);
        if (masterCombatant) return masterCombatant;
    }

    return detectOwner(actor, activeCombat)?.controllerCombatant;
}

/**
 * Checks if a Familiar actor is controlled by the specified combatant.
 */
export function isFamiliarControlledByCombatant(
    actor: any,
    controllerCombatant: any,
    combat?: any,
    tokenDoc?: any
): boolean {
    if (!isEligibleFamiliarActor(actor, tokenDoc) || !controllerCombatant) return false;
    const controller = findFamiliarController(actor, combat);
    return Boolean(controller && controller.id === controllerCombatant.id);
}
