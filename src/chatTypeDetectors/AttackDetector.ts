import { getCostFromMsgFlavor, getIsReaction, getLabelFromMsgFlavor, getSlugFromMsgFlavor } from "./detectorUtilities.ts";
import type { IActionDetector, IActionDetails } from "./IActionDetector.ts";
import { logInfo } from "../logger.ts";
import { translate } from "../i18n.ts";
import { getSystemFlags } from "../systemCompat.ts";

export class AttackDetector {

    static readonly id = "AttackDetector";
    static readonly type = "attack"

    static shouldBreak(message: any) {
        // Break if it's just a damage roll for a strike (noise)
        const sysFlags = getSystemFlags(message);
        const isDamageRoll = !!sysFlags?.context?.type?.includes('damage-roll');
        if (isDamageRoll) {
            logInfo(`AttackDetector | Breaking on message ${message.id}: context.type="${sysFlags?.context?.type}" includes "damage-roll"`);
        }
        return isDamageRoll;
    }

    static isType(message: any) {
        const context = getSystemFlags(message)?.context;
        // Catch Strikes, NPC Special Attacks, and Abilities
        return context?.type === 'attack-roll' || !!context?.action;
    }

    static getDetails(message: any): IActionDetails {
        const flags = getSystemFlags(message) || {};
        const htmlPool = `${message.flavor || ""} ${message.content || ""}`.trim();
        const isReaction = getIsReaction(message.item, flags, htmlPool);
        const cost = getCostFromMsgFlavor(message.flavor);
        const mapProfile: IActionDetails["mapProfile"] = message.item?.traits?.has?.("agile") ? "agile" : "standard";

        const slug = (flags.context?.action || getSlugFromMsgFlavor(htmlPool) || "attack").toLowerCase();
        const isStrike = slug.toLowerCase() === "strike";

        let finalCost = isReaction ? 0 : (cost !== undefined ? cost : 1);
        if (message.item?.type === "spell" || slug.toLowerCase().includes("spell")) {
            finalCost = 0;
        }

        return {
            cost: finalCost,
            slug,
            label: flags.context?.title || message.item?.name || getLabelFromMsgFlavor(htmlPool) || translate("Detector.Attack"),
            isReaction,
            isMapRelevant: true,
            isQuickenedEligible: isStrike,
            mapProfile
        };
    }
}

AttackDetector satisfies IActionDetector;
