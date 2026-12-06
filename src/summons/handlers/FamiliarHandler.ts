import type { ICompanionHandler } from "../ICompanionHandler.ts";
import { isEligibleWithFreeActionLockout } from "../handlerUtils.ts";
import {
    findFamiliarController,
    isEligibleFamiliarActor,
    isFamiliarControlledByCombatant,
    isFamiliarsTrackingEnabled,
    isIndependentFamiliar
} from "../familiarCompat.ts";

/**
 * Handler for player-owned Familiars (including Independent 1-action & RAW lockout rules).
 */
export class FamiliarHandler implements ICompanionHandler {
    readonly id = "familiar";

    isEnabled(): boolean {
        return isFamiliarsTrackingEnabled();
    }

    matchesActor(actor: any, tokenDoc?: any): boolean {
        return isEligibleFamiliarActor(actor, tokenDoc);
    }

    isControlledBy(actor: any, controllerCombatant: any, combat?: any, tokenDoc?: any): boolean {
        return isFamiliarControlledByCombatant(actor, controllerCombatant, combat, tokenDoc);
    }

    findController(actor: any, combat: any, tokenDoc?: any): any | undefined {
        if (!this.matchesActor(actor, tokenDoc) || !combat) return undefined;
        return findFamiliarController(actor, combat);
    }

    getDefaultActions(combatant: any): number {
        const actor = combatant?.actor ?? combatant;
        return isIndependentFamiliar(actor) ? 1 : 0;
    }

    isEligibleToBeCommanded(combatant: any, isAlreadyCommanded: boolean): boolean {
        return isEligibleWithFreeActionLockout(combatant, this.getDefaultActions(combatant), isAlreadyCommanded);
    }

    onCombatStart(combat: any, tokenDocs: any[]): void {
        for (const tokenDoc of tokenDocs) {
            const actor = tokenDoc?.actor;
            if (this.matchesActor(actor, tokenDoc)) {
                findFamiliarController(actor, combat);
            }
        }
    }
}
