import { ActionManager } from "./ActionManager";
import { SettingsManager } from "./SettingsManager";
import { ActionHistoryApp, CombatUIManager, TokenHudManager } from "./ui";
import { ItemManager } from "./items/ItemManager";
import { ChatManager } from "./chat/ChatManager";
import { ActorManager } from "./ActorManager";
import { ChatCardRenderer } from "./chat/ChatCardRenderer";
import { MovementManager } from "./MovementManager";
import { MovementHistoryService } from "./MovementHistoryService";
import { WrapperManager } from "./WrapperManager";
import { SocketsManager } from "./sockets";
import { ChatMessagePF2e, CombatantPF2e, EncounterPF2e } from "module-helpers"
import { logInfo } from "./logger";
import { SCOPE, recentIntent } from "./globals";
import { runAllConflictChecks } from "./otherModConflicts";
import { findPf2eHudTracker } from "./trackerAdapters";
import { findCombatantByMessage, findCombatantByTokenOrActor, findCombatantById, getCombatants, isCurrentUserActiveGM } from "./foundryCompat";
import { enqueueAction } from "./actionQueue";
import {
    SummonManager,
    clearOwnerWarningCache,
    hasRideableRidersUpdate,
    capturePrevRideableRiders,
    diffRideableRidersUpdate
} from "./summons";

let pf2eHudObserver: MutationObserver | undefined;
let pf2eHudObservedCombatId: string | undefined;
let isReady = false;

function syncPf2eHudTracker(combat: any): boolean {
    if (!SettingsManager.get("showPf2eHudTracker")) return true;

    const hudTracker = findPf2eHudTracker(document);
    if (!hudTracker) return false;

    getCombatants(combat).forEach((c: any) => {
        CombatUIManager.injectIcons(hudTracker, c);
    });
    CombatUIManager.activateListeners(hudTracker);
    return true;
}

function observePf2eHudTracker(combat: any): boolean {
    const hudTracker = findPf2eHudTracker(document);
    if (!hudTracker) return false;

    if (pf2eHudObserver) pf2eHudObserver.disconnect();
    pf2eHudObserver = new MutationObserver(() => {
        if (game.combat === combat || game.combat?.id === combat.id) {
            syncPf2eHudTracker(combat);
        }
    });
    pf2eHudObserver.observe(hudTracker, { childList: true, subtree: true });
    pf2eHudObservedCombatId = combat.id;
    return true;
}

// ============================================================================
// Lifecycle Hooks (Hooks.once)
// ============================================================================

Hooks.once("init", () => {
    SettingsManager.registerSettings();
    ChatCardRenderer.registerOverrideListeners();
});

Hooks.once("socketlib.ready", () => {
    SocketsManager.initSockets();
});

Hooks.once("ready", () => {
    isReady = true;
    SettingsManager.migrateSettings();
    runAllConflictChecks();
    WrapperManager.wrapFunctions();
});

// ============================================================================
// Runtime Hooks (Hooks.on — alphabetical)
// ============================================================================

Hooks.on("closeDamageModifierDialog", async (app: any) => {
    if (!isReady) return;
    // 1. Cleanup the actor-level temporary ID regardless of how it closed
    if (app.actor) {
        delete (app.actor as any)._lastDamageOriginId;
    }

    // 2. Find the combatant
    const tokenId = app.token?.id;
    const actorId = app.actor?.id;
    const combatant = findCombatantByTokenOrActor(game.combat, tokenId, actorId);
    const c = combatant as any;
    if (!c?.id || !combatant) return;

    // 3. Safety cleanup is a write operation, enqueue it
    enqueueAction(c.id, async () => await ChatManager.handleDamageModifierDialogRender(combatant, app));
});

// Detect animal companion owners up front and log any ownership warnings
Hooks.on("combatStart", (combat: EncounterPF2e) => {
    if (!isReady) return;
    clearOwnerWarningCache(combat?.id);
    SummonManager.runCombatStartCompanionDetection(combat);
});

Hooks.on("createChatMessage", async (message: ChatMessagePF2e) => {
    if (!isReady) return;
    if (!isCurrentUserActiveGM()) return;

    const pf2eContext = (message.flags?.pf2e as any)?.context;
    if (pf2eContext?.type === "damage-taken") {
        const foundC = findCombatantByMessage(game.combat, message);
        const directOrigin = (message.flags as any)?.[SCOPE]?.damageOrigin;
        const flagOrigin = (message as any).getFlag(SCOPE, "damageOrigin");
    }

    let cId = findCombatantByMessage(game.combat, message)?.id;

    if (!cId) {
        // Fallback for out-of-combat targets: check if there's an active damage origin combatant
        const origin = ((message as any).getFlag(SCOPE, "damageOrigin") || (message.flags as any)?.[SCOPE]?.damageOrigin) as { originMsgId: string, combatantId: string } | undefined;
        if (origin?.combatantId) {
            cId = origin.combatantId;
        }
    }

    if (!cId) {
        logInfo(`main | createChatMessage: No active combatant matched for message ${message.id} (speaker: ${JSON.stringify(message.speaker)}), skipping.`);
        return;
    }

    // Enqueue the chat payload
    enqueueAction(cId, async () => await ChatManager.handleChatPayload(message));
});

Hooks.on("createItem", (item: any) => ItemManager.handleCreateItem(item));

// Re-render combat tracker when a summoned minion token is created on the scene
Hooks.on("createToken", (tokenDoc: any) => {
    if (!isReady) return;
    if (SummonManager.isEnabled() && SummonManager.isEligibleSummonedMinionActor(tokenDoc?.actor, tokenDoc)) {
        (ui as any).combat?.render?.();
    }
});

Hooks.on("deleteChatMessage", async (message: ChatMessagePF2e) => {
    if (!isReady) return;
    if (!(game as any).combat?.active || !message.id) return;

    const speaker = message.speaker;
    const combatant = findCombatantByMessage((game as any).combat, message);
    const c = combatant as any as Combatant

    if (!combatant || !c.id) return;

    const context = message.flags?.pf2e;
    if (context && "isReroll" in context && context.isReroll) return;

    if (!isCurrentUserActiveGM()) return;

    // Enqueue deleting the action
    enqueueAction(c.id, async () => await ChatManager.handleDeletedMessage(combatant, message.id!));
});

Hooks.on("deleteCombat", async (combat: EncounterPF2e) => {
    const g = game as unknown as Game;

    // Per-client cleanup runs on every client (not just the GM): the MutationObserver holds a
    // closure reference to the ended combat and would otherwise keep observing the HUD tracker
    // DOM until the next renderCombatTracker fires. Match the observed combat id so we don't
    // tear down a newer observer that has already moved on.
    if (pf2eHudObserver && pf2eHudObservedCombatId === combat.id) {
        pf2eHudObserver.disconnect();
        pf2eHudObserver = undefined;
        pf2eHudObservedCombatId = undefined;
    }

    void ActionHistoryApp.closeAll();

    if (!isCurrentUserActiveGM()) return;

    for (const combatant of getCombatants(combat)) {
        const actor = combatant.actor;
        if (actor) {
            await ActorManager.cleanup(actor);
        }
    }

    ChatManager.clearRerollQueue();
    recentIntent.clear();
    clearOwnerWarningCache(combat.id);

    logInfo("Action Tracker: Cleanup complete for all actors in ended combat.");
});

Hooks.on("deleteItem", (item: any) => ItemManager.handleDeleteItem(item));

// Drop captured movement state for tokens that leave the scene to prevent memory leaks
Hooks.on("deleteToken", (tokenDoc: any) => {
    if (tokenDoc?.id) MovementHistoryService.resetCapturedHistory(tokenDoc.id);
    if (isReady && SummonManager.isEnabled() && (game as any).combat?.active) {
        (ui as any).combat?.render?.();
    }
});

// Fired by PF2e Summons Assistant right after a summon token is placed.
Hooks.on("postPf2eSummon", async (tokenDoc: any, summonerItem: any, summonerActor: any) => {
    if (!isReady) return;
    if (!SummonManager.isEnabled()) return;
    await SummonManager.handlePostSummon(tokenDoc, summonerItem, summonerActor);
});

// Pre-Create Chat Hook (Runs on the client that originated the message)
Hooks.on("preCreateChatMessage", (message: ChatMessagePF2e) => {
    if (!isReady) return;
    ChatManager.handlePreCreateChatMessage(message);
});

Hooks.on("preUpdateToken", (tokenDoc: any, update: any, options: any, userId: string) => {
    logInfo('Options: ', options);
    if (!isReady) return;
    if (SummonManager.isMountsEnabled() && hasRideableRidersUpdate(update)) {
        capturePrevRideableRiders(tokenDoc);
    }
    if (game.user?.id !== userId) return;
    MovementManager.handlePreUpdateToken(tokenDoc, update, options);
});

// Rendering the chat message — v13+ uses renderChatMessageHTML (HTMLElement); legacy renderChatMessage hook
// is deprecated since v13 and removed in v15.
Hooks.on("renderChatMessageHTML", (message: ChatMessagePF2e, html: HTMLElement) => {
    // Does not need enqueuing - This only create messages and click handlers -> which creates more messages.  So no
    // modifications of actions here
    ChatCardRenderer.onRenderChatMessage(message, html);
});

Hooks.on("renderCombatTracker", (app: any, html: any, data: any) => {
    if (!isReady) return;
    const htmlElement = html instanceof HTMLElement ? html : html[0] || (html.element instanceof HTMLElement ? html.element : null);
    if (!htmlElement || !data.combat) return;

    if (SettingsManager.get("showCoreTracker")) {
        getCombatants(data.combat).forEach((c: any) => {
            CombatUIManager.injectIcons(htmlElement, c);
        });
        CombatUIManager.activateListeners(htmlElement);
    }

    if (!syncPf2eHudTracker(data.combat)) {
        window.setTimeout(() => {
            if (syncPf2eHudTracker(data.combat)) observePf2eHudTracker(data.combat);
        }, 0);
    } else {
        observePf2eHudTracker(data.combat);
    }
});

Hooks.on("renderDamageModifierDialog", async (app: any, html: JQuery) => {
    if (!isReady) return;
    // 1. Find the combatant associated with this dialog
    const tokenId = app.token?.id;
    const actorId = app.actor?.id;

    const combatant = findCombatantByTokenOrActor(game.combat, tokenId, actorId);

    if (!combatant) return;
    const c = combatant as unknown as Combatant
    if (!c?.id || !combatant) return;

    enqueueAction(c.id, async () => await ChatManager.handleDamageModifierDialogRender(combatant, app));
});

// Style the settings menu
Hooks.on("renderSettingsConfig", (app: any, html: any) => {
    SettingsManager.onRenderSettingsConfig(app, html);
});

// Add Exclude from / Include in Action Tracker button on Token HUD
Hooks.on("renderTokenHUD", (hud: any, html: any) => {
    if (!isReady) return;
    TokenHudManager.handleRenderTokenHUD(hud, html);
});

// PF2e Summons Assistant sets its summoner flag and embedded items after postPf2eSummon/createToken,
// so we re-check initialization and initial action grants here when those updates arrive.
Hooks.on("updateActor", async (actor: any, updateData: any) => {
    if (!isReady) return;
    if (!SummonManager.isEnabled() || !(game as any).combat?.active) return;

    const hasSummonerFlagUpdate = Boolean(updateData?.flags?.["pf2e-summons-assistant"]?.summoner);
    const hasHpUpdate = updateData?.system?.attributes?.hp !== undefined;

    if (hasSummonerFlagUpdate) {
        const tokenDoc = actor?.token ?? SummonManager.getSceneTokenDocs((game as any).combat).find((t: any) => t.actor?.id === actor?.id);
        const summonerId = updateData.flags["pf2e-summons-assistant"].summoner?.id;
        const summonerActor = summonerId ? (game as any).actors?.get?.(summonerId) : undefined;
        const controller = getCombatants((game as any).combat).find(
            (c: any) => c.actorId === summonerId || c.actor?.id === summonerId
        );
        const virtual = (tokenDoc && controller) ? SummonManager.getOrCreateVirtualCombatant(tokenDoc, controller) : undefined;
        if (tokenDoc && virtual) {
            if (virtual.getFlag(SCOPE, "grantedActions") === undefined) {
                await SummonManager.handlePostSummon(tokenDoc, null, summonerActor || { id: summonerId });
                return;
            } else if (virtual.getFlag(SCOPE, "grantedByMsgId") === "summon-initial" && isCurrentUserActiveGM()) {
                // Embedded items (e.g. Zombie Shambler's Slowed 1) are added after postPf2eSummon,
                // so re-run the initial grant once the summoner flag lands.
                const isQuickened = Boolean(virtual.actor?.hasCondition?.("quickened"));
                await virtual.setFlag(SCOPE, "isQuickenedSnapshot", isQuickened);
                await SummonManager.grantActionsToMinion(virtual, SummonManager.getGrantedActions(virtual), "summon-initial");
            }
        }
    }

    // Apply the dead overlay when a summoned minion hits 0 HP.
    const newHp = updateData?.system?.attributes?.hp?.value;
    if (hasHpUpdate && typeof newHp === "number" && newHp <= 0 && isCurrentUserActiveGM()
        && SummonManager.isEligibleSummonedMinionActor(actor) && !actor?.hasCondition?.("dead")) {
        try {
            await actor.toggleStatusEffect?.("dead", { active: true, overlay: true });
        } catch (e) {
            console.warn("Action Tracker | Failed to apply Dead status to minion", e);
        }
    }

    if (hasSummonerFlagUpdate || (hasHpUpdate && SummonManager.isEligibleSummonedMinionActor(actor))) {
        (ui as any).combat?.render?.();
    }
});

// Chat card changed (like Heal selecting a cost or visibility)
Hooks.on("updateChatMessage", (message: ChatMessagePF2e, updateData: any) => {
    if (!isReady) return;
    const combat = game.combat;
    if (!combat?.active) return;

    let cId = findCombatantByMessage(combat, message)?.id;

    if (!cId) {
        const origin = (message as any).getFlag(SCOPE, "damageOrigin") as { originMsgId: string, combatantId: string } | undefined;
        if (origin?.combatantId) {
            cId = origin.combatantId;
        }
    }

    if (!cId) return;

    if (updateData.flags?.pf2e || updateData.whisper) {
        if (isCurrentUserActiveGM()) {
            enqueueAction(cId, async () => await ChatManager.handleChatPayload(message));
        }
    }

    // Check for any visibility-related changes
    const visibilityChanged =
        updateData.whisper !== undefined ||
        updateData.blind !== undefined ||
        "flags" in updateData; // Catching system-specific visibility flags if any

    if (visibilityChanged) {
        if (combat) {
            // Trigger a re-render. 
            // renderPip will now see the new message.visible status 
            // and swap between the real label and "Secret Action".
            (ui as any).combat.render();
        }
    }
});

Hooks.on("updateCombat", async (combat: EncounterPF2e, updateData: any, options: any, userId: string) => {
    if (!isReady) return;
    const g = game as unknown as Game;

    const isTurnChange = "turn" in updateData || "round" in updateData;
    if (isTurnChange && combat.started) {
        ActionHistoryApp.refreshAll();
    }

    if (!isCurrentUserActiveGM()) return;

    if (!isTurnChange || !combat.started) return;

    const prev = combat.previous;
    const curr = { round: combat.round, turn: combat.turn ?? 0 };
    const isForward = !prev || !prev.round || (curr.round > prev.round) || (curr.round === prev.round && curr.turn > (prev.turn ?? -1));

    if (isForward) {
        if (prev?.combatantId) {
            const previousCombatant = findCombatantById(combat, prev.combatantId);
            if (previousCombatant) await ActionManager.handleEndOfTurn(previousCombatant);
        }

        const currentCombatant = combat.combatant as unknown as CombatantPF2e;
        if (currentCombatant) await ActionManager.handleStartOfTurn(currentCombatant);
    }
});

Hooks.on("updateCombatant", (combatant: any, updateData: any) => {
    if (!isReady) return;
    if (updateData?.flags?.[SCOPE] || updateData?.name || updateData?.img) {
        ActionHistoryApp.refreshForCombatant(combatant?.id);
        // Also refresh any open Eidolon/minion history if needed, or all if flags changed
        if (SummonManager.isEnabled() && updateData?.flags?.[SCOPE]) {
            ActionHistoryApp.refreshAll();
        }
    }
});

Hooks.on("updateItem", (item: any, update: any) => ItemManager.handleUpdateItem(item, update));

function handleRideableTokenUpdate(tokenDoc: any, update: any): void {
    if (!SummonManager.isMountsEnabled() || !hasRideableRidersUpdate(update)) return;
    if (!(game as any).combat?.active) return;

    (ui as any).combat?.render?.();
    if (!isCurrentUserActiveGM()) return;

    const { addedCombatants, removedCombatants } = diffRideableRidersUpdate(tokenDoc, game.combat);
    const handleMountChange = (riderCombatant: any, isMount: boolean) => {
        const riderTokenId = riderCombatant.tokenId ?? riderCombatant.token?.id;
        const riderTokenDoc = riderCombatant.token ?? riderCombatant.tokenDoc;
        if (riderTokenId) {
            if (!isMount && riderTokenDoc) {
                const history = riderTokenDoc._movementHistory || [];
                const rawHistoryDist = history.length > 1
                    ? ((canvas as any)?.grid?.measurePath?.(history.map((p: any) => ({ x: p.x, y: p.y })))?.distance ?? 0)
                    : 0;
                const tokenMovePrefix = `move-${riderTokenId}-`;
                const recordedDist = ActionManager.getFlattenedActions(riderCombatant)
                    .filter((a: any) => MovementManager.isMoveAction(a.msgId) && a.msgId.startsWith(tokenMovePrefix))
                    .reduce((acc: number, a: any) => acc + (a.distance ?? 0), 0);
                MovementHistoryService.setIgnoredDistance(riderTokenId, Math.max(0, rawHistoryDist - recordedDist));
            }
            MovementHistoryService.broadcastReset(riderTokenId);
            MovementHistoryService.resetCapturedHistory(riderTokenId);
        }
        if (!SummonManager.isActiveTurnForCombatant(game.combat, riderCombatant)) return;
        const kind = isMount ? "mount" : "dismount";
        void enqueueAction(riderCombatant.id, async () => {
            await ActionManager.addAction(riderCombatant, {
                msgId: `${kind}-${tokenDoc.id}-${Date.now()}`,
                label: isMount ? "Mount" : "Dismount",
                slug: kind,
                category: "move",
                cost: 1,
                type: "action",
                isQuickenedEligible: false,
                linkedMessages: []
            });
        });
    };
    for (const riderCombatant of addedCombatants) handleMountChange(riderCombatant, true);
    for (const riderCombatant of removedCombatants) handleMountChange(riderCombatant, false);
}

Hooks.on("updateToken", (tokenDoc: any, update: any, options: any, userId: string) => {
    if (!isReady) return;

    handleRideableTokenUpdate(tokenDoc, update);

    // If a tracked summon's flags or name/texture updated, re-render the combat tracker so its pips update
    if (SummonManager.isEnabled() && (update.flags?.[SCOPE] || update.name || update.hidden !== undefined)) {
        if ((game as any).combat?.active) {
            (ui as any).combat?.render?.();
        }
        ActionHistoryApp.refreshAll();
    }

    if (game.user?.id !== userId) return;
    if (!("x" in update || "y" in update || update.movementAction)) return;

    let combatant: any = tokenDoc.combatant;
    if (SummonManager.isEnabled()) {
        const minionCombatant = SummonManager.resolveMinionCombatant(game.combat, tokenDoc.id, tokenDoc.actor?.id);
        if (minionCombatant) {
            combatant = minionCombatant;
        }
    }
    if (!combatant?.id) return;

    enqueueAction(combatant.id, async () => await MovementManager.handleTokenUpdate(tokenDoc, update, options));
});


