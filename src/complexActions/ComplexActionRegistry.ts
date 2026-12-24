import { SCOPE } from "../globals.ts";
import { logInfo } from "../logger.ts";
import { SPECIAL_ACTIVITIES } from "./library.ts";
import { SF2E_SPECIAL_ACTIVITIES } from "./sf2e_library.ts";
import { validateSpecialActivity } from "./ComplexActionValidator.ts";
import type { SpecialActivity } from "./types.d.ts";

export type ActivityRegistrationSource = "api" | "hook" | "setting";

export interface RegisterActivitiesResult {
    registered: string[];
    rejected: Array<{
        slug?: string;
        index: number;
        errors: string[];
    }>;
}

function warnInvalidEntry(identifier: string, errors: string[]): void {
    const message = `Action Tracker | Invalid homebrew SpecialActivity (${identifier}): ${errors.join(" ")}`;
    console.warn(message);
    (globalThis as any).ui?.notifications?.warn?.(message);
}

export class ComplexActionRegistry {
    private static readonly builtinMap = new Map<string, SpecialActivity>(
        [...SPECIAL_ACTIVITIES, ...SF2E_SPECIAL_ACTIVITIES].map(activity => [activity.slug, activity])
    );
    private static readonly externalMap = new Map<string, SpecialActivity>();
    private static readonly settingMap = new Map<string, SpecialActivity>();
    private static mergedMap = new Map<string, SpecialActivity>(ComplexActionRegistry.builtinMap);

    private static rebuildMerged(): void {
        const next = new Map<string, SpecialActivity>(this.builtinMap);
        for (const [slug, activity] of this.externalMap) {
            next.set(slug, activity);
        }
        for (const [slug, activity] of this.settingMap) {
            next.set(slug, activity);
        }
        this.mergedMap = next;
    }

    static get(slug: string): SpecialActivity | undefined {
        return this.mergedMap.get(slug);
    }

    static has(slug: string): boolean {
        return this.mergedMap.has(slug);
    }

    static getAll(): SpecialActivity[] {
        return Array.from(this.mergedMap.values());
    }

    /**
     * Registers one or more SpecialActivity definitions after strict AST validation.
     */
    static registerActivities(
        activities: SpecialActivity | SpecialActivity[],
        options: { source?: ActivityRegistrationSource } = {}
    ): RegisterActivitiesResult {
        const source = options.source ?? "api";
        const entries = Array.isArray(activities) ? activities : [activities];
        const targetMap = source === "setting" ? this.settingMap : this.externalMap;

        const result: RegisterActivitiesResult = {
            registered: [],
            rejected: []
        };

        entries.forEach((entry, index) => {
            const validation = validateSpecialActivity(entry);
            const rawSlug = (entry && typeof entry === "object" && typeof (entry as any).slug === "string")
                ? (entry as any).slug
                : undefined;

            if (!validation.valid) {
                const identifier = rawSlug ? `slug "${rawSlug}"` : `index ${index}`;
                warnInvalidEntry(identifier, validation.errors);
                result.rejected.push({
                    slug: rawSlug,
                    index,
                    errors: validation.errors
                });
                return;
            }

            if (this.mergedMap.has(entry.slug)) {
                logInfo(`ComplexActionRegistry | Overriding existing activity "${entry.slug}" (${entry.name}) from ${source}.`);
            }

            targetMap.set(entry.slug, entry);
            this.rebuildMerged();
            result.registered.push(entry.slug);
        });

        return result;
    }

    /**
     * Clears and re-populates the world-setting homebrew layer from JSON.
     */
    static reloadFromSettings(rawJson?: string): RegisterActivitiesResult {
        this.settingMap.clear();
        this.rebuildMerged();

        let jsonText = rawJson;
        if (jsonText === undefined) {
            const settings = (globalThis as any).game?.settings;
            const fullKey = `${SCOPE}.homebrewComplexActions`;
            if (!settings || !settings.settings?.has?.(fullKey)) {
                return { registered: [], rejected: [] };
            }
            jsonText = settings.get(SCOPE, "homebrewComplexActions");
        }

        if (typeof jsonText !== "string" || jsonText.trim().length === 0) {
            return { registered: [], rejected: [] };
        }

        let parsed: unknown;
        try {
            parsed = JSON.parse(jsonText);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            warnInvalidEntry("world setting JSON", [`Failed to parse JSON: ${msg}`]);
            return {
                registered: [],
                rejected: [{ index: -1, errors: [`Failed to parse JSON: ${msg}`] }]
            };
        }

        if (!Array.isArray(parsed)) {
            warnInvalidEntry("world setting JSON", ["Root value must be a JSON array of SpecialActivity objects."]);
            return {
                registered: [],
                rejected: [{ index: -1, errors: ["Root value must be a JSON array of SpecialActivity objects."] }]
            };
        }

        return this.registerActivities(parsed as SpecialActivity[], { source: "setting" });
    }

    /**
     * Resets external and setting-registered activities back to built-ins (primarily for testing).
     */
    static clearCustomActivities(): void {
        this.externalMap.clear();
        this.settingMap.clear();
        this.rebuildMerged();
    }
}
