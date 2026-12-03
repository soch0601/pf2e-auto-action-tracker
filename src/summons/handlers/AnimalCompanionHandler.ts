import { SCOPE } from "../../globals.ts";
import type { ICompanionHandler } from "../ICompanionHandler.ts";
import {
    detectOwner,
    isAnimalCompanionControlledByCombatant,
    isAnimalCompanionsTrackingEnabled,
    isEligibleAnimalCompanionActor,
    isMatureAnimalCompanion
} from "../animalCompanionCompat.ts";

/**
 * Handler for player-owned Animal Companions (including Mature+ 1-action & RAW lockout rules).
 */
export class AnimalCompanionHandler implements ICompanionHandler {
    readonly id = "animal-companion";

    isEnabled(): boolean {
        return isAnimalCompanionsTrackingEnabled();
    }

    matchesActor(actor: any, tokenDoc?: any): boolean {
        return isEligibleAnimalCompanionActor(actor, tokenDoc);
    }

    isControlledBy(actor: any, controllerCombatant: any, combat?: any, tokenDoc?: any): boolean {
        return isAnimalCompanionControlledByCombatant(actor, controllerCombatant, combat, tokenDoc);
    }

    findController(actor: any, combat: any, tokenDoc?: any): any | undefined {
        if (!this.matchesActor(actor, tokenDoc) || !combat) return undefined;
        return detectOwner(actor, combat)?.controllerCombatant;
    }

    getDefaultActions(combatant: any): number {
        const actor = combatant?.actor ?? combatant;
        return isMatureAnimalCompanion(actor) ? 1 : 0;
    }

    isEligibleToBeCommanded(combatant: any, isAlreadyCommanded: boolean): boolean {
        if (!combatant || isAlreadyCommanded) return false;
        if (this.getDefaultActions(combatant) === 1) {
            const log = (combatant.getFlag?.(SCOPE, "log") as any[]) || [];
            const spentFreeAction = log.some(e => e && e.type !== "reaction" && e.category !== "system" && e.msgId !== "System");
            if (spentFreeAction) return false;
        }
        return true;
    }

    onCombatStart(combat: any, tokenDocs: any[]): void {
        for (const tokenDoc of tokenDocs) {
            const actor = tokenDoc?.actor;
            if (this.matchesActor(actor, tokenDoc)) {
                detectOwner(actor, combat);
            }
        }
    }
}
