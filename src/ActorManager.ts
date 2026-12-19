import { SCOPE } from "./globals.ts";
import type { ActorPF2e, ConditionPF2e, CombatantPF2e } from "module-helpers";
import { type ActionLogEntry, getEntryCost } from "./ActionLogTypes.ts";
import { AddActionsLibrary } from "./addActionsData/AddActionsLibrary.ts";
import type { ActionSlot } from "./addActionsData/types.d.ts";
import { SummonManager } from "./summons/index.ts";
import { MovementHistoryService } from "./MovementHistoryService.ts";
import { translate } from "./i18n.ts";

interface TurnSnapshot {
    isQuickened: boolean;
}

export class ActorManager {

    // Generic list of slugs that can fill a standard Quickened action slot
    private static readonly QUICKENED_ELIGIBLE_SLUGS = ["strike", "stride", "step", "interact", "sustain-a-spell"];

    /**
     * Snapshots the actor's state at the start of their turn.
     * This is called from Combat Turn Change hook to capture if the user is quickened at the start of their turn
     * Since they do not gain the extra action if they are quickened mid turn
     */
    static getQuickenedState(combatant: CombatantPF2e): boolean {
        const actor = (combatant as any).actor;
        return actor ? actor.hasCondition("quickened") : false;
    }

    private static parseSlugList(raw: unknown): string[] {
        if (Array.isArray(raw)) {
            return raw
                .filter((s): s is string => typeof s === "string")
                .map(s => s.trim().toLowerCase())
                .filter(Boolean);
        }
        if (typeof raw === "string") {
            return raw
                .split(",")
                .map(s => s.trim().toLowerCase())
                .filter(Boolean);
        }
        return [];
    }

    private static getItemFlag(item: any, key: string): unknown {
        if (!item) return undefined;
        if (typeof item.getFlag === "function") {
            const val = item.getFlag(SCOPE, key);
            if (val !== undefined) return val;
        }
        return item.flags?.[SCOPE]?.[key];
    }

    private static getActorItems(actor: ActorPF2e | null | undefined): any[] {
        const items = (actor as any)?.items;
        if (!items) return [];
        if (Array.isArray(items)) return items;
        if (typeof items[Symbol.iterator] === "function") return Array.from(items);
        if (typeof items.values === "function") return Array.from(items.values());
        return [];
    }

    /**
     * Collects any extra Quickened-eligible action slugs granted by item flags.
     */
    static getItemQuickenedSlugs(actor: ActorPF2e | null | undefined): string[] {
        const slugs = new Set<string>();
        for (const item of this.getActorItems(actor)) {
            const raw = this.getItemFlag(item, "quickenedSlugs");
            for (const slug of this.parseSlugList(raw)) {
                slugs.add(slug);
            }
        }
        return Array.from(slugs);
    }

    /**
     * Checks if a logged action can fit into a Quickened slot
     */
    static isActionQuickenedEligible(combatant: CombatantPF2e, actionSlug: string): boolean {
        if (!this.hasQuickenedSnapshot(combatant)) return false;
        const normalized = actionSlug.toLowerCase();
        if (this.QUICKENED_ELIGIBLE_SLUGS.includes(normalized)) return true;
        return this.getItemQuickenedSlugs((combatant as any).actor).includes(normalized);
    }

    /**
     * Determines if the actor started the turn with the Quickened condition
     */
    static hasQuickenedSnapshot(combatant: CombatantPF2e): boolean {
        return !!(combatant as any).getFlag(SCOPE, "isQuickenedSnapshot");
    }

    /**
     * Helper to get the true integer value of a condition even if suppressed (or inMemoryOnly via actor.conditions)
     */
    static getConditionValue(actor: ActorPF2e, slug: string): number {
        const item =
            (actor as any).itemTypes?.condition?.find?.((i: any) => i.slug === slug) ??
            actor.items?.find?.((i: any): i is ConditionPF2e => i.slug === slug) ??
            (actor as any).conditions?.bySlug?.(slug, { active: true })?.[0] ??
            (actor as any).conditions?.bySlug?.(slug)?.[0];
        if (typeof item?.value === "number") return item.value;
        if (typeof (item as any)?.system?.value?.value === "number") return (item as any).system.value.value;
        if (slug === "slowed" && actor.hasCondition?.("slowed")) return 1;
        return 0;
    }

    /**
     * Calculates max actions for the turn for the player
     */
    static getMaxActions(combatant: CombatantPF2e, quickenedOverride?: boolean): number {
        // Dynamically calculate true max actions, including feats
        const slots = this.getSlots(combatant, 'action');
        let length = slots.length;

        // If quickenedOverride is provided and differs from the current snapshot, adjust length
        if (quickenedOverride !== undefined) {
            const snapshot = this.hasQuickenedSnapshot(combatant);
            if (quickenedOverride && !snapshot) length += 1;
            if (!quickenedOverride && snapshot) length -= 1;
        }

        return length;
    }

    /**
      * Logic for movement cost calculation across regions
      */
    static calculateMovementCost(token: any, actor: ActorPF2e, distance: number, toPoint: { x: number, y: number }): number {
        const regionLayer = (canvas as any).regions;
        if (!regionLayer?.placeables) return distance;

        const relevantRegions = regionLayer.placeables.filter((r: any) => {
            const behaviors = r.document?.behaviors ?? [];
            const isEnv = behaviors.some((b: any) => !b.disabled && b.type === "environmentFeature");
            return isEnv && token.testInsideRegion(r, toPoint);
        });

        if (relevantRegions.length > 0) {
            const hasGreatDifficult = relevantRegions.some((r: any) =>
                r.document.behaviors.some((b: any) =>
                    b.type === "environmentFeature" &&
                    !b.disabled &&
                    b.system?.terrain?.difficult === 2
                )
            );

            return hasGreatDifficult ? distance + 10 : distance + 5;
        }

        return distance;
    }

    /**
     * Determines active speed
     */
    static getActiveSpeed(actor: ActorPF2e, movementMode: string): number {
        return MovementHistoryService.getActiveSpeed(actor, movementMode);
    }

    /**
     * Removes the tracking flag from the actor.
     */
    static async cleanup(combatant: CombatantPF2e): Promise<void> {
        await (combatant as any).setFlag(SCOPE, "isQuickenedSnapshot", null);
    }

    /**
     * Generates available Action or Reaction slots for the actor, sorted by restrictiveness.
     */
    static getSlots(combatant: CombatantPF2e, type: 'action' | 'reaction'): ActionSlot[] {
        const slots: ActionSlot[] = [];
        const actor = (combatant as any).actor;
        if (!actor) return slots;

        const isMinion = SummonManager.isMinion(combatant);

        // 1. Generate Base Slots
        if (type === 'action') {
            const maxBase = isMinion ? SummonManager.getGrantedActions(combatant) : 3;
            const grantedRestriction = isMinion ? SummonManager.getGrantedRestriction(combatant) : undefined;
            const isUncommandedMature =
                isMinion &&
                SummonManager.getDefaultActions(combatant) === 1 &&
                SummonManager.hasStrideOrStrikeDefaultRestriction(combatant) &&
                !SummonManager.isMinionCommanded(combatant);
            for (let i = 0; i < maxBase; i++) {
                if (grantedRestriction === "stride") {
                    slots.push({ isBase: true, type: 'action', restrictionLabel: translate("Minion.RestrictionStride") });
                } else if (isUncommandedMature) {
                    slots.push({ isBase: true, type: 'action', restrictionLabel: translate("Minion.RestrictionStrideOrStrike") });
                } else {
                    slots.push({ isBase: true, type: 'action' });
                }
            }
            // An uncommanded minion (0 base actions) cannot use Quickened or extra actions until commanded
            if (isMinion && maxBase === 0) {
                return slots;
            }
        } else {
            // Minions don't get reactions
            const maxReactions = isMinion ? 0 : ((actor.system as any)?.resources?.reactions?.max || 1);
            for (let i = 0; i < maxReactions; i++) {
                slots.push({ isBase: true, type: 'reaction' });
            }
            if (isMinion) {
                return slots;
            }
        }

        // 2. Generate Extra Slots
        const extraQuickenedSlugs = type === 'action' ? this.getItemQuickenedSlugs(actor) : [];
        for (const [key, def] of Object.entries(AddActionsLibrary)) {
            if (def.type !== type) continue;

            let hasFeature = false;

            // Special case for Quickened which uses a snapshot
            if (key === 'quickened' && type === 'action') {
                hasFeature = this.hasQuickenedSnapshot(combatant);
            } else {
                hasFeature = actor.items.some((i: any) => i.slug === key || i.system?.slug === key) || actor.hasCondition(key);
            }

            if (hasFeature) {
                const effectiveDef = (key === 'quickened' && extraQuickenedSlugs.length > 0)
                    ? {
                        ...def,
                        allowedSlugs: Array.from(new Set([...(def.allowedSlugs ?? []), ...extraQuickenedSlugs]))
                    }
                    : def;
                for (let i = 0; i < effectiveDef.grants; i++) {
                    slots.push({ isBase: false, type: type, definition: effectiveDef });
                }
            }
        }

        // 2b. Generate Item-Level Flag Overrides (flags.<module-id>.extraReactions)
        if (type === 'reaction') {
            for (const item of this.getActorItems(actor)) {
                const rawExtra = this.getItemFlag(item, "extraReactions");
                if (rawExtra === undefined || rawExtra === null) continue;

                const configs = Array.isArray(rawExtra) ? rawExtra : [rawExtra];
                for (const cfg of configs) {
                    let grants = 0;
                    let allowedSlugs: string[] | undefined;

                    if (typeof cfg === "number" && Number.isFinite(cfg) && cfg > 0) {
                        grants = Math.floor(cfg);
                    } else if (cfg && typeof cfg === "object") {
                        const rawGrants = (cfg as any).grants ?? (cfg as any).count ?? 1;
                        if (typeof rawGrants === "number" && Number.isFinite(rawGrants) && rawGrants > 0) {
                            grants = Math.floor(rawGrants);
                        }
                        if ((cfg as any).allowedSlugs !== undefined) {
                            const parsed = this.parseSlugList((cfg as any).allowedSlugs);
                            if (parsed.length > 0) allowedSlugs = parsed;
                        }
                    }

                    if (grants > 0) {
                        const itemSlug = item.slug || item.system?.slug || `homebrew-reaction-${item.id || "item"}`;
                        const def = {
                            name: item.name || "Homebrew Reaction",
                            slug: itemSlug,
                            type: 'reaction' as const,
                            grants,
                            allowedSlugs
                        };
                        for (let i = 0; i < grants; i++) {
                            slots.push({ isBase: false, type: 'reaction', definition: def });
                        }
                    }
                }
            }
        }

        // 3. Sort: Most restrictive first.
        slots.sort((a, b) => {
            if (a.isBase && !b.isBase) return 1; // Base goes last
            if (!a.isBase && b.isBase) return -1;
            if (a.isBase && b.isBase) return 0;

            const aLen = a.definition?.allowedSlugs?.length ?? Infinity;
            const bLen = b.definition?.allowedSlugs?.length ?? Infinity;
            return aLen - bLen;
        });

        return slots;
    }

    private static canFillBaseSlot(
        logEntry: ActionLogEntry,
        grantedRestriction: "stride" | undefined,
        isUncommandedMatureCompanion: boolean
    ): boolean {
        if (grantedRestriction === "stride") {
            if (logEntry.type === 'system' || logEntry.msgId === 'System') return true;
            return (logEntry.slug?.toLowerCase() || "") === 'stride';
        }
        if (isUncommandedMatureCompanion) {
            if (logEntry.type === 'system' || logEntry.msgId === 'System') return true;
            const slug = logEntry.slug?.toLowerCase() || "";
            return Boolean(logEntry.isQuickenedEligible || slug === 'stride' || slug === 'strike');
        }
        return true;
    }

    /**
     * Calculates which logged actions consume which slots, returning both the filled slots and any overspent actions.
     */
    static allocateSlots(combatant: CombatantPF2e, logs: readonly ActionLogEntry[], type: 'action' | 'reaction'): { slots: ActionSlot[], overspent: ActionLogEntry[] } {
        const slots = this.getSlots(combatant, type);
        const overspent: ActionLogEntry[] = [];

        const grantedRestriction = (type === 'action' && SummonManager.isMinion(combatant))
            ? SummonManager.getGrantedRestriction(combatant)
            : undefined;
        const isUncommandedMatureCompanion =
            type === 'action' &&
            SummonManager.isMinion(combatant) &&
            SummonManager.getDefaultActions(combatant) === 1 &&
            SummonManager.hasStrideOrStrikeDefaultRestriction(combatant) &&
            !SummonManager.isMinionCommanded(combatant);

        // Filter logs by type (System drains also consume action slots)
        const typeLogs = logs.filter(l => l.type === type || (type === 'action' && l.type === 'system'));
        for (const logEntry of typeLogs) {
            // Reactions in PF2e often have cost: 0. We enforce they take 1 slot.
            const costValue = getEntryCost(logEntry, logs);
            let costRemaining = type === 'reaction' ? Math.max(1, costValue) : costValue;

            while (costRemaining > 0) {
                const slotIndex = slots.findIndex(s => {
                    if (s.spentBy) return false;
                    if (s.isBase) {
                        return this.canFillBaseSlot(logEntry, grantedRestriction, isUncommandedMatureCompanion);
                    }
                    if (logEntry.type === 'system' || logEntry.msgId === 'System') return true;

                    const slug = logEntry.slug?.toLowerCase() || "";
                    const hasRestriction = Array.isArray(s.definition?.allowedSlugs);
                    const isAllowed = hasRestriction ? s.definition!.allowedSlugs!.includes(slug) : true;

                    // Extra slots (like Quickened) usually require the action to be eligible
                    // unless it's a specific named allowed slug.
                    if (s.definition?.slug === 'quickened') {
                        return logEntry.isQuickenedEligible || isAllowed;
                    }

                    return isAllowed;
                });

                if (slotIndex !== -1) {
                    slots[slotIndex].spentBy = logEntry;
                    costRemaining--;
                } else {
                    if (!overspent.includes(logEntry)) {
                        overspent.push(logEntry);
                    }
                    costRemaining--;
                }
            }
        }

        return { slots, overspent };
    }

    /**
     * Refunds a spell slot or focus point to the actor.
     */
    public static async refundSpellSlot(actor: any, slotInfo: any) {
        if (!actor || !slotInfo) return;

        if (slotInfo.isFocus) {
            const focus = actor.system.resources?.focus;
            if (focus) {
                const newValue = Math.min(focus.max, (focus.value || 0) + 1);
                await actor.update({ "system.resources.focus.value": newValue });
            }
        } else {
            const castEntry = actor.items.get(slotInfo.entryId);
            if (castEntry) {
                const rank = slotInfo.rank;
                const index = slotInfo.index;
                const slotKey = `slot${rank}`;
                const slots = castEntry.system.slots?.[slotKey];

                if (slots) {
                    if (castEntry.system.prepared?.value === "prepared") {
                        if (index !== undefined && slots.prepared[index]) {
                            await castEntry.update({ [`system.slots.${slotKey}.prepared.${index}.expended`]: false });
                        }
                    } else {
                        await castEntry.update({ [`system.slots.${slotKey}.value`]: (slots.value || 0) + 1 });
                    }
                }
            }
        }
    }

    /**
     * Undoes a specific damage application on a target.
     */
    public static async undoDamage(targetUuid: string, appliedDamage: any, cardId: string) {
        const target = await fromUuid(targetUuid as any);
        if (target && "undoDamage" in target && appliedDamage) {
            await (target as any).undoDamage(appliedDamage);
        }
    }
}
