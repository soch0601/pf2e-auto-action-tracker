import { SettingsManager } from "../SettingsManager.ts";
import { getCombatants } from "../foundryCompat.ts";
import { findPf2eHudTracker } from "../trackerAdapters.ts";
import { ActionHistoryApp } from "./ActionHistoryApp.ts";
import { CombatUIManager } from "./CombatUIManager.ts";

/**
 * Coordinates PF2e HUD MutationObserver lifecycle and tracker DOM synchronization/cleanup
 * across combat and setting changes.
 */
export class CombatTrackerSync {
    private static pf2eHudObserver: MutationObserver | undefined;
    private static pf2eHudObservedCombatId: string | undefined;

    static syncPf2eHudTracker(combat: any): boolean {
        if (!SettingsManager.isTrackerEnabledForUser()) return true;
        if (!SettingsManager.get("showPf2eHudTracker")) return true;

        const hudTracker = findPf2eHudTracker(document);
        if (!hudTracker) return false;

        getCombatants(combat).forEach((c: any) => {
            CombatUIManager.injectIcons(hudTracker, c);
        });
        CombatUIManager.activateListeners(hudTracker);
        return true;
    }

    static observePf2eHudTracker(combat: any): boolean {
        const hudTracker = findPf2eHudTracker(document);
        if (!hudTracker) return false;

        this.disconnectPf2eHudObserver();
        this.pf2eHudObserver = new MutationObserver(() => {
            if (game.combat === combat || game.combat?.id === combat.id) {
                this.syncPf2eHudTracker(combat);
            }
        });
        this.pf2eHudObserver.observe(hudTracker, { childList: true, subtree: true });
        this.pf2eHudObservedCombatId = combat.id;
        return true;
    }

    static ensurePf2eHudSynced(combat: any): void {
        if (!this.syncPf2eHudTracker(combat)) {
            window.setTimeout(() => {
                if (this.syncPf2eHudTracker(combat)) this.observePf2eHudTracker(combat);
            }, 0);
        } else {
            this.observePf2eHudTracker(combat);
        }
    }

    static disconnectPf2eHudObserver(combatId?: string | null): void {
        if (combatId != null && this.pf2eHudObservedCombatId !== combatId) return;
        if (this.pf2eHudObserver) {
            this.pf2eHudObserver.disconnect();
            this.pf2eHudObserver = undefined;
        }
        this.pf2eHudObservedCombatId = undefined;
    }

    static clearPf2eHudTrackerDom(): void {
        this.disconnectPf2eHudObserver();
        CombatUIManager.clearTrackerDom(findPf2eHudTracker(document));
    }

    static handleSettingChange(key: string): void {
        const coreTrackerEl = (ui as any).combat?.element instanceof HTMLElement
            ? (ui as any).combat.element
            : (ui as any).combat?.element?.[0];

        if (!SettingsManager.isTrackerEnabledForUser()) {
            void ActionHistoryApp.closeAll();
            this.clearPf2eHudTrackerDom();
            CombatUIManager.clearTrackerDom(coreTrackerEl);
        } else {
            if (key === "showPf2eHudTracker" && !SettingsManager.get("showPf2eHudTracker")) {
                this.clearPf2eHudTrackerDom();
            }
            if (key === "showCoreTracker" && !SettingsManager.get("showCoreTracker")) {
                CombatUIManager.clearTrackerDom(coreTrackerEl);
            }
        }

        (ui as any).combat?.render?.();
    }
}
