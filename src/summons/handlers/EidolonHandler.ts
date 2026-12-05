import type { ICompanionHandler } from "../ICompanionHandler.ts";
import {
    findEidolonController,
    isEidolonControlledByCombatant,
    isEidolonTrackingEnabled,
    isEligibleEidolonActor
} from "../eidolonCompat.ts";

/**
 * Handler for Summoner Eidolons (shared 3+1 action pool, shared 1-reaction pool, shared MAP).
 */
export class EidolonHandler implements ICompanionHandler {
    readonly id = "eidolon";
    readonly sharesControllerPool = true;

    isEnabled(): boolean {
        return isEidolonTrackingEnabled();
    }

    matchesActor(actor: any, tokenDoc?: any): boolean {
        return isEligibleEidolonActor(actor, tokenDoc);
    }

    isControlledBy(actor: any, controllerCombatant: any, combat?: any, tokenDoc?: any): boolean {
        return isEidolonControlledByCombatant(actor, controllerCombatant, combat, tokenDoc);
    }

    findController(actor: any, combat: any, tokenDoc?: any): any | undefined {
        return findEidolonController(actor, combat, tokenDoc);
    }

    getDefaultActions(_combatant: any): number {
        return 0;
    }

    isEligibleToBeCommanded(_combatant: any, _isAlreadyCommanded: boolean): boolean {
        return false;
    }

    onCombatStart(combat: any, tokenDocs: any[]): void {
        for (const tokenDoc of tokenDocs) {
            const actor = tokenDoc?.actor;
            if (this.matchesActor(actor, tokenDoc)) {
                findEidolonController(actor, combat, tokenDoc);
            }
        }
    }
}
