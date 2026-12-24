import type { IActionDetector } from "./IActionDetector.ts";
import { logInfo } from "../logger.ts";
import { getSystemFlags } from "../systemCompat.ts";

export class HardIgnoreDetector {

    static readonly id = "HardIgnoreDetector";
    static readonly type = "HardIgnore";

    static shouldBreak(message: any): boolean {
        const sysFlags = getSystemFlags(message);
        const contextType = sysFlags?.context?.type;

        const ignoredContexts = [
            "saving-throw",
            "recovery-check",
            "flat-check",
            "damage-roll"
        ];

        if (contextType && ignoredContexts.includes(contextType)) {
            logInfo(`HardIgnoreDetector | Breaking on message ${message.id}: context.type="${contextType}" is in ignoredContexts`);
            return true;
        }

        const content = message.content || "";

        // 1. Identify "Item Cards" (Links) for both PF2e and SF2e
        const isItemCard = content.includes('class="pf2e chat-card item-card"') || content.includes('class="sf2e chat-card item-card"');

        // 2. Identify if it's a "Usage" message
        // Usage messages have 'context', Links have 'origin'
        const hasContext = !!sysFlags?.context;
        const hasOrigin = !!sysFlags?.origin;

        // If it's an item card and has no activation context, it's a candidate for ignoring.
        if (isItemCard && hasOrigin && !hasContext) {
            // Here is the kicker: Divine Wings (Link) and Bon Mot look the same here.
            // But we want to ignore Divine Wings (Link) because a 'Use' message is coming.
            // We can check if the item has an automation/effect that will trigger a 'Use' message.

            const item: any = fromUuidSync(sysFlags.origin.uuid);

            // If the item has a 'self-effect', it will produce a 'Use' message. 
            // We ignore the link and wait for the Use.
            if (item?.system?.selfEffect) {
                logInfo(`HardIgnoreDetector | Breaking on message ${message.id}: item card "${item?.name}" (${sysFlags.origin.uuid}) has selfEffect, waiting for actual Use message`);
                return true;
            }
        }

        return false;
    }

    static isType() { return false; }
    static getDetails() { return { cost: 0, slug: "", label: "", isReaction: false }; }
}

HardIgnoreDetector satisfies IActionDetector