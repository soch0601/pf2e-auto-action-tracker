import { SCOPE } from "../globals.ts";
import { ActionManager } from "../ActionManager.ts";
import { getCombatants, isCurrentUserActiveGM } from "../combatantHelpers.ts";
import type { ActorPF2e } from "module-helpers";
import type { IVirtualMinionCombatant } from "./types.d.ts";
import { translate } from "../i18n.ts";
import {
    MINION_ID_PREFIX,
    getSummonerInfoFromActor,
    isActorSummonedByCombatant,
    isEidolonActor,
    isEligibleSummonedMinionActor,
    isSummonsTrackingEnabled
} from "./summonCompat.ts";
import {
    isAnimalCompanionsTrackingEnabled,
    isEligibleAnimalCompanionActor
} from "./animalCompanionCompat.ts";
import {
    isEidolonTrackingEnabled,
    isEligibleEidolonActor
} from "./eidolonCompat.ts";
import {
    isEligibleFamiliarActor,
    isFamiliarsTrackingEnabled
} from "./familiarCompat.ts";
import {
    isEligibleMountActor,
    isMountsTrackingEnabled
} from "./mountCompat.ts";
import type { ICompanionHandler } from "./ICompanionHandler.ts";
import { SummonedMinionHandler } from "./handlers/SummonedMinionHandler.ts";
import { MountHandler } from "./handlers/MountHandler.ts";
import { AnimalCompanionHandler } from "./handlers/AnimalCompanionHandler.ts";
import { FamiliarHandler } from "./handlers/FamiliarHandler.ts";
import { EidolonHandler } from "./handlers/EidolonHandler.ts";
import { VirtualMinionCombatant } from "./VirtualMinionCombatant.ts";
import { MovementHistoryService } from "../MovementHistoryService.ts";

export class SummonManager {
    private static readonly virtualCache = new Map<string, VirtualMinionCombatant>();
    private static readonly handlers: ICompanionHandler[] = [
        new SummonedMinionHandler(),
        new MountHandler(),
        new AnimalCompanionHandler(),
        new FamiliarHandler(),
        new EidolonHandler()
    ];

    /**
     * Returns the enabled handler matching the given actor/token, if any.
     */
    static getHandlerForActor(actor: any, tokenDoc?: any): ICompanionHandler | undefined {
        if (!actor) return undefined;
        return this.handlers.find(h => h.isEnabled() && h.matchesActor(actor, tokenDoc));
    }

    /**
     * Returns the enabled handler matching the given combatant, if any.
     */
    static getHandlerForCombatant(combatant: any): ICompanionHandler | undefined {
        if (!combatant) return undefined;
        return this.getHandlerForActor(combatant.actor ?? combatant, combatant.tokenDoc ?? combatant.token);
    }

    /**
     * Returns true if the given combatant's handler routes actions/reactions into its controller's shared pool (e.g. Eidolon).
     */
    static sharesControllerPool(combatant: any): boolean {
        return Boolean(this.getHandlerForCombatant(combatant)?.sharesControllerPool);
    }

    /**
     * Returns true if the given combatant shares Multiple Attack Penalty (MAP) with its controller (e.g. Eidolon, Mount).
     */
    static sharesControllerMAP(combatant: any): boolean {
        const handler = this.getHandlerForCombatant(combatant);
        return Boolean(handler?.sharesControllerMAP || handler?.sharesControllerPool);
    }

    /**
     * Returns true if the given combatant's 1-action default grant is restricted to Stride or Strike (e.g. Mature Animal Companion).
     */
    static hasStrideOrStrikeDefaultRestriction(combatant: any): boolean {
        return Boolean(this.getHandlerForCombatant(combatant)?.restrictDefaultActionToStrideOrStrike);
    }

    /**
     * Checks if PF2e Summons Assistant minion tracking is active.
     */
    static isSummonsEnabled(): boolean {
        return isSummonsTrackingEnabled();
    }

    /**
     * Checks if Animal Companions tracking is active.
     */
    static isAnimalCompanionsEnabled(): boolean {
        return isAnimalCompanionsTrackingEnabled();
    }

    /**
     * Checks if Eidolon tracking is active.
     */
    static isEidolonEnabled(): boolean {
        return isEidolonTrackingEnabled();
    }

    /**
     * Checks if Familiars tracking is active.
     */
    static isFamiliarsEnabled(): boolean {
        return isFamiliarsTrackingEnabled();
    }

    /**
     * Checks if Mounts tracking is active.
     */
    static isMountsEnabled(): boolean {
        return isMountsTrackingEnabled();
    }

    /**
     * Central check for whether any companion/minion handler is active.
     */
    static isEnabled(): boolean {
        return this.handlers.some(h => h.isEnabled());
    }

    /**
     * Checks if an actor is an Eidolon.
     */
    static isEidolonActor(actor: any): boolean {
        return isEidolonActor(actor);
    }

    /**
     * Checks if an actor is an eligible Eidolon.
     */
    static isEligibleEidolonActor(actor: any, tokenDoc?: any): boolean {
        return isEligibleEidolonActor(actor, tokenDoc);
    }

    /**
     * Checks if an actor is an eligible summoned minion from PF2e Summons Assistant.
     */
    static isEligibleSummonedMinionActor(actor: any, tokenDoc?: any): boolean {
        return isEligibleSummonedMinionActor(actor, tokenDoc);
    }

    /**
     * Checks if an actor is an eligible Animal Companion.
     */
    static isEligibleAnimalCompanionActor(actor: any, tokenDoc?: any): boolean {
        return isEligibleAnimalCompanionActor(actor, tokenDoc);
    }

    /**
     * Checks if an actor is an eligible Familiar.
     */
    static isEligibleFamiliarActor(actor: any, tokenDoc?: any): boolean {
        return isEligibleFamiliarActor(actor, tokenDoc);
    }

    /**
     * Checks if an actor/token is an eligible currently-mounted Mount.
     */
    static isEligibleMountActor(actor: any, tokenDoc?: any): boolean {
        return isEligibleMountActor(actor, tokenDoc);
    }

    /**
     * Checks if an actor is an eligible tracked minion/companion for any active handler.
     */
    static isEligibleMinionActor(actor: any, tokenDoc?: any): boolean {
        return Boolean(this.getHandlerForActor(actor, tokenDoc));
    }

    /**
     * Checks if a token has been excluded from the current combat via the Token HUD toggle.
     */
    static isTokenExcludedFromCombat(tokenDoc: any, combat?: any): boolean {
        if (!tokenDoc) return false;
        const activeCombat = combat ?? (globalThis as any).game?.combat;
        if (!activeCombat?.id) return false;
        const excludedCombatId =
            tokenDoc.getFlag?.(SCOPE, "excludedCombatId") ??
            tokenDoc.flags?.[SCOPE]?.excludedCombatId;
        return Boolean(excludedCombatId && excludedCombatId === activeCombat.id);
    }

    /**
     * Returns the summoner info ({ id, uuid }) stored by PF2e Summons Assistant on a summoned actor.
     */
    static getSummonerInfo(actor: any, tokenDoc?: any): { id?: string; uuid?: string } | undefined {
        return getSummonerInfoFromActor(actor, tokenDoc);
    }

    /**
     * Determines if a given actor is summoned by the specified controller combatant.
     */
    static isActorSummonedByCombatant(actor: any, controllerCombatant: any, tokenDoc?: any): boolean {
        return isActorSummonedByCombatant(actor, controllerCombatant, tokenDoc);
    }

    /**
     * Retrieves all token documents on the current scene.
     */
    static getSceneTokenDocs(combat?: any): any[] {
        const scene =
            combat?.scene ??
            (globalThis as any).canvas?.scene ??
            (globalThis as any).game?.scenes?.active;

        const tokens = scene?.tokens;
        if (tokens) {
            if (Array.isArray(tokens)) return tokens;
            if (Array.isArray(tokens.contents)) return tokens.contents;
            if (typeof tokens.values === "function") return Array.from(tokens.values());
        }

        const placeables = (globalThis as any).canvas?.tokens?.placeables;
        if (Array.isArray(placeables)) {
            return placeables.map((p: any) => p.document ?? p).filter(Boolean);
        }

        return [];
    }

    /**
     * Wraps a minion/companion TokenDocument in a VirtualMinionCombatant (or returns cached instance).
     */
    static getOrCreateVirtualCombatant(tokenDoc: any, controllerCombatant: any): VirtualMinionCombatant {
        const existing = this.virtualCache.get(tokenDoc.id);
        if (existing && existing.tokenDoc === tokenDoc && existing.controllerCombatant === controllerCombatant) {
            return existing;
        }
        const virtual = new VirtualMinionCombatant(tokenDoc, controllerCombatant);
        this.virtualCache.set(tokenDoc.id, virtual);
        return virtual;
    }

    /**
     * Returns true if a real Combatant in `combat.combatants` is a tracked subordinate
     * (Eidolon, summon, companion, mount, familiar) whose top-level row is hidden beneath its controller.
     */
    static isHiddenSubordinateCombatant(combatant: any, combat?: any): boolean {
        if (!this.isEnabled() || !combatant || combatant.isVirtualMinion) return false;
        const actor = combatant.actor;
        const tokenDoc = combatant.token ?? combatant.tokenDoc;
        if (!actor || !this.isEligibleMinionActor(actor, tokenDoc)) return false;
        const controller = this.findControllerCombatant(combat ?? (globalThis as any).game?.combat, actor, tokenDoc);
        return Boolean(controller && controller.id !== combatant.id);
    }

    /**
     * Filters out hidden subordinate combatants from `combat.turns` so Next/Previous Turn
     * does not land on ghost turns for Eidolons or minions nested under a controller.
     */
    static filterHiddenTurns<T>(turns: T[], combat?: any): T[] {
        if (!Array.isArray(turns) || !this.isEnabled()) return turns;
        return turns.filter(c => !this.isHiddenSubordinateCombatant(c, combat));
    }

    /**
     * Finds all active minions/companions on the scene belonging to a controller combatant
     * (excluding any tokens explicitly excluded from the current combat).
     */
    static getSummonedMinionsForCombatant(controllerCombatant: any, combat?: any): VirtualMinionCombatant[] {
        if (!this.isEnabled() || !controllerCombatant) return [];
        // Don't nest minions under another minion
        if (this.isMinion(controllerCombatant)) return [];

        const activeCombat = combat ?? (globalThis as any).game?.combat;
        const tokenDocs = this.getSceneTokenDocs(activeCombat);
        const minions: VirtualMinionCombatant[] = [];

        for (const tokenDoc of tokenDocs) {
            if (this.isTokenExcludedFromCombat(tokenDoc, activeCombat)) continue;
            const actor = tokenDoc.actor;
            const handler = this.getHandlerForActor(actor, tokenDoc);
            if (handler?.isControlledBy(actor, controllerCombatant, activeCombat, tokenDoc)) {
                minions.push(this.getOrCreateVirtualCombatant(tokenDoc, controllerCombatant));
            }
        }

        return minions;
    }

    /**
     * Returns the tokenIds of every minion this controller has summoned via the given sustained spell, based on
     * the persisted `minions` flag on the controller combatant. Unlike scene discovery, this still knows about
     * minions whose tokens were deleted (e.g. banished at 0 HP), which lets us tell "the summon is gone" apart
     * from "this sustained spell was never a summon".
     */
    static getLinkedMinionTokenIdsForSpell(controllerCombatant: any, itemId: string, itemName?: string): Set<string> {
        const result = new Set<string>();
        if (!this.isEnabled() || !controllerCombatant) return result;
        const store: Record<string, any> =
            controllerCombatant.getFlag?.(SCOPE, "minions") ??
            controllerCombatant.flags?.[SCOPE]?.minions ??
            {};
        const lowerName = (itemName || "").toLowerCase();
        for (const [tokenId, data] of Object.entries(store)) {
            const mId = data?.summonedByItemId;
            const mName = ((data?.summonedByItemName as string) || "").toLowerCase();
            const matchesById = Boolean(mId && mId === itemId);
            const matchesByName = Boolean(
                !mId && mName && lowerName &&
                (mName === lowerName || lowerName.includes(mName) || mName.includes(lowerName))
            );
            if (matchesById || matchesByName) {
                result.add(tokenId);
            }
        }
        return result;
    }

    /**
     * Finds the controller combatant in the given combat for a summoned minion or animal companion actor/token.
     */
    static findControllerCombatant(combat: any, minionActor: any, tokenDoc?: any): any {
        if (!this.isEnabled() || !combat) return undefined;
        const handler = this.getHandlerForActor(minionActor, tokenDoc);
        return handler?.findController(minionActor, combat, tokenDoc);
    }

    /**
     * Resolves a VirtualMinionCombatant by virtual ID ("minion-<tokenId>"), tokenId, or actorId.
     */
    static resolveMinionCombatant(combat: any, idOrTokenId?: string | null, actorId?: string | null): VirtualMinionCombatant | undefined {
        if (!this.isEnabled() || !combat) return undefined;

        const rawTokenId = idOrTokenId?.startsWith(MINION_ID_PREFIX)
            ? idOrTokenId.slice(MINION_ID_PREFIX.length)
            : idOrTokenId;

        const tokenDocs = this.getSceneTokenDocs(combat);
        for (const tokenDoc of tokenDocs) {
            if (this.isTokenExcludedFromCombat(tokenDoc, combat)) continue;
            const matchesToken = rawTokenId && tokenDoc.id === rawTokenId;
            const matchesActor = !rawTokenId && actorId && (tokenDoc.actor?.id === actorId || tokenDoc.actorId === actorId);

            if (matchesToken || matchesActor) {
                const controller = this.findControllerCombatant(combat, tokenDoc.actor, tokenDoc);
                if (controller) {
                    return this.getOrCreateVirtualCombatant(tokenDoc, controller);
                }
            }
        }
        return undefined;
    }

    /**
     * Checks if a combatant (virtual or real) is a tracked summoned minion or animal companion.
     */
    static isMinion(combatant: any): boolean {
        if (!this.isEnabled() || !combatant) return false;
        if (combatant.isVirtualMinion) return true;
        return this.isEligibleMinionActor(combatant.actor, combatant.tokenDoc ?? combatant.token);
    }

    /**
     * Gets the controlling actor for a minion (or returns the actor itself if not a minion),
     * used for routing overspend/underspend alerts to the controlling player.
     */
    static getAlertTargetActor(combatantOrActor: any): ActorPF2e | undefined {
        if (!combatantOrActor) return undefined;
        if (!this.isEnabled()) {
            return combatantOrActor.actor ?? combatantOrActor;
        }

        if (combatantOrActor.isVirtualMinion && combatantOrActor.controllerCombatant?.actor) {
            return combatantOrActor.controllerCombatant.actor;
        }

        const actor = combatantOrActor.actor ?? combatantOrActor;
        const tokenDoc = combatantOrActor.tokenDoc ?? combatantOrActor.token;
        const summonerInfo = this.getSummonerInfo(actor, tokenDoc);
        if (summonerInfo?.id) {
            const summonerActor = (globalThis as any).game?.actors?.get?.(summonerInfo.id);
            if (summonerActor) return summonerActor;
        }

        const combat = (globalThis as any).game?.combat;
        if (combat) {
            const controller = this.findControllerCombatant(combat, actor, tokenDoc);
            if (controller?.actor) return controller.actor;
        }

        return actor;
    }

    /**
     * Checks if it is currently this combatant's (or its controller's) active turn.
     */
    static isActiveTurnForCombatant(combat: any, combatant: any): boolean {
        if (!combat?.combatant || !combatant) return false;
        const activeId = combat.combatant.id;
        if (activeId === combatant.id) return true;

        if (this.isEnabled()) {
            if (combatant.isVirtualMinion && combatant.controllerCombatant?.id === activeId) {
                return true;
            }
            const controller = this.findControllerCombatant(combat, combatant.actor, combatant.tokenDoc ?? combatant.token);
            if (controller?.id === activeId) return true;
        }
        return false;
    }

    /**
     * Returns the default starting actions for a minion/companion at the start of its controller's turn.
     */
    static getDefaultActions(minionCombatant: any): number {
        const handler = this.getHandlerForCombatant(minionCombatant);
        return handler ? handler.getDefaultActions(minionCombatant) : 0;
    }

    /**
     * Returns the number of currently granted actions for a minion.
     */
    static getGrantedActions(minionCombatant: any): number {
        if (!this.isMinion(minionCombatant)) return 3;
        const granted = minionCombatant.getFlag?.(SCOPE, "grantedActions");
        return typeof granted === "number" ? granted : this.getDefaultActions(minionCombatant);
    }

    /**
     * Returns any restriction on the minion's currently granted actions (e.g. "stride" from Cavalier's Charge).
     */
    static getGrantedRestriction(minionCombatant: any): "stride" | undefined {
        if (!minionCombatant || !this.isMinionCommanded(minionCombatant)) return undefined;
        const restriction = minionCombatant.getFlag?.(SCOPE, "grantedRestriction");
        return restriction === "stride" ? "stride" : undefined;
    }

    /**
     * Grants actions to a minion (defaults to 2), applies PF2e Slowed/Stunned drains when actions are gained
     * (or reverts them if actionsCount === 0), and optionally links the grant to the controller's action msgId.
     */
    static async grantActionsToMinion(
        minionCombatant: any,
        actionsCount: number = 2,
        grantedByMsgId: string | null = null,
        grantedRestriction: "stride" | null = null
    ): Promise<void> {
        if (!this.isEnabled() || !minionCombatant) return;

        const actor = minionCombatant.actor;
        let currentLogs = [...((minionCombatant.getFlag?.(SCOPE, "log") as any[]) || [])];
        currentLogs = currentLogs.filter(e => !(e.type === "system" && e.msgId === "System"));
        let stunnedDecrement = (minionCombatant.getFlag?.(SCOPE, "stunnedDecrement") as number) || 0;

        // Restore any Stunned value previously decremented this turn before recalculating for the new actionsCount
        if (actor && stunnedDecrement > 0) {
            await this.restoreMinionStunned(actor, stunnedDecrement);
            stunnedDecrement = 0;
        }

        if (actionsCount > 0 && actor) {
            stunnedDecrement = await this.applyMinionActionDrains(
                minionCombatant,
                actor,
                actionsCount,
                currentLogs
            );
        }

        await minionCombatant.update({
            [`flags.${SCOPE}.log`]: currentLogs,
            [`flags.${SCOPE}.grantedActions`]: actionsCount,
            [`flags.${SCOPE}.grantedByMsgId`]: grantedByMsgId,
            [`flags.${SCOPE}.grantedRestriction`]: grantedRestriction,
            [`flags.${SCOPE}.stunnedDecrement`]: stunnedDecrement
        });
    }

    /**
     * Computes turn-start Slowed/Stunned/Paralyzed drains for a minion starting its controller's turn with defaultActions > 0.
     */
    static async applyTurnStartDrains(minionCombatant: any, defaultActions: number): Promise<{ logs: any[]; stunnedDecrement: number }> {
        const logs: any[] = [];
        if (defaultActions <= 0 || !minionCombatant?.actor) {
            return { logs, stunnedDecrement: 0 };
        }
        const stunnedDecrement = await this.applyMinionActionDrains(minionCombatant, minionCombatant.actor, defaultActions, logs);
        return { logs, stunnedDecrement };
    }

    private static findActorCondition(actor: any, slug: string): any {
        return actor.itemTypes?.condition?.find?.((c: any) => c.slug === slug) ??
            actor.items?.find?.((i: any) => i.slug === slug) ??
            actor.conditions?.bySlug?.(slug)?.[0];
    }

    private static getActorConditionValue(actor: any, cond: any, slug: string): number {
        if (typeof cond?.value === "number") return cond.value;
        if (typeof cond?.system?.value?.value === "number") return cond.system.value.value;
        if (typeof actor.getConditionValue === "function") {
            const v = actor.getConditionValue(slug);
            if (typeof v === "number") return v;
        }
        if (actor.conditions?.bySlug) {
            const active = actor.conditions.bySlug(slug, { active: true })?.[0] ?? actor.conditions.bySlug(slug)?.[0];
            if (typeof active?.value === "number") return active.value;
        }
        // Also check if an effect on the actor grants Slowed/Stunned via badge or name (e.g. "Permanently Slowed 1")
        if (slug === "slowed" && actor.hasCondition?.("slowed")) return 1;
        return 0;
    }

    private static getIncapacitatingCondition(actor: any): { slug: string; label: string } | null {
        const conditions: Array<{ slug: string; key: string }> = [
            { slug: "paralyzed", key: "System.Paralyzed" },
            { slug: "unconscious", key: "System.Unconscious" },
            { slug: "petrified", key: "System.Petrified" }
        ];
        for (const cond of conditions) {
            if (actor?.hasCondition?.(cond.slug) || this.findActorCondition(actor, cond.slug)) {
                return { slug: cond.slug, label: translate(cond.key) };
            }
        }
        return null;
    }

    private static formatDrainLabel(incapLabel: string | null, stunnedVal: number, slowedVal: number): string {
        if (incapLabel) return incapLabel;
        if (stunnedVal > 0 && slowedVal > 0) return translate("System.StunnedSlowed", { stunned: stunnedVal, slowed: slowedVal });
        if (stunnedVal > 0) return translate("System.StunnedCount", { count: stunnedVal });
        return translate("System.SlowedCount", { count: slowedVal });
    }

    private static async applyMinionActionDrains(
        minionCombatant: any,
        actor: any,
        actionsCount: number,
        currentLogs: any[]
    ): Promise<number> {
        const isQuickened = Boolean(minionCombatant.getFlag?.(SCOPE, "isQuickenedSnapshot"));
        const maxAvailable = actionsCount + (isQuickened ? 1 : 0);

        const stunnedCondition = this.findActorCondition(actor, "stunned");
        const stunnedVal = this.getActorConditionValue(actor, stunnedCondition, "stunned");
        const slowedCondition = this.findActorCondition(actor, "slowed");
        const slowedVal = this.getActorConditionValue(actor, slowedCondition, "slowed");
        const incap = this.getIncapacitatingCondition(actor);

        const totalDrain = incap ? maxAvailable : Math.max(stunnedVal, slowedVal);
        if (totalDrain > 0) {
            currentLogs.unshift({
                id: "System",
                seq: ActionManager.getNextSequence(minionCombatant),
                actorId: minionCombatant.actorId ?? actor?.id ?? minionCombatant.id,
                actorName: minionCombatant.name ?? minionCombatant.tokenDoc?.name ?? actor?.name,
                type: "system",
                cost: Math.min(totalDrain, maxAvailable),
                msgId: "System",
                ...(incap ? { slug: incap.slug } : {}),
                label: this.formatDrainLabel(incap?.label ?? null, stunnedVal, slowedVal),
                isQuickenedEligible: true,
                category: "system",
                linkedMessages: []
            });
        }

        // Per PF2e rules, Stunned ONLY decrements when the minion actually gains actions (and loses up to maxAvailable of them)
        if (!stunnedCondition || stunnedVal <= 0) {
            return (minionCombatant.getFlag?.(SCOPE, "stunnedDecrement") as number) || 0;
        }

        const stunnedDecrement = Math.min(stunnedVal, maxAvailable);
        const newVal = stunnedVal - stunnedDecrement;
        if (newVal <= 0 && typeof stunnedCondition.delete === "function") {
            await stunnedCondition.delete({});
        } else if (typeof stunnedCondition.update === "function") {
            await stunnedCondition.update({ "system.value.value": newVal });
        } else if ("value" in stunnedCondition) {
            stunnedCondition.value = Math.max(0, newVal);
        }
        return stunnedDecrement;
    }

    private static async restoreMinionStunned(actor: any, stunnedDecrement: number): Promise<void> {
        const existingStunned = actor.itemTypes?.condition?.find?.((c: any) => c.slug === "stunned")
            ?? actor.items?.find?.((i: any) => i.slug === "stunned");
        if (existingStunned) {
            const restoredVal = (existingStunned.value ?? 0) + stunnedDecrement;
            if (typeof existingStunned.update === "function") {
                await existingStunned.update({ "system.value.value": restoredVal });
            } else {
                existingStunned.value = restoredVal;
            }
        } else if (typeof actor.increaseCondition === "function") {
            await actor.increaseCondition("stunned", { value: stunnedDecrement });
        }
    }

    /**
     * Returns true if a minion/companion has already been Commanded/Sustained this turn.
     */
    static isMinionCommanded(minionCombatant: any): boolean {
        if (!minionCombatant) return false;
        const granted = this.getGrantedActions(minionCombatant);
        const defaultActions = this.getDefaultActions(minionCombatant);
        const grantedByMsgId = minionCombatant.getFlag?.(SCOPE, "grantedByMsgId");
        return granted >= 2 || Boolean(grantedByMsgId) || (defaultActions === 0 && granted > 0);
    }

    /**
     * Returns true if a minion/companion can currently be Commanded/Sustained to receive 2 actions.
     */
    static isEligibleToBeCommanded(minionCombatant: any): boolean {
        if (!minionCombatant) return false;
        const isCommanded = this.isMinionCommanded(minionCombatant);
        const handler = this.getHandlerForCombatant(minionCombatant);
        return handler ? handler.isEligibleToBeCommanded(minionCombatant, isCommanded) : !isCommanded;
    }

    /**
     * Toggles manual action grant on a minion (defaultActions <-> 2) for free-action sustains
     * or manual overrides.
     */
    static async toggleManualGrant(minionCombatant: any): Promise<void> {
        if (!this.isEnabled() || !minionCombatant) return;
        const defaultActions = this.getDefaultActions(minionCombatant);
        const isCommanded = this.isMinionCommanded(minionCombatant);
        const next = isCommanded ? defaultActions : 2;
        await this.grantActionsToMinion(minionCombatant, next, isCommanded ? null : "manual-grant");
    }

    /**
     * Prompts the controlling player (or GM) to choose which uncommanded minion should receive the 2 actions
     * when multiple candidate minions exist.
     */
    static async promptSelectMinionToCommand(
        candidates: IVirtualMinionCombatant[],
        controllerCombatant: any,
        actionLabel: string
    ): Promise<IVirtualMinionCombatant | undefined> {
        if (candidates.length === 0) return undefined;
        if (candidates.length === 1) return candidates[0];

        const DialogV2 = (globalThis as any).foundry?.applications?.api?.DialogV2;
        if (!DialogV2 || typeof DialogV2.query !== "function" && typeof DialogV2.wait !== "function") {
            return candidates[0];
        }

        const { ownerUser, isRemotePlayerActive } = this.resolveRemoteOwnerUser(controllerCombatant.actor);

        const radioHtml = candidates
            .map((minion, idx) => `
                <label style="display:flex; align-items:center; gap:8px; padding:4px 0; cursor:pointer;" class="minion-command-choice" data-token-id="${minion.tokenId}">
                    <input type="radio" name="choice" value="${minion.id}" ${idx === 0 ? "checked" : ""} />
                    <img src="${minion.img}" style="width:28px; height:28px; border-radius:4px; object-fit:cover;" />
                    <span><strong>${minion.name}</strong></span>
                </label>
            `)
            .join("");

        try {
            let chosenId: string | undefined;
            if (isRemotePlayerActive && typeof DialogV2.query === "function") {
                const res = await DialogV2.query(ownerUser, "wait", {
                    window: { title: `Select Minion for ${actionLabel || "Command / Sustain"}` },
                    position: { width: 360 },
                    content: `<form class="pf2e-minion-select-dialog"><p>Choose which minion gains 2 actions:</p>${radioHtml}</form>`,
                    buttons: [{
                        action: "choose",
                        label: "Grant 2 Actions",
                        icon: "fa-solid fa-bolt",
                        default: true,
                        callback: (_event: any, button: any, dialog: any) => {
                            const form = button?.form || dialog?.element?.querySelector?.("form") || dialog?.querySelector?.("form");
                            const checked = form?.querySelector?.('input[name="choice"]:checked');
                            return checked?.value;
                        }
                    }]
                });
                chosenId = res?.choice ?? (typeof res === "string" ? res : undefined);
            } else if (typeof DialogV2.wait === "function") {
                chosenId = await DialogV2.wait({
                    window: { title: `Select Minion for ${actionLabel || "Command / Sustain"}` },
                    position: { width: 360 },
                    content: `<form class="pf2e-minion-select-dialog"><p>Choose which minion gains 2 actions:</p>${radioHtml}</form>`,
                    buttons: [{
                        action: "ok",
                        label: "Grant 2 Actions",
                        icon: "fa-solid fa-bolt",
                        default: true,
                        callback: (_event: any, button: any, dialog: any) => {
                            const form = button?.form || dialog?.element?.querySelector?.("form") || dialog?.querySelector?.("form");
                            const checked = form?.querySelector?.('input[name="choice"]:checked');
                            return checked?.value;
                        }
                    }]
                });
            }

            if (chosenId) {
                return candidates.find(c => c.id === chosenId) ?? candidates[0];
            }
        } catch (_e) {
            // Fallback to first candidate if dialog is dismissed or unavailable
        }
        return candidates[0];
    }

    private static resolveRemoteOwnerUser(actor: any): { ownerUser: any; isRemotePlayerActive: boolean } {
        const users = (globalThis as any).game?.users;
        let usersList: any[] = [];
        if (Array.isArray(users)) {
            usersList = users;
        } else if (users?.contents) {
            usersList = users.contents;
        } else if (typeof users?.filter === "function") {
            usersList = users.filter(() => true);
        }

        const findUser = (id: string) =>
            (typeof users?.get === "function" ? users.get(id) : undefined) ??
            usersList.find((u: any) => u?.id === id);

        const playerOwnerId = Object.entries(actor?.ownership ?? {}).find(
            ([userId, level]) => level === 3 && userId !== "default" && !findUser(userId)?.isGM
        )?.[0];

        const ownerUser = playerOwnerId ? findUser(playerOwnerId) : undefined;
        const currentUserId = (globalThis as any).game?.user?.id;
        // Only query over socket if a non-GM player owner is currently online and active; otherwise show DialogV2.wait directly on the GM client!
        const isRemotePlayerActive = Boolean(ownerUser?.active && ownerUser.id !== currentUserId);
        return { ownerUser, isRemotePlayerActive };
    }

    private static isSustainOrCommandAction(action: any): boolean {
        const slug = (action.slug || "").toLowerCase().replace(/['’]/g, "");
        const label = (action.label || "").toLowerCase();
        const sustainOrCommandSlugs = new Set([
            "sustain-a-spell",
            "sustain",
            "sustain-an-effect",
            "command-an-animal",
            "command-a-minion",
            "cavaliers-charge"
        ]);
        return action.category === "sustain" ||
            sustainOrCommandSlugs.has(slug) ||
            label.startsWith("sustain") ||
            label.startsWith("command") ||
            label.replace(/['’]/g, "").startsWith("cavaliers charge");
    }

    private static narrowMinionCandidates(uncommanded: IVirtualMinionCombatant[], action: any): IVirtualMinionCombatant[] {
        let matched: IVirtualMinionCombatant[] = uncommanded;
        for (const handler of this.handlers) {
            if (!handler.isEnabled() || !handler.narrowCandidates) continue;
            matched = handler.narrowCandidates(matched, action);
        }
        return matched;
    }

    /**
     * Called when a controller logs an action; if it is a Sustain or Command action, grants 2 actions to the appropriate summon/companion.
     */
    static async handleControllerActionAdded(controllerCombatant: any, action: any, combat?: any): Promise<void> {
        if (!this.isEnabled() || !isCurrentUserActiveGM()) return;
        if (!controllerCombatant || this.isMinion(controllerCombatant)) return;
        if (!this.isSustainOrCommandAction(action)) return;

        const minions = this.getSummonedMinionsForCombatant(controllerCombatant, combat);
        const uncommanded = minions.filter(m => this.isEligibleToBeCommanded(m));
        if (uncommanded.length === 0) return;

        const normalizedSlug = (action.slug || "").toLowerCase().replace(/['’]/g, "");
        const normalizedLabel = (action.label || "").toLowerCase().replace(/['’]/g, "");
        const grantRestriction: "stride" | null =
            (normalizedSlug === "cavaliers-charge" || normalizedLabel.startsWith("cavaliers charge"))
                ? "stride"
                : null;

        // 0. If the Sustain Reminder card carried a specific minionTokenId, match that minion token directly!
        const explicitMinionTokenId = action.sustainItem?.minionTokenId;
        const directMatch = explicitMinionTokenId ? uncommanded.find(m => m.tokenId === explicitMinionTokenId) : undefined;
        if (directMatch) {
            await this.grantActionsToMinion(directMatch, 2, action.msgId, grantRestriction);
            return;
        }

        // 1. Try matching by handler-specific candidate narrowing (e.g. sustained spell itemId/itemName)
        const matchedCandidates = this.narrowMinionCandidates(uncommanded, action);

        // 2. If only 1 candidate matches, grant immediately; otherwise prompt the controller to choose which minion
        const targetMinion = matchedCandidates.length === 1
            ? matchedCandidates[0]
            : await this.promptSelectMinionToCommand(matchedCandidates, controllerCombatant, action.label || "Sustain");

        if (targetMinion && this.isEligibleToBeCommanded(targetMinion)) {
            await this.grantActionsToMinion(targetMinion, 2, action.msgId, grantRestriction);
        }
    }

    /**
     * Caps any unspent "stride"-restricted grant (e.g. from Cavalier's Charge) to the number of actions
     * the minion has already spent, preventing further Strides once the controller moves on to another action.
     */
    static async expireUnspentStrideGrants(controllerCombatant: any, excludeMsgId?: string, combat?: any): Promise<void> {
        if (!this.isEnabled() || !isCurrentUserActiveGM()) return;
        if (!controllerCombatant || this.isMinion(controllerCombatant)) return;

        const minions = this.getSummonedMinionsForCombatant(controllerCombatant, combat);
        const updates: Promise<any>[] = [];
        for (const minion of minions) {
            if (this.getGrantedRestriction(minion) !== "stride") continue;
            const grantedByMsgId = minion.getFlag?.(SCOPE, "grantedByMsgId");
            if (excludeMsgId && grantedByMsgId === excludeMsgId) continue;

            const granted = this.getGrantedActions(minion);
            const log = (minion.getFlag?.(SCOPE, "log") as any[]) || [];
            const spentActions = log
                .filter(e => e && e.type !== "reaction")
                .reduce((sum, e) => sum + (typeof e.cost === "number" ? e.cost : 0), 0);

            if (spentActions < granted) {
                updates.push(minion.update({
                    [`flags.${SCOPE}.grantedActions`]: Math.max(0, spentActions)
                }));
            }
        }
        await Promise.all(updates);
    }

    /**
     * Called when a controller removes/undoes an action; revokes any minion action grant linked to that msgId.
     */
    static async handleControllerActionRemoved(controllerCombatant: any, removedMsgId: string, combat?: any): Promise<void> {
        if (!this.isEnabled() || !isCurrentUserActiveGM()) return;
        if (!controllerCombatant || this.isMinion(controllerCombatant)) return;

        const minions = this.getSummonedMinionsForCombatant(controllerCombatant, combat);
        for (const minion of minions) {
            const grantedBy = minion.getFlag(SCOPE, "grantedByMsgId");
            if (grantedBy && grantedBy === removedMsgId) {
                const defaultActions = this.getDefaultActions(minion);
                await this.grantActionsToMinion(minion, defaultActions, null);
            }
        }
    }

    /**
     * Runs combat-start initialization for all enabled handlers (e.g., Animal Companion ownership detection).
     */
    static runCombatStartCompanionDetection(combat: any): void {
        if (!this.isEnabled() || !combat) return;
        const tokenDocs = this.getSceneTokenDocs(combat).filter(
            tokenDoc => !this.isTokenExcludedFromCombat(tokenDoc, combat)
        );
        for (const handler of this.handlers) {
            if (handler.isEnabled() && handler.onCombatStart) {
                handler.onCombatStart(combat, tokenDocs);
            }
        }
    }

    /**
     * Handles postPf2eSummon hook when a creature is freshly summoned during combat.
     * Note: PF2e Summons Assistant fires postPf2eSummon on the client that placed the summon BEFORE it calls
     * summonedCreatureActor.setFlag("pf2e-summons-assistant", "summoner", ...).
     * Per PF2e rules, a creature summoned on the caster's turn immediately gains 2 actions.
     */
    static async handlePostSummon(tokenDoc: any, summonerItem: any, summonerActor: any): Promise<void> {
        if (!this.isEnabled() || !tokenDoc) return;
        const combat = (globalThis as any).game?.combat;
        if (!combat?.active) return;

        const controller = getCombatants(combat).find(
            (c: any) => c.actorId === summonerActor?.id || c.actor?.id === summonerActor?.id
        );
        if (!controller) return;

        // Ensure movement history starts clean for the newly placed summon token
        if (tokenDoc.id) {
            MovementHistoryService.broadcastReset(tokenDoc.id);
            MovementHistoryService.resetTurnCoords(tokenDoc.id);
        }

        // If the current client can update the token (Active GM or owner of the newly spawned token), initialize flags
        const canUpdateToken = isCurrentUserActiveGM() || Boolean(tokenDoc.isOwner || tokenDoc.actor?.isOwner);
        if (canUpdateToken) {
            const virtual = this.getOrCreateVirtualCombatant(tokenDoc, controller);
            const isSummonerTurn = combat.combatant?.id === controller.id;
            const isQuickened = Boolean(virtual.actor?.hasCondition?.("quickened"));

            // In PF2e, chatMessage.item for a cast spell is often a transient EmbeddedSpell where .id is undefined
            // or different from what SustainDetector extracted from flags.pf2e.origin.uuid / sustainData.
            // Fall back to the controller's most recent logged action that has a sustainItem!
            const controllerLogs = (controller.getFlag?.(SCOPE, "log") as any[]) || [];
            const latestSustainEntry = [...controllerLogs].reverse().find(e => e?.sustainItem?.id);
            const resolvedItemId =
                summonerItem?.id ||
                summonerItem?._id ||
                latestSustainEntry?.sustainItem?.id ||
                null;
            const resolvedItemName =
                summonerItem?.name ||
                latestSustainEntry?.sustainItem?.name ||
                null;

            await virtual.update({
                [`flags.${SCOPE}.summonerActorId`]: summonerActor?.id ?? null,
                [`flags.${SCOPE}.log`]: [],
                [`flags.${SCOPE}.actionsSpent`]: 0,
                [`flags.${SCOPE}.reactionsSpent`]: 0,
                [`flags.${SCOPE}.isQuickenedSnapshot`]: isQuickened,
                [`flags.${SCOPE}.summonedByItemId`]: resolvedItemId,
                [`flags.${SCOPE}.summonedByItemName`]: resolvedItemName,
                [`flags.${SCOPE}.lastOverspendAlert`]: 0
            });
            await this.grantActionsToMinion(virtual, isSummonerTurn ? 2 : 0, isSummonerTurn ? "summon-initial" : null);
        }

        (globalThis as any).ui?.combat?.render?.();
    }
}
