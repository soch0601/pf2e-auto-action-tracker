import { ComplexActionRegistry } from "./ComplexActionRegistry.ts";
import type { ActiveActivityState, LeafState, OperatorNode, ActionNode, GroupNode } from "./types.d.ts";
import { type ActionLogEntry, getEntryCost } from "../ActionLogTypes.ts";
import { MovementHistoryService } from "../MovementHistoryService.ts";
import type { CombatantPF2e, ActorPF2e } from "module-helpers";
import { ActorManager } from "../ActorManager.ts";
import { logInfo } from "../logger.ts";
import { translate } from "../i18n.ts";

export type ComplexActionFormatCallback = (state: ActiveActivityState) => string;

export class ComplexActionEngine {
    private static _formatCallback?: ComplexActionFormatCallback;

    static registerFormatter(formatter: ComplexActionFormatCallback) {
        this._formatCallback = formatter;
    }

    static formatState(state: ActiveActivityState): string {
        return this._formatCallback ? this._formatCallback(state) : state.activitySlug;
    }

    static maybeStart(slug: string, parentMessageId: string, tokenDoc: any): ActiveActivityState | null {
        const definition = ComplexActionRegistry.get(slug);
        if (!definition) return null;

        const leaves: Record<string, LeafState> = {};

        const walk = (nodes: (ActionNode | GroupNode | OperatorNode)[], path: number[] = []) => {
            nodes.forEach((node, index) => {
                const currentPath = [...path, index];
                if (node.type === 'ACTION') {
                    const id = this.generateId(...currentPath);
                    leaves[id] = {
                        id,
                        type: node.properties.type,
                        subtype: node.properties.subtype,
                        actorRole: node.properties.actorRole,
                        minCost: node.properties.minCost,
                        maxCost: node.properties.maxCost,
                        minOccurrences: node.properties.minOccurrences ?? 1,
                        maxOccurrences: node.properties.maxOccurrences ?? 1,
                        overrideParentCost: node.properties.overrideParentCost,
                        overrideParentCostRules: node.properties.overrideParentCostRules,
                        modifiers: node.properties.modifiers ?? [],
                        satisfied: (node.properties.minOccurrences ?? 1) === 0,
                        isClosed: false,
                        childActions: []
                    };
                } else if (node.type === 'GROUP') {
                    walk(node.value, currentPath);
                }
            });
        };

        walk(definition.childActions);

        return {
            activitySlug: slug,
            parentMessageId,
            completedBy: undefined,
            leaves,
            orderedActivityChildActions: [],
            historyAnchorIndex: ((tokenDoc as any)?._movementHistory?.length) ?? (tokenDoc?.id ? MovementHistoryService.getCapturedHistory(tokenDoc.id)?.length : 0) ?? 0
        };
    }

    static evaluate(
        state: ActiveActivityState,
        incoming: { type: string, cost?: number | ((entry: ActionLogEntry) => number), action: ActionLogEntry, slug: string },
        combatant: CombatantPF2e
    ) {
        const definition = ComplexActionRegistry.get(state.activitySlug);
        if (!definition) return { newState: state, claimed: false };

        // Work on a copy to maintain immutability until we confirm a claim
        const newState = JSON.parse(JSON.stringify(state)) as ActiveActivityState;

        // We pass the entire childActions array as a virtual "root group" to _tryClaim
        const claimResult = this._tryClaimGroup(definition.childActions, newState, incoming, [], combatant);

        if (claimResult.claimed) {
            logInfo(`ComplexActionEngine | Action "${incoming.slug}" claimed by "${state.activitySlug}". Checking completion...`, newState);
            const isSatisfied = this._isRangeSatisfied(definition.childActions, newState);
            const isClosed = this._isRangeClosed(definition.childActions, newState);
            logInfo(`ComplexActionEngine | "${state.activitySlug}" isSatisfied: ${isSatisfied}, isClosed: ${isClosed}`);

            if (isSatisfied && isClosed) {
                newState.completedBy = incoming.action.msgId;
            }
            else {
                newState.completedBy = undefined;
            }
            if (!claimResult.delegated) {
                newState.orderedActivityChildActions.push(incoming.action);
            }

            return { newState, claimed: true };
        }

        logInfo(`ComplexActionEngine | Action "${incoming.slug}" (type: ${incoming.type}) was NOT claimed by "${state.activitySlug}".`);
        return { newState: state, claimed: false };
    }

    /**
      * Updates a specific action of a leaf object
      */
    static edit(state: ActiveActivityState, msgId: string, updates: Partial<ActionLogEntry>, combatant?: CombatantPF2e): ActiveActivityState {
        const newState: ActiveActivityState = JSON.parse(JSON.stringify(state));

        // Recursive check: is msgId inside a child's ComplexActionState?
        for (let i = 0; i < newState.orderedActivityChildActions.length; i++) {
            const childAction = newState.orderedActivityChildActions[i];
            if (childAction.ComplexActionState && this.getAllChildMessageIds(childAction.ComplexActionState).includes(msgId)) {
                const updatedChildState = this.edit(childAction.ComplexActionState, msgId, updates, combatant);
                newState.orderedActivityChildActions[i].ComplexActionState = updatedChildState;

                for (const leaf of Object.values(newState.leaves)) {
                    const leafActionIndex = leaf.childActions.findIndex(a => a.msgId === childAction.msgId);
                    if (leafActionIndex !== -1) {
                        leaf.childActions[leafActionIndex].ComplexActionState = updatedChildState;
                        break;
                    }
                }

                // Re-evaluate parent completion
                this._recomputeClosure(newState);
                const definition = ComplexActionRegistry.get(newState.activitySlug);
                if (definition) {
                    if (this._isRangeSatisfied(definition.childActions, newState) && this._isRangeClosed(definition.childActions, newState)) {
                        newState.completedBy = newState.orderedActivityChildActions[newState.orderedActivityChildActions.length - 1]?.msgId || msgId;
                    } else {
                        newState.completedBy = undefined;
                    }
                }
                return newState;
            }
        }

        const leaf = this.findLeafByMessageId(newState, msgId);
        if (!leaf) return newState;

        const actionIndex = leaf.childActions.findIndex(l => l.msgId === msgId);
        if (actionIndex === -1) return newState;

        const isMoveEdit = leaf.type === 'move' || (leaf.type === 'skill' && leaf.subtype === 'sneak');
        // Edit an interruptable movement
        if (isMoveEdit && combatant) {
            const moveData = this._getUpdatedMoveData(newState, leaf, combatant);
            if (moveData) {
                const suffix = ` ${translate("Movement.Exceeded")}`;
                leaf.childActions[actionIndex].label = moveData.isOverflow ? `${moveData.label}${suffix}` : moveData.label;
                leaf.childActions[actionIndex].cost = 0; // Maintain the "swallow"
                (leaf.childActions[actionIndex] as any).coords = moveData.activityPath;
                (leaf.childActions[actionIndex] as any).measuredCost = moveData.cost;

                // Critical: Update satisfied and isClosed based on overflow
                leaf.satisfied = !moveData.isOverflow && moveData.cost >= (leaf.minCost || 1);
                if (moveData.isOverflow) {
                    leaf.isClosed = true;
                }
            }
        } else {
            // Standard edit for strikes/rolls
            leaf.childActions[actionIndex] = { ...leaf.childActions[actionIndex], ...updates };
            const newCost = leaf.childActions[actionIndex].cost;
            const costValue = typeof newCost === 'function' ? (newCost as any)(leaf.childActions[actionIndex]) : (newCost || 0);
            leaf.satisfied = costValue >= (leaf.minCost ?? 0) && costValue <= (leaf.maxCost ?? 1000);
        }

        // Sync the ordered list
        const orderedIndex = newState.orderedActivityChildActions.findIndex(a => a.msgId === msgId);
        if (orderedIndex !== -1) {
            newState.orderedActivityChildActions[orderedIndex] = { ...leaf.childActions[actionIndex] };
        }

        return newState;
    }

    /**
     * Removes a message from whichever leaf it was claimed by.
     */
    static remove(state: ActiveActivityState, msgId: string): ActiveActivityState {
        let newState: ActiveActivityState = JSON.parse(JSON.stringify(state));

        // Recursive check: is msgId inside a child's ComplexActionState?
        for (let i = 0; i < newState.orderedActivityChildActions.length; i++) {
            const childAction = newState.orderedActivityChildActions[i];
            if (childAction.ComplexActionState && this.getAllChildMessageIds(childAction.ComplexActionState).includes(msgId)) {
                const updatedChildState = this.remove(childAction.ComplexActionState, msgId);
                newState.orderedActivityChildActions[i].ComplexActionState = updatedChildState;

                for (const leaf of Object.values(newState.leaves)) {
                    const leafActionIndex = leaf.childActions.findIndex(a => a.msgId === childAction.msgId);
                    if (leafActionIndex !== -1) {
                        leaf.childActions[leafActionIndex].ComplexActionState = updatedChildState;
                        break;
                    }
                }

                // Re-evaluate parent completion
                this._recomputeClosure(newState);
                const definition = ComplexActionRegistry.get(newState.activitySlug);
                if (definition) {
                    if (this._isRangeSatisfied(definition.childActions, newState) && this._isRangeClosed(definition.childActions, newState)) {
                        newState.completedBy = newState.orderedActivityChildActions[newState.orderedActivityChildActions.length - 1]?.msgId || msgId;
                    } else {
                        newState.completedBy = undefined;
                    }
                }
                return newState;
            }
        }

        // Base case: it's a direct child
        let currentAction = newState.orderedActivityChildActions[newState.orderedActivityChildActions.length - 1];
        let loopGuard = 0;
        while (currentAction && currentAction.msgId !== msgId) {
            if (loopGuard++ > 50) {
                console.error("ComplexActionEngine: Infinite loop detected in remove! msgId not found or could not be removed.");
                break;
            }
            const prevLength = newState.orderedActivityChildActions.length;
            newState = this._removeSingleItem(newState, currentAction.msgId);
            if (newState.orderedActivityChildActions.length === prevLength) {
                console.error(`ComplexActionEngine: Failed to remove item ${currentAction.msgId}`);
                // Force remove to break loop
                newState.orderedActivityChildActions.pop();
            }
            currentAction = newState.orderedActivityChildActions[newState.orderedActivityChildActions.length - 1];
        }

        if (currentAction) newState = this._removeSingleItem(newState, currentAction.msgId);

        this._recomputeClosure(newState);
        return newState;
    }

    static getAllChildMessageIds(state: ActiveActivityState): string[] {
        return state.orderedActivityChildActions.flatMap(a => {
            if (a.ComplexActionState) {
                return [a.msgId, ...this.getAllChildMessageIds(a.ComplexActionState)];
            }
            return a.msgId;
        });
    }

    static getAllChildActions(state: ActiveActivityState): ActionLogEntry[] {
        return state.orderedActivityChildActions.flatMap(a => {
            if (a.ComplexActionState) {
                return [a, ...this.getAllChildActions(a.ComplexActionState)];
            }
            return a;
        });
    }

    static getLeafLabel(state: ActiveActivityState, msgId: string) {
        const leaf = this.findLeafByMessageId(state, msgId);

        if (!leaf) return undefined;
        return leaf.subtype ? (leaf.type + ': ' + leaf.subtype) : leaf.type;
    }

    static findLeafByMessageId(state: ActiveActivityState, msgId: string): LeafState | undefined {
        return Object.values(state.leaves).find(l => l.childActions.find(a => a.msgId === msgId));
    }

    /**
     * Searches all satisfied leaves in the activity state. 
     * Returns the first 'overrideParentCost' found, otherwise undefined.
     */
    static getOverrideCost(state: ActiveActivityState): number | undefined {
        // We only care about satisfied leaves
        const satisfiedLeaves = Object.values(state.leaves).filter(leaf => leaf.satisfied);

        const actTogetherLeaves = satisfiedLeaves.filter(leaf => leaf.modifiers?.includes('actTogetherPartner'));
        if (actTogetherLeaves.length > 0) {
            const childCosts = actTogetherLeaves.flatMap(leaf =>
                leaf.childActions.map(child => getEntryCost(child, state.orderedActivityChildActions))
            );
            if (childCosts.length > 0) {
                return Math.max(1, ...childCosts);
            }
        }

        for (const leaf of satisfiedLeaves) {
            if (leaf.overrideParentCostRules && leaf.overrideParentCostRules.length > 0 && leaf.childActions.length > 0) {
                const maxChildCost = Math.max(
                    ...leaf.childActions.map(child =>
                        typeof (child as any).measuredCost === 'number'
                            ? (child as any).measuredCost
                            : getEntryCost(child, state.orderedActivityChildActions)
                    )
                );
                const matchingRules = leaf.overrideParentCostRules
                    .filter(rule => maxChildCost >= rule.minCost)
                    .sort((a, b) => b.minCost - a.minCost);
                if (matchingRules.length > 0) {
                    return matchingRules[0].overrideParentCost;
                }
            }
            if (typeof leaf.overrideParentCost === 'number') {
                return leaf.overrideParentCost;
            }
        }

        return undefined;
    }

    static canComplete(state: ActiveActivityState | undefined): boolean {
        if (!state) return false;
        const definition = ComplexActionRegistry.get(state.activitySlug);
        if (!definition) return false;

        // _isRangeSatisfied already performs a deep, recursive evaluation 
        // through _nodeIsSatisfied -> _leafIsSatisfied, and correctly respects group operators.
        return this._isRangeSatisfied(definition.childActions, state);
    }

    static isComplete(state: ActiveActivityState | undefined): boolean {
        if (!state) return false;
        return !!state.completedBy;
    }

    static complete(state: ActiveActivityState, msgId: string): ActiveActivityState {
        state.completedBy = msgId;
        return state;
    }

    /**
     * Checks if the activity has an open move action that allows interruption
     */
    static getInterruptibleMoveId(state: ActiveActivityState): string | undefined {
        const leaf = Object.values(state.leaves).find(l =>
            l.type === 'move' &&
            !l.isClosed &&
            l.modifiers.includes('allowInterruption')
        );
        // Return the msgId of the last segment added to this leaf
        return leaf?.childActions[leaf.childActions.length - 1]?.msgId;
    }

    static getName(state: ActiveActivityState): string {
        const definition = ComplexActionRegistry.get(state.activitySlug);
        if (!definition) return "Unknown Activity";
        else return definition.name;
    }


    private static _removeSingleItem(state: ActiveActivityState, msgId: string): ActiveActivityState {
        const newState: ActiveActivityState = JSON.parse(JSON.stringify(state));
        const leaf = this.findLeafByMessageId(newState, msgId);
        const actionIndex = leaf?.childActions.findIndex(l => l.msgId === msgId)

        if (leaf && actionIndex !== undefined && actionIndex !== -1) {
            leaf.childActions = leaf.childActions.filter(a => a.msgId !== msgId);
            leaf.satisfied = leaf.childActions.length >= leaf.minOccurrences;

            if (leaf.childActions.length < (leaf.maxOccurrences ?? 1)) {
                leaf.isClosed = false;
            }

            const definition = ComplexActionRegistry.get(newState.activitySlug);
            if (definition) {
                if (this._isRangeSatisfied(definition.childActions, newState) && this._isRangeClosed(definition.childActions, newState)) {
                    newState.completedBy = newState.orderedActivityChildActions[newState.orderedActivityChildActions.length - 1]?.msgId;
                }
                else {
                    newState.completedBy = undefined;
                }
            }

            newState.orderedActivityChildActions = state.orderedActivityChildActions.filter(a => a.msgId !== msgId)
        }
        return newState;
    }

    /**
      * Deterministically generates an ID based on tree position.
      * e.g., "0-0-1" for first child of first group's second child.
      */
    public static generateId(...indices: number[]): string {
        return indices.join('-');
    }

    private static _tryClaimGroup(
        nodes: (ActionNode | GroupNode | OperatorNode)[],
        state: ActiveActivityState,
        incoming: { type: string, cost?: number | ((entry: ActionLogEntry) => number), action: ActionLogEntry, slug: string },
        path: number[],
        combatant: CombatantPF2e
    ): { claimed: boolean, delegated: boolean } {
        for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];

            // SEQUENCE CHECK: If we hit a THEN, everything before it MUST be satisfied
            if (node.type === 'OPERATOR' && node.value === 'THEN') {
                const predecessors = nodes.slice(0, i);
                if (!this._isRangeSatisfied(predecessors, state, path)) {
                    // Predecessors not done; we cannot look at anything past this point
                    return { claimed: false, delegated: false };
                }
                continue;
            }

            // Attempt to claim the current node (Action or Group)
            const claimResult = this._tryClaim(node, state, incoming, [...path, i], combatant);
            if (claimResult.claimed) {
                const opNode = nodes.find((n): n is OperatorNode => n.type === 'OPERATOR');
                if (opNode?.value === 'XOR') {
                    this._closeSiblings(nodes, state, path, i);
                } else {
                    this._closePredecessors(nodes, state, path, i, opNode?.value === 'AND');
                }
                return claimResult;
            }
        }
        return { claimed: false, delegated: false };
    }

    /**
     * Recursive claim logic for Groups/Actions
     */
    private static _tryClaim(
        node: ActionNode | GroupNode | OperatorNode,
        state: ActiveActivityState,
        incoming: { type: string, cost?: number | ((entry: ActionLogEntry) => number), action: ActionLogEntry, slug: string },
        path: number[],
        combatant: CombatantPF2e
    ): { claimed: boolean, delegated: boolean } {
        if (node.type === 'OPERATOR') return { claimed: false, delegated: false };

        if (node.type === 'ACTION') {
            const id = this.generateId(...path);
            const leaf = state.leaves[id];

            if (leaf) {
                // First, try to delegate to any uncompleted child complex actions
                for (let j = 0; j < leaf.childActions.length; j++) {
                    const childAction = leaf.childActions[j];
                    if (childAction.ComplexActionState && !childAction.ComplexActionState.completedBy) {
                        const result = ComplexActionEngine.evaluate(childAction.ComplexActionState, incoming, combatant);
                        if (result.claimed) {
                            logInfo("ComplexActionEngine | Delegated action claim to child ComplexActionState", childAction.ComplexActionState.activitySlug);
                            leaf.childActions[j].ComplexActionState = result.newState;
                            leaf.childActions[j].label = ComplexActionEngine.formatState(result.newState);

                            // SYNC to orderedActivityChildActions so the state is strictly consistent!
                            const orderedIndex = state.orderedActivityChildActions.findIndex(a => a.msgId === childAction.msgId);
                            if (orderedIndex !== -1) {
                                state.orderedActivityChildActions[orderedIndex].ComplexActionState = result.newState;
                                state.orderedActivityChildActions[orderedIndex].label = leaf.childActions[j].label;
                            }

                            const maxOcc = leaf.maxOccurrences ?? 1;
                            const canInterrupt = node.properties?.modifiers?.includes('allowInterruption') ?? false;
                            const allChildrenComplete = leaf.childActions.every(a => !a.ComplexActionState || !!a.ComplexActionState.completedBy);
                            if (allChildrenComplete && ((leaf.childActions.length === maxOcc && !canInterrupt) || (leaf.childActions.length > maxOcc))) {
                                leaf.isClosed = true;
                            }

                            return { claimed: true, delegated: true };
                        }
                    }
                }
            }

            if (!leaf || leaf.isClosed) return { claimed: false, delegated: false };

            if (leaf.actorRole) {
                let incomingRole: 'summoner' | 'eidolon' | 'companion' = 'summoner';
                if (incoming.action?.isEidolon) {
                    incomingRole = 'eidolon';
                } else if (incoming.action?.isCompanion) {
                    incomingRole = 'companion';
                }
                if (leaf.actorRole !== incomingRole) {
                    return { claimed: false, delegated: false };
                }
            }

            const canInterrupt = node.properties?.modifiers?.includes('allowInterruption') ?? false;
            const movementMode = leaf.subtype || 'stride';

            if (incoming.action.isStep || incoming.action.label === 'Step') {
                incoming.slug = 'step';
            }
            // If incoming is a move action but this leaf is looking for sneak, convert it
            if (incoming.type === 'move' && leaf.type === 'skill' && leaf.subtype === 'sneak') {
                incoming.type = 'skill';
                incoming.slug = 'sneak';
                if (incoming.action) {
                    incoming.action.category = 'skill';
                    incoming.action.slug = 'sneak';
                    incoming.action.label = 'Sneak';
                    incoming.action.isStep = false;
                }
            }

            // --- STANDARD CLAIM LOGIC ---
            if (incoming.type === 'move' && leaf.type !== 'any' && (incoming.slug === 'step' || incoming.slug === 'leap' || incoming.slug === 'burrow' || incoming.slug === 'swim' || incoming.slug === 'fly' || incoming.slug === 'climb')) {
                if (leaf && leaf.subtype !== incoming.slug) {
                    incoming.slug = 'stride';
                }
            }

            // We check this FIRST to allow measuring and merging segments (skipped for 'any' wildcard leaves and cross-actor companion moves which arrive pre-measured)
            if (leaf && !leaf.isClosed && leaf.type !== 'any' && leaf.actorRole !== 'companion' && (incoming.type === 'move' || (incoming.type === 'skill' && incoming.slug === 'sneak'))) {
                const movementMode = incoming.slug === 'sneak' ? 'stride' : (leaf.subtype || 'stride');
                if (incoming.slug !== 'sneak' && incoming.slug !== movementMode) return { claimed: false, delegated: false };

                const actor = (combatant as unknown as Combatant).actor;
                const c = combatant as any;
                const tokenDoc = c.token || (c.tokenId ? game.scenes.active?.tokens.get(c.tokenId) : null);
                const tokenId = tokenDoc?.id;

                let fullHistory = (tokenDoc as any)?._movementHistory || [];
                if (fullHistory.length === 0 && typeof tokenId === 'string') {
                    fullHistory = MovementHistoryService.getCapturedHistory(tokenId) || [];
                }

                // Slice history from the anchor to the current moment
                const activityPath = fullHistory.slice(state.historyAnchorIndex);

                if (activityPath.length > 0) {
                    // Ask MovementHistoryService to measure this specific slice
                    let { distance, cost, label, isStep } = MovementHistoryService.measurePath(actor, tokenDoc?.object, activityPath, movementMode);

                    if (incoming.slug === 'sneak') {
                        const activeSpeed = ActorManager.getActiveSpeed((actor as any as ActorPF2e), "stride") || 30;
                        const sneakSpeed = activeSpeed / 2;
                        cost = Math.ceil(distance / sneakSpeed);
                        label = `Sneak: ${distance}ft`;
                        isStep = false;
                    }

                    const maxAllowed = leaf.maxCost ?? 1;

                    if (cost <= maxAllowed) {
                        // STANDARD CLAIM: Within budget
                        const minOcc = leaf.minOccurrences ?? 1;
                        const maxOcc = leaf.maxOccurrences ?? 1;

                        incoming.cost = 0;
                        incoming.action.label = label;
                        incoming.action.isStep = isStep;
                        (incoming.action as any).coords = activityPath;
                        (incoming.action as any).measuredCost = cost;

                        if (canInterrupt && leaf.childActions.length > 0) {
                            const existingAction = leaf.childActions[leaf.childActions.length - 1];
                            leaf.childActions[leaf.childActions.length - 1] = incoming.action;
                            const orderedIndex = state.orderedActivityChildActions.findIndex(a => a.msgId === existingAction.msgId);
                            if (orderedIndex !== -1) {
                                state.orderedActivityChildActions[orderedIndex] = incoming.action;
                            }
                        } else {
                            leaf.childActions.push(incoming.action);
                        }

                        leaf.satisfied = leaf.childActions.length >= minOcc;
                        if ((leaf.childActions.length === maxOcc && !canInterrupt) || (leaf.childActions.length > maxOcc)) {
                            leaf.isClosed = true;
                        }

                        return { claimed: true, delegated: false };
                    } else {
                        // OVERFLOW CLAIM: We "swallow" the action but penalize the state
                        if (cost > (leaf.maxCost || 1)) {
                            leaf.satisfied = false;
                        }

                        // Return true because the ENGINE has successfully claimed this segment 
                        // and updated the state to reflect the error.
                        return { claimed: false, delegated: false };
                    }
                }
            }

            // Fuzzy Match: Allow 'skill' and 'action' types to be interchangeable, and 'any' to match any type
            if (leaf.type === 'any') {
                // Wildcard leaf matches any incoming action type
            } else if (leaf.type === 'skill' || leaf.type === 'action') {
                if (incoming.type !== 'skill' && incoming.type !== 'action') {
                    logInfo(`ComplexActionEngine | Leaf [${id}] (${leaf.type}:${leaf.subtype || "*"}) rejected incoming "${incoming.slug}" due to type mismatch (incoming.type="${incoming.type}")`);
                    return { claimed: false, delegated: false };
                }
            } else if (leaf.type === 'move' && leaf.subtype === 'leap' && incoming.type === 'action' && incoming.slug === 'leap') {
                // Allow Leap action cards (type: "action", slug: "leap") to satisfy move:leap leaves
            } else if (leaf.type !== incoming.type) {
                logInfo(`ComplexActionEngine | Leaf [${id}] (${leaf.type}:${leaf.subtype || "*"}) rejected incoming "${incoming.slug}" due to type mismatch (incoming.type="${incoming.type}")`);
                return { claimed: false, delegated: false };
            }

            const subtypeMatch = !leaf.subtype
                || leaf.subtype === incoming.slug
                || (leaf.type === 'spell' && leaf.subtype === 'cast-a-spell' && incoming.type === 'spell');

            if (subtypeMatch) {
                const incomingCostValue = typeof incoming.cost === 'function' ? incoming.cost(incoming.action) : (incoming.cost ?? 1);

                // Act Together RAW: one partner may take a 1-, 2-, or 3-action activity, and the other MUST take a 1-action activity.
                if (leaf.modifiers?.includes('actTogetherPartner') && incomingCostValue > 1) {
                    const partnerAlreadyTookMultiAction = Object.values(state.leaves).some(other =>
                        other.id !== leaf.id &&
                        other.modifiers?.includes('actTogetherPartner') &&
                        other.childActions.some(child => getEntryCost(child, state.orderedActivityChildActions) > 1)
                    );
                    if (partnerAlreadyTookMultiAction) {
                        logInfo(`ComplexActionEngine | Leaf [${id}] rejected "${incoming.slug}" (cost ${incomingCostValue}) because Act Together partner already took a >1-action activity.`);
                        return { claimed: false, delegated: false };
                    }
                }

                if (this._actionMeetsCostReqs(leaf, incomingCostValue) && this._actionMeetsOccurrencesReqs(leaf)) {
                    incoming.action.actionModifiers = leaf.modifiers;
                    leaf.childActions.push(incoming.action);

                    const minOcc = leaf.minOccurrences ?? 1;
                    const maxOcc = leaf.maxOccurrences ?? 1;
                    leaf.satisfied = leaf.childActions.length >= minOcc;

                    const hasIncompleteChild = incoming.action.ComplexActionState && !incoming.action.ComplexActionState.completedBy;

                    // Auto-close if we hit the limit, cannot be interrupted further, and the claimed action doesn't have an open child sequence
                    if (!hasIncompleteChild && ((leaf.childActions.length === maxOcc && !canInterrupt) || (leaf.childActions.length > maxOcc))) {
                        leaf.isClosed = true;
                    }

                    logInfo(`ComplexActionEngine | Leaf [${id}] (${leaf.type}:${leaf.subtype || "*"}) claimed incoming "${incoming.slug}" (cost: ${incomingCostValue})`);
                    return { claimed: true, delegated: false };
                } else {
                    logInfo(`ComplexActionEngine | Leaf [${id}] (${leaf.type}:${leaf.subtype || "*"}) rejected incoming "${incoming.slug}": cost=${incomingCostValue} (expected ${leaf.minCost ?? 1}..${leaf.maxCost ?? 1000}) or occurrences=${leaf.childActions.length}/${leaf.maxOccurrences ?? 1}`);
                }
            } else {
                logInfo(`ComplexActionEngine | Leaf [${id}] (${leaf.type}:${leaf.subtype || "*"}) rejected incoming "${incoming.slug}" due to subtype mismatch`);
            }
        }

        if (node.type === 'GROUP') {
            return this._tryClaimGroup(node.value, state, incoming, path, combatant);
        }

        return { claimed: false, delegated: false };
    }

    private static _isRangeSatisfied(nodes: (ActionNode | OperatorNode | GroupNode)[], state: ActiveActivityState, parentPath: number[] = []): boolean {
        return this.nodeIsSatisfied({ type: 'GROUP', value: nodes }, state, parentPath);
    }

    public static nodeIsSatisfied(node: ActionNode | GroupNode, state: ActiveActivityState, path: number[]): boolean {
        if (node.type === 'ACTION') {
            const id = this.generateId(...path);
            return this.leafIsSatisfied(state.leaves[id]);
        }

        if (node.type === 'GROUP') {
            const operatorNode = node.value.find((v): v is OperatorNode => v.type === 'OPERATOR');
            const childrenWithIndices = node.value
                .map((v, i) => ({ node: v, index: i }))
                .filter((v): v is { node: ActionNode | GroupNode, index: number } => v.node.type !== 'OPERATOR');

            const results = childrenWithIndices.map(child =>
                this.nodeIsSatisfied(child.node, state, [...path, child.index])
            );

            switch (operatorNode?.value) {
                case 'OR': return results.some(r => r);
                case 'XOR': {
                    const childrenWithActions = childrenWithIndices.filter(child =>
                        this._nodeHasActions(child.node, state, [...path, child.index])
                    );
                    if (childrenWithActions.length === 0) {
                        return results.some(r => r);
                    }
                    if (childrenWithActions.length === 1) {
                        return this.nodeIsSatisfied(childrenWithActions[0].node, state, [...path, childrenWithActions[0].index]);
                    }
                    return false;
                }
                case 'AND':
                default: return results.every(r => r);
            }
        }
        return true;
    }

    private static _isRangeClosed(nodes: (ActionNode | OperatorNode | GroupNode)[], state: ActiveActivityState, parentPath: number[] = []): boolean {
        return nodes.every((n, index) => {
            if (n.type === 'OPERATOR') return true;
            return this.nodeIsClosed(n, state, [...parentPath, index]);
        });
    }

    public static nodeIsClosed(node: ActionNode | GroupNode, state: ActiveActivityState, path: number[]): boolean {
        if (node.type === 'ACTION') {
            const id = this.generateId(...path);
            const leaf = state.leaves[id];
            if (!leaf) return false;
            const allChildrenComplete = leaf.childActions.every(a => !a.ComplexActionState || !!a.ComplexActionState.completedBy);
            return !!leaf.isClosed && allChildrenComplete;
        }

        if (node.type === 'GROUP') {
            const operatorNode = node.value.find((v): v is OperatorNode => v.type === 'OPERATOR');
            const childrenWithIndices = node.value
                .map((v, i) => ({ node: v, index: i }))
                .filter((v): v is { node: ActionNode | GroupNode, index: number } => v.node.type !== 'OPERATOR');

            const results = childrenWithIndices.map(child =>
                this.nodeIsClosed(child.node, state, [...path, child.index])
            );

            // A group is only fully closed if all of its branches are closed (either naturally or force-closed).
            // This applies to ALL operators (AND, OR, XOR).
            return results.every(r => r);
        }
        return true;
    }

    private static _closePredecessors(
        nodes: (ActionNode | GroupNode | OperatorNode)[],
        state: ActiveActivityState,
        parentPath: number[],
        currentIndex: number,
        onlyIfSatisfied: boolean = false
    ) {
        for (let j = 0; j < currentIndex; j++) {
            const prevNode = nodes[j];
            if (prevNode.type === 'OPERATOR') continue;

            const prevPath = [...parentPath, j];
            if (onlyIfSatisfied && !this.nodeIsSatisfied(prevNode, state, prevPath)) {
                continue;
            }
            this._recursiveClose(prevNode, state, prevPath);
        }
    }

    private static _closeSiblings(
        nodes: (ActionNode | GroupNode | OperatorNode)[],
        state: ActiveActivityState,
        parentPath: number[],
        currentIndex: number
    ) {
        for (let j = 0; j < nodes.length; j++) {
            if (j === currentIndex) continue;
            const node = nodes[j];
            if (node.type === 'OPERATOR') continue;

            const path = [...parentPath, j];
            this._recursiveClose(node, state, path, true); // Force close sibling branches
        }
    }

    private static _recursiveClose(node: ActionNode | GroupNode, state: ActiveActivityState, path: number[], force: boolean = false) {
        if (node.type === 'ACTION') {
            const id = this.generateId(...path);
            const leaf = state.leaves[id];
            const canInterrupt = node.properties?.modifiers?.includes('allowInterruption') ?? false;
            // Force close (e.g. for XOR siblings) or standard close for satisfied actions
            if (force || (leaf?.satisfied && !canInterrupt)) {
                if (leaf) {
                    leaf.isClosed = true;
                    for (const childAction of leaf.childActions) {
                        if (childAction.ComplexActionState && !childAction.ComplexActionState.completedBy && this.canComplete(childAction.ComplexActionState)) {
                            const nestedChildren = this.getAllChildActions(childAction.ComplexActionState);
                            const lastId = nestedChildren[nestedChildren.length - 1]?.msgId || childAction.msgId;
                            childAction.ComplexActionState = this.complete(childAction.ComplexActionState, lastId);
                            childAction.label = this.formatState(childAction.ComplexActionState);
                            const orderedIdx = state.orderedActivityChildActions.findIndex(a => a.msgId === childAction.msgId);
                            if (orderedIdx !== -1) {
                                state.orderedActivityChildActions[orderedIdx].ComplexActionState = childAction.ComplexActionState;
                                state.orderedActivityChildActions[orderedIdx].label = childAction.label;
                            }
                        }
                    }
                }
            }
        } else if (node.type === 'GROUP') {
            node.value.forEach((child, idx) => {
                if (child.type !== 'OPERATOR') {
                    this._recursiveClose(child, state, [...path, idx], force);
                }
            });
        }
    }

    private static _recomputeClosure(state: ActiveActivityState) {
        const definition = ComplexActionRegistry.get(state.activitySlug);
        if (!definition) return;

        // Reset closures
        for (const leaf of Object.values(state.leaves)) {
            const maxOcc = leaf.maxOccurrences ?? 1;
            const canInterrupt = leaf.modifiers?.includes('allowInterruption');
            const allChildrenComplete = leaf.childActions.every(a => !a.ComplexActionState || !!a.ComplexActionState.completedBy);
            if (allChildrenComplete && ((leaf.childActions.length === maxOcc && !canInterrupt) || leaf.childActions.length > maxOcc)) {
                leaf.isClosed = true;
            } else {
                leaf.isClosed = false;
            }
        }

        const walk = (nodes: any[], path: number[] = []) => {
            nodes.forEach((n, i) => {
                if (n.type === 'GROUP') walk(n.value, [...path, i]);
            });

            const opNode = nodes.find((n): n is OperatorNode => n.type === 'OPERATOR');
            if (opNode?.value === 'XOR') {
                const chosenIndex = nodes.findIndex((n, i) => n.type !== 'OPERATOR' && this._nodeHasActions(n, state, [...path, i]));
                if (chosenIndex !== -1) {
                    this._closeSiblings(nodes, state, path, chosenIndex);
                }
            } else {
                let highestClaimedIndex = -1;
                for (let i = nodes.length - 1; i >= 0; i--) {
                    const n = nodes[i];
                    if (n.type !== 'OPERATOR' && this._nodeHasActions(n, state, [...path, i])) {
                        highestClaimedIndex = i;
                        break;
                    }
                }
                if (highestClaimedIndex > 0) {
                    this._closePredecessors(nodes, state, path, highestClaimedIndex, opNode?.value === 'AND');
                }
            }
        };

        walk(definition.childActions);
    }

    private static _nodeHasActions(node: ActionNode | GroupNode, state: ActiveActivityState, path: number[]): boolean {
        if (node.type === 'ACTION') {
            const id = this.generateId(...path);
            const leaf = state.leaves[id];
            return leaf ? leaf.childActions.length > 0 : false;
        }
        if (node.type === 'GROUP') {
            return node.value.some((n, i) => n.type !== 'OPERATOR' && this._nodeHasActions(n, state, [...path, i]));
        }
        return false;
    }

    public static leafIsSatisfied(leaf: LeafState | undefined): boolean {
        if (!leaf) return false;
        if (!leaf.satisfied) return false;

        // A leaf is only truly satisfied if its base requirement is met 
        // AND all of its child actions (which might be complex actions) are complete or completable.
        return leaf.childActions.every(a =>
            !a.ComplexActionState ||
            !!a.ComplexActionState.completedBy ||
            this.canComplete(a.ComplexActionState)
        );
    }

    private static _actionMeetsCostReqs(leaf: LeafState, incomingCost: number): boolean {
        const minC = leaf.minCost ?? 1;
        // Max cost set to 1,000 - if you hit force barrage damage 1,000 times and break this, kudos to you!
        const maxC = leaf.maxCost ?? 1000;
        return incomingCost >= minC && incomingCost <= maxC;
    }

    private static _actionMeetsOccurrencesReqs(leaf: LeafState): boolean {
        if (leaf.isClosed) return false;

        const maxOcc = leaf.maxOccurrences ?? 1;
        return leaf.childActions.length < maxOcc;
    }

    private static _getUpdatedMoveData(
        state: ActiveActivityState,
        leaf: LeafState,
        combatant: CombatantPF2e
    ) {
        const actor = (combatant as any).actor;
        const c = combatant as any;
        const tokenDoc = c.token || (c.tokenId ? game.scenes.active?.tokens.get(c.tokenId) : null);
        const tokenId = tokenDoc?.id;

        let fullHistory = (tokenDoc as any)?._movementHistory || [];
        if (fullHistory.length === 0 && typeof tokenId === 'string') {
            fullHistory = MovementHistoryService.getCapturedHistory(tokenId) || [];
        }

        const activityPath = fullHistory.slice(state.historyAnchorIndex);

        if (activityPath.length === 0) return null;

        const movementMode = leaf.subtype || 'stride';
        let { distance, cost, label } = MovementHistoryService.measurePath(actor, tokenDoc?.object, activityPath, movementMode === 'sneak' ? 'stride' : movementMode);

        if (movementMode === 'sneak') {
            const activeSpeed = ActorManager.getActiveSpeed(actor, "stride") || 30;
            const sneakSpeed = activeSpeed / 2;
            cost = Math.ceil(distance / sneakSpeed);
            label = `Sneak: ${distance}ft`;
        }

        const maxAllowed = leaf.maxCost ?? 1;

        return {
            cost,
            label,
            activityPath,
            maxAllowed,
            isOverflow: cost > maxAllowed
        };
    }

    private static _getCost(action: ActionLogEntry): number {
        // Note: ComplexActionEngine currently doesn't pass the full log here,
        // so cross-action dynamic costs (like Quickened Casting) won't apply 
        // to actions nested inside an activity yet.
        return getEntryCost(action);
    }
}
