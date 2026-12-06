import type { ICompanionHandler } from "../ICompanionHandler.ts";
import type { IVirtualMinionCombatant } from "../types.d.ts";
import { isEligibleWithFreeActionLockout } from "../handlerUtils.ts";
import { isMatureAnimalCompanion } from "../animalCompanionCompat.ts";
import {
    findRiderCombatantForMount,
    isEligibleMountActor,
    isMountControlledByCombatant,
    isMountsTrackingEnabled,
    isTokenCurrentlyMount
} from "../mountCompat.ts";

/**
 * Handler for currently-mounted creatures (via Rideable), including both
 * Animal Companion mounts and regular NPC mounts while ridden.
 */
export class MountHandler implements ICompanionHandler {
    readonly id = "mount";
    readonly sharesControllerMAP = true;
    readonly restrictDefaultActionToStrideOrStrike = true;

    isEnabled(): boolean {
        return isMountsTrackingEnabled();
    }

    matchesActor(actor: any, tokenDoc?: any): boolean {
        return isEligibleMountActor(actor, tokenDoc);
    }

    isControlledBy(actor: any, controllerCombatant: any, combat?: any, tokenDoc?: any): boolean {
        return isMountControlledByCombatant(actor, controllerCombatant, combat, tokenDoc);
    }

    findController(actor: any, combat: any, tokenDoc?: any): any | undefined {
        if (!this.matchesActor(actor, tokenDoc) || !combat) return undefined;
        return findRiderCombatantForMount(tokenDoc, combat);
    }

    getDefaultActions(combatant: any): number {
        const actor = combatant?.actor ?? combatant;
        return isMatureAnimalCompanion(actor) ? 1 : 0;
    }

    isEligibleToBeCommanded(combatant: any, isAlreadyCommanded: boolean): boolean {
        return isEligibleWithFreeActionLockout(combatant, this.getDefaultActions(combatant), isAlreadyCommanded);
    }

    narrowCandidates(candidates: IVirtualMinionCombatant[], action: any): IVirtualMinionCombatant[] {
        const slug = (action?.slug || "").toLowerCase().replace(/['’]/g, "");
        if (slug !== "cavaliers-charge") return candidates;
        const mounts = candidates.filter(c => isTokenCurrentlyMount(c.tokenDoc));
        return mounts.length > 0 ? mounts : candidates;
    }
}
