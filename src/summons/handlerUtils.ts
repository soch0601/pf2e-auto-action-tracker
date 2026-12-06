import { SCOPE } from "../globals.ts";

/**
 * Checks whether a companion/minion with an optional 1-action free turn grant
 * (e.g., Mature Animal Companion or Independent Familiar) is eligible to be Commanded.
 * Per PF2e RAW, if it already spent its 1 free action this turn, it cannot be Commanded.
 */
export function isEligibleWithFreeActionLockout(
    combatant: any,
    defaultActions: number,
    isAlreadyCommanded: boolean
): boolean {
    if (!combatant || isAlreadyCommanded) return false;
    if (defaultActions === 1) {
        const log = (combatant.getFlag?.(SCOPE, "log") as any[]) || [];
        const spentFreeAction = log.some(
            e => e && e.type !== "reaction" && e.category !== "system" && e.msgId !== "System"
        );
        if (spentFreeAction) return false;
    }
    return true;
}
