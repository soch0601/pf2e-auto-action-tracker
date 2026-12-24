import { SCOPE } from "./globals.ts";
import { logError, logWarn, logInfo } from "./logger.ts";
import { SettingsManager } from "./SettingsManager.ts";
import { ActorManager } from "./ActorManager.ts";
import type { ActorPF2e, CombatantPF2e } from "module-helpers";
import { ComplexActionEngine } from "./complexActions/ComplexActionEngine.ts";
import { ComplexActionFormatter } from "./complexActions/ComplexActionFormatter.ts";
import { getCurrentMapStateFromLog } from "./mapTracker.ts";
import { isCurrentUserActiveGM } from "./foundryCompat.ts";
import { type ActionLogEntry, getEntryCost, isMoveAction } from "./ActionLogTypes.ts";
import { DBManager } from "./DBManager.ts";
import { ItemRefundService } from "./items/ItemRefundService.ts";
import { MovementHistoryService } from "./MovementHistoryService.ts";
import { AlertService } from "./chat/AlertService.ts";
import { ChatMessageService } from "./chat/ChatMessageService.ts";
import { SustainReminderService } from "./chat/SustainReminderService.ts";
import { SocketSender } from "./sockets/SocketSender.ts";
import { SummonManager } from "./summons/index.ts";
import { translate } from "./i18n.ts";
import { getSystemFlags } from "./systemCompat.ts";

// Language-safe identifier for the system entry that drains reactions (stunned/paralyzed/etc.).
export const REACTION_LOST_SLUG = "reaction-lost";

export class ActionManager {
    private static writeQueues = new Map<string, Promise<any>>();
    private static seqHighWaterMark = new Map<string, number>();

    private static getMaxSeqInLog(entries: readonly ActionLogEntry[] | undefined): number {
        if (!entries || entries.length === 0) return 0;
        let max = 0;
        for (const entry of entries) {
            if (typeof entry.seq === "number" && entry.seq > max) {
                max = entry.seq;
            }
            const children = entry.ComplexActionState?.orderedActivityChildActions;
            if (children && children.length > 0) {
                const childMax = this.getMaxSeqInLog(children);
                if (childMax > max) max = childMax;
            }
        }
        return max;
    }

    static getNextSequence(combatant: CombatantPF2e): number {
        const c = combatant as any;
        const master = c?.controllerCombatant ?? this.resolvePoolCombatant(combatant);
        const m = master as any;
        const masterId = m?.id || m?.actorId || "default";

        let maxSeq = this.getMaxSeqInLog(DBManager.getLog(master));
        const minionsMap = m?.getFlag?.(SCOPE, "minions") ?? m?.flags?.[SCOPE]?.minions;
        if (minionsMap && typeof minionsMap === "object") {
            for (const subData of Object.values(minionsMap) as any[]) {
                const subMax = this.getMaxSeqInLog(subData?.log);
                if (subMax > maxSeq) maxSeq = subMax;
            }
        }

        const highWater = this.seqHighWaterMark.get(masterId) ?? 0;
        const nextSeq = Math.max(maxSeq, highWater) + 1;
        this.seqHighWaterMark.set(masterId, nextSeq);
        return nextSeq;
    }

    static getEntryCost(entry: ActionLogEntry, log?: readonly ActionLogEntry[]): number {
        return getEntryCost(entry, log);
    }

    private static resolvePoolCombatant(combatant: CombatantPF2e): CombatantPF2e {
        if (SummonManager.isEnabled() && SummonManager.sharesControllerPool(combatant)) {
            const c = combatant as any;
            const controller = c.controllerCombatant
                ?? SummonManager.findControllerCombatant((globalThis as any).game?.combat, c.actor, c.tokenDoc ?? c.token);
            if (controller) return controller;
        }
        return combatant;
    }

    /**
     * READ-ONLY ACCESSORS
     * We return clones to prevent external mutation of the flag data.
     */
    static getActions(combatant: CombatantPF2e): ReadonlyArray<ActionLogEntry> {
        return Object.freeze(DBManager.getLog(this.resolvePoolCombatant(combatant)));
    }

    static getActionById(combatant: CombatantPF2e, msgId: string): ActionLogEntry | undefined {
        return this.getFlattenedActions(combatant).find(e => e.msgId === msgId);
    }

    /**
     * Link a damage application card to the action that caused it
     */
    public static async linkDamageApplicationToAction(combatant: CombatantPF2e, originMsgId: string, targetUuid: string, cardId: string) {
        const targetCombatant = this.resolvePoolCombatant(combatant);
        const cId = (targetCombatant as any).id;
        const existing = this.writeQueues.get(cId) || Promise.resolve();

        const newPromise = existing.then(async () => {
            try {
                await this._linkDamageApplicationToActionInternal(targetCombatant, originMsgId, targetUuid, cardId);
            } catch (err) {
                logError("ActionManager | linkDamageApplicationToAction queue error:", err);
            }
        });

        this.writeQueues.set(cId, newPromise);
        await newPromise;
    }

    /**
     * Link a spell attack roll to the action that cast or sustained it
     */
    public static async linkSpellAttackToAction(combatant: CombatantPF2e, itemUuid: string | undefined, itemId: string | undefined, originUuid: string | undefined, itemName: string | undefined, msgId: string) {
        const targetCombatant = this.resolvePoolCombatant(combatant);
        const log = DBManager.getLog(targetCombatant);
        // Look backwards to find the most recent spell cast that matches this item
        for (let i = log.length - 1; i >= 0; i--) {
            const entry = log[i];
            const isMatch = entry.itemUsage?.uuid === itemUuid ||
                (originUuid && entry.itemUsage?.uuid === originUuid) ||
                entry.spellSlot?.entryId === itemId ||
                entry.sustainItem?.id === itemId ||
                (entry.label && itemName && (entry.label.includes(itemName) || itemName.includes(entry.label)));
            if (isMatch) {
                const linkedMessages = [...(entry.linkedMessages || []), { type: 'attack', msgId } as const];
                await this.editAction(targetCombatant, entry.msgId, { linkedMessages });
                return true;
            }
        }
        return false;
    }

    static getLastAction(combatant: CombatantPF2e): { entry: ActionLogEntry, isSubAction: boolean, subAction?: ActionLogEntry, actionLabel?: string } | undefined {
        const logs = DBManager.getLog(this.resolvePoolCombatant(combatant));
        if (!logs || logs.length === 0) return undefined;

        const lastEntry = logs[logs.length - 1];

        // If it's a complex action, check for the most recent child message
        if (lastEntry.ComplexActionState) {
            const childActions = ComplexActionEngine.getAllChildActions(lastEntry.ComplexActionState);
            if (childActions && childActions.length > 0) {
                const lastChildAction = childActions[childActions.length - 1];
                const leafLabel = ComplexActionEngine.getLeafLabel(lastEntry.ComplexActionState, lastChildAction.msgId);
                return {
                    entry: lastEntry,
                    isSubAction: true,
                    subAction: lastChildAction,
                    actionLabel: leafLabel
                };
            }
        }

        return { entry: lastEntry, isSubAction: false };
    }

    static getInterruptibleMoveId(combatant: CombatantPF2e): string | undefined {
        const lastResult = this.getLastAction(combatant);
        const state = lastResult?.entry.ComplexActionState;
        return state ? ComplexActionEngine.getInterruptibleMoveId(state) : undefined;
    }

    /**
     * Handle start of turn shenanigans, including resetting the previous round's actions and getting the
     * fresh list of actions to spend for this round
     */
    static async handleStartOfTurn(combatant: CombatantPF2e) {
        const c = combatant as any;
        const actor: ActorPF2e = c.actor;
        if (!actor) return;

        // Reset any captured movement history for this turn
        const tokenId = c.tokenId || c.token?.id;
        if (tokenId) {
            MovementHistoryService.broadcastReset(tokenId);
        }

        // Reset sequence high-water mark when turn history clears
        if (c.id) {
            this.seqHighWaterMark.delete(c.id);
        }

        // 1. Logic call to ActorManager, but the ActionManager does the filing
        const isQuickened = ActorManager.getQuickenedState(combatant);

        // 2. Calculate drains using the combatant (which hasn't updated its flag yet, so we pass state)
        const { logEntries, actionsSpent, reactionsSpent } = this.calculateStartOfTurnDrains(combatant);
        for (let i = 0; i < logEntries.length; i++) {
            const seq = this.getNextSequence(combatant);
            logEntries[i] = {
                ...logEntries[i],
                id: logEntries[i].id || logEntries[i].msgId,
                seq,
                actorId: logEntries[i].actorId ?? c.actorId ?? c.actor?.id ?? c.id,
                actorName: logEntries[i].actorName ?? c.name ?? c.token?.name ?? c.actor?.name
            };
        }

        // 3. RAW Stunned Logic
        const stunnedCondition = actor.itemTypes.condition.find(c => c.slug === "stunned");
        let stunnedCost = 0;

        if (stunnedCondition) {
            const currentVal = (stunnedCondition.value ?? 0);
            const maxActions = ActorManager.getMaxActions(c);
            stunnedCost = Math.min(currentVal, maxActions);

            const newVal = currentVal - stunnedCost;
            if (newVal <= 0) {
                await stunnedCondition.delete({});
            } else {
                await stunnedCondition.update({ "system.value.value": newVal } as any);
            }
            logInfo(`RAW: Decremented Stunned on ${actor.name} by ${stunnedCost}.`);
        }

        // 4. ATOMIC UPDATE
        await DBManager.updateLogs(combatant, logEntries, true, undefined, {
            [`flags.${SCOPE}.isQuickenedSnapshot`]: isQuickened,
            [`flags.${SCOPE}.lastOverspendAlert`]: 0,
            [`flags.${SCOPE}.lastReactionOverspendAlert`]: 0
        });

        // 5. Reset any summoned minions or animal companions belonging to this combatant
        //    (0 for summons/young companions; 1 free action for Mature+ animal companions)
        if (SummonManager.isEnabled() && !SummonManager.isMinion(combatant)) {
            const minions = SummonManager.getSummonedMinionsForCombatant(combatant);
            for (const minion of minions) {
                if (minion.tokenId) {
                    MovementHistoryService.broadcastReset(minion.tokenId);
                    MovementHistoryService.resetTurnCoords(minion.tokenId);
                }
                if (SummonManager.sharesControllerPool(minion)) continue;
                const minionQuickened = ActorManager.getQuickenedState(minion as any);
                const defaultActions = SummonManager.getDefaultActions(minion);
                const { logs: rawDrainLogs, stunnedDecrement } = defaultActions > 0
                    ? await SummonManager.applyTurnStartDrains(minion, defaultActions)
                    : { logs: [], stunnedDecrement: 0 };

                const drainLogs = rawDrainLogs.map(entry => ({
                    ...entry,
                    id: entry.id || entry.msgId,
                    seq: entry.seq ?? this.getNextSequence(minion as any),
                    actorId: entry.actorId ?? minion.actorId ?? minion.actor?.id ?? minion.id,
                    actorName: entry.actorName ?? minion.name ?? minion.tokenDoc?.name ?? minion.actor?.name
                }));

                await DBManager.updateLogs(minion as any, drainLogs, true, undefined, {
                    [`flags.${SCOPE}.isQuickenedSnapshot`]: minionQuickened,
                    [`flags.${SCOPE}.lastOverspendAlert`]: 0,
                    [`flags.${SCOPE}.lastReactionOverspendAlert`]: 0,
                    [`flags.${SCOPE}.grantedActions`]: defaultActions,
                    [`flags.${SCOPE}.grantedByMsgId`]: null,
                    [`flags.${SCOPE}.grantedRestriction`]: null,
                    [`flags.${SCOPE}.stunnedDecrement`]: stunnedDecrement
                });
            }
        }

        await SustainReminderService.checkSustainReminder(c);
    }

    /**
     * Handle end of turn shenanigans, including decrement stunned.  Per RAW in PF2E - this should be done at the
     * beginning of the turn.  But done at the end for user's visual confirmation
     */
    static handleEndOfTurn(combatant: CombatantPF2e) {
        const actor = (combatant as any).actor;
        if (!actor) return;

        // Check for underspend to alert the player they had actions left
        const log = this.getActions(combatant);
        this.checkUnderSpend(combatant, log);

        // Also check underspend for any summoned minions that were granted actions this turn
        if (SummonManager.isEnabled() && !SummonManager.isMinion(combatant)) {
            const minions = SummonManager.getSummonedMinionsForCombatant(combatant);
            for (const minion of minions) {
                if (SummonManager.sharesControllerPool(minion)) continue;
                const minionLog = this.getActions(minion as any);
                this.checkUnderSpend(minion as any, minionLog);
            }
        }

        // Reset all movement history for the next round to ensure a clean state
        MovementHistoryService.broadcastReset();

        // Stunned logic is removed from here because it's now handled at Start of Turn per RAW.
    }

    private static enrichActionMetadata(
        combatant: CombatantPF2e,
        action: ActionLogEntry,
        currentLog?: readonly ActionLogEntry[],
        seqOverride?: number
    ): ActionLogEntry {
        const c = combatant as any;
        const combat = (globalThis as any).game?.combat;
        const round = typeof combat?.round === "number" ? combat.round : undefined;
        const activeCombatant = combat?.combatant;
        const activeActorName = activeCombatant?.name || activeCombatant?.token?.name || activeCombatant?.actor?.name || undefined;

        const isReaction = action.type === 'reaction';
        const rawCost = getEntryCost(action, currentLog);
        let costType: 'action' | 'free' | 'reaction' = 'action';
        if (isReaction) {
            costType = 'reaction';
        } else if (rawCost <= 0) {
            costType = 'free';
        }

        let actionCount: 0 | 1 | 2 | 3 = 0;
        if (costType === 'action') {
            actionCount = Math.min(3, Math.max(1, rawCost)) as 1 | 2 | 3;
        }

        const isOutOfTurn = Boolean(activeCombatant && c?.id && activeCombatant.id !== c.id);
        let turnContext = action.turnContext;
        if (!turnContext && (isReaction || (costType === 'free' && isOutOfTurn)) && (round !== undefined || activeActorName)) {
            turnContext = {
                ...(activeActorName ? { activeActorName } : {}),
                ...(round !== undefined ? { round } : {})
            };
        }

        return {
            ...action,
            id: action.id || action.msgId,
            seq: action.seq ?? seqOverride,
            actorId: action.actorId ?? c?.actorId ?? c?.actor?.id ?? c?.id,
            actorName: action.actorName ?? c?.name ?? c?.token?.name ?? c?.actor?.name,
            costType: action.costType ?? costType,
            actionCount: action.actionCount ?? actionCount,
            round: action.round ?? round,
            ...(turnContext ? { turnContext } : {})
        };
    }

    /**
     * Add a new ActionLogEntry to the action log for the current turn
     */
    static async addAction(combatant: CombatantPF2e, action: ActionLogEntry): Promise<void> {
        const poolTarget = this.resolvePoolCombatant(combatant);
        if (poolTarget !== combatant) {
            if (action.type !== 'system') {
                const sub = combatant as any;
                action = {
                    ...action,
                    isEidolon: true,
                    actorId: action.actorId ?? sub.actorId ?? sub.actor?.id ?? sub.id,
                    actorName: action.actorName ?? sub.name ?? sub.token?.name ?? sub.actor?.name ?? "Eidolon",
                    label: action.label.startsWith("Eidolon: ") ? action.label : `Eidolon: ${action.label}`
                };
            }
            return await this.addAction(poolTarget, action);
        }

        const c = combatant as any;

        if (!isCurrentUserActiveGM()) {
            return await SocketSender.sendAddAction(c.id, action);
        }

        const tokenId = c.tokenId || c.token?.id;
        const currentLog = [...DBManager.getLog(combatant)];
        const nextSeq = action.seq ?? this.getNextSequence(combatant);
        action = this.enrichActionMetadata(combatant, action, currentLog, nextSeq);

        if (action.type === 'system') {
            currentLog.push(action);
            await DBManager.updateLogs(combatant, currentLog, false);
            return;
        }

        let incomingSlug = action.slug || (action.type === 'action' ? 'strike' : action.type);
        if (incomingSlug.replace(/['’]/g, "").toLowerCase() === "cavaliers-charge") {
            incomingSlug = "cavalier's-charge";
        }

        // Cross-actor activity claiming (e.g., Cavalier's Charge mount Stride claimed into rider's open activity)
        if (c.controllerCombatant && (c.isVirtualMinion || SummonManager.isMinion(combatant)) && !SummonManager.sharesControllerPool(combatant)) {
            const controller = c.controllerCombatant;
            const controllerLog = [...DBManager.getLog(controller)];
            const openControllerEntry = controllerLog.find(e =>
                e.ComplexActionState &&
                !e.ComplexActionState.completedBy &&
                Object.values(e.ComplexActionState.leaves).some(l => l.actorRole === 'companion' && !l.isClosed)
            );
            if (openControllerEntry?.ComplexActionState) {
                const companionAction: ActionLogEntry = {
                    ...action,
                    isCompanion: true,
                    actorId: action.actorId ?? c.actorId ?? c.actor?.id ?? c.id,
                    actorName: action.actorName ?? c.name ?? c.token?.name ?? c.actor?.name
                };
                const result = ComplexActionEngine.evaluate(openControllerEntry.ComplexActionState, {
                    slug: incomingSlug,
                    action: companionAction,
                    cost: companionAction.cost,
                    type: companionAction.category
                }, controller);
                if (result.claimed) {
                    openControllerEntry.ComplexActionState = result.newState;
                    openControllerEntry.label = ComplexActionFormatter.toString(result.newState);
                    const overrideCost = ComplexActionEngine.getOverrideCost(result.newState);
                    if (overrideCost !== undefined) {
                        openControllerEntry.cost = overrideCost;
                    }
                    await DBManager.updateLogs(controller, controllerLog, false);
                    return;
                }
            }
        }

        logInfo(
            `ActionManager | addAction for "${c.name}" | label: "${action.label}", slug: "${incomingSlug}", category: "${action.category}", type: "${action.type}", cost: ${typeof action.cost === "function" ? "<dynamic>" : action.cost}, msgId: ${action.msgId}`
        );

        // 0. Prepare potential new sequence for the incoming action
        const newSequence = ComplexActionEngine.maybeStart(incomingSlug, action.msgId, (combatant as unknown as Combatant).token);
        if (newSequence) {
            if (Object.values(newSequence.leaves).some(l => l.actorRole)) {
                const summonerName = c.name || c.token?.name || c.actor?.name || "Summoner";
                const eidolonMinion = SummonManager.isEnabled()
                    ? SummonManager.getSummonedMinionsForCombatant(combatant).find(m => SummonManager.sharesControllerPool(m))
                    : undefined;
                const companionMinion = SummonManager.isEnabled()
                    ? SummonManager.getSummonedMinionsForCombatant(combatant).find(m => !SummonManager.sharesControllerPool(m))
                    : undefined;
                newSequence.actorNames = {
                    summoner: summonerName,
                    eidolon: eidolonMinion?.name || "Eidolon",
                    companion: companionMinion?.name || "Companion"
                };
            }
            action.ComplexActionState = newSequence;
            if (action.baseCost === undefined && typeof action.cost === "number") {
                action.baseCost = action.cost;
            }
            action.label = ComplexActionFormatter.toString(newSequence);
            logInfo(`ActionManager | Started new ComplexActionState for "${incomingSlug}" (parentMessageId: ${action.msgId})`);
        }

        // 1. Check for OPEN sequences
        const openEntry = currentLog.find(e => e.ComplexActionState && !e.ComplexActionState.completedBy);

        if (openEntry && openEntry.ComplexActionState) {
            const wasCompleteBeforeClaim = ComplexActionEngine.isComplete(openEntry.ComplexActionState);

            logInfo(
                `ActionManager | Open ComplexAction "${openEntry.ComplexActionState.activitySlug}" found on "${c.name}". Evaluating incoming action "${incomingSlug}" (category: "${action.category}", cost: ${typeof action.cost === "function" ? "<dynamic>" : action.cost})...`
            );

            const result = ComplexActionEngine.evaluate(openEntry.ComplexActionState!, {
                slug: incomingSlug,
                action,
                cost: action.cost,
                type: action.category
            },
                combatant);

            if (result.claimed) {
                openEntry.ComplexActionState = result.newState;
                // Use toString() for a clean, dynamic label
                openEntry.label = ComplexActionFormatter.toString(result.newState);

                logInfo(
                    `ActionManager | Incoming action "${incomingSlug}" (${action.msgId}) CLAIMED by open ComplexAction "${openEntry.ComplexActionState.activitySlug}". Complete: ${ComplexActionEngine.isComplete(result.newState)}`
                );

                // If this action completed the sequence and it wasn't a move, reset movement history
                if (ComplexActionEngine.isComplete(result.newState) && !wasCompleteBeforeClaim && !isMoveAction(action.msgId)) {
                    if (tokenId) MovementHistoryService.resetCapturedHistory(tokenId);
                }

                const overrideCost = ComplexActionEngine.getOverrideCost(result.newState);

                // Only update the entry cost if an override was explicitly found
                if (overrideCost !== undefined) {
                    logInfo(`ActionManager | Applying overrideParentCost=${overrideCost} to "${openEntry.ComplexActionState.activitySlug}"`);
                    openEntry.cost = overrideCost;
                    openEntry.actionCount = Math.min(3, Math.max(1, overrideCost)) as 1 | 2 | 3;
                }

                await DBManager.updateLogs(combatant, currentLog, false);
                return;
            } else if (ComplexActionEngine.canComplete(openEntry.ComplexActionState)) {
                logInfo(
                    `ActionManager | Incoming action "${incomingSlug}" NOT claimed by "${openEntry.ComplexActionState.activitySlug}", but open activity is satisfied (canComplete=true). Auto-completing "${openEntry.ComplexActionState.activitySlug}" and logging "${incomingSlug}" separately.`
                );
                const lastChild = ComplexActionEngine.getAllChildActions(openEntry.ComplexActionState).reverse()[0];
                openEntry.ComplexActionState = ComplexActionEngine.complete(openEntry.ComplexActionState, lastChild?.msgId ?? openEntry.msgId);
                openEntry.label = ComplexActionFormatter.toString(openEntry.ComplexActionState);
                // Sequence completed/ejected, reset history
                if (tokenId) MovementHistoryService.resetCapturedHistory(tokenId);
            } else if (this.getEntryCost(action, currentLog) > 0) {
                // Sequence Broken
                logInfo(
                    `ActionManager | Sequence Broken! Incoming action "${incomingSlug}" (cost > 0) was NOT claimed by "${openEntry.ComplexActionState.activitySlug}" and activity is not yet satisfied.`
                );
                openEntry.ComplexActionState = ComplexActionEngine.complete(openEntry.ComplexActionState, action.msgId);
                AlertService.triggerAlert(
                    c.actor,
                    translate("Alert.SequenceBrokenHeader"),
                    translate("Alert.SequenceCancelled", { label: openEntry.label }),
                    'whisperComplexAction'
                );
                // Sequence broken, reset history
                if (tokenId) MovementHistoryService.resetCapturedHistory(tokenId);
            } else {
                logInfo(
                    `ActionManager | Incoming action "${incomingSlug}" (cost 0) was NOT claimed by "${openEntry.ComplexActionState.activitySlug}", keeping sequence open.`
                );
            }
        }

        if (!action.ComplexActionState) {
            if (!isMoveAction(action.msgId)) {
                // Not a move and not starting a sequence, reset history
                if (tokenId) MovementHistoryService.broadcastReset(tokenId);
            }
        }

        currentLog.push(action);
        await DBManager.updateLogs(combatant, currentLog, false);
        if (SummonManager.isEnabled() && !SummonManager.isMinion(combatant)) {
            if (this.getEntryCost(action, currentLog) > 0) {
                await SummonManager.expireUnspentStrideGrants(combatant, action.msgId);
            }
            await SummonManager.handleControllerActionAdded(combatant, action);
        }
    }

    /**
     * Edit an existing ActionLogEntry (or sub-action) in the log.
     * Handles re-evaluation of complex activities if an edit "fixes" a broken sequence.
     */
    static async editAction(combatant: CombatantPF2e, msgId: string, updates: Partial<ActionLogEntry>): Promise<void> {
        const poolTarget = this.resolvePoolCombatant(combatant);
        if (poolTarget !== combatant) {
            const prefixedUpdates = (typeof updates.label === 'string' && updates.label && !updates.label.startsWith("Eidolon: "))
                ? { ...updates, label: `Eidolon: ${updates.label}` }
                : updates;
            return await this.editAction(poolTarget, msgId, prefixedUpdates);
        }

        const c = combatant as any;
        if (!this.getActionById(combatant, msgId) && c.controllerCombatant && (c.isVirtualMinion || SummonManager.isMinion(combatant)) && !SummonManager.sharesControllerPool(combatant)) {
            if (this.getActionById(c.controllerCombatant, msgId)) {
                return await this.editAction(c.controllerCombatant, msgId, updates);
            }
        }

        if (!isCurrentUserActiveGM()) {
            return await SocketSender.sendEditAction(c.id, msgId, updates);
        }

        const currentLog = [...DBManager.getLog(combatant)];

        // 1. Identify the target and potential parent
        const topLevelIndex = currentLog.findIndex(e => e.msgId === msgId);
        const parentEntry = currentLog.find(e =>
            e.ComplexActionState &&
            ComplexActionEngine.getAllChildMessageIds(e.ComplexActionState).includes(msgId)
        );

        // 2. CASE A: Editing an action already inside a Special Activity
        if (parentEntry && parentEntry.ComplexActionState) {
            const oldState = parentEntry.ComplexActionState;
            const newState = ComplexActionEngine.edit(oldState, msgId, updates, combatant);

            const oldLeaf = ComplexActionEngine.findLeafByMessageId(oldState, msgId);
            const newLeaf = ComplexActionEngine.findLeafByMessageId(newState, msgId);
            const subAction = newLeaf?.childActions.find(a => a.msgId === msgId);

            // If the edit makes a previously valid action invalid, eject it
            if (newLeaf && subAction && !newLeaf.satisfied && oldLeaf?.satisfied) {
                parentEntry.ComplexActionState = ComplexActionEngine.remove(oldState, msgId);

                // Mark as broken by this specific message ID
                parentEntry.ComplexActionState = ComplexActionEngine.complete(parentEntry.ComplexActionState, msgId);
                parentEntry.label = ComplexActionFormatter.toString(parentEntry.ComplexActionState);

                // Promote the edited action to the top-level log
                currentLog.push({ ...subAction, ...updates });

                AlertService.triggerAlert(
                    c.actor,
                    translate("Alert.SequenceBrokenHeader"),
                    translate("Alert.SequenceLimitsExceeded", { name: parentEntry.slug || "" }),
                    'whisperComplexAction'
                );
            } else {
                // Valid edit: just update the internal state
                parentEntry.ComplexActionState = newState;
                parentEntry.label = ComplexActionFormatter.toString(newState);

                const nextCost = ComplexActionEngine.getOverrideCost(newState) ?? parentEntry.baseCost ?? parentEntry.cost;
                if (typeof nextCost === "number") {
                    parentEntry.cost = nextCost;
                    parentEntry.actionCount = Math.min(3, Math.max(1, nextCost)) as 1 | 2 | 3;
                }
            }

            // 3. CASE B: Editing a top-level action (Potential "Redemption" or normal edit)
        } else if (topLevelIndex !== -1) {
            const topLevelAction = currentLog[topLevelIndex];
            const updatedAction = { ...topLevelAction, ...updates };

            // Check if there's a broken/incomplete sequence that should "re-claim" this action
            const openSequence = currentLog.find(e =>
                e.ComplexActionState &&
                (e.ComplexActionState.completedBy === msgId || !e.ComplexActionState.completedBy)
            );

            if (openSequence && openSequence.msgId !== msgId) {
                const result = ComplexActionEngine.evaluate(openSequence.ComplexActionState!, {
                    slug: updatedAction.slug || (updatedAction.category === 'move' ? 'move' : 'strike'),
                    action: updatedAction,
                    cost: updatedAction.cost,
                    type: updatedAction.category
                },
                    combatant);

                if (result.claimed) {
                    openSequence.ComplexActionState = result.newState;

                    // If it was previously broken by this ID, clear the completedBy lock
                    if (openSequence.ComplexActionState.completedBy === msgId) {
                        delete openSequence.ComplexActionState.completedBy;
                    }

                    openSequence.label = ComplexActionFormatter.toString(openSequence.ComplexActionState);

                    // Remove the orphaned top-level action
                    currentLog.splice(topLevelIndex, 1);
                } else {
                    // Just a normal top-level edit
                    currentLog[topLevelIndex] = updatedAction;
                }
            } else {
                // No sequence cares about this, just a normal top-level edit
                currentLog[topLevelIndex] = updatedAction;
            }
        } else {
            return; // Action not found
        }

        // 4. Final Sync
        await DBManager.updateLogs(combatant, currentLog, isMoveAction(msgId));
    }

    /**
     * Remove an existing ActionLogEntry from the action log for the current turn
     */
    static async removeAction(combatant: CombatantPF2e, msgId: string, isRecursive: boolean = false): Promise<void> {
        const poolTarget = this.resolvePoolCombatant(combatant);
        if (poolTarget !== combatant) {
            const eidolonTokenId = (combatant as any).tokenId || (combatant as any).token?.id;
            if (eidolonTokenId) MovementHistoryService.broadcastReset(eidolonTokenId);
            return await this.removeAction(poolTarget, msgId, isRecursive);
        }

        const c = combatant as any;
        const entry = this.getActionById(combatant, msgId);
        if (!entry && c.controllerCombatant && (c.isVirtualMinion || SummonManager.isMinion(combatant)) && !SummonManager.sharesControllerPool(combatant)) {
            const controllerEntry = this.getActionById(c.controllerCombatant, msgId);
            if (controllerEntry) {
                return await this.removeAction(c.controllerCombatant, msgId, isRecursive);
            }
        }
        // Always reset movement history when an action is removed (Undo), but don't reset Summoner's history for an Eidolon action
        const tokenId = c.tokenId || c.token?.id;
        if (tokenId && !entry?.isEidolon) MovementHistoryService.broadcastReset(tokenId);

        // If this is a player, we must delegate the authoritative removal to the GM
        if (!isCurrentUserActiveGM()) {
            return await SocketSender.sendRemoveAction(c.id, msgId, isRecursive);
        }

        try {
            const entry = this.getActionById(combatant, msgId);

            // 1. Update the History Log
            const currentLog = DBManager.getLog(combatant);
            let logChanged = false;

            // A. Check if this is a child action inside a complex parent
            const parent = currentLog.find(e => e.ComplexActionState && ComplexActionEngine.getAllChildMessageIds(e.ComplexActionState).includes(msgId));

            if (parent && parent.ComplexActionState) {
                parent.ComplexActionState = ComplexActionEngine.remove(parent.ComplexActionState, msgId);
                parent.label = ComplexActionFormatter.toString(parent.ComplexActionState);
                const nextCost = ComplexActionEngine.getOverrideCost(parent.ComplexActionState) ?? parent.baseCost ?? parent.cost;
                parent.cost = nextCost;
                if (typeof nextCost === 'number') {
                    parent.actionCount = nextCost <= 0 ? 0 : Math.min(3, Math.max(1, nextCost)) as 1 | 2 | 3;
                }

                // If the parent was completed by this message, it's already handled by the UNLOCK logic below
                // but we also need to ensure the parent's cost/label are updated in the log.
                logChanged = true;
            }

            // B. UNLOCK: If this action was completing a complex activity, unlock that activity
            currentLog.forEach(e => {
                if (e.ComplexActionState?.completedBy === msgId) {
                    delete e.ComplexActionState.completedBy;
                    e.label = ComplexActionFormatter.toString(e.ComplexActionState);
                    logChanged = true;
                }
            });

            // C. Filter out top-level actions (if it wasn't a child, it's a top-level)
            const newLog = currentLog.filter(e => e.msgId !== msgId);
            if (newLog.length !== currentLog.length) logChanged = true;

            if (logChanged) {
                await DBManager.updateLogs(combatant, newLog, true, entry?.sustainItem?.id);
                if (SummonManager.isEnabled() && !SummonManager.isMinion(combatant)) {
                    await SummonManager.handleControllerActionRemoved(combatant, msgId);
                }
            }

            if (!entry) {
                // If no entry exists in the log, just ensure the message is gone
                await ChatMessageService.deleteMessage(msgId);
                return;
            }

            // 2. Perform Enhanced Undo (System Reversions + Children)
            if (SettingsManager.get("enhancedUndo")) {
                await this.performEnhancedUndo(combatant, entry);
            } else {
                // If enhanced undo is off, do NOT delete any chat cards
                // Whisper the GM suggested manual cleanups for pertinent system resources
                const actor = (combatant as any).actor;
                if (actor) {
                    const cleanups: string[] = [];

                    const children = entry.ComplexActionState
                        ? ComplexActionEngine.getAllChildActions(entry.ComplexActionState)
                        : [];

                    // Gather target damage applications
                    const damageApps = (entry.linkedMessages || []).filter(m => m.type === "applied-damage");
                    const childDamageApps = children
                        .flatMap(c => c.linkedMessages || [])
                        .filter(m => m.type === "applied-damage");

                    if (damageApps.length > 0 || childDamageApps.length > 0) {
                        const undoDamageApplicationMsg = translate("Undo.DamageApplications");
                        cleanups.push(undoDamageApplicationMsg);
                    }

                    // Spell slots
                    if (entry.spellSlot) {
                        const undoSpellSlotMsg = translate("Undo.SpellSlot", { rank: entry.spellSlot.rank, label: entry.label });
                        cleanups.push(undoSpellSlotMsg);
                    }
                    for (const child of children) {
                        if (child.spellSlot) {
                            const undoSpellSlotMsg = translate("Undo.SpellSlot", { rank: child.spellSlot.rank, label: child.label })
                            cleanups.push(undoSpellSlotMsg);
                        }
                    }

                    // Item usages
                    const hasItemUsage = (u: any) => u.itemUsage && (
                        u.itemUsage.quantity !== undefined ||
                        u.itemUsage.uses !== undefined ||
                        u.itemUsage.frequency !== undefined ||
                        u.itemUsage.itemData !== undefined
                    );
                    if (hasItemUsage(entry)) {
                        const undoItemUsageMsg = translate("Undo.ItemUsage", { label: entry.label });
                        cleanups.push(undoItemUsageMsg);
                    }
                    for (const child of children) {
                        if (hasItemUsage(child)) {
                            const undoItemUsageMsg = translate("Undo.ItemUsage", { label: child.label });
                            cleanups.push(undoItemUsageMsg);
                        }
                    }

                    // Hero Points
                    const hasSpentHeroPoint = entry.spentHeroPoint || children.some(c => c.spentHeroPoint);
                    if (hasSpentHeroPoint) {
                        const undoHeroPointsMsg = translate("Undo.HeroPoints");
                        cleanups.push(undoHeroPointsMsg);
                    }

                    if (cleanups.length > 0 && SettingsManager.get("whisperUndoCleanup")) {
                        const gmUserIds = SettingsManager.filterEligibleWhisperUserIds(
                            game.users.filter((u: any) => u.isGM).map((u: any) => u.id)
                        );
                        if (gmUserIds.length > 0) {
                            const cleanupList = cleanups.map(c => `<li>${c}</li>`).join("");
                            const undoManualHeader = translate("Undo.ManualHeader");
                            const undoManualBody = translate("Undo.ManualBody", { label: entry.label });
                            const whisperContent = `
                            <div class="pf2e-auto-action-tracker-alert">
                                <strong>${undoManualHeader}</strong>
                                <p>${undoManualBody}</p>
                                <ul>${cleanupList}</ul>
                            </div>
                        `;
                            await ChatMessage.create({
                                content: whisperContent,
                                whisper: gmUserIds,
                                speaker: { alias: "PF2E Action Tracker" },
                                flags: {
                                    [SCOPE]: { isAutoAlert: true }
                                } as any
                            });
                        }
                    }
                }
            }

        } catch (err) {
            logError(`ActionManager | Failed to remove action ${msgId}:`, err);
        }
    }

    /**
     * Perform the actual system-level reversions for an action undo
     */
    private static async performEnhancedUndo(combatant: CombatantPF2e, entry: ActionLogEntry) {
        const c = combatant as any;

        // 1. Handle Complex Action Children (Recursion)
        if (entry.ComplexActionState) {
            const children = ComplexActionEngine.getAllChildActions(entry.ComplexActionState);

            // Explicitly collect child primary and linked message IDs as a failsafe
            const failsafeIds: string[] = [];
            for (const child of children) {
                if (child.msgId) failsafeIds.push(child.msgId);
                const childLinks = child.linkedMessages || [];
                for (const m of childLinks) {
                    if (m.type !== 'applied-damage' && m.msgId) {
                        failsafeIds.push(m.msgId);
                    }
                }
            }

            // We use Promise.allSettled to handle all children in parallel, passing the memory entry to avoid DB race conditions
            await Promise.allSettled(children.map(child => this.performEnhancedUndo(combatant, child)));

            // Failsafe cleanup of any remaining child messages
            if (failsafeIds.length > 0) {
                await ChatMessageService.deleteMessages(failsafeIds);
            }

            // Cleanup combined damage message if exists
            if (entry.ComplexActionState.combinedDamageMessageId) {
                await ChatMessageService.deleteMessage(entry.ComplexActionState.combinedDamageMessageId);
            }
        }

        // 2. Undo Damage Applications
        const damageApplications = (entry.linkedMessages || []).filter(m => m.type === 'applied-damage');
        for (const app of damageApplications) {
            const message = (game as any).messages.get(app.msgId);
            if (!message) {
                logWarn(`ActionManager | Could not find ChatMessage ${app.msgId} of type ${app.type} in game.messages to cleanup with enhanced undo!`);
            }
            const appliedDamage = getSystemFlags(message)?.appliedDamage;
            if (appliedDamage && app.targetUuid) {
                if (!appliedDamage.isReverted) {
                    await ActorManager.undoDamage(app.targetUuid, appliedDamage, app.msgId);
                }
                await ChatMessageService.deleteMessage(app.msgId);
            } else {
                logWarn(`ActionManager | Message flags or targetUuid missing. Has appliedDamage: ${!!appliedDamage} | Has targetUuid: ${!!app.targetUuid}`);
            }
        }

        // 3. Refund Spell Slot
        if (entry.spellSlot) {
            await ActorManager.refundSpellSlot((combatant as any).actor, entry.spellSlot);
        }

        // 4. Refund Item Usage
        if (entry.itemUsage) {
            await ItemRefundService.refundItemUsage(entry.itemUsage.uuid, entry.itemUsage);
        }

        // 5. Remove Created Effects
        if (entry.createdEffects && entry.createdEffects.length > 0) {
            for (const uuid of entry.createdEffects) {
                const effect = await fromUuid(uuid as any);
                if (effect && "delete" in effect) {
                    await (effect as any).delete({});
                }
            }
        }

        // 5.5. Refund Spent Hero Point
        if (entry.spentHeroPoint) {
            const actor = (combatant as any).actor;
            if (actor) {
                const current = actor.system.resources?.heroPoints?.value ?? 0;
                const max = actor.system.resources?.heroPoints?.max ?? 3;
                const newValue = Math.min(max, current + 1);
                await actor.update({ "system.resources.heroPoints.value": newValue });
            }
        }

        // 6. Delete Linked Messages (Rolls etc)
        const entryLinks = entry.linkedMessages || [];
        if (entryLinks.length > 0) {
            const messageIds = entryLinks
                .filter(m => m.type !== 'applied-damage')
                .map(m => m.msgId);
            await ChatMessageService.deleteMessages(messageIds);
        }

        // Revert choice on reminder message if exists
        const primaryMessage = (game as any).messages.get(entry.msgId);
        const reminderMessageId = primaryMessage?.getFlag(SCOPE, "reminderMessageId");
        if (reminderMessageId) {
            const reminderMsg = (game as any).messages.get(reminderMessageId);
            if (reminderMsg) {
                await reminderMsg.unsetFlag(SCOPE, "sustainChoice");
            }
        }

        // 7. Delete the primary message
        await ChatMessageService.deleteMessage(entry.msgId);
    }

    static async completeComplexAction(combatant: CombatantPF2e, action: ActionLogEntry) {
        const c = combatant as any;
        if (!isCurrentUserActiveGM()) {
            return await SocketSender.sendCompleteComplexAction(c.id, action);
        }

        const currentLog = [...DBManager.getLog(combatant)];
        if (!action.ComplexActionState) return;

        const topLevelIndex = currentLog.findIndex(e => e.msgId === action.msgId);
        if (topLevelIndex === -1) return;

        const topLevelAction = currentLog[topLevelIndex];
        const newState = ComplexActionEngine.complete(action.ComplexActionState, 'MANUAL COMPLETE');

        const updates: Partial<ActionLogEntry> = {
            label: ComplexActionFormatter.toString(action.ComplexActionState),
            cost: ComplexActionEngine.getOverrideCost(action.ComplexActionState) ?? topLevelAction.cost,
            ComplexActionState: newState
        }
        const updatedAction = { ...topLevelAction, ...updates };
        currentLog[topLevelIndex] = updatedAction;

        await DBManager.updateLogs(combatant, currentLog, true);
        if (SummonManager.isEnabled() && !SummonManager.isMinion(combatant)) {
            await SummonManager.expireUnspentStrideGrants(combatant);
        }
    }

    static async stopSustaining(combatant: CombatantPF2e, itemId: string, minionTokenId?: string) {
        if (SummonManager.isEnabled() && minionTokenId) {
            const minions = SummonManager.getSummonedMinionsForCombatant(combatant);
            const otherActiveMinionsWithSameItem = minions.filter(
                m => m.tokenId !== minionTokenId && m.getFlag(SCOPE, "summonedByItemId") === itemId
            );
            if (otherActiveMinionsWithSameItem.length > 0) {
                // Another minion from the same spell itemId is still active; don't delete itemId from sustainData
                return;
            }
        }
        const currentLogs = DBManager.getLog(combatant);
        await DBManager.updateLogs(combatant, currentLogs, true, itemId);
    }

    static getFlattenedActions(combatant: CombatantPF2e): ActionLogEntry[] {
        const log = DBManager.getLog(this.resolvePoolCombatant(combatant));
        return log.flatMap(entry => {
            if (entry.ComplexActionState) {
                const children = ComplexActionEngine.getAllChildActions(entry.ComplexActionState);
                return [entry, ...children];
            }
            return [entry];
        });
    }

    static getCurrentMAP(
        combatant: CombatantPF2e
    ): { attackCount: number, penalty: 0 | 2 | 4 | 5 | 6 | 7 | 8 | 10, profile: "standard" | "agile" } {
        const target = this.resolvePoolCombatant(combatant);
        const isActiveTurn = SummonManager.isActiveTurnForCombatant((game as any).combat, target);
        if (!SummonManager.isEnabled()) {
            return getCurrentMapStateFromLog(DBManager.getLog(target), isActiveTurn);
        }

        const c = target as any;
        const controller = SummonManager.sharesControllerMAP(target)
            ? (c.controllerCombatant ?? SummonManager.findControllerCombatant((game as any).combat, c.actor, c.tokenDoc ?? c.token) ?? target)
            : target;

        const mapParticipants = [controller];
        for (const minion of SummonManager.getSummonedMinionsForCombatant(controller)) {
            if (SummonManager.sharesControllerMAP(minion) && !SummonManager.sharesControllerPool(minion)) {
                mapParticipants.push(minion);
            }
        }

        const combinedLog = mapParticipants.flatMap(p => DBManager.getLog(p));
        return getCurrentMapStateFromLog(combinedLog, isActiveTurn);
    }


    private static readonly INCAPACITATING_CONDITIONS: ReadonlyArray<{ slug: string; key: string }> = [
        { slug: "paralyzed", key: "System.Paralyzed" },
        { slug: "unconscious", key: "System.Unconscious" },
        { slug: "petrified", key: "System.Petrified" }
    ];

    private static getIncapacitatingCondition(actor: any): { slug: string; label: string } | null {
        if (!actor?.hasCondition) return null;
        for (const cond of this.INCAPACITATING_CONDITIONS) {
            if (actor.hasCondition(cond.slug)) return { slug: cond.slug, label: translate(cond.key) };
        }
        return null;
    }

    private static isIncapacitatingDrainEntry(entry: ActionLogEntry): boolean {
        return entry.type === 'system'
            && entry.category === 'system'
            && this.INCAPACITATING_CONDITIONS.some(c => entry.slug === c.slug || entry.label === translate(c.key));
    }

    /**
     * Determine how many actions / reactions to drain from slows/starts, and logs the system action accordingly
     */
    private static calculateStartOfTurnDrains(combatant: CombatantPF2e, quickenedOverride?: boolean) {
        const actor = (combatant as any).actor!;
        const stunnedVal = ActorManager.getConditionValue(actor, "stunned");
        const slowedVal = ActorManager.getConditionValue(actor, "slowed");
        const incap = this.getIncapacitatingCondition(actor);
        const maxActions = ActorManager.getMaxActions(combatant, quickenedOverride);

        const logEntries: ActionLogEntry[] = [];
        let actionsSpent = 0;
        let reactionsSpent = 0;

        // Action Drain
        const totalDrain = incap ? maxActions : Math.max(stunnedVal, slowedVal);
        if (totalDrain > 0) {
            actionsSpent = Math.min(totalDrain, maxActions);
            const label = incap?.label ?? (
                (stunnedVal > 0 && slowedVal > 0) ? translate("System.StunnedSlowed", { stunned: stunnedVal, slowed: slowedVal }) :
                    (stunnedVal > 0 ? translate("System.StunnedCount", { count: stunnedVal }) : translate("System.SlowedCount", { count: slowedVal }))
            );

            logEntries.push({
                type: 'system',
                cost: actionsSpent,
                msgId: "System",
                ...(incap ? { slug: incap.slug } : {}),
                label,
                isQuickenedEligible: true,
                category: "system",
                linkedMessages: []
            });
        }

        // Reaction Drain
        if (incap || stunnedVal > maxActions) {
            reactionsSpent = ActorManager.getSlots(combatant, 'reaction').length;
            if (reactionsSpent > 0) {
                const conditionLabel = incap?.label ?? translate("System.Stunned");
                const reactionLostLabel = translate("System.ReactionLost", { condition: conditionLabel });
                logEntries.push({
                    type: 'reaction',
                    cost: reactionsSpent,
                    msgId: "System",
                    slug: REACTION_LOST_SLUG,
                    label: reactionLostLabel,
                    isQuickenedEligible: false,
                    category: "system",
                    linkedMessages: []
                });
            }
        }

        return { logEntries, actionsSpent, reactionsSpent };
    }

    /**
     * Handles when conditions are dynamically added or removed mid-turn/off-turn.
     */
    static async handleConditionChange(combatant: CombatantPF2e) {
        const c = combatant as any;
        const actor = c.actor as ActorPF2e | undefined;
        if (!actor) return;

        const stunnedVal = ActorManager.getConditionValue(actor, "stunned");
        const incap = this.getIncapacitatingCondition(actor);

        let log = [...DBManager.getLog(combatant)];
        let changed = false;

        // 1. Reaction Drain / Restore
        const reactionDrainIndex = log.findIndex(e => e.type === 'reaction' && e.category === 'system' &&
            (e.slug === REACTION_LOST_SLUG || (!e.slug && e.label?.includes('Reaction Lost'))));
        const maxReactions = ActorManager.getSlots(combatant, 'reaction').length;
        const needsReactionDrain = (Boolean(incap) || stunnedVal > 0) && maxReactions > 0;
        const conditionLabel = incap?.label ?? translate("System.Stunned");
        const expectedReactionLabel = translate("System.ReactionLost", { condition: conditionLabel });

        if (needsReactionDrain && reactionDrainIndex === -1) {
            const remainingReactions = ActorManager.allocateSlots(combatant, log, 'reaction').slots.filter(s => !s.spentBy).length;
            if (remainingReactions > 0) {
                log.push({
                    id: "System",
                    seq: this.getNextSequence(combatant),
                    actorId: c.actorId ?? c.actor?.id ?? c.id,
                    actorName: c.name ?? c.token?.name ?? c.actor?.name,
                    type: 'reaction',
                    cost: remainingReactions,
                    msgId: "System",
                    slug: REACTION_LOST_SLUG,
                    label: expectedReactionLabel,
                    isQuickenedEligible: false,
                    category: "system",
                    linkedMessages: []
                });
                changed = true;
            }
        } else if (needsReactionDrain && reactionDrainIndex !== -1 && log[reactionDrainIndex].label !== expectedReactionLabel) {
            log[reactionDrainIndex] = { ...log[reactionDrainIndex], slug: REACTION_LOST_SLUG, label: expectedReactionLabel };
            changed = true;
        } else if (!needsReactionDrain && reactionDrainIndex !== -1) {
            log.splice(reactionDrainIndex, 1);
            changed = true;
        }

        // 2. Current Action Drain / Restore (Paralyzed, Unconscious, Petrified)
        const actionDrainIndex = log.findIndex(e => this.isIncapacitatingDrainEntry(e));
        if (incap) {
            if (actionDrainIndex === -1) {
                const remainingActions = ActorManager.allocateSlots(combatant, log, 'action').slots.filter(s => !s.spentBy).length;
                if (remainingActions > 0) {
                    log.push({
                        id: "System",
                        seq: this.getNextSequence(combatant),
                        actorId: c.actorId ?? c.actor?.id ?? c.id,
                        actorName: c.name ?? c.token?.name ?? c.actor?.name,
                        type: 'system',
                        cost: remainingActions,
                        msgId: "System",
                        slug: incap.slug,
                        label: incap.label,
                        isQuickenedEligible: true,
                        category: "system",
                        linkedMessages: []
                    });
                    changed = true;
                }
            } else if (log[actionDrainIndex].label !== incap.label || log[actionDrainIndex].slug !== incap.slug) {
                log[actionDrainIndex] = { ...log[actionDrainIndex], slug: incap.slug, label: incap.label };
                changed = true;
            }
        } else if (actionDrainIndex !== -1) {
            log.splice(actionDrainIndex, 1);
            changed = true;
        }

        if (changed) {
            await DBManager.updateLogs(combatant, log, false);
        }
    }

    /**
     * Determine if there are any remaining actions for a user this round.
     */
    private static checkUnderSpend(combatant: CombatantPF2e, log: readonly ActionLogEntry[]) {
        const c = combatant as any;
        const spent = log.filter(e => e.type === 'action' || e.type === 'system').reduce((acc, e) => acc + this.getEntryCost(e, log), 0);
        const actor = c.actor as ActorPF2e | undefined;
        if (!actor) return;

        const max = ActorManager.getMaxActions(combatant);
        if (max > 0 && spent < max) {
            const diff = max - spent;
            const alertActor = SummonManager.getAlertTargetActor(combatant) ?? actor;
            AlertService.triggerAlert(
                alertActor,
                translate("Alert.EconomyHeader"),
                translate("Alert.Underspend", { name: c.name || actor.name, count: diff }),
                'whisperUnderspend'
            );
        }
    }

    private static async _linkDamageApplicationToActionInternal(combatant: CombatantPF2e, originMsgId: string, targetUuid: string, cardId: string) {
        const originMessage = (game as any).messages.get(originMsgId);
        const originatingActionId = originMessage?.getFlag(SCOPE, "originatingActionId");

        const entry = this.getFlattenedActions(combatant).find(e =>
            e.msgId === originMsgId ||
            e.msgId === originatingActionId ||
            e.linkedMessages.some(m => m.type === 'damage' && m.msgId === originMsgId) ||
            (e.ComplexActionState && e.ComplexActionState.combinedDamageMessageId === originMsgId)
        );

        if (entry) {
            const linkedMessages = [...entry.linkedMessages];
            // Prevent duplicate logs for the same card
            if (!linkedMessages.some(m => m.type === 'applied-damage' && m.msgId === cardId)) {
                linkedMessages.push({ type: 'applied-damage', msgId: cardId, targetUuid });
                await this.editAction(combatant, entry.msgId, { linkedMessages });
            }
        }
    }
}
