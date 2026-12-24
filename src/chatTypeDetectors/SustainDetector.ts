import type { IActionDetector } from './IActionDetector.ts';
import { SCOPE } from '../globals.ts';
import { translate } from '../i18n.ts';
import { getSystemFlags } from '../systemCompat.ts';

export class SustainDetector {

    static readonly id = "SustainDetector";
    static readonly type = "sustain";

    static shouldBreak(message: any): boolean {
        return false;
    }

    static isType(message: any): boolean {
        if (message.flags?.[SCOPE]?.isSustainAutomation) return true;
        const originSlug = getSystemFlags(message)?.origin?.slug || message.flags?.origin?.slug || "";
        if (originSlug === "sustain" || originSlug === "sustain-a-spell" || originSlug === "sustain-an-effect") return true;
        return false;
    }

    static getDetails(message: any) {
        const cost = 1;
        const { itemName } = this.getSustainMetadata(message);
        const label = itemName;
        const slug = "sustain-a-spell";
        const isReaction = false;
        return { cost, slug, label, isReaction };
    }

    /**
      * Extracts info needed for Sustain tracking.
      */
    static getSustainMetadata(message: any) {
        const flags = getSystemFlags(message) || {};
        const customFlags = message.flags?.[SCOPE] || {};

        // ID Extraction
        let itemId = customFlags.sustainedItemId;

        // Fallback 1: Try our custom UUID or the Origin UUID (Standard PF2e way)
        const originUuid = customFlags.sustainedItemUuid || flags.origin?.uuid;
        if (!itemId && originUuid) {
            const originItem = fromUuidSync(originUuid) as any;
            itemId = originItem?.id;
        }

        // Fallback 2: Try the direct message item (Foundry core way)
        if (!itemId) {
            itemId = message.item?.id;
        }

        // Name Extraction
        const itemName = customFlags.sustainedItemName ||
            flags.casting?.embeddedSpell?.name ||
            message.item?.name ||
            (originUuid ? (fromUuidSync(originUuid) as any)?.name : null) ||
            translate("Detector.Action");

        const minionTokenId = customFlags.sustainedMinionTokenId;

        return { itemId, itemName, minionTokenId };
    }

    /**
     * Determines if this is a sustain message, either from our own personal messages or from PF2E/SF2E
     */
    static isSustainMessage(message: any): boolean {
        const item = message.item;
        const flags = getSystemFlags(message) || {};
        const customFlags = message.flags?.[SCOPE] || {};

        if (customFlags.isSustainAutomation) return true;
        if (item?.system?.duration?.sustained) return true;

        const embeddedSpell = flags.casting?.embeddedSpell;
        if (embeddedSpell?.system?.duration?.sustained) return true;

        const originSlug = flags.origin?.slug || "";
        if (originSlug === "sustain" || originSlug === "sustain-a-spell") return true;

        const description = item?.system?.description?.value?.toLowerCase() || "";
        return description.includes("sustain a spell") || description.includes("sustain the spell");
    }
}

SustainDetector satisfies IActionDetector;