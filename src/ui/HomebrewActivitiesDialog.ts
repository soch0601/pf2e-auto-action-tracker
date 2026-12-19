import { SCOPE } from "../globals.ts";
import { ComplexActionRegistry } from "../complexActions/ComplexActionRegistry.ts";
import { translate } from "../i18n.ts";

function localizeOrFallback(key: string, fallback: string): string {
    const i18n = (globalThis as any).game?.i18n;
    if (i18n && typeof i18n.localize === "function") {
        const localized = i18n.localize(key);
        if (localized && localized !== key) return localized;
    }
    return fallback;
}

function getFormattedCurrentJson(): string {
    const settings = (globalThis as any).game?.settings;
    const raw = settings?.get?.(SCOPE, "homebrewComplexActions");
    if (typeof raw !== "string" || raw.trim().length === 0) {
        return "[]";
    }
    try {
        return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
        return raw;
    }
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

class FallbackApplicationV2 {
    render(_options?: any): any { return this; }
}

const ApplicationV2Base: any = (globalThis as any).foundry?.applications?.api?.ApplicationV2 ?? FallbackApplicationV2;

/**
 * Lightweight settings menu dialog allowing GMs to paste or upload
 * a JSON array of homebrew SpecialActivity definitions.
 */
export class HomebrewActivitiesDialog extends ApplicationV2Base {
    render(_options?: any): any {
        void HomebrewActivitiesDialog.open();
        return this;
    }

    static async open(): Promise<void> {
        const DialogV2 = (globalThis as any).foundry?.applications?.api?.DialogV2;
        if (!DialogV2) {
            console.warn("Action Tracker | DialogV2 is unavailable; cannot open Homebrew Activities dialog.");
            return;
        }

        const title = localizeOrFallback(
            "PF2E_ACTION_TRACKER.Settings.HomebrewComplexActions.DialogTitle",
            "Homebrew Complex Activities (JSON)"
        );
        const hint = localizeOrFallback(
            "PF2E_ACTION_TRACKER.Settings.HomebrewComplexActions.DialogHint",
            "Paste a JSON array of SpecialActivity definitions or upload a .json file. Invalid entries will be skipped with a warning."
        );
        const uploadLabel = localizeOrFallback(
            "PF2E_ACTION_TRACKER.Settings.HomebrewComplexActions.UploadLabel",
            "Upload JSON File"
        );
        const saveLabel = localizeOrFallback(
            "PF2E_ACTION_TRACKER.Settings.HomebrewComplexActions.SaveLabel",
            "Save Activities"
        );
        const clearLabel = localizeOrFallback(
            "PF2E_ACTION_TRACKER.Settings.HomebrewComplexActions.ClearLabel",
            "Reset to Empty"
        );

        const initialJson = getFormattedCurrentJson();

        const result = await DialogV2.wait({
            window: {
                title,
                icon: "fas fa-code"
            },
            position: {
                width: 600
            },
            content: `
                <form class="pf2e-action-form pf2e-homebrew-activities-form">
                    <p class="notes">${escapeHtml(hint)}</p>
                    <div class="form-group">
                        <label>${escapeHtml(uploadLabel)}</label>
                        <div class="form-fields">
                            <input type="file" name="jsonFile" accept=".json,application/json" />
                        </div>
                    </div>
                    <div class="form-group stacked">
                        <label>JSON</label>
                        <div class="form-fields">
                            <textarea
                                name="homebrewJson"
                                rows="14"
                                style="width: 100%; font-family: monospace; font-size: 12px;"
                                spellcheck="false"
                                placeholder='[{"name": "My Activity", "slug": "my-activity", "childActions": [...]}]'
                            >${escapeHtml(initialJson)}</textarea>
                        </div>
                    </div>
                </form>
            `,
            render: (_event: Event, dialog: any) => {
                const root = dialog?.element;
                if (!root) return;
                const fileInput = root.querySelector('input[name="jsonFile"]') as HTMLInputElement | null;
                const textarea = root.querySelector('textarea[name="homebrewJson"]') as HTMLTextAreaElement | null;
                if (!fileInput || !textarea) return;

                fileInput.addEventListener("change", async () => {
                    const file = fileInput.files?.[0];
                    if (!file) return;
                    try {
                        const text = await file.text();
                        textarea.value = text;
                    } catch (err) {
                        const msg = err instanceof Error ? err.message : String(err);
                        (globalThis as any).ui?.notifications?.error?.(
                            translate("Settings.HomebrewComplexActions.ErrorReadFile", { error: msg })
                        );
                    }
                });
            },
            buttons: [
                {
                    action: "save",
                    label: saveLabel,
                    icon: "fas fa-save",
                    default: true,
                    callback: (_event: Event, button: any) => {
                        const form = button.form as HTMLFormElement | undefined;
                        const textarea = form?.querySelector('textarea[name="homebrewJson"]') as HTMLTextAreaElement | null;
                        const raw = textarea?.value?.trim() || "[]";

                        let parsed: unknown;
                        try {
                            parsed = JSON.parse(raw);
                        } catch (err) {
                            const msg = err instanceof Error ? err.message : String(err);
                            (globalThis as any).ui?.notifications?.error?.(
                                translate("Settings.HomebrewComplexActions.ErrorInvalidJson", { error: msg })
                            );
                            return false;
                        }

                        if (!Array.isArray(parsed)) {
                            (globalThis as any).ui?.notifications?.error?.(
                                translate("Settings.HomebrewComplexActions.ErrorMustBeArray")
                            );
                            return false;
                        }

                        return JSON.stringify(parsed, null, 2);
                    }
                },
                {
                    action: "clear",
                    label: clearLabel,
                    icon: "fas fa-trash",
                    callback: () => "[]"
                }
            ],
            modal: false
        }).catch(() => null);

        if (typeof result === "string") {
            const settings = (globalThis as any).game?.settings;
            const prev = settings?.get?.(SCOPE, "homebrewComplexActions");
            await settings?.set?.(SCOPE, "homebrewComplexActions", result);
            if (prev === result) {
                ComplexActionRegistry.reloadFromSettings(result);
            }
        }
    }
}
