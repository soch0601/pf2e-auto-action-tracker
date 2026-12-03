import { SCOPE } from "../globals.ts";
import { SummonManager } from "../summons/index.ts";

/**
 * Manages Token HUD controls added by the Action Tracker (e.g., Exclude from / Include in Action Tracker).
 */
export class TokenHudManager {
    private static readonly EXCLUDE_BTN_CLASS = "pf2e-action-tracker-exclude-btn";

    /**
     * Renders the Exclude/Include in Action Tracker toggle button on the Foundry Token HUD.
     */
    static handleRenderTokenHUD(hud: any, html: any): void {
        const combat = (game as any).combat;
        if (!combat) return;

        const tokenDoc = hud?.object?.document;
        const actor = tokenDoc?.actor;
        if (!tokenDoc || !actor) return;

        const isGM = Boolean((game as any).user?.isGM);
        if (!isGM && !actor.isOwner) return;

        if (!SummonManager.isEligibleAnimalCompanionActor(actor, tokenDoc)) return;

        const root: HTMLElement | null = html instanceof HTMLElement ? html : (html?.[0] ?? null);
        if (!root) return;

        const targetCol = root.querySelector(".col.right") ?? root.querySelector(".col.left") ?? root;
        if (!targetCol || targetCol.querySelector(`.${this.EXCLUDE_BTN_CLASS}`)) return;

        const isExcluded = SummonManager.isTokenExcludedFromCombat(tokenDoc, combat);
        const btn = document.createElement("div");
        btn.className = `control-icon ${this.EXCLUDE_BTN_CLASS} ${isExcluded ? "active" : ""}`.trim();
        this.applyButtonState(btn, isExcluded);
        btn.innerHTML = '<i class="fas fa-eye-slash"></i>';

        btn.addEventListener("click", async (event: MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            await this.toggleExcludeToken(tokenDoc, combat, btn);
        });

        targetCol.appendChild(btn);
    }

    private static applyButtonState(btn: HTMLElement, isExcluded: boolean): void {
        btn.classList.toggle("active", isExcluded);
        const label = isExcluded ? "Include in Action Tracker" : "Exclude from Action Tracker";
        btn.dataset.tooltip = label;
        btn.title = label;
    }

    private static async toggleExcludeToken(tokenDoc: any, combat: any, btn: HTMLElement): Promise<void> {
        const currentlyExcluded = SummonManager.isTokenExcludedFromCombat(tokenDoc, combat);
        if (currentlyExcluded) {
            if (typeof tokenDoc.unsetFlag === "function") {
                await tokenDoc.unsetFlag(SCOPE, "excludedCombatId");
            } else {
                await tokenDoc.setFlag?.(SCOPE, "excludedCombatId", null);
            }
        } else {
            await tokenDoc.setFlag?.(SCOPE, "excludedCombatId", combat.id);
        }

        this.applyButtonState(btn, !currentlyExcluded);
        (ui as any).combat?.render?.();
    }
}
