import { SettingsManager } from "../SettingsManager.ts";
import { getCombatants } from "../combatantHelpers.ts";
import { detectOwner } from "./animalCompanionCompat.ts";
import { getSummonerInfoFromActor, isEidolonActor } from "./summonCompat.ts";

/**
 * Checks if Eidolon Tracking is enabled in settings (and PF2e Companion Compendia is active).
 */
export function isEidolonTrackingEnabled(): boolean {
    return SettingsManager.isEidolonTrackingEnabled();
}

/**
 * Checks if Eidolon Tracking is enabled and the actor is an Eidolon.
 */
export function isEligibleEidolonActor(actor: any, _tokenDoc?: any): boolean {
    if (!isEidolonTrackingEnabled() || !actor) return false;
    return isEidolonActor(actor);
}

/**
 * Extracts a master/summoner actor reference from PF2e Toolbelt Shared Data flags if present.
 */
function getToolbeltMasterRef(actor: any): string | undefined {
    const tb = actor?.getFlag?.("pf2e-toolbelt", "sharedData")
        ?? actor?.flags?.["pf2e-toolbelt"]?.sharedData
        ?? actor?.getFlag?.("pf2e-toolbelt", "share")
        ?? actor?.flags?.["pf2e-toolbelt"]?.share;

    if (typeof tb?.master === "string" && tb.master) return tb.master;
    if (typeof tb?.masterUuid === "string" && tb.masterUuid) return tb.masterUuid;
    if (typeof tb?.masterId === "string" && tb.masterId) return tb.masterId;
    return undefined;
}

function matchCombatantByActorRef(combat: any, ref: { id?: string; uuid?: string }): any | undefined {
    const combatants = getCombatants(combat);
    return combatants.find((c: any) => {
        if (!c || c.isVirtualMinion) return false;
        const cActor = c.actor;
        if (!cActor || isEidolonActor(cActor)) return false;
        const cActorId = c.actorId ?? cActor.id;
        const cActorUuid = cActor.uuid;
        if (ref.id && cActorId === ref.id) return true;
        if (ref.uuid && cActorUuid === ref.uuid) return true;
        if (ref.id && cActorUuid?.endsWith(`.${ref.id}`)) return true;
        if (ref.uuid && cActorId && ref.uuid.endsWith(`.${cActorId}`)) return true;
        return false;
    });
}

/**
 * Finds the Summoner controller combatant in `combat` for an Eidolon actor/token.
 * Priority:
 *  1. Explicit summoner flag / PF2e Summons Assistant summoner info.
 *  2. PF2e Toolbelt Shared Data master reference.
 *  3. Single non-GM owner detection via `detectOwner(actor, combat, { preferSummoner: true })`.
 */
export function findEidolonController(actor: any, combat: any, tokenDoc?: any): any | undefined {
    if (!isEligibleEidolonActor(actor, tokenDoc) || !combat) return undefined;

    const summonerInfo = getSummonerInfoFromActor(actor, tokenDoc);
    if (summonerInfo?.id || summonerInfo?.uuid) {
        const matched = matchCombatantByActorRef(combat, summonerInfo);
        if (matched) return matched;
    }

    const toolbeltMaster = getToolbeltMasterRef(actor);
    if (toolbeltMaster) {
        const ref = toolbeltMaster.includes(".")
            ? { uuid: toolbeltMaster }
            : { id: toolbeltMaster };
        const matched = matchCombatantByActorRef(combat, ref);
        if (matched) return matched;
    }

    return detectOwner(actor, combat, { preferSummoner: true })?.controllerCombatant;
}

/**
 * Checks whether the given Eidolon actor/token is controlled by `controllerCombatant` in `combat`.
 */
export function isEidolonControlledByCombatant(
    actor: any,
    controllerCombatant: any,
    combat?: any,
    tokenDoc?: any
): boolean {
    if (!isEligibleEidolonActor(actor, tokenDoc) || !controllerCombatant) return false;
    const activeCombat = combat ?? (globalThis as any).game?.combat;
    const controller = findEidolonController(actor, activeCombat, tokenDoc);
    return Boolean(controller && controller.id === controllerCombatant.id);
}
