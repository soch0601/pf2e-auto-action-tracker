import type { IActionDetector } from './IActionDetector.ts';
import { getIsReaction, stripHtml } from './detectorUtilities.ts';
import { getActionMapMetadata } from './actionMapMetadata.ts';
import { translate } from '../i18n.ts';
import { getSystemFlags } from '../systemCompat.ts';

export class SkillDetector {
    static readonly id = "SkillDetector";
    static readonly type = "skill"; // Ensure this matches your library.ts!

    static shouldBreak() { return false; }

    static isType(message: any): boolean {
        const type = getSystemFlags(message)?.context?.type;
        return type === "skill-check" || type === "perception-check";
    }

    static getDetails(message: any) {
        const sysFlags = getSystemFlags(message);
        const context = sysFlags?.context;
        const options = context?.options || [];

        // 1. Extract the specific Skill (e.g., "athletics")
        const skillOption = options.find((o: string) => o.startsWith("check:statistic:"));
        const skillSlug = skillOption ? skillOption.replace("check:statistic:", "") : "";

        // 3. Determine the Slug
        // We prioritize the action (hide, shove) but fallback to the skill (stealth, athletics)
        const slug = (context?.action || skillSlug || context?.type || "skill-check").toLowerCase();

        // 4. Clean the Label
        let label = context?.title || translate("Detector.SkillCheck");
        if (label.includes("<")) {
            label = stripHtml(label).replace(/\s+/g, " ").trim();
            // Optional: If the label is "Shove 1 (Athletics Check)", 
            // you could regex just the part inside <strong> if you want it even cleaner.
        }

        const isRecognizeSpell = slug === "recognize-spell";
        const cost = isRecognizeSpell ? 0 : 1;
        const htmlPool = `${message.flavor || ""} ${message.content || ""}`.trim();
        const isReaction = isRecognizeSpell || getIsReaction(message.item, sysFlags, htmlPool);
        const mapMetadata = getActionMapMetadata(message);

        return {
            cost,
            slug,
            label,
            isReaction,
            ...(isRecognizeSpell && skillSlug ? { skillSlug } : {}),
            ...mapMetadata
        };
    }
}

SkillDetector satisfies IActionDetector;
