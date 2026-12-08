import {
    type ActionLogEntry,
    type ActionTurnContext,
    getEntryCost,
    getForceBarrageInfo,
    isMoveAction
} from "./ActionLogTypes.ts";
import { SCOPE } from "./globals.ts";
import { ActorManager } from "./ActorManager.ts";
import { DBManager } from "./DBManager.ts";
import { ComplexActionEngine } from "./complexActions/ComplexActionEngine.ts";
import { SummonManager } from "./summons/index.ts";
import { ChatMessageService } from "./chat/ChatMessageService.ts";

export interface HistoryDisplayItem {
    id: string;
    msgId: string;
    seq: number;
    sequenceLabel: string;
    depth: number;
    indentPx: number;
    glyph: string;
    costType: "action" | "free" | "reaction";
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
    filter?: "combined" | "master" | string;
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
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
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
export function getActionGlyph(costType: "action" | "free" | "reaction", actionCount: number): string {
    if (costType === "reaction") return "R";
    if (costType === "free" || actionCount <= 0) return "F";
    if (actionCount === 1) return "A";
    if (actionCount === 2) return "D";
    if (actionCount === 3) return "T";
    return "T";
}

/**
 * Resolves normalized costType and actionCount metadata for an ActionLogEntry.
 */
export function getEntryCostMetadata(
    entry: ActionLogEntry,
    log?: readonly ActionLogEntry[]
): { costType: "action" | "free" | "reaction"; actionCount: 0 | 1 | 2 | 3 } {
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

function collectSlotFlags(combatant: any, log: readonly ActionLogEntry[]): {
    bonusSet: Set<ActionLogEntry>;
    overspentSet: Set<ActionLogEntry>;
} {
    const bonusSet = new Set<ActionLogEntry>();
    const overspentSet = new Set<ActionLogEntry>();

    if (combatant?.actor) {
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
    }

    return { bonusSet, overspentSet };
}

function resolveSubordinates(master: any): SubordinateDescriptor[] {
    if (!SummonManager.isEnabled()) return [];

    const sources: SubordinateDescriptor[] = [];
    const minions = SummonManager.getSummonedMinionsForCombatant(master);
    for (const minion of minions) {
        const sharesPool = SummonManager.sharesControllerPool(minion);
        const log = sharesPool ? [] : DBManager.getLog(minion as any);
        sources.push({
            combatant: minion,
            combatantId: minion.id,
            tokenId: minion.tokenId,
            log,
            actorId: minion.actorId,
            actorName: getCombatantDisplayName(minion),
            actorImg: getCombatantPortrait(minion),
            isEidolon: sharesPool
        });
    }

    return sources;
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
    const masterName = getCombatantDisplayName(master);
    const masterImg = getCombatantPortrait(master);

    const activeFilter = options.filter ?? (isInputSubordinate ? c.id : "combined");
    const isCombinedMode = activeFilter === "combined";
    const isMasterOnlyMode = activeFilter === "master";
    const isSubordinateFilter = !isCombinedMode && !isMasterOnlyMode;

    const subordinates = resolveSubordinates(master);
    const targetSub = isSubordinateFilter
        ? subordinates.find(s => s.combatantId === activeFilter || s.actorId === activeFilter)
        : undefined;
    const subCombatantId = targetSub?.combatantId ?? (isSubordinateFilter ? activeFilter : undefined);
    const subActorId = targetSub?.actorId ?? (isInputSubordinate ? (c.actorId ?? c.actor?.id ?? c.id) : undefined);

    const imgByActorId = new Map<string, string>();
    if (masterActorId) imgByActorId.set(masterActorId, masterImg);
    for (const sub of subordinates) {
        if (sub.actorId && sub.actorImg) imgByActorId.set(sub.actorId, sub.actorImg);
    }

    const mergedTopLevel: MergedSourceEntry[] = [];
    const slotFlagsByOwner = new Map<string, { bonusSet: Set<ActionLogEntry>; overspentSet: Set<ActionLogEntry> }>();

    const masterLog = DBManager.getLog(master);
    slotFlagsByOwner.set(masterId, collectSlotFlags(master, masterLog));
    let orderCounter = 0;
    for (const entry of masterLog) {
        mergedTopLevel.push({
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
            mergedTopLevel.push({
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

    if (mergedTopLevel.length === 0) return [];

    // Sort ascending by `seq`, preserving relative insertion order for entries without `seq`
    mergedTopLevel.sort((a, b) => {
        const seqA = typeof a.entry.seq === "number" ? a.entry.seq : Number.MAX_SAFE_INTEGER;
        const seqB = typeof b.entry.seq === "number" ? b.entry.seq : Number.MAX_SAFE_INTEGER;
        if (seqA !== seqB) return seqA - seqB;
        return a.orderIndex - b.orderIndex;
    });

    const isSubordinateEntryCheck = (entry: ActionLogEntry, ownerCombatantId: string, resolvedActorId?: string): boolean => {
        return Boolean(
            (resolvedActorId && masterActorId && resolvedActorId !== masterActorId) ||
            entry.isEidolon ||
            entry.isCompanion ||
            (ownerCombatantId && ownerCombatantId !== masterId)
        );
    };

    const entryBelongsToTargetSubordinate = (entry: ActionLogEntry, ownerCombatantId: string): boolean => {
        if (!isSubordinateFilter) return true;
        if (subCombatantId && ownerCombatantId === subCombatantId) return true;
        if (entry.actorId && subActorId && entry.actorId === subActorId) return true;
        if (targetSub?.isEidolon && entry.isEidolon) return true;
        if (isInputSubordinate && c.isEidolon && entry.isEidolon) return true;
        return false;
    };

    const hasMatchingSubordinateChild = (entry: ActionLogEntry): boolean => {
        const children = entry.ComplexActionState?.orderedActivityChildActions;
        if (!children || children.length === 0) return false;
        return children.some(child =>
            entryBelongsToTargetSubordinate(child, masterId) || hasMatchingSubordinateChild(child)
        );
    };

    const listedSubordinateActorIds = new Set(
        subordinates.map(s => s.actorId).filter((id): id is string => Boolean(id))
    );
    const hasListedEidolon = subordinates.some(s => s.isEidolon);

    const isSubordinateListed = (entry: ActionLogEntry, resolvedActorId?: string): boolean => {
        if (entry.isEidolon) return hasListedEidolon || (Boolean(resolvedActorId) && listedSubordinateActorIds.has(resolvedActorId!));
        if (resolvedActorId && listedSubordinateActorIds.has(resolvedActorId)) return true;
        return false;
    };

    const isGM = Boolean(options.isGM);
    const canModify = options.canModify ?? isGM;
    const items: HistoryDisplayItem[] = [];
    let topSequence = 0;

    const appendEntry = (
        entry: ActionLogEntry,
        depth: number,
        parentLog: readonly ActionLogEntry[],
        ownerCombatantId: string,
        fallbackActorId?: string,
        fallbackActorName?: string,
        fallbackActorImg?: string
    ) => {
        const ownerFlags = slotFlagsByOwner.get(ownerCombatantId);
        const { costType, actionCount } = getEntryCostMetadata(entry, parentLog);
        const glyph = getActionGlyph(costType, actionCount);
        const isSystem = entry.type === "system" || entry.msgId === "System";
        const isSecret = Boolean(
            !isSystem &&
            options.canSeeMessage &&
            entry.msgId &&
            !options.canSeeMessage(entry.msgId)
        );

        const resolvedActorId = entry.actorId ?? fallbackActorId;
        const resolvedActorName = entry.actorName ?? fallbackActorName;
        const resolvedActorImg = (resolvedActorId ? imgByActorId.get(resolvedActorId) : undefined) ?? fallbackActorImg;
        const isSubordinate = isSubordinateEntryCheck(entry, ownerCombatantId, resolvedActorId);

        const showActorBadge = isCombinedMode && isSubordinate && Boolean(resolvedActorName) && !isSecret;
        const isCombinedSubordinateRow = isCombinedMode && depth === 0 && isSubordinate;
        const label = resolveDisplayLabel(entry, parentLog, isSecret, showActorBadge || isSubordinateFilter);
        const showContext = depth === 0 && (costType === "reaction" || Boolean(entry.turnContext));
        const turnContextText = showContext ? formatTurnContext(entry.turnContext, entry.round) : "";

        let sequenceLabel = "";
        if (depth === 0) {
            topSequence++;
            sequenceLabel = `${topSequence}.`;
        }

        const isMovement = isMoveAction(entry.msgId);
        const canUndo = canModify && !isSystem && !isMovement && depth === 0 && Boolean(entry.msgId);

        items.push({
            id: entry.id || entry.msgId,
            msgId: entry.msgId,
            seq: entry.seq ?? 0,
            sequenceLabel,
            depth,
            indentPx: depth * 16,
            glyph,
            costType,
            actionCount,
            label,
            turnContextText,
            round: entry.round,
            actorId: resolvedActorId,
            actorName: resolvedActorName,
            actorImg: resolvedActorImg,
            isSubordinate,
            showActorBadge,
            isCombinedSubordinateRow,
            ownerCombatantId,
            isBonusAction: Boolean(entry.isBonusAction || ownerFlags?.bonusSet.has(entry)),
            isOverspend: Boolean(entry.isOverspend || ownerFlags?.overspentSet.has(entry)),
            isSystem,
            isEidolon: Boolean(entry.isEidolon),
            isClickable: !isSystem && ChatMessageService.isClickableMessageId(entry.msgId),
            canUndo,
            entry
        });

        const childActions = entry.ComplexActionState?.orderedActivityChildActions;
        if (childActions && childActions.length > 0) {
            for (const child of childActions) {
                const childActorId = child.actorId ?? resolvedActorId;
                const childIsSub = isSubordinateEntryCheck(child, ownerCombatantId, childActorId);
                if (childIsSub && !isSubordinateListed(child, childActorId)) {
                    continue;
                }
                if (isMasterOnlyMode && childIsSub) {
                    continue;
                }
                if (isSubordinateFilter && !entryBelongsToTargetSubordinate(child, ownerCombatantId) && !hasMatchingSubordinateChild(child)) {
                    continue;
                }
                appendEntry(
                    child,
                    depth + 1,
                    childActions,
                    ownerCombatantId,
                    resolvedActorId,
                    resolvedActorName,
                    resolvedActorImg
                );
            }
        }
    };

    for (const item of mergedTopLevel) {
        const entryActorId = item.entry.actorId ?? item.fallbackActorId;
        const entryIsSub = isSubordinateEntryCheck(item.entry, item.ownerCombatantId, entryActorId);

        if (entryIsSub && !isSubordinateListed(item.entry, entryActorId)) {
            continue;
        }
        if (isMasterOnlyMode && entryIsSub) {
            continue;
        }
        if (isSubordinateFilter && !entryBelongsToTargetSubordinate(item.entry, item.ownerCombatantId) && !hasMatchingSubordinateChild(item.entry)) {
            continue;
        }

        appendEntry(
            item.entry,
            0,
            item.parentLog,
            item.ownerCombatantId,
            item.fallbackActorId,
            item.fallbackActorName,
            item.fallbackActorImg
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
