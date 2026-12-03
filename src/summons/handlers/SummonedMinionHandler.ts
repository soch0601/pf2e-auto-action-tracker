import { SCOPE } from "../../globals.ts";
import { getCombatants } from "../../foundryCompat.ts";
import type { ICompanionHandler } from "../ICompanionHandler.ts";
import type { VirtualMinionCombatant } from "../VirtualMinionCombatant.ts";
import {
    isActorSummonedByCombatant,
    isEligibleSummonedMinionActor,
    isSummonsTrackingEnabled
} from "../summonCompat.ts";

/**
 * Handler for summoned minions created via PF2e Summons Assistant.
 */
export class SummonedMinionHandler implements ICompanionHandler {
    readonly id = "summon";

    isEnabled(): boolean {
        return isSummonsTrackingEnabled();
    }

    matchesActor(actor: any, tokenDoc?: any): boolean {
        return isEligibleSummonedMinionActor(actor, tokenDoc);
    }

    isControlledBy(actor: any, controllerCombatant: any, _combat?: any, tokenDoc?: any): boolean {
        return isActorSummonedByCombatant(actor, controllerCombatant, tokenDoc);
    }

    findController(actor: any, combat: any, tokenDoc?: any): any | undefined {
        if (!this.matchesActor(actor, tokenDoc) || !combat) return undefined;
        const combatants = getCombatants(combat);
        return combatants.find((c: any) => !c.isVirtualMinion && !this.matchesActor(c.actor) && this.isControlledBy(actor, c, combat, tokenDoc));
    }

    getDefaultActions(_combatant: any): number {
        return 0;
    }

    isEligibleToBeCommanded(_combatant: any, isAlreadyCommanded: boolean): boolean {
        return !isAlreadyCommanded;
    }

    narrowCandidates(candidates: VirtualMinionCombatant[], action: any): VirtualMinionCombatant[] {
        const sustainItemId = action.sustainItem?.id;
        const sustainItemName = (action.sustainItem?.name || action.label || "").toLowerCase();

        let matched = candidates;
        if (sustainItemId) {
            const byId = candidates.filter(m => m.getFlag(SCOPE, "summonedByItemId") === sustainItemId);
            if (byId.length > 0) matched = byId;
        }

        if (matched.length > 1 && sustainItemName) {
            const byName = matched.filter(m => {
                const itemOriginName = ((m.getFlag(SCOPE, "summonedByItemName") as string) || "").toLowerCase();
                const matchesOrigin = Boolean(
                    itemOriginName &&
                    (sustainItemName === itemOriginName || sustainItemName.includes(itemOriginName) || itemOriginName.includes(sustainItemName))
                );
                return matchesOrigin || sustainItemName.includes(m.name.toLowerCase());
            });
            // Only narrow by name if it actually distinguishes between candidates (e.g. "Summon Animal (Bear)" vs "Summon Animal (Wolf)")
            if (byName.length > 0) matched = byName;
        }

        return matched;
    }
}
