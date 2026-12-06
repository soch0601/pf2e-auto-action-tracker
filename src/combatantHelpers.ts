export function getActiveGM(): any | undefined {
    const users = game.users as any;
    return users?.activeGM ?? users?.find?.((u: any) => u.active && u.isGM);
}

export function isCurrentUserActiveGM(): boolean {
    const user = game.user as any;
    if (!user?.isGM) return false;
    if (typeof user.isActiveGM === "boolean") return user.isActiveGM;

    const activeGM = getActiveGM();
    return activeGM ? activeGM.id === user.id : true;
}

export function getCombatants(combat?: any): any[] {
    const combatants = combat?.combatants;
    if (!combatants) return [];
    if (Array.isArray(combatants)) return combatants;
    if (Array.isArray(combatants.contents)) return combatants.contents;
    if (typeof combatants.toObject === "function") return combatants.toObject();
    return Array.from(combatants);
}

/**
 * Safely find a combatant in a combat collection using a predicate.
 */
export function findCombatant(combat: any, predicate: (combatant: any) => boolean): any | undefined {
    return getCombatants(combat).find(predicate);
}
