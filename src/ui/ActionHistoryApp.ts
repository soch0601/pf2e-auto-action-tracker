import { SCOPE } from "../globals.ts";
import { ActionManager } from "../ActionManager.ts";
import {
    buildChronologicalHistory,
    getCombatantDisplayName,
    getCombatantPortrait,
    getHistoryTabs
} from "../ActionHistoryService.ts";
import { findCombatantById } from "../foundryCompat.ts";
import { ChatMessageService } from "../chat/ChatMessageService.ts";
import { SummonManager } from "../summons/index.ts";
import { SettingsManager } from "../SettingsManager.ts";
import { translate } from "../i18n.ts";

class FallbackApplicationV2 {
    render(_options?: any): any { return this; }
    close(_options?: any): any { return Promise.resolve(this); }
}

const foundryApi = (globalThis as any).foundry?.applications?.api;
const ApplicationV2Base: any = (foundryApi?.HandlebarsApplicationMixin && foundryApi?.ApplicationV2)
    ? foundryApi.HandlebarsApplicationMixin(foundryApi.ApplicationV2)
    : FallbackApplicationV2;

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

export class ActionHistoryApp extends ApplicationV2Base {
    private static readonly instances = new Map<string, ActionHistoryApp>();

    private readonly combatantId: string;
    private combatantRef: any;
    private activeTab: string;

    static readonly DEFAULT_OPTIONS = {
        classes: ["pf2e-action-history-app"],
        tag: "div",
        window: {
            icon: "fas fa-scroll",
            resizable: true
        },
        position: {
            width: 500,
            height: "auto"
        },
        actions: {
            undoEntry: ActionHistoryApp.onUndoEntry,
            selectTab: ActionHistoryApp.onSelectTab,
            focusMessage: ActionHistoryApp.onFocusMessage
        }
    };

    static readonly PARTS = {
        body: {
            template: `modules/${SCOPE}/templates/action-history.hbs`
        }
    };

    constructor(combatant: any, options: Record<string, any> = {}) {
        const master = combatant?.controllerCombatant ?? combatant;
        const masterId = master?.id || combatant?.id || "unknown";
        super({
            ...options,
            id: `pf2e-action-history-${masterId}`
        });
        this.combatantId = masterId;
        this.combatantRef = master;
        this.activeTab = options.initialTab || "combined";
    }

    private resolveCombatant(): any {
        const combat = (globalThis as any).game?.combat;
        return findCombatantById(combat, this.combatantId) ?? this.combatantRef;
    }

    private getCurrentRound(): number | undefined {
        const round = (globalThis as any).game?.combat?.round;
        return typeof round === "number" && round > 0 ? round : undefined;
    }

    get title(): string {
        const combatant = this.resolveCombatant();
        const actorName = getCombatantDisplayName(combatant);

        return localizeOrFallback(
            "PF2E_ACTION_TRACKER.History.WindowTitle",
            `Action History — ${actorName}`,
            { actor: actorName }
        );
    }

    static async openForCombatant(combatant: any): Promise<ActionHistoryApp | null> {
        if (!SettingsManager.isTrackerEnabledForUser()) return null;
        if (!combatant?.id) return null;

        const isSubordinate = Boolean(combatant.isVirtualMinion || SummonManager.isMinion(combatant));
        const master = combatant.controllerCombatant ?? combatant;
        const masterId = master?.id || combatant.id;
        const requestedTab = isSubordinate ? combatant.id : "combined";

        let instance = this.instances.get(masterId);
        if (!instance) {
            instance = new ActionHistoryApp(master, { initialTab: requestedTab });
            this.instances.set(masterId, instance);
        } else {
            instance.combatantRef = master;
            instance.activeTab = requestedTab;
        }

        await instance.render({ force: true });
        instance.bringToFront?.();
        return instance;
    }

    static refreshForCombatant(combatantId?: string): void {
        if (!SettingsManager.isTrackerEnabledForUser()) {
            void this.closeAll();
            return;
        }
        if (!combatantId) return;
        const instance = this.instances.get(combatantId);
        if (instance) {
            instance.render({ force: true });
        }
    }

    static refreshAll(): void {
        if (!SettingsManager.isTrackerEnabledForUser()) {
            void this.closeAll();
            return;
        }
        for (const instance of this.instances.values()) {
            instance.render({ force: true });
        }
    }

    static async closeAll(): Promise<void> {
        const open = Array.from(this.instances.values());
        this.instances.clear();
        await Promise.all(open.map(instance => instance.close?.()));
    }

    close(options?: any): Promise<any> {
        ActionHistoryApp.instances.delete(this.combatantId);
        return super.close?.(options) ?? Promise.resolve(this);
    }

    _prepareContext(_options: any): Promise<Record<string, any>> {
        const combatant = this.resolveCombatant();
        const actorName = getCombatantDisplayName(combatant);
        const actorImg = getCombatantPortrait(combatant);
        const round = this.getCurrentRound();
        const roundLabel = round !== undefined
            ? localizeOrFallback("PF2E_ACTION_TRACKER.History.RoundLabel", `Round ${round}`, { round })
            : localizeOrFallback("PF2E_ACTION_TRACKER.History.OutOfCombat", "Out of Combat");

        let tabs = getHistoryTabs(combatant, this.activeTab);
        if (tabs.length === 0) {
            this.activeTab = "combined";
        } else if (!tabs.some(t => t.id === this.activeTab)) {
            this.activeTab = "combined";
            tabs = getHistoryTabs(combatant, this.activeTab);
        }

        const isGM = Boolean((globalThis as any).game?.user?.isGM);
        const isOwner = Boolean(
            combatant?.actor?.isOwner ||
            combatant?.controllerCombatant?.actor?.isOwner
        );
        const canModify = isGM || isOwner;

        const items = buildChronologicalHistory(combatant, {
            canSeeMessage: (msgId) => ChatMessageService.canCurrentUserSeeMessage(msgId),
            isGM,
            canModify,
            filter: tabs.length > 0 ? this.activeTab : "combined"
        });

        return Promise.resolve({
            actorName,
            actorImg,
            roundLabel,
            hasTabs: tabs.length > 0,
            tabs,
            hasEntries: items.length > 0,
            items,
            labels: {
                empty: localizeOrFallback("PF2E_ACTION_TRACKER.History.EmptyTurn", "No actions logged this turn"),
                undoTooltip: localizeOrFallback("PF2E_ACTION_TRACKER.History.UndoAction", "Undo / Remove Action"),
                bonus: localizeOrFallback("PF2E_ACTION_TRACKER.History.BonusBadge", "Quickened"),
                overspend: localizeOrFallback("PF2E_ACTION_TRACKER.History.OverspendBadge", "Overspent")
            }
        });
    }

    private static async onSelectTab(this: ActionHistoryApp, event: Event, target: HTMLElement): Promise<void> {
        event.preventDefault();
        event.stopPropagation();

        const tabId = target?.dataset?.tabId;
        if (!tabId || tabId === this.activeTab) return;

        this.activeTab = tabId;
        await this.render({ force: true });
    }

    private static async onFocusMessage(this: ActionHistoryApp, event: Event, target: HTMLElement): Promise<void> {
        event.preventDefault();
        event.stopPropagation();

        const msgId = target?.dataset?.msgId;
        await ChatMessageService.focusMessage(msgId);
    }

    private static async onUndoEntry(this: ActionHistoryApp, event: Event, target: HTMLElement): Promise<void> {
        event.preventDefault();
        event.stopPropagation();

        const msgId = target?.dataset?.msgId;
        if (!msgId) return;

        const ownerCombatantId = target?.dataset?.ownerCombatantId;
        const combat = (globalThis as any).game?.combat;
        const combatant = (ownerCombatantId ? findCombatantById(combat, ownerCombatantId) : null) ?? this.resolveCombatant();
        if (!combatant) return;

        const isGM = Boolean((globalThis as any).game?.user?.isGM);
        const canUndo =
            isGM ||
            Boolean(combatant.actor?.testUserPermission?.((globalThis as any).game?.user, "OWNER")) ||
            Boolean(combatant.controllerCombatant?.actor?.testUserPermission?.((globalThis as any).game?.user, "OWNER")) ||
            Boolean(combatant.actor?.isOwner);

        if (!canUndo) {
            (globalThis as any).ui?.notifications?.warn?.(translate("UI.Notify.PermissionDenied"));
            return;
        }

        const entry = ActionManager.getActionById(combatant, msgId);
        if (entry?.type === "system" && !isGM) {
            (globalThis as any).ui?.notifications?.warn?.(translate("UI.Notify.SystemUndoGMOnly"));
            return;
        }

        await ActionManager.removeAction(combatant, msgId);
        await this.render({ force: true });
    }
}
