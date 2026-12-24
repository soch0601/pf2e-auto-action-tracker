import type { IActionDetector } from "./IActionDetector.ts";
import { getCostFromMsgFlavor, getIsReaction, getLabelFromMsgFlavor, getSlugFromMessage } from "./detectorUtilities.ts";
import { SCOPE } from "../globals.ts";
import { logInfo } from "../logger.ts";
import { translate } from "../i18n.ts";
import { getSystemFlags } from "../systemCompat.ts";

export class GenericActionDetector {

    static readonly id = "GenericActionDetector";
    static readonly type = "action"

    static shouldBreak() { return false; }

    static isType(message: any) {
        // 1. Identify if this is a known "Use" intent
        const isExplicitUse = !!message.flags?.[SCOPE]?.isExplicitUse;

        // 2. If it's an item card, we ONLY count it if it's an explicit Use.
        // This prevents "Link to Chat" from counting as an action just because the description has a glyph.
        const sysFlags = getSystemFlags(message);
        const origin = sysFlags?.origin;
        const isItemCard = !!(origin || message.item || sysFlags?.item || origin?.type || origin?.uuid);
        if (isItemCard && !isExplicitUse) {
            logInfo(`GenericActionDetector | Skipping item card "${message.item?.name || origin?.uuid || message.id}" because isExplicitUse=false (likely link-to-chat or missing use intent)`);
            return false;
        }

        // 3. Otherwise, fall back to glyph detection
        if ((message.flavor || "").includes('class="action-glyph"')) return true;
        if ((message.content || "").includes('class="action-glyph"')) return true;
        
        return false;
    }

    static getDetails(message: any) {
        const htmlPool = `${message.flavor || ""} ${message.content || ""}`.trim();
        const isReaction = getIsReaction(message.item, getSystemFlags(message), htmlPool) || false;
        const cost = getCostFromMsgFlavor(htmlPool) ?? 1;
        const slug = getSlugFromMessage(message, htmlPool) || "unknown-action";
        const label = getLabelFromMsgFlavor(htmlPool) || translate("Detector.UnknownAction");

        return { cost, slug, label, isReaction };
    }
}

GenericActionDetector satisfies IActionDetector