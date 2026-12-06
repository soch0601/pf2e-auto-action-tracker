import assert from "node:assert/strict";
import { SCOPE } from "../src/globals.ts";
import {
    SummonManager,
    RIDEABLE_MODULE_ID,
    isRiderMounted,
    isTokenCurrentlyMount,
    findRiderCombatantForMount,
    hasRideableRidersUpdate,
    capturePrevRideableRiders,
    diffRideableRidersUpdate
} from "../src/summons/index.ts";
import { MovementManager } from "../src/MovementManager.ts";
import { MovementHistoryService } from "../src/MovementHistoryService.ts";
import { ActorManager } from "../src/ActorManager.ts";
import { ActionManager } from "../src/ActionManager.ts";
import { ComplexActionEngine } from "../src/complexActions/ComplexActionEngine.ts";

// --- Mock Foundry Environment ---
const mockSettings = new Map([
    [`${SCOPE}.enableMountsTracking`, true],
    [`${SCOPE}.enableAnimalCompanionsTracking`, true],
    [`${SCOPE}.debugMode`, false]
]);

const mockModules = new Map([
    ["pf2e-animal-companions", { active: true }],
    [RIDEABLE_MODULE_ID, { active: true }]
]);

class MockActor {
    constructor({ id, name, type = "npc", traits = [], ownership = {}, items = [], classSlug = undefined } = {}) {
        this.id = id;
        this.uuid = `Actor.${id}`;
        this.name = name;
        this.type = type;
        this.img = `tokens/${id}.webp`;
        this.ownership = ownership;
        this.class = classSlug ? { slug: classSlug } : undefined;
        this.items = items;
        this.itemTypes = { condition: [] };
        this.system = {
            traits: { value: traits },
            details: { level: { value: 1 } },
            attributes: { hp: { value: 20, max: 20 }, speed: { total: 30 } },
            resources: { reactions: { max: 1 } }
        };
        this.flags = {};
    }

    isOfType(t) {
        return t === "creature" || t === this.type;
    }

    getFlag(scope, key) {
        return this.flags?.[scope]?.[key];
    }

    hasCondition(_slug) {
        return false;
    }
}

class MockTokenDoc {
    constructor({ id, name, actor, x = 0, y = 0 } = {}) {
        this.id = id;
        this.uuid = `Scene.scene1.Token.${id}`;
        this.name = name || actor?.name;
        this.actorId = actor?.id;
        this.actor = actor;
        this.x = x;
        this.y = y;
        this.elevation = 0;
        this.movementAction = "walk";
        this._movementHistory = [];
        this.texture = { src: `tokens/${id}.webp` };
        this.flags = {};
    }

    getFlag(scope, key) {
        return this.flags?.[scope]?.[key];
    }

    async setFlag(scope, key, val) {
        if (!this.flags[scope]) this.flags[scope] = {};
        if (val === null) {
            delete this.flags[scope][key];
        } else {
            this.flags[scope][key] = val;
        }
        return this;
    }

    async unsetFlag(scope, key) {
        if (this.flags?.[scope]) delete this.flags[scope][key];
        return this;
    }
}

class MockCombatant {
    constructor({ id, actor, token } = {}) {
        this.id = id;
        this.actor = actor;
        this.actorId = actor?.id;
        this.token = token;
        this.tokenId = token?.id;
        this.name = actor?.name;
        this.flags = {};
        if (token) {
            token.combatant = this;
        }
    }

    getFlag(scope, key) {
        return this.flags?.[scope]?.[key];
    }

    async setFlag(scope, key, val) {
        if (!this.flags[scope]) this.flags[scope] = {};
        this.flags[scope][key] = val;
        return this;
    }

    async update(data) {
        for (const [k, v] of Object.entries(data)) {
            if (k.startsWith(`flags.${SCOPE}.`)) {
                const flagKey = k.slice(`flags.${SCOPE}.`.length);
                if (!this.flags[SCOPE]) this.flags[SCOPE] = {};
                this.flags[SCOPE][flagKey] = v;
            }
        }
        return this;
    }
}

const playerUser = { id: "user-p1", name: "Player 1", role: 1, isGM: false, active: true };
const gmUser = { id: "user-gm", name: "GM", role: 4, isGM: true, active: true };

const rangerActor = new MockActor({
    id: "actor-rng",
    name: "Ranger",
    type: "character",
    ownership: { default: 0, [playerUser.id]: 3 }
});
const rangerToken = new MockTokenDoc({ id: "tok-rng", actor: rangerActor });

// Regular NPC Warhorse (not an animal companion)
const warhorseActor = new MockActor({
    id: "actor-horse",
    name: "Warhorse",
    type: "npc",
    traits: ["animal"]
});
const warhorseToken = new MockTokenDoc({ id: "tok-horse", actor: warhorseActor });

// Mature Animal Companion Mount
const wolfMountActor = new MockActor({
    id: "actor-wolf",
    name: "Timber",
    type: "character",
    classSlug: "animal-companion",
    traits: ["minion", "mount"],
    ownership: { default: 0, [playerUser.id]: 3 },
    items: [{ type: "feat", name: "Mature Animal Companion", slug: "mature-animal-companion" }]
});
const wolfMountToken = new MockTokenDoc({ id: "tok-wolf", actor: wolfMountActor });

const rangerCombatant = new MockCombatant({ id: "comb-rng", actor: rangerActor, token: rangerToken });
const warhorseCombatant = new MockCombatant({ id: "comb-horse", actor: warhorseActor, token: warhorseToken });

const sceneTokens = [rangerToken, warhorseToken, wolfMountToken];
const mockCombat = {
    id: "combat-1",
    combatant: rangerCombatant,
    combatants: [rangerCombatant, warhorseCombatant],
    scene: { tokens: sceneTokens }
};

globalThis.CONST = {
    DOCUMENT_OWNERSHIP_LEVELS: { INHERIT: -1, NONE: 0, OBSERVER: 2, OWNER: 3 },
    USER_ROLES: { PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 }
};

globalThis.canvas = {
    scene: mockCombat.scene,
    grid: { measurePath: (path) => ({ distance: (path.length - 1) * 25 }) },
    regions: { placeables: [] }
};

globalThis.game = {
    user: gmUser,
    users: [gmUser, playerUser],
    combat: mockCombat,
    modules: { get: (id) => mockModules.get(id) },
    settings: {
        settings: { has: (k) => mockSettings.has(k) },
        get: (s, k) => mockSettings.get(`${s}.${k}`)
    },
    i18n: { localize: (k) => k, has: () => false }
};

// --- MountHandler & Rideable Tests ---
// Unmounted Warhorse is NOT a minion/mount
assert.equal(SummonManager.getHandlerForActor(warhorseActor, warhorseToken), undefined, "Unmounted NPC warhorse is not tracked as a minion");
assert.equal(isRiderMounted(rangerToken, mockCombat), false, "Ranger is not mounted initially");
assert.equal(isTokenCurrentlyMount(warhorseToken), false, "Warhorse is not a mount initially");

// Mount Ranger onto Warhorse via Rideable flag
await warhorseToken.setFlag(RIDEABLE_MODULE_ID, "RidersFlag", [rangerToken.id]);
assert.equal(isTokenCurrentlyMount(warhorseToken), true, "Warhorse is currently a mount");
assert.equal(isRiderMounted(rangerToken, mockCombat), true, "Ranger is currently mounted");
assert.equal(findRiderCombatantForMount(warhorseToken, mockCombat)?.id, rangerCombatant.id, "Ranger is the rider combatant");
assert.equal(SummonManager.getHandlerForActor(warhorseActor, warhorseToken)?.id, "mount", "Mounted warhorse matches MountHandler");
assert.equal(SummonManager.isMinion(warhorseCombatant), true, "Mounted warhorse combatant is treated as minion");

const warhorseVirtual = SummonManager.resolveMinionCombatant(mockCombat, warhorseToken.id, warhorseActor.id);
assert.ok(warhorseVirtual, "Mounted warhorse resolves to VirtualMinionCombatant");
assert.equal(SummonManager.getDefaultActions(warhorseVirtual), 0, "Regular NPC mount gets 0 default actions");

// Command an Animal on Ranger grants 2 actions to Warhorse
await SummonManager.handleControllerActionAdded(rangerCombatant, {
    msgId: "cmd-1",
    slug: "command-an-animal",
    label: "Command an Animal"
}, mockCombat);
assert.equal(SummonManager.getGrantedActions(warhorseVirtual), 2, "Command an Animal grants 2 actions to mounted warhorse");

// Reset warhorse grant and test Cavalier's Charge
await SummonManager.grantActionsToMinion(warhorseVirtual, 0, null);
assert.equal(SummonManager.getGrantedActions(warhorseVirtual), 0);
await SummonManager.handleControllerActionAdded(rangerCombatant, {
    msgId: "cav-charge-1",
    slug: "cavalier's-charge",
    label: "Cavalier's Charge"
}, mockCombat);
assert.equal(SummonManager.getGrantedActions(warhorseVirtual), 2, "Cavalier's Charge grants 2 actions to mounted warhorse");
assert.equal(SummonManager.getGrantedRestriction(warhorseVirtual), "stride", "Cavalier's Charge restricts granted actions to Stride");
const cavSlots = ActorManager.getSlots(warhorseVirtual, "action");
assert.equal(cavSlots.length, 2);
assert.equal(cavSlots[0].restrictionLabel, "Stride");
assert.equal(cavSlots[1].restrictionLabel, "Stride");
assert.equal(ActorManager.allocateSlots(warhorseVirtual, [{ msgId: "s1", slug: "stride", label: "Stride", type: "action", cost: 1 }], "action").overspent.length, 0, "Stride is allowed");
assert.equal(ActorManager.allocateSlots(warhorseVirtual, [{ msgId: "a1", slug: "strike", label: "Strike", type: "action", cost: 1 }], "action").overspent.length, 1, "Strike overspends on Cavalier's Charge Stride-only pips");

// If mount spent 1 Stride and rider moves on to another action, unspent 2nd Stride pip expires
await warhorseVirtual.setFlag(SCOPE, "log", [{ msgId: "s1", slug: "stride", label: "Stride", type: "action", cost: 1 }]);
await SummonManager.expireUnspentStrideGrants(rangerCombatant, "strike-2", mockCombat);
assert.equal(SummonManager.getGrantedActions(warhorseVirtual), 1, "Unspent 2nd Stride pip expires when rider takes another action");
assert.equal(SummonManager.isMinionCommanded(warhorseVirtual), true, "Mount remains marked as commanded so Command an Animal cannot be used again");
await warhorseVirtual.setFlag(SCOPE, "log", []);

// Shared MAP between Rider and Mount while mounted
await rangerCombatant.setFlag(SCOPE, "log", [{ msgId: "r-atk-1", slug: "strike", label: "Strike", type: "action", cost: 1, isMapRelevant: true }]);
assert.equal(ActionManager.getCurrentMAP(rangerCombatant).attackCount, 1);
assert.equal(ActionManager.getCurrentMAP(warhorseVirtual).attackCount, 1, "Mount shares Rider's MAP (1 attack)");
assert.equal(ActionManager.getCurrentMAP(warhorseVirtual).penalty, 5, "Mount sees Rider's -5 MAP");

await warhorseVirtual.setFlag(SCOPE, "log", [{ msgId: "m-atk-1", slug: "strike", label: "Strike", type: "action", cost: 1, isMapRelevant: true }]);
assert.equal(ActionManager.getCurrentMAP(rangerCombatant).attackCount, 2, "Rider shares Mount's MAP (2 attacks)");
assert.equal(ActionManager.getCurrentMAP(rangerCombatant).penalty, 10, "Rider sees combined -10 MAP");

await rangerCombatant.setFlag(SCOPE, "log", []);
await warhorseVirtual.setFlag(SCOPE, "log", []);

// Regression: Command an Animal (0-1 nature checks) followed by Rider Strike should not crash on empty childActions
const cmdState = ComplexActionEngine.maybeStart("command-an-animal", "cmd-msg-1", rangerToken);
await ActionManager.addAction(rangerCombatant, {
    msgId: "cmd-msg-1",
    slug: "command-an-animal",
    label: "Command an Animal",
    type: "action",
    cost: 1,
    category: "action",
    isQuickenedEligible: false,
    linkedMessages: [],
    ComplexActionState: cmdState
});
await ActionManager.addAction(rangerCombatant, {
    msgId: "rider-strike-after-cmd",
    slug: "strike",
    label: "Strike",
    type: "action",
    cost: 1,
    category: "attack",
    isQuickenedEligible: true,
    isMapRelevant: true,
    linkedMessages: []
});
const logAfterCmdStrike = rangerCombatant.getFlag(SCOPE, "log") || [];
assert.equal(logAfterCmdStrike.length, 2, "Both Command an Animal and subsequent Strike should be logged");
assert.equal(logAfterCmdStrike[1].slug, "strike", "Subsequent Strike should be logged after Command an Animal");
await rangerCombatant.setFlag(SCOPE, "log", []);
await warhorseVirtual.setFlag(SCOPE, "log", []);

// Mature Animal Companion mount still gets 1 default action
await wolfMountToken.setFlag(RIDEABLE_MODULE_ID, "RidersFlag", [rangerToken.uuid]);
assert.equal(SummonManager.getHandlerForActor(wolfMountActor, wolfMountToken)?.id, "mount", "Mounted Animal Companion matches MountHandler");
const wolfVirtual = SummonManager.resolveMinionCombatant(mockCombat, wolfMountToken.id, wolfMountActor.id);
assert.equal(SummonManager.getDefaultActions(wolfVirtual), 1, "Mature Animal Companion mount still gets 1 default action");

// MovementManager suppresses mounted rider movement (no double charging!)
await wolfMountToken.unsetFlag(RIDEABLE_MODULE_ID, "RidersFlag");
rangerToken._movementHistory = [{ x: 0, y: 0 }, { x: 200, y: 0 }];
MovementHistoryService.clearAll?.();
await MovementManager.handleTokenUpdate(rangerToken, { x: 200, y: 0 });
assert.equal((rangerCombatant.getFlag(SCOPE, "log") || []).length, 0, "Mounted rider should NOT be charged movement actions");

// Dismounting restores rider movement tracking
assert.equal(hasRideableRidersUpdate({ flags: { [RIDEABLE_MODULE_ID]: { "-=RidersFlag": null } } }), true);
assert.equal(hasRideableRidersUpdate({ flags: { [RIDEABLE_MODULE_ID]: { RidersFlag: [] } } }), true);
assert.equal(hasRideableRidersUpdate({ x: 100 }), false);

capturePrevRideableRiders(warhorseToken);
await warhorseToken.unsetFlag(RIDEABLE_MODULE_ID, "RidersFlag");
const dismountDiff = diffRideableRidersUpdate(warhorseToken, mockCombat);
assert.equal(dismountDiff.addedCombatants.length, 0);
assert.equal(dismountDiff.removedCombatants.length, 1);
assert.equal(dismountDiff.removedCombatants[0].id, rangerCombatant.id, "Dismount diff identifies Ranger");

capturePrevRideableRiders(warhorseToken);
await warhorseToken.setFlag(RIDEABLE_MODULE_ID, "RidersFlag", [rangerToken.id]);
const mountDiff = diffRideableRidersUpdate(warhorseToken, mockCombat);
assert.equal(mountDiff.addedCombatants.length, 1);
assert.equal(mountDiff.addedCombatants[0].id, rangerCombatant.id, "Mount diff identifies Ranger");
assert.equal(mountDiff.removedCombatants.length, 0);

await warhorseToken.unsetFlag(RIDEABLE_MODULE_ID, "RidersFlag");
assert.equal(isRiderMounted(rangerToken, mockCombat), false, "Ranger is no longer mounted after dismount");
assert.equal(SummonManager.getHandlerForActor(warhorseActor, warhorseToken), undefined, "Dismounted NPC warhorse is no longer a mount");

// Dismounted rider moves 25ft when native _movementHistory still contains 15ft of mounted travel (40ft total)
globalThis.canvas.grid.measurePath = (path) => {
    if (path.length <= 1) return { distance: 0 };
    const last = path[path.length - 1];
    return { distance: Math.round(last.x / 10) };
};
MovementHistoryService.resetTurnCoords(rangerToken.id);
MovementHistoryService.resetCapturedHistory(rangerToken.id);
MovementHistoryService.setIgnoredDistance(rangerToken.id, 15);
rangerToken._movementHistory = [{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 400, y: 0 }];
await MovementManager.handleTokenUpdate(rangerToken, { x: 400, y: 0 });
const rangerLogAfterDismount = rangerCombatant.getFlag(SCOPE, "log") || [];
assert.equal(rangerLogAfterDismount.length, 1, "Dismounted rider should be charged 1 move action");
assert.equal(rangerLogAfterDismount[0].cost, 1, "Dismounted 25ft move should cost 1 action, not 2");
assert.equal(rangerLogAfterDismount[0].distance, 25, "Dismounted move distance should be 25ft (40ft - 15ft mounted)");

// Requires Rideable module to be active
mockModules.set(RIDEABLE_MODULE_ID, { active: false });
await warhorseToken.setFlag(RIDEABLE_MODULE_ID, "RidersFlag", [rangerToken.id]);
assert.equal(SummonManager.isMountsEnabled(), false, "Mounts tracking disabled when Rideable is inactive");
assert.equal(SummonManager.getHandlerForActor(warhorseActor, warhorseToken), undefined, "MountHandler inactive when Rideable is inactive");

console.log("All mount tests passed!");
