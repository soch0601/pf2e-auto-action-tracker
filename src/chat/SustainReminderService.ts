import type { CombatantPF2e } from "module-helpers";
import { SCOPE } from "../globals.ts";
import { SettingsManager } from "../SettingsManager.ts";
import { DBManager } from "../DBManager.ts";
import { renderHandlebarsTemplate } from "../foundryCompat.ts";
import { SummonManager } from "../summons/index.ts";

export class SustainReminderService {
    /**
     * Checks if any sustained items exist on this combatant and renders reminder cards in chat.
     * When Summons Tracking is enabled, if one or more summoned minions on the scene were summoned by
     * a sustained spell (even if the same spell was cast twice, e.g. two Summon Undead castings),
     * generates an individual Sustain Reminder card per minion token
     */
    static async checkSustainReminder(combatant: CombatantPF2e): Promise<void> {
        if (!SettingsManager.get("whisperSustain")) return;

        const c = combatant as any;
        const actor = c.actor;
        if (!actor?.name) return;

        const sustainData = DBManager.getSustainData(combatant);
        const sustainEntries = Object.entries(sustainData);
        if (sustainEntries.length === 0) return;

        const minions = SummonManager.isEnabled()
            ? SummonManager.getSummonedMinionsForCombatant(combatant)
            : [];
        const whisperUserIds = this.getWhisperUserIds(actor);
        if (whisperUserIds.length === 0) return;
        const emittedMinionTokenIds = new Set<string>();

        for (const [itemId, itemName] of sustainEntries) {
            await this.processSustainEntry({
                combatant,
                combatantId: c.id,
                actor,
                itemId,
                itemName,
                sustainCount: sustainEntries.length,
                minions,
                whisperUserIds,
                emittedMinionTokenIds
            });
        }
    }

    private static getWhisperUserIds(actor: any): string[] {
        const gmUserIds = game.users.filter((u: any) => u.isGM).map((u: any) => u.id);
        const ownerUserIds = Object.entries(actor.ownership || {})
            .filter(([id, level]) => level === 3 && id !== "default")
            .map(([id]) => id);
        return SettingsManager.filterEligibleWhisperUserIds(
            Array.from(new Set([...gmUserIds, ...ownerUserIds]))
        );
    }

    private static isExplicitSpellMatch(minion: any, itemId: string, lowerItemName: string): boolean {
        const mItemId = minion.getFlag(SCOPE, "summonedByItemId");
        if (mItemId) return mItemId === itemId;

        const mItemName = ((minion.getFlag(SCOPE, "summonedByItemName") as string) || "").toLowerCase();
        if (!mItemName || !lowerItemName) return false;

        return mItemName === lowerItemName || lowerItemName.includes(mItemName) || mItemName.includes(lowerItemName);
    }

    private static stripTrailingParenthetical(name: string): string {
        const trimmed = name.trim();
        const openParen = trimmed.endsWith(")") ? trimmed.lastIndexOf("(") : -1;
        return openParen >= 0 ? trimmed.slice(0, openParen).trimEnd() : trimmed;
    }

    private static async processSustainEntry(params: {
        combatant: CombatantPF2e;
        combatantId: string;
        actor: any;
        itemId: string;
        itemName: string;
        sustainCount: number;
        minions: any[];
        whisperUserIds: string[];
        emittedMinionTokenIds: Set<string>;
    }): Promise<void> {
        const { combatant, combatantId, actor, itemId, itemName, sustainCount, minions, whisperUserIds, emittedMinionTokenIds } = params;
        const lowerItemName = (itemName || "").toLowerCase();

        // If every minion summoned by this spell is defeated (0 HP) or its token is gone, the summon has been
        // banished and there is nothing left to sustain: drop the spell from the sustain list and don't prompt
        // a user to sustain (because there is no point, but not strictly RAW)
        const linkedTokenIds = SummonManager.isEnabled()
            ? SummonManager.getLinkedMinionTokenIdsForSpell(combatant, itemId, itemName)
            : new Set<string>();
        const isLinked = (m: any) => this.isExplicitSpellMatch(m, itemId, lowerItemName) || linkedTokenIds.has(m.tokenId);
        const explicitMatches = minions.filter(isLinked);

        if ((linkedTokenIds.size > 0 || explicitMatches.length > 0) && explicitMatches.every(m => m.isDefeated)) {
            await DBManager.updateLogs(combatant, DBManager.getLog(combatant), true, itemId);
            return;
        }

        let matchingMinions = minions.filter(m =>
            !emittedMinionTokenIds.has(m.tokenId) && !m.isDefeated && isLinked(m)
        );

        // Fallback: if there is only 1 sustained spell entry in sustainData and we have summoned minions
        // whose summonedByItemId/Name was not captured (e.g. summoned before reload), associate them with this sustained spell!
        if (matchingMinions.length === 0 && sustainCount === 1 && minions.length > 0) {
            matchingMinions = minions.filter(m => !emittedMinionTokenIds.has(m.tokenId) && !m.isDefeated);
        }

        if (matchingMinions.length === 0) {
            await this.emitReminderCard({ combatantId, actor, itemId, itemName, whisperUserIds });
            return;
        }

        const baseSpellName = this.stripTrailingParenthetical(itemName);
        for (const minion of matchingMinions) {
            emittedMinionTokenIds.add(minion.tokenId);
            await this.emitReminderCard({
                combatantId,
                actor,
                itemId,
                itemName: `${baseSpellName} (${minion.name})`,
                minionTokenId: minion.tokenId,
                whisperUserIds
            });
        }
    }

    private static async emitReminderCard(params: {
        combatantId: string;
        actor: any;
        itemId: string;
        itemName: string;
        minionTokenId?: string;
        whisperUserIds: string[];
    }): Promise<void> {
        const templateData: Record<string, any> = {
            combatantId: params.combatantId,
            actorId: params.actor.id,
            itemId: params.itemId,
            itemName: params.itemName
        };
        if (params.minionTokenId) {
            templateData.minionTokenId = params.minionTokenId;
        }

        const content = await renderHandlebarsTemplate(`modules/${SCOPE}/templates/sustain-reminder.hbs`, templateData);
        await ChatMessage.create({
            content,
            whisper: params.whisperUserIds,
            speaker: ChatMessage.getSpeaker({ actor: params.actor })
        });
    }
}
