import {
    type ActionLogEntry,
    type ActionTurnContext,
    getEntryCost,
    getForceBarrageInfo,
    isMoveAction
} from "./ActionLogTypes.ts";
import { ActorManager } from "./ActorManager.ts";
import { DBManager } from "./DBManager.ts";
import { ComplexActionEngine } from "./complexActions/ComplexActionEngine.ts";
import { SummonManager } from "./summons/index.ts";
import { ChatMessageService } from "./chat/ChatMessageService.ts";

export type HistoryCostType = "action" | "free" | "reaction";

export interface HistoryDisplayItem {
    id: string;
    msgId: string;
    seq: number;
    sequenceLabel: string;
    depth: number;
    indentPx: number;
    glyph: string;
    costType: HistoryCostType;
    actionCount: number;
    label: string;
    turnContextText: string;
    round?: number;
    actorId?: string;
    actorName?: string;
    actorImg?: string;
    isSubordinate: boolean;
    showActorBadge: boolean;
    isCombinedSubordinateRow: boolean;
    ownerCombatantId: string;
    isBonusAction: boolean;
    isOverspend: boolean;
    isSystem: boolean;
    isEidolon: boolean;
    isClickable: boolean;
    canUndo: boolean;
    entry: ActionLogEntry;
}

export interface HistoryTab {
    id: string;
    label: string;
    isActive: boolean;
    isCombined: boolean;
    isMaster: boolean;
    isSubordinate: boolean;
}

export interface BuildHistoryOptions {
    canSeeMessage?: (msgId: string) => boolean;
    isGM?: boolean;
    canModify?: boolean;
    filter?: string;
}

interface SubordinateDescriptor {
    combatant: any;
    combatantId: string;
    tokenId?: string;
    log: ActionLogEntry[];
    actorId?: string;
    actorName: string;
    actorImg?: string;
    isEidolon: boolean;
}

interface MergedSourceEntry {
    entry: ActionLogEntry;
    parentLog: readonly ActionLogEntry[];
    ownerCombatant: any;
    ownerCombatantId: string;
    fallbackActorId?: string;
    fallbackActorName?: string;
    fallbackActorImg?: string;
    orderIndex: number;
}

interface OwnerSlotFlags {
    bonusSet: Set<ActionLogEntry>;
    overspentSet: Set<ActionLogEntry>;
}

interface HistoryBuildContext {
    masterId: string;
    masterActorId: string;
    isCombinedMode: boolean;
    isMasterOnlyMode: boolean;
    isSubordinateFilter: boolean;
    isInputSubordinate: boolean;
    isInputEidolon: boolean;
    subCombatantId?: string;
    subActorId?: string;
    targetIsEidolon: boolean;
    listedSubordinateActorIds: Set<string>;
    hasListedEidolon: boolean;
    imgByActorId: Map<string, string>;
    slotFlagsByOwner: Map<string, OwnerSlotFlags>;
    canSeeMessage?: (msgId: string) => boolean;
    canModify: boolean;
}

function localizeOrFallback(key: string, fallback: string, data?: Record<string, string | number>): string {
    const i18n = (globalThis as any).game?.i18n;
    if (i18n) {
        if (data && typeof i18n.format === "function") {
            const formatted = i18n.format(key, data);
            if (formatted && formatted !== key) return formatted;
        }
        if (typeof i18n.localize === "function") {
            const localized = i18n.localize(key);
            if (localized && localized !== key) return localized;
        }
    }
    return fallback;
}

function escapeHtml(text: string): string {
    return text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

export function getCombatantDisplayName(combatant: any): string {
    return combatant?.name || combatant?.token?.name || combatant?.actor?.name || "Unknown";
}

export function getCombatantPortrait(combatant: any): string {
    return combatant?.img || combatant?.token?.texture?.src || combatant?.tokenDoc?.texture?.src || combatant?.actor?.img || "icons/svg/mystery-man.svg";
}

/**
 * Returns the Pathfinder2eActions font glyph character for an action entry:
 * A (1 action), D (2 actions), T (3 actions), F (free action), R (reaction).
 */
export function getActionGlyph(costType: HistoryCostType, actionCount: number): string {
    if (costType === "reaction") return "R";
    if (costType === "free" || actionCount <= 0) return "F";
    if (actionCount === 1) return "A";
    if (actionCount === 2) return "D";
    return "T";
}

/**
 * Resolves normalized costType and actionCount metadata for an ActionLogEntry.
 */
export function getEntryCostMetadata(
    entry: ActionLogEntry,
    log?: readonly ActionLogEntry[]
): { costType: HistoryCostType; actionCount: 0 | 1 | 2 | 3 } {
    if (entry.type === "reaction" || entry.costType === "reaction") {
        return { costType: "reaction", actionCount: 0 };
    }

    const numericCost = getEntryCost(entry, log);
    if (numericCost <= 0) {
        return { costType: "free", actionCount: 0 };
    }

    const clamped = Math.min(3, Math.max(1, numericCost)) as 1 | 2 | 3;
    return { costType: "action", actionCount: clamped };
}

/**
 * Formats turn/round context for reactions and out-of-turn free actions.
 */
export function formatTurnContext(turnContext?: ActionTurnContext, fallbackRound?: number): string {
    const actor = turnContext?.activeActorName?.trim();
    const round = turnContext?.round ?? fallbackRound;

    if (actor && round !== undefined) {
        return localizeOrFallback(
            "PF2E_ACTION_TRACKER.History.ReactionContextTurnRound",
            `Used during ${actor}'s turn in Round ${round}`,
            { actor, round }
        );
    }
    if (round !== undefined) {
        return localizeOrFallback(
            "PF2E_ACTION_TRACKER.History.ReactionContextRoundOnly",
            `Used in Round ${round}`,
            { round }
        );
    }
    if (actor) {
        return localizeOrFallback(
            "PF2E_ACTION_TRACKER.History.ReactionContextTurnOnly",
            `Used during ${actor}'s turn`,
            { actor }
        );
    }
    return "";
}

function resolveDisplayLabel(
    entry: ActionLogEntry,
    log: readonly ActionLogEntry[],
    isSecret: boolean,
    stripEidolonPrefix: boolean
): string {
    if (isSecret) {
        return localizeOrFallback("PF2E_ACTION_TRACKER.History.SecretAction", "Secret Action");
    }

    let label = entry.label || "Action";
    if (entry.ComplexActionState) {
        const cleanName = ComplexActionEngine.getName(entry.ComplexActionState);
        if (cleanName) {
            const hasEidolonPrefix = entry.isEidolon || label.startsWith("Eidolon: ");
            label = hasEidolonPrefix && !cleanName.startsWith("Eidolon: ")
                ? `Eidolon: ${cleanName}`
                : cleanName;
        }
    }

    if (stripEidolonPrefix && label.startsWith("Eidolon: ")) {
        label = label.slice("Eidolon: ".length);
    }

    const fbInfo = getForceBarrageInfo(entry, log);
    if (fbInfo) {
        label = `${label} (${fbInfo})`;
    }

    return label;
}

function collectSlotFlags(combatant: any, log: readonly ActionLogEntry[]): OwnerSlotFlags {
    const bonusSet = new Set<ActionLogEntry>();
    const overspentSet = new Set<ActionLogEntry>();

    if (!combatant?.actor) {
        return { bonusSet, overspentSet };
    }

    const actionAlloc = ActorManager.allocateSlots(combatant, log, "action");
    for (const slot of actionAlloc.slots) {
        if (slot.spentBy && !slot.isBase) {
            bonusSet.add(slot.spentBy);
        }
    }
    for (const over of actionAlloc.overspent) {
        overspentSet.add(over);
    }

    const reactionAlloc = ActorManager.allocateSlots(combatant, log, "reaction");
    for (const over of reactionAlloc.overspent) {
        overspentSet.add(over);
    }

    return { bonusSet, overspentSet };
}

function resolveSubordinates(master: any): SubordinateDescriptor[] {
    if (!SummonManager.isEnabled()) return [];

    const minions = SummonManager.getSummonedMinionsForCombatant(master);
    return minions.map(minion => {
        const sharesPool = SummonManager.sharesControllerPool(minion);
        return {
            combatant: minion,
            combatantId: minion.id,
            tokenId: minion.tokenId,
            log: sharesPool ? [] : DBManager.getLog(minion as any),
            actorId: minion.actorId,
            actorName: getCombatantDisplayName(minion),
            actorImg: getCombatantPortrait(minion),
            isEidolon: sharesPool
        };
    });
}

function collectMergedTopLevel(
    master: any,
    subordinates: SubordinateDescriptor[],
    slotFlagsByOwner: Map<string, OwnerSlotFlags>
): MergedSourceEntry[] {
    const masterId = master?.id || "";
    const masterActorId = master?.actorId ?? master?.actor?.id ?? master?.id;
    const masterName = getCombatantDisplayName(master);
    const masterImg = getCombatantPortrait(master);

    const merged: MergedSourceEntry[] = [];
    const masterLog = DBManager.getLog(master);
    slotFlagsByOwner.set(masterId, collectSlotFlags(master, masterLog));
    let orderCounter = 0;

    for (const entry of masterLog) {
        merged.push({
            entry,
            parentLog: masterLog,
            ownerCombatant: master,
            ownerCombatantId: masterId,
            fallbackActorId: masterActorId,
            fallbackActorName: masterName,
            fallbackActorImg: masterImg,
            orderIndex: orderCounter++
        });
    }

    for (const sub of subordinates) {
        if (sub.isEidolon || sub.log.length === 0) continue;
        slotFlagsByOwner.set(sub.combatantId, collectSlotFlags(sub.combatant, sub.log));
        for (const entry of sub.log) {
            merged.push({
                entry,
                parentLog: sub.log,
                ownerCombatant: sub.combatant,
                ownerCombatantId: sub.combatantId,
                fallbackActorId: sub.actorId,
                fallbackActorName: sub.actorName,
                fallbackActorImg: sub.actorImg,
                orderIndex: orderCounter++
            });
        }
    }

    merged.sort((a, b) => {
        const seqA = typeof a.entry.seq === "number" ? a.entry.seq : Number.MAX_SAFE_INTEGER;
        const seqB = typeof b.entry.seq === "number" ? b.entry.seq : Number.MAX_SAFE_INTEGER;
        return seqA !== seqB ? seqA - seqB : a.orderIndex - b.orderIndex;
    });

    return merged;
}

function isSubordinateEntry(
    entry: ActionLogEntry,
    ownerCombatantId: string,
    masterId: string,
    masterActorId: string,
    resolvedActorId?: string
): boolean {
    return Boolean(
        (resolvedActorId && masterActorId && resolvedActorId !== masterActorId) ||
        entry.isEidolon ||
        entry.isCompanion ||
        (ownerCombatantId && ownerCombatantId !== masterId)
    );
}

function isSubordinateListed(entry: ActionLogEntry, resolvedActorId: string | undefined, ctx: HistoryBuildContext): boolean {
    if (entry.isEidolon) {
        return ctx.hasListedEidolon || Boolean(resolvedActorId && ctx.listedSubordinateActorIds.has(resolvedActorId));
    }
    return Boolean(resolvedActorId && ctx.listedSubordinateActorIds.has(resolvedActorId));
}

function entryBelongsToTargetSubordinate(entry: ActionLogEntry, ownerCombatantId: string, ctx: HistoryBuildContext): boolean {
    if (!ctx.isSubordinateFilter) return true;
    if (ctx.subCombatantId && ownerCombatantId === ctx.subCombatantId) return true;
    if (entry.actorId && ctx.subActorId && entry.actorId === ctx.subActorId) return true;
    if (ctx.targetIsEidolon && entry.isEidolon) return true;
    return ctx.isInputSubordinate && ctx.isInputEidolon && Boolean(entry.isEidolon);
}

function hasMatchingSubordinateChild(entry: ActionLogEntry, ctx: HistoryBuildContext): boolean {
    const children = entry.ComplexActionState?.orderedActivityChildActions;
    if (!children || children.length === 0) return false;
    return children.some(child =>
        entryBelongsToTargetSubordinate(child, ctx.masterId, ctx) || hasMatchingSubordinateChild(child, ctx)
    );
}

function shouldIncludeEntry(
    entry: ActionLogEntry,
    ownerCombatantId: string,
    resolvedActorId: string | undefined,
    ctx: HistoryBuildContext
): boolean {
    const isSub = isSubordinateEntry(entry, ownerCombatantId, ctx.masterId, ctx.masterActorId, resolvedActorId);
    if (isSub && !isSubordinateListed(entry, resolvedActorId, ctx)) {
        return false;
    }
    if (ctx.isMasterOnlyMode && isSub) {
        return false;
    }
    if (ctx.isSubordinateFilter) {
        return entryBelongsToTargetSubordinate(entry, ownerCombatantId, ctx) || hasMatchingSubordinateChild(entry, ctx);
    }
    return true;
}

interface EntryRenderInput {
    entry: ActionLogEntry;
    depth: number;
    parentLog: readonly ActionLogEntry[];
    ownerCombatantId: string;
    sequenceLabel: string;
    fallbackActorId: string | undefined;
    fallbackActorName: string | undefined;
    fallbackActorImg: string | undefined;
}

function createHistoryDisplayItem(
    node: EntryRenderInput,
    ctx: HistoryBuildContext
): HistoryDisplayItem {
    const {
        entry,
        depth,
        parentLog,
        ownerCombatantId,
        sequenceLabel,
        fallbackActorId,
        fallbackActorName,
        fallbackActorImg
    } = node;
    const ownerFlags = ctx.slotFlagsByOwner.get(ownerCombatantId);
    const { costType, actionCount } = getEntryCostMetadata(entry, parentLog);
    const isSystem = entry.type === "system" || entry.msgId === "System";
    const isSecret = Boolean(!isSystem && ctx.canSeeMessage && entry.msgId && !ctx.canSeeMessage(entry.msgId));

    const resolvedActorId = entry.actorId ?? fallbackActorId;
    const resolvedActorName = entry.actorName ?? fallbackActorName;
    const resolvedActorImg = (resolvedActorId ? ctx.imgByActorId.get(resolvedActorId) : undefined) ?? fallbackActorImg;
    const isSubordinate = isSubordinateEntry(entry, ownerCombatantId, ctx.masterId, ctx.masterActorId, resolvedActorId);
    const showActorBadge = ctx.isCombinedMode && isSubordinate && Boolean(resolvedActorName) && !isSecret;

    const showContext = depth === 0 && (costType === "reaction" || Boolean(entry.turnContext));
    const canUndo = ctx.canModify && !isSystem && !isMoveAction(entry.msgId) && depth === 0 && Boolean(entry.msgId);

    return {
        id: entry.id || entry.msgId,
        msgId: entry.msgId,
        seq: entry.seq ?? 0,
        sequenceLabel,
        depth,
        indentPx: depth * 16,
        glyph: getActionGlyph(costType, actionCount),
        costType,
        actionCount,
        label: resolveDisplayLabel(entry, parentLog, isSecret, showActorBadge || ctx.isSubordinateFilter),
        turnContextText: showContext ? formatTurnContext(entry.turnContext, entry.round) : "",
        round: entry.round,
        actorId: resolvedActorId,
        actorName: resolvedActorName,
        actorImg: resolvedActorImg,
        isSubordinate,
        showActorBadge,
        isCombinedSubordinateRow: ctx.isCombinedMode && depth === 0 && isSubordinate,
        ownerCombatantId,
        isBonusAction: Boolean(entry.isBonusAction || ownerFlags?.bonusSet.has(entry)),
        isOverspend: Boolean(entry.isOverspend || ownerFlags?.overspentSet.has(entry)),
        isSystem,
        isEidolon: Boolean(entry.isEidolon),
        isClickable: !isSystem && ChatMessageService.isClickableMessageId(entry.msgId),
        canUndo,
        entry
    };
}

function appendEntryTree(
    items: HistoryDisplayItem[],
    node: EntryRenderInput,
    ctx: HistoryBuildContext
): void {
    const displayItem = createHistoryDisplayItem(node, ctx);
    items.push(displayItem);

    const childActions = node.entry.ComplexActionState?.orderedActivityChildActions;
    if (!childActions || childActions.length === 0) return;

    for (const child of childActions) {
        const childActorId = child.actorId ?? displayItem.actorId;
        if (!shouldIncludeEntry(child, node.ownerCombatantId, childActorId, ctx)) {
            continue;
        }
        appendEntryTree(
            items,
            {
                entry: child,
                depth: node.depth + 1,
                parentLog: childActions,
                ownerCombatantId: node.ownerCombatantId,
                sequenceLabel: "",
                fallbackActorId: displayItem.actorId,
                fallbackActorName: displayItem.actorName,
                fallbackActorImg: displayItem.actorImg
            },
            ctx
        );
    }
}

/**
 * Returns filter tabs for the Action History window when the master has linked subordinates,
 * or an empty array if there are no subordinates.
 */
export function getHistoryTabs(masterCombatant: any, activeTab: string = "combined"): HistoryTab[] {
    if (!masterCombatant) return [];
    const master = (masterCombatant as any).controllerCombatant ?? masterCombatant;
    const subordinates = resolveSubordinates(master);
    if (subordinates.length === 0) return [];

    const tabs: HistoryTab[] = [
        {
            id: "combined",
            label: localizeOrFallback("PF2E_ACTION_TRACKER.History.TabCombined", "Combined"),
            isActive: activeTab === "combined",
            isCombined: true,
            isMaster: false,
            isSubordinate: false
        },
        {
            id: "master",
            label: getCombatantDisplayName(master),
            isActive: activeTab === "master",
            isCombined: false,
            isMaster: true,
            isSubordinate: false
        }
    ];

    for (const sub of subordinates) {
        tabs.push({
            id: sub.combatantId,
            label: sub.actorName,
            isActive: activeTab === sub.combatantId,
            isCombined: false,
            isMaster: false,
            isSubordinate: true
        });
    }

    return tabs;
}

/**
 * Builds the chronological, nested display list of actions for a combatant.
 */
export function buildChronologicalHistory(
    combatant: any,
    options: BuildHistoryOptions = {}
): HistoryDisplayItem[] {
    if (!combatant) return [];

    const c = combatant as any;
    const isInputSubordinate = Boolean(c.isVirtualMinion || SummonManager.isMinion(combatant));
    const master = c.controllerCombatant ?? combatant;
    const masterId = master?.id || "";
    const masterActorId = master?.actorId ?? master?.actor?.id ?? master?.id;

    const activeFilter = options.filter ?? (isInputSubordinate ? c.id : "combined");
    const isCombinedMode = activeFilter === "combined";
    const isMasterOnlyMode = activeFilter === "master";
    const isSubordinateFilter = !isCombinedMode && !isMasterOnlyMode;

    const subordinates = resolveSubordinates(master);
    const targetSub = isSubordinateFilter
        ? subordinates.find(s => s.combatantId === activeFilter || s.actorId === activeFilter)
        : undefined;

    const imgByActorId = new Map<string, string>();
    if (masterActorId) imgByActorId.set(masterActorId, getCombatantPortrait(master));
    for (const sub of subordinates) {
        if (sub.actorId && sub.actorImg) imgByActorId.set(sub.actorId, sub.actorImg);
    }

    const slotFlagsByOwner = new Map<string, OwnerSlotFlags>();
    const mergedTopLevel = collectMergedTopLevel(master, subordinates, slotFlagsByOwner);
    if (mergedTopLevel.length === 0) return [];

    const ctx: HistoryBuildContext = {
        masterId,
        masterActorId,
        isCombinedMode,
        isMasterOnlyMode,
        isSubordinateFilter,
        isInputSubordinate,
        isInputEidolon: Boolean(c.isEidolon),
        subCombatantId: targetSub?.combatantId ?? (isSubordinateFilter ? activeFilter : undefined),
        subActorId: targetSub?.actorId ?? (isInputSubordinate ? (c.actorId ?? c.actor?.id ?? c.id) : undefined),
        targetIsEidolon: Boolean(targetSub?.isEidolon),
        listedSubordinateActorIds: new Set(subordinates.map(s => s.actorId).filter((id): id is string => Boolean(id))),
        hasListedEidolon: subordinates.some(s => s.isEidolon),
        imgByActorId,
        slotFlagsByOwner,
        canSeeMessage: options.canSeeMessage,
        canModify: options.canModify ?? Boolean(options.isGM)
    };

    const items: HistoryDisplayItem[] = [];
    let topSequence = 0;

    for (const item of mergedTopLevel) {
        const entryActorId = item.entry.actorId ?? item.fallbackActorId;
        if (!shouldIncludeEntry(item.entry, item.ownerCombatantId, entryActorId, ctx)) {
            continue;
        }
        topSequence++;
        appendEntryTree(
            items,
            {
                entry: item.entry,
                depth: 0,
                parentLog: item.parentLog,
                ownerCombatantId: item.ownerCombatantId,
                sequenceLabel: `${topSequence}.`,
                fallbackActorId: item.fallbackActorId,
                fallbackActorName: item.fallbackActorName,
                fallbackActorImg: item.fallbackActorImg
            },
            ctx
        );
    }

    return items;
}

/**
 * Builds compact HTML for the hover tooltip on the tracker scroll button.
 */
export function buildHistoryTooltipHtml(
    items: readonly HistoryDisplayItem[],
    direction: "DOWN" | "UP" = "DOWN"
): string {
    const dirClass = direction === "UP" ? "dir-up" : "dir-down";
    if (!items || items.length === 0) {
        const emptyText = escapeHtml(
            localizeOrFallback("PF2E_ACTION_TRACKER.History.EmptyTurn", "No actions logged this turn")
        );
        return `<div class="pf2e-history-tooltip ${dirClass}">${emptyText}</div>`;
    }

    const rows = items.map(item => {
        const indentStyle = item.depth > 0 ? ` style="padding-left: ${item.depth * 14}px;"` : "";
        const glyphClass = `pf2e-history-tooltip-glyph cost-${item.costType}${item.isBonusAction ? " is-quickened" : ""}`;
        const actorPrefix = item.showActorBadge && item.actorName
            ? `<span class="pf2e-history-tooltip-actor">[${escapeHtml(item.actorName)}]</span> `
            : "";
        const contextSuffix = item.costType === "reaction" && item.turnContextText
            ? ` <span class="pf2e-history-tooltip-context">(${escapeHtml(item.turnContextText)})</span>`
            : "";
        return `<div class="pf2e-history-tooltip-row"${indentStyle}><span class="${glyphClass}">${escapeHtml(item.glyph)}</span> ${actorPrefix}${escapeHtml(item.label)}${contextSuffix}</div>`;
    });

    return `<div class="pf2e-history-tooltip ${dirClass}">${rows.join("")}</div>`;
}
