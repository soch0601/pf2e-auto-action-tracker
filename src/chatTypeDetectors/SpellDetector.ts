import type { IActionDetector } from './IActionDetector.ts';
import { SCOPE } from '../globals.ts';
import { getCostFromMsgFlavor, getIsReaction, getLabelFromMsgFlavor, getSlugFromMessage } from './detectorUtilities.ts';
import { getActionMapMetadata } from './actionMapMetadata.ts';
import { logInfo } from '../logger.ts';
import { translate } from '../i18n.ts';
import { getSystemFlags } from '../systemCompat.ts';

export class SpellDetector {

    static readonly id = "SpellDetector";
    static readonly type = "spell";

    /**
     * We break if this message is a secondary effect of a spell.
     * We don't want attack rolls or damage rolls to be processed by other detectors
     * because the 'Spell Cast' message already accounted for the action cost.
     */
    static shouldBreak(message: any): boolean {
        const sysFlags = getSystemFlags(message);
        const pf2eContext = sysFlags?.context;
        const contextType = pf2eContext?.type;
        const isExplicitUse = !!message.flags?.[SCOPE]?.isExplicitUse;

        const spellNoise = [
            "cast-a-spell",       // This is a spell attack roll, ignore it
            "spell-attack-roll",  // Another flavor of spell attack roll
            "spell-damage-roll"   // Ignore spell damage rolls
        ];

        if (contextType && spellNoise.includes(contextType)) {
            logInfo(`SpellDetector | Breaking on message ${message.id}: context.type="${contextType}" is secondary spell noise`);
            return true;
        }

        // Ignore messages that are explicitly marked as damage rolls
        if (sysFlags?.damageRoll) {
            logInfo(`SpellDetector | Breaking on message ${message.id}: message has system damageRoll flag`);
            return true;
        }

        if (message.item?.type === 'spell' && !isExplicitUse) {
            logInfo(`SpellDetector | Breaking on message ${message.id}: spell "${message.item?.name}" was posted to chat without isExplicitUse=true (treated as link-to-chat, not cast)`);
            return true;
        }

        return false;
    }

    /**
     * Matches if the message represents the actual casting of a spell.
     */
    static isType(message: any): boolean {
        const isExplicitUse = !!message.flags?.[SCOPE]?.isExplicitUse;
        const isSpell = message.item?.type === 'spell' || getSystemFlags(message)?.context?.type === 'spell-cast';

        return isSpell && isExplicitUse;
    }

    static getDetails(message: any) {
        const item = message.item;
        const flags = getSystemFlags(message) || {};
        const htmlPool = `${message.flavor || ""} ${message.content || ""}`.trim();
        const isReaction = getIsReaction(message.item, flags, htmlPool);

        const label = item?.name || getLabelFromMsgFlavor(htmlPool) || translate("Detector.SpellCast");
        const slug = (item?.slug || getSlugFromMessage(message, htmlPool, { useContextAction: false }) || "spell-cast").toLowerCase();

        // PF2e system stores spell rank in various places depending on the message type
        const rank = flags.origin?.castRank
            || flags.casting?.level
            || flags.context?.level
            || item?.level
            || item?.system?.level?.value
            || 1;

        const mapMetadataRaw = getActionMapMetadata(message);
        const mapMetadata = mapMetadataRaw.isMapRelevant ? {
            isMapRelevant: true,
            mapProfile: mapMetadataRaw.mapProfile
        } : {};

        if (slug === 'force-barrage') {
            return {
                cost: (entry: any) => 0, // Placeholder, will be re-hydrated later as storing in DB dehydrates
                slug,
                label,
                isReaction,
                rank,
                ...mapMetadata
            };
        }

        // 2. Cost Calculation - Priority 1: Variable Action Flags
        const variableActionFlag = (flags.context?.options || []).find((opt: string) =>
            opt.startsWith("num-actions:") || opt.startsWith("item:cast:actions:")
        );

        if (variableActionFlag) {
            const parsed = parseInt(variableActionFlag.split(":").pop() || "0");
            return { cost: Number.isNaN(parsed) ? 0 : parsed, slug, label, isReaction, rank, ...mapMetadata };
        }

        // 3. Cost Calculation - Priority 2: DOM/Flavor Sniffing
        const tempCost = getCostFromMsgFlavor(htmlPool);
        if (tempCost) return { cost: tempCost, slug, label, isReaction, rank, ...mapMetadata };

        // 4. Cost Calculation - Final Fallback: Item System Data
        let cost = 2;
        const rawValue = item?.system?.time?.value;
        if (isReaction || rawValue === "free") {
            cost = 0;
        } else if (typeof rawValue === "string") {
            const parsed = parseInt(rawValue);
            cost = Number.isNaN(parsed) ? 2 : parsed;
        }

        return { cost, slug, label, isReaction, rank, ...mapMetadata };
    }
}

SpellDetector satisfies IActionDetector;