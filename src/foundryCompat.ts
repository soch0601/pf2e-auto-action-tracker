import { SummonManager, MINION_ID_PREFIX } from "./summons/index.ts";
import { getCombatants, findCombatant } from "./combatantHelpers.ts";
export { getActiveGM, isCurrentUserActiveGM } from "./combatantHelpers.ts";
export { getCombatants, findCombatant };

export function getOpenApplications(): any[] {
    const legacyWindows = Object.values((ui as any).windows ?? {});
    const ApplicationV2 = (foundry.applications as any)?.api?.ApplicationV2;
    const appV2Instances = ApplicationV2?.instances;
    const modernWindows = typeof appV2Instances === "function" ? Array.from(appV2Instances.call(ApplicationV2)) : [];

    return [...legacyWindows, ...modernWindows];
}

export function loadHandlebarsTemplates(paths: string[]): Promise<unknown> | unknown {
    const appHandlebars = (foundry.applications as any)?.handlebars;
    if (typeof appHandlebars?.loadTemplates === "function") return appHandlebars.loadTemplates(paths);
    if (typeof (globalThis as any).loadTemplates === "function") return (globalThis as any).loadTemplates(paths);
}

export function renderHandlebarsTemplate(path: string, data: Record<string, unknown>): Promise<string> {
    const appHandlebars = (foundry.applications as any)?.handlebars;
    if (typeof appHandlebars?.renderTemplate === "function") return appHandlebars.renderTemplate(path, data);
    return (globalThis as any).renderTemplate(path, data);
}

/**
 * Find a combatant by their ID (or virtual minion ID when Summons Tracking is enabled).
 */
export function findCombatantById(combat: any, combatantId?: string): any | undefined {
    if (!combatantId) return;
    const found = findCombatant(combat, (c: any) => c.id === combatantId);
    if (found) return found;

    if (SummonManager.isEnabled() && combatantId.startsWith(MINION_ID_PREFIX)) {
        return SummonManager.resolveMinionCombatant(combat, combatantId);
    }
    return undefined;
}

/**
 * Find a combatant by token ID or actor ID (falling back to summoned minions when Summons Tracking is enabled).
 */
export function findCombatantByTokenOrActor(combat: any, tokenId?: string | null, actorId?: string | null): any | undefined {
    if (!tokenId && !actorId) return;

    // If Summons Tracking is enabled and this token is a tracked minion, return its VirtualMinionCombatant
    // so that flags and UI rendering consistently resolve to the minion token.
    if (SummonManager.isEnabled() && tokenId) {
        const minionByToken = SummonManager.resolveMinionCombatant(combat, tokenId);
        if (minionByToken) return minionByToken;
    }

    const found = getCombatants(combat).find((c: any) => 
        (tokenId && (c.tokenId === tokenId || c.token?.id === tokenId)) || 
        (actorId && (c.actorId === actorId || c.actor?.id === actorId))
    );
    if (found) return found;

    if (SummonManager.isEnabled()) {
        return SummonManager.resolveMinionCombatant(combat, tokenId, actorId);
    }
    return undefined;
}

/**
 * Find a combatant associated with a chat message.
 */
export function findCombatantByMessage(combat: any, message: any): any | undefined {
    const speaker = message.speaker;
    return findCombatantByTokenOrActor(combat, speaker?.token ?? undefined, speaker?.actor ?? undefined);
}

/**
 * Identifies the actor and token associated with a given DOM element (usually a sheet).
 */
export function getActorAndTokenFromSheet(element: HTMLElement | null): { actor: any | null, actorId: string | null, tokenId: string | null } {
    const result = { actor: null, actorId: null, tokenId: null };
    if (!element) return result;

    const app = Object.values(ui.windows).find(w =>
        (w as any).element?.get(0) === element
    ) as any;

    if (app?.actor) {
        result.actor = app.actor;
        result.actorId = app.actor.id;
        result.tokenId = app.actor.token?.id ?? app.token?.id;
    }
    return result;
}
