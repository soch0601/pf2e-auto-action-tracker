import assert from "node:assert/strict";

const SCOPE = "pf2e-auto-action-tracker";

const mockSettingsStore = new Map([
    [`${SCOPE}.whisperOverspend`, false],
    [`${SCOPE}.whisperReactionOverspend`, false],
    [`${SCOPE}.enhancedUndo`, false],
    [`${SCOPE}.whisperUndoCleanup`, false],
    [`${SCOPE}.enableEidolonTracking`, false],
    [`${SCOPE}.enableAnimalCompanionsTracking`, false],
    [`${SCOPE}.enableSummonsTracking`, false],
    [`${SCOPE}.enableFamiliarsTracking`, false],
    [`${SCOPE}.enableMountsTracking`, false],
    [`${SCOPE}.debugMode`, false]
]);

globalThis.CONST = globalThis.CONST ?? {
    DOCUMENT_OWNERSHIP_LEVELS: { INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
    USER_ROLES: { NONE: 0, PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 }
};

globalThis.ChatMessage = globalThis.ChatMessage ?? {
    create: async (data) => data
};

globalThis.game = {
    user: { id: "gm-1", isGM: true, role: 4 },
    users: [{ id: "gm-1", name: "GM", isGM: true, role: 4, active: true }],
    modules: { get: () => ({ active: false }) },
    settings: {
        settings: { has: (k) => mockSettingsStore.has(k) },
        get: (scope, key) => mockSettingsStore.get(`${scope}.${key}`)
    },
    combat: {
        round: 1,
        combatant: null,
        combatants: []
    },
    scenes: { active: null },
    messages: new Map()
};

globalThis.ui = {
    combat: { render: () => {} },
    notifications: { warn: () => {}, info: () => {} }
};

const { ActionManager } = await import("../src/ActionManager.ts");
const { ActorManager } = await import("../src/ActorManager.ts");
const { DBManager } = await import("../src/DBManager.ts");
const { ItemManager } = await import("../src/items/ItemManager.ts");
const { SummonManager } = await import("../src/summons/SummonManager.ts");

function makeCombatant({ id, name, actorId }) {
    const flags = { [SCOPE]: {} };
    const conditions = [];
    const actor = {
        id: actorId,
        uuid: `Actor.${actorId}`,
        name,
        isOwner: true,
        hasCondition: (slug) => conditions.some(c => c.slug === slug),
        itemTypes: {
            condition: conditions,
            feat: [],
            effect: []
        },
        items: { filter: () => [], some: () => false },
        system: {
            attributes: { hp: { value: 30, max: 30 } },
            resources: { reactions: { max: 1 } }
        }
    };
    return {
        id,
        name,
        actorId,
        actor,
        tokenId: `tok-${id}`,
        token: { id: `tok-${id}`, name },
        flags,
        getFlag(scope, key) {
            return this.flags[scope]?.[key];
        },
        async setFlag(scope, key, val) {
            this.flags[scope] ??= {};
            this.flags[scope][key] = val;
        },
        async update(data) {
            for (const [path, val] of Object.entries(data)) {
                if (path.startsWith(`flags.${SCOPE}.`)) {
                    const key = path.slice(`flags.${SCOPE}.`.length);
                    this.flags[SCOPE] ??= {};
                    this.flags[SCOPE][key] = val;
                }
            }
        },
        addCondition(slug) {
            if (!conditions.some(c => c.slug === slug)) {
                conditions.push({ slug, name: slug, system: { rules: [] } });
            }
        },
        removeCondition(slug) {
            const idx = conditions.findIndex(c => c.slug === slug);
            if (idx !== -1) conditions.splice(idx, 1);
        }
    };
}

function getRemainingCounts(combatant) {
    const log = DBManager.getLog(combatant);
    const actionAlloc = ActorManager.allocateSlots(combatant, log, "action");
    const reactionAlloc = ActorManager.allocateSlots(combatant, log, "reaction");
    return {
        actions: actionAlloc.slots.filter(s => !s.spentBy).length,
        overspentActions: actionAlloc.overspent.length,
        reactions: reactionAlloc.slots.filter(s => !s.spentBy).length,
        overspentReactions: reactionAlloc.overspent.length,
        log
    };
}

// 1. Start of turn while Unconscious -> drains all actions and reaction; removing restores both immediately
const hero1 = makeCombatant({ id: "c-1", name: "Hero1", actorId: "a-1" });
globalThis.game.combat.combatants = [hero1];
hero1.addCondition("unconscious");

await ActionManager.handleStartOfTurn(hero1);
let state = getRemainingCounts(hero1);
assert.equal(state.actions, 0, "Unconscious at start of turn drains all 3 actions");
assert.equal(state.reactions, 0, "Unconscious at start of turn drains reaction");
assert.equal(state.overspentActions, 0);
assert.ok(state.log.some(e => e.label === "Unconscious" && e.cost === 3));
assert.ok(state.log.some(e => e.label === "Unconscious: Reaction Lost" && e.cost === 1));

hero1.removeCondition("unconscious");
await ActionManager.handleConditionChange(hero1);
state = getRemainingCounts(hero1);
assert.equal(state.actions, 3, "Removing unconscious restores all 3 actions immediately");
assert.equal(state.reactions, 1, "Removing unconscious restores reaction immediately");
assert.equal(state.log.length, 0);

// 2. Start of turn while Petrified -> drains all actions and reaction; removing restores both immediately
const hero2 = makeCombatant({ id: "c-2", name: "Hero2", actorId: "a-2" });
globalThis.game.combat.combatants = [hero2];
hero2.addCondition("petrified");

await ActionManager.handleStartOfTurn(hero2);
state = getRemainingCounts(hero2);
assert.equal(state.actions, 0, "Petrified at start of turn drains all 3 actions");
assert.equal(state.reactions, 0, "Petrified at start of turn drains reaction");
assert.ok(state.log.some(e => e.label === "Petrified" && e.cost === 3));
assert.ok(state.log.some(e => e.label === "Petrified: Reaction Lost" && e.cost === 1));

hero2.removeCondition("petrified");
await ActionManager.handleConditionChange(hero2);
state = getRemainingCounts(hero2);
assert.equal(state.actions, 3, "Removing petrified restores all 3 actions immediately");
assert.equal(state.reactions, 1, "Removing petrified restores reaction immediately");

// 3. Mid-turn incapacitation after spending 1 action -> drains remaining 2 actions (no overspend) and reaction, then restores
const hero3 = makeCombatant({ id: "c-3", name: "Hero3", actorId: "a-3" });
globalThis.game.combat.combatants = [hero3];
await ActionManager.handleStartOfTurn(hero3);
await ActionManager.addAction(hero3, {
    msgId: "act-1",
    label: "Stride: 25ft",
    slug: "stride",
    type: "action",
    cost: 1,
    isQuickenedEligible: true,
    category: "move",
    linkedMessages: []
});

for (const [slug, expectedLabel] of [["unconscious", "Unconscious"], ["petrified", "Petrified"], ["paralyzed", "Paralyzed"]]) {
    hero3.addCondition(slug);
    await ActionManager.handleConditionChange(hero3);
    state = getRemainingCounts(hero3);
    assert.equal(state.actions, 0, `${slug} mid-turn drains remaining 2 actions`);
    assert.equal(state.overspentActions, 0, `${slug} mid-turn should not cause overspend`);
    assert.equal(state.reactions, 0, `${slug} mid-turn drains reaction`);
    assert.ok(state.log.some(e => e.label === expectedLabel && e.cost === 2));

    hero3.removeCondition(slug);
    await ActionManager.handleConditionChange(hero3);
    state = getRemainingCounts(hero3);
    assert.equal(state.actions, 2, `Removing ${slug} mid-turn restores the 2 remaining actions`);
    assert.equal(state.reactions, 1, `Removing ${slug} mid-turn restores reaction`);
    assert.equal(state.log.length, 1, "Previously spent Stride remains in log");
    assert.equal(state.log[0].msgId, "act-1");
}

// 4. Overlapping incapacitating conditions (Paralyzed + Unconscious) -> removing one keeps drain until both are gone
hero3.addCondition("paralyzed");
hero3.addCondition("unconscious");
await ActionManager.handleConditionChange(hero3);
state = getRemainingCounts(hero3);
assert.equal(state.actions, 0);
assert.equal(state.reactions, 0);

hero3.removeCondition("paralyzed");
await ActionManager.handleConditionChange(hero3);
state = getRemainingCounts(hero3);
assert.equal(state.actions, 0, "Actions stay drained while unconscious remains");
assert.equal(state.reactions, 0, "Reaction stays drained while unconscious remains");
assert.ok(state.log.some(e => e.label === "Unconscious"));
assert.ok(state.log.some(e => e.label === "Unconscious: Reaction Lost"));

hero3.removeCondition("unconscious");
await ActionManager.handleConditionChange(hero3);
state = getRemainingCounts(hero3);
assert.equal(state.actions, 2, "Actions restored once all incapacitating conditions are removed");
assert.equal(state.reactions, 1, "Reaction restored once all incapacitating conditions are removed");

// 5. ItemManager hooks trigger handleConditionChange for unconscious and petrified
const hero4 = makeCombatant({ id: "c-4", name: "Hero4", actorId: "a-4" });
globalThis.game.combat.combatants = [hero4];
await ActionManager.handleStartOfTurn(hero4);

hero4.addCondition("unconscious");
await ItemManager.handleCreateItem({ type: "condition", slug: "unconscious", parent: hero4.actor, uuid: "Cond.1" });
// Wait for queued action to flush
await new Promise(resolve => setTimeout(resolve, 20));
state = getRemainingCounts(hero4);
assert.equal(state.actions, 0, "ItemManager.handleCreateItem drains actions for unconscious");
assert.equal(state.reactions, 0, "ItemManager.handleCreateItem drains reaction for unconscious");

hero4.removeCondition("unconscious");
ItemManager.handleDeleteItem({ type: "condition", slug: "unconscious", parent: hero4.actor, uuid: "Cond.1" });
await new Promise(resolve => setTimeout(resolve, 20));
state = getRemainingCounts(hero4);
assert.equal(state.actions, 3, "ItemManager.handleDeleteItem restores actions for unconscious");
assert.equal(state.reactions, 1, "ItemManager.handleDeleteItem restores reaction for unconscious");

hero4.addCondition("petrified");
await ItemManager.handleCreateItem({ type: "condition", slug: "petrified", parent: hero4.actor, uuid: "Cond.2" });
await new Promise(resolve => setTimeout(resolve, 20));
state = getRemainingCounts(hero4);
assert.equal(state.actions, 0, "ItemManager.handleCreateItem drains actions for petrified");
assert.equal(state.reactions, 0, "ItemManager.handleCreateItem drains reaction for petrified");

hero4.removeCondition("petrified");
ItemManager.handleDeleteItem({ type: "condition", slug: "petrified", parent: hero4.actor, uuid: "Cond.2" });
await new Promise(resolve => setTimeout(resolve, 20));
state = getRemainingCounts(hero4);
assert.equal(state.actions, 3, "ItemManager.handleDeleteItem restores actions for petrified");
assert.equal(state.reactions, 1, "ItemManager.handleDeleteItem restores reaction for petrified");

// 6. SummonManager.applyTurnStartDrains drains minion actions for unconscious and petrified
for (const [slug, expectedLabel] of [["unconscious", "Unconscious"], ["petrified", "Petrified"]]) {
    const minionCombatant = makeCombatant({ id: `m-${slug}`, name: "Minion", actorId: `ma-${slug}` });
    minionCombatant.addCondition(slug);
    const { logs } = await SummonManager.applyTurnStartDrains(minionCombatant, 2);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].cost, 2);
    assert.equal(logs[0].label, expectedLabel);
}

// 7. Localized condition labels and slug-based restoration
const prevI18n = globalThis.game.i18n;
globalThis.game.i18n = {
    localize: (key) => ({
        "PF2E_ACTION_TRACKER.System.Unconscious": "Inconscient",
        "PF2E_ACTION_TRACKER.System.Petrified": "Pétrifié",
        "PF2E_ACTION_TRACKER.System.Paralyzed": "Paralysé",
        "PF2E_ACTION_TRACKER.System.Stunned": "Étourdi",
    }[key] ?? key),
    format: (key, data) => {
        if (key === "PF2E_ACTION_TRACKER.System.ReactionLost") {
            return `${data.condition} : Réaction perdue`;
        }
        return key;
    },
};
try {
    const heroFr = makeCombatant({ id: "c-fr", name: "Héros", actorId: "a-fr" });
    globalThis.game.combat.combatants = [heroFr];
    heroFr.addCondition("unconscious");

    await ActionManager.handleStartOfTurn(heroFr);
    const stateFr = getRemainingCounts(heroFr);
    assert.ok(stateFr.log.some(e => e.slug === "unconscious" && e.label === "Inconscient" && e.cost === 3));
    assert.ok(stateFr.log.some(e => e.label === "Inconscient : Réaction perdue" && e.cost === 1));

    heroFr.removeCondition("unconscious");
    await ActionManager.handleConditionChange(heroFr);
    const restoredFr = getRemainingCounts(heroFr);
    assert.equal(restoredFr.actions, 3, "Localized unconscious drain restores all 3 actions by slug");
    assert.equal(restoredFr.reactions, 1, "Localized reaction drain restores by slug");
} finally {
    globalThis.game.i18n = prevI18n;
}

console.log("All incapacitating conditions tests passed!");
