import assert from "node:assert/strict";

// Mock Foundry globals before importing module files
const SCOPE = "pf2e-auto-action-tracker";

const mockSettingsStore = new Map([
    [`${SCOPE}.enableEidolonTracking`, true],
    [`${SCOPE}.enableAnimalCompanionsTracking`, true],
    [`${SCOPE}.enableSummonsTracking`, false],
    [`${SCOPE}.debugMode`, false]
]);

let mockCompanionCompendiaActive = true;

globalThis.CONST = {
    DOCUMENT_OWNERSHIP_LEVELS: { INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
    USER_ROLES: { NONE: 0, PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 }
};

globalThis.game = {
    user: { id: "gm-1", isGM: true, role: 4 },
    users: [
        { id: "gm-1", name: "GM", isGM: true, role: 4 },
        { id: "player-1", name: "Alice", isGM: false, role: 1 }
    ],
    modules: {
        get: (id) => {
            if (id === "pf2e-animal-companions") return { active: mockCompanionCompendiaActive };
            return { active: false };
        }
    },
    settings: {
        settings: {
            has: (k) => mockSettingsStore.has(k)
        },
        get: (scope, key) => mockSettingsStore.get(`${scope}.${key}`)
    },
    combat: null,
    scenes: { active: null },
    messages: new Map()
};

globalThis.ui = {
    combat: { render: () => {} },
    notifications: { warn: () => {}, info: () => {} }
};

const { SummonManager, EidolonHandler, VirtualMinionCombatant } = await import("../src/summons/index.ts");
const { ActionManager } = await import("../src/ActionManager.ts");
const { ActorManager } = await import("../src/ActorManager.ts");
const { ComplexActionEngine } = await import("../src/complexActions/ComplexActionEngine.ts");
const { ComplexActionFormatter } = await import("../src/complexActions/ComplexActionFormatter.ts");

ComplexActionEngine.registerFormatter((s) => ComplexActionFormatter.toString(s));

function makeCombatant({ id, name, actorId, classSlug, traits = [], ownership = {}, isDefeated = false }) {
    const flags = { [SCOPE]: {} };
    const actor = {
        id: actorId,
        uuid: `Actor.${actorId}`,
        name,
        class: classSlug ? { slug: classSlug } : undefined,
        system: {
            traits: { value: traits },
            attributes: { hp: { value: isDefeated ? 0 : 20, max: 20 } },
            resources: { reactions: { max: 1 } }
        },
        ownership,
        items: [],
        itemTypes: { condition: [] },
        hasCondition: () => false,
        isOfType: () => true
    };
    const combatant = {
        id,
        name,
        actorId,
        actor,
        tokenId: `tok-${id}`,
        token: { id: `tok-${id}`, actor, actorId },
        isDefeated,
        flags,
        getFlag: (scope, key) => flags[scope]?.[key],
        setFlag: async (scope, key, val) => {
            if (!flags[scope]) flags[scope] = {};
            if (val === null) delete flags[scope][key];
            else flags[scope][key] = val;
        },
        update: async (data) => {
            for (const [k, v] of Object.entries(data)) {
                if (k.startsWith(`flags.${SCOPE}.`)) {
                    const key = k.slice(`flags.${SCOPE}.`.length);
                    if (v === null) delete flags[SCOPE][key];
                    else flags[SCOPE][key] = v;
                }
            }
        }
    };
    return combatant;
}

function makeEidolonToken({ id, name, actorId, traits = ["eidolon"], classSlug = "eidolon", ownership = {}, flags = {} }) {
    const actor = {
        id: actorId,
        uuid: `Actor.${actorId}`,
        name,
        class: classSlug ? { slug: classSlug } : undefined,
        system: {
            traits: { value: traits },
            attributes: { hp: { value: 20, max: 20 } }
        },
        ownership,
        flags,
        items: [],
        hasCondition: () => false,
        getFlag: (scope, key) => flags[scope]?.[key]
    };
    return {
        id,
        name,
        actorId,
        actor,
        flags: {},
        getFlag: () => undefined
    };
}

// --- 1. Settings & Handler Detection ---
assert.equal(SummonManager.isEidolonEnabled(), true);
mockCompanionCompendiaActive = false;
assert.equal(SummonManager.isEidolonEnabled(), false);
mockCompanionCompendiaActive = true;

const summoner = makeCombatant({
    id: "c-summoner",
    name: "Kael",
    actorId: "a-summoner",
    classSlug: "summoner",
    ownership: { default: 0, "player-1": 3 }
});
const otherPC = makeCombatant({
    id: "c-fighter",
    name: "Valeros",
    actorId: "a-fighter",
    classSlug: "fighter",
    ownership: { default: 0, "player-1": 3 }
});
const eidolonToken = makeEidolonToken({
    id: "tok-eidolon",
    name: "Astral Guardian",
    actorId: "a-eidolon",
    ownership: { default: 0, "player-1": 3 }
});

const combat = {
    id: "combat-1",
    active: true,
    combatant: summoner,
    combatants: [summoner, otherPC],
    scene: { tokens: [summoner.token, otherPC.token, eidolonToken] }
};
globalThis.game.combat = combat;

// Prefer Summoner when player owns multiple combatants
const handler = new EidolonHandler();
assert.equal(handler.matchesActor(eidolonToken.actor, eidolonToken), true);
assert.equal(handler.findController(eidolonToken.actor, combat, eidolonToken)?.id, summoner.id);

// Summoner with an "eidolon" class feature must NOT be misclassified as an Eidolon
const summonerWithFeature = {
    ...summoner.actor,
    items: [{ type: "feat", slug: "eidolon", name: "Eidolon" }]
};
assert.equal(handler.matchesActor(summonerWithFeature), false);

// Eidolon built with an "eidolon" class feature (without trait/class) SHOULD match
const featureOnlyEidolon = makeEidolonToken({
    id: "tok-feat-eidolon",
    name: "Feature Eidolon",
    actorId: "a-feat-eidolon",
    traits: [],
    classSlug: undefined,
    ownership: { default: 0, "player-1": 3 }
});
featureOnlyEidolon.actor.items = [{ type: "feat", slug: "eidolon", name: "Eidolon" }];
assert.equal(handler.matchesActor(featureOnlyEidolon.actor, featureOnlyEidolon), true);

// Toolbelt Shared Data resolution
const toolbeltEidolon = makeEidolonToken({
    id: "tok-tb-eidolon",
    name: "Toolbelt Eidolon",
    actorId: "a-tb-eidolon",
    flags: { "pf2e-toolbelt": { sharedData: { master: "Actor.a-summoner" } } }
});
assert.equal(handler.findController(toolbeltEidolon.actor, combat, toolbeltEidolon)?.id, summoner.id);

// --- 2. Shared Pool Routing, "Eidolon: " Prefix, Shared MAP & Shared Reactions ---
const virtualEidolon = SummonManager.getOrCreateVirtualCombatant(eidolonToken, summoner);
assert.equal(virtualEidolon instanceof VirtualMinionCombatant, true);
assert.equal(virtualEidolon.isEidolon, true);
assert.equal(SummonManager.sharesControllerPool(virtualEidolon), true);

// Start of turn should NOT populate separate minion logs on the Eidolon
await ActionManager.handleStartOfTurn(summoner);
assert.equal(summoner.flags[SCOPE].minions, undefined);

// Eidolon Strike routes into Summoner's log with "Eidolon: " prefix and increments Summoner MAP
await ActionManager.addAction(virtualEidolon, {
    msgId: "msg-eid-strike-1",
    label: "Strike (Claw)",
    cost: 1,
    type: "action",
    category: "attack",
    slug: "strike",
    isQuickenedEligible: true,
    isMapRelevant: true,
    mapProfile: "agile",
    linkedMessages: []
});

const summonerLogAfterStrike = ActionManager.getActions(summoner);
assert.equal(summonerLogAfterStrike.length, 1);
assert.equal(summonerLogAfterStrike[0].label, "Eidolon: Strike (Claw)");
assert.equal(summonerLogAfterStrike[0].isEidolon, true);
assert.equal(ActionManager.getCurrentMAP(summoner).attackCount, 1);
assert.equal(ActionManager.getCurrentMAP(summoner).penalty, 4);

// Eidolon Reaction consumes Summoner's shared reaction slot
await ActionManager.addAction(virtualEidolon, {
    msgId: "msg-eid-react-1",
    label: "Eidolon's Opportunity",
    cost: 0,
    type: "reaction",
    category: "reaction",
    slug: "eidolons-opportunity",
    isQuickenedEligible: false,
    linkedMessages: []
});
const reactionAlloc = ActorManager.allocateSlots(summoner, ActionManager.getActions(summoner), "reaction");
assert.equal(reactionAlloc.slots.length, 1);
assert.ok(reactionAlloc.slots[0].spentBy);
assert.equal(reactionAlloc.slots[0].spentBy.label, "Eidolon: Eidolon's Opportunity");

// --- 3. Act Together Complex Action ---
// 3a. Summoner (2-action) + Eidolon (1-action) => cost 2
await summoner.setFlag(SCOPE, "log", []);
await ActionManager.addAction(summoner, {
    msgId: "msg-act-1",
    label: "Act Together",
    cost: 1,
    type: "action",
    category: "action",
    slug: "act-together",
    isQuickenedEligible: false,
    linkedMessages: []
});
const actTogetherStartLabel = ActionManager.getActions(summoner)[0].label;
assert.equal(actTogetherStartLabel.includes("Any: Kael"), true, `Expected 'Any: Kael' in: ${actTogetherStartLabel}`);
assert.equal(actTogetherStartLabel.includes("Any: Astral Guardian"), true, `Expected 'Any: Astral Guardian' in: ${actTogetherStartLabel}`);
await ActionManager.addAction(summoner, {
    msgId: "msg-sum-spell",
    label: "Electric Arc",
    cost: 2,
    type: "action",
    category: "spell",
    slug: "electric-arc",
    isQuickenedEligible: false,
    linkedMessages: []
});
await ActionManager.addAction(virtualEidolon, {
    msgId: "msg-eid-strike-2",
    label: "Strike (Jaw)",
    cost: 1,
    type: "action",
    category: "attack",
    slug: "strike",
    isQuickenedEligible: true,
    linkedMessages: []
});

let log = ActionManager.getActions(summoner);
assert.equal(log.length, 1);
assert.equal(log[0].cost, 2);
assert.ok(log[0].ComplexActionState?.completedBy);

// 3b. Eidolon acts first (3-action) + Summoner (1-action) => cost 3
await summoner.setFlag(SCOPE, "log", []);
await ActionManager.addAction(summoner, {
    msgId: "msg-act-2",
    label: "Act Together",
    cost: 1,
    type: "action",
    category: "action",
    slug: "act-together",
    isQuickenedEligible: false,
    linkedMessages: []
});
await ActionManager.addAction(virtualEidolon, {
    msgId: "msg-eid-3act",
    label: "Breath Weapon",
    cost: 3,
    type: "action",
    category: "action",
    slug: "breath-weapon",
    isQuickenedEligible: false,
    linkedMessages: []
});
await ActionManager.addAction(summoner, {
    msgId: "msg-sum-stride",
    label: "Stride 25ft",
    cost: 1,
    type: "action",
    category: "move",
    slug: "stride",
    isQuickenedEligible: true,
    linkedMessages: []
});

log = ActionManager.getActions(summoner);
assert.equal(log.length, 1);
assert.equal(log[0].cost, 3);
assert.ok(log[0].ComplexActionState?.completedBy);

// 3c. Reject 2-action + 2-action in Act Together
await summoner.setFlag(SCOPE, "log", []);
await ActionManager.addAction(summoner, {
    msgId: "msg-act-3",
    label: "Act Together",
    cost: 1,
    type: "action",
    category: "action",
    slug: "act-together",
    isQuickenedEligible: false,
    linkedMessages: []
});
await ActionManager.addAction(summoner, {
    msgId: "msg-sum-2act",
    label: "2-Action Spell",
    cost: 2,
    type: "action",
    category: "spell",
    slug: "heal",
    isQuickenedEligible: false,
    linkedMessages: []
});
await ActionManager.addAction(virtualEidolon, {
    msgId: "msg-eid-2act",
    label: "2-Action Activity",
    cost: 2,
    type: "action",
    category: "action",
    slug: "frenzy",
    isQuickenedEligible: false,
    linkedMessages: []
});

log = ActionManager.getActions(summoner);
assert.equal(log.length, 2, "2-action Eidolon activity should be rejected by Act Together when Summoner already took 2 actions");

// --- 4. Shared Defeated State ---
summoner.isDefeated = true;
assert.equal(virtualEidolon.isDefeated, true);

// --- 5. Movement Undo Isolation (Summoner move undo doesn't undo Eidolon strike & vice versa) ---
const { MovementManager } = await import("../src/MovementManager.ts");
summoner.isDefeated = false;
await summoner.setFlag(SCOPE, "log", []);

// 5a. Summoner moves, then Eidolon strikes; undoing Summoner move must preserve Eidolon strike
await ActionManager.addAction(summoner, {
    msgId: `move-${summoner.token.id}-1`,
    label: "Stride 25ft",
    cost: 1,
    type: "action",
    category: "move",
    slug: "stride",
    distance: 25,
    isQuickenedEligible: true,
    linkedMessages: []
});
await ActionManager.addAction(virtualEidolon, {
    msgId: "msg-eid-strike-keep",
    label: "Strike (Claw)",
    cost: 1,
    type: "action",
    category: "attack",
    slug: "strike",
    isQuickenedEligible: true,
    linkedMessages: []
});
await MovementManager._performUndo(summoner, summoner.actor, summoner.token);
log = ActionManager.getActions(summoner);
assert.equal(log.length, 1);
assert.equal(log[0].msgId, "msg-eid-strike-keep");

// 5b. Eidolon moves, then Summoner strikes; undoing Eidolon move must preserve Summoner strike
await summoner.setFlag(SCOPE, "log", []);
await ActionManager.addAction(virtualEidolon, {
    msgId: `move-${eidolonToken.id}-1`,
    label: "Stride 25ft",
    cost: 1,
    type: "action",
    category: "move",
    slug: "stride",
    distance: 25,
    isQuickenedEligible: true,
    linkedMessages: []
});
await ActionManager.addAction(summoner, {
    msgId: "msg-sum-strike-keep",
    label: "Strike (Dagger)",
    cost: 1,
    type: "action",
    category: "attack",
    slug: "strike",
    isQuickenedEligible: true,
    linkedMessages: []
});
await MovementManager._performUndo(virtualEidolon, virtualEidolon.actor, eidolonToken);
log = ActionManager.getActions(summoner);
assert.equal(log.length, 1);
assert.equal(log[0].msgId, "msg-sum-strike-keep");

// Real Eidolon combatant added to combat.turns is detected as hidden subordinate and filtered out
const realEidolonCombatant = {
    id: "c-eidolon-real",
    actor: eidolonToken.actor,
    token: eidolonToken
};
assert.equal(SummonManager.isHiddenSubordinateCombatant(realEidolonCombatant, globalThis.game.combat), true);
assert.equal(SummonManager.isHiddenSubordinateCombatant(summoner, globalThis.game.combat), false);
const filteredTurns = SummonManager.filterHiddenTurns([summoner, realEidolonCombatant], globalThis.game.combat);
assert.deepEqual(filteredTurns.map(t => t.id), [summoner.id]);

console.log("All Eidolon tests passed!");
