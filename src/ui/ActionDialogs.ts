import type { CombatantPF2e } from "module-helpers";
import { ActionManager } from "../ActionManager.ts";
import { SummonManager } from "../summons/index.ts";
import { translate } from "../i18n.ts";

export class ActionDialogs {
    /**
     * Launched when manual add (+) button is clicked to add an action/reaction manually.
     */
    static async showManualActionDialog(combatant: CombatantPF2e) {
        const isMinion = SummonManager.isMinion(combatant);
        const isActiveTurn = SummonManager.isActiveTurnForCombatant((game as any).combat, combatant);
        const defaultType = (isActiveTurn || isMinion) ? "1" : "reaction";

        // DialogV2.wait returns the value returned by the button callback
        const reactionSelected = defaultType === "reaction" ? 'selected' : '';
        const reactionOption = !isMinion ? `<option value="reaction" ${reactionSelected}>${translate("UI.Dialog.Reaction")}</option>` : '';
        const result = await (foundry.applications.api.DialogV2 as any).wait({
            window: {
                title: translate("UI.Dialog.AddManualAction"),
                icon: "fas fa-plus"
            },
            content: `
            <form class="pf2e-action-form">
                <div class="form-group">
                    <label>${translate("UI.Dialog.ActionName")}</label>
                    <div class="form-fields">
                        <input 
                          type="text" 
                          name="label" 
                          placeholder="${translate("UI.Dialog.ActionPlaceholder")}" 
                          maxlength="50" 
                          required 
                          autofocus 
                        />
                    </div>
                </div>
                <div class="form-group">
                    <label>${translate("UI.Dialog.CostType")}</label>
                    <div class="form-fields">
                        <select name="costType">
                            <option value="0">${translate("UI.Dialog.FreeAction")}</option>
                            <option value="1" ${defaultType === "1" ? 'selected' : ''}>${translate("UI.Dialog.OneAction")}</option>
                            <option value="2">${translate("UI.Dialog.TwoActions")}</option>
                            <option value="3">${translate("UI.Dialog.ThreeActions")}</option>
                            ${reactionOption}
                        </select>
                    </div>
                </div>
            </form>
        `,
            buttons: [{
                action: "ok",
                label: translate("UI.Dialog.AddButton"),
                class: "pf2e-upgrade-btn",
                default: true,
                callback: (event: Event, button: any) => {
                    const form = button.form as HTMLFormElement;

                    if (!form.checkValidity()) {
                        form.reportValidity();
                        return; // Prevents the promise from resolving with data
                    }

                    const FormDataExt = (foundry as any).applications?.ux?.FormDataExtended ?? FormDataExtended;
                    const formData = new FormDataExt(form);
                    return formData.object;
                }
            }],
            modal: true
        }).catch(() => null);

        // Result will be null if the user closed the window or clicked a button without a return
        if (result && result.label) {
            const isReaction = result.costType === "reaction";
            const cost = isReaction ? 1 : parseInt(result.costType);

            await ActionManager.addAction(combatant, {
                cost: cost,
                msgId: `manual-${Date.now()}`,
                label: result.label,
                type: isReaction ? 'reaction' : 'action',
                isQuickenedEligible: false,
                category: 'manual',
                linkedMessages: []
            });
        }
    }
}
