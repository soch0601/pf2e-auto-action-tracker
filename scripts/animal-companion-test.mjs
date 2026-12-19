import assert from "node:assert/strict";
import { SCOPE } from "../src/globals.ts";
import {
    SummonManager,
    SUMMONS_ASSISTANT_ID,
    detectOwner,
    isAnimalCompanionActor,
    isMatureAnimalCompanion,
    clearOwnerWarningCache
} from "../src/summons/index.ts";
import { ActionManager } from "../src/ActionManager.ts";
import { ActorManager } from "../src/ActorManager.ts";
import { TrackerPipRenderer } from "../src/ui/TrackerPipRenderer.ts";

// --- Mock Foundry Environment ---
const mockSettings = new Map([
    [`${SCOPE}.enableAnimalCompanionsTracking`, true],
    [`${SCOPE}.debugMode`, true]
]);
const capturedWarnings = [];
const originalWarn = console.warn;
console.warn = (...args) => {
    capturedWarnings.push(args.join(" "));
};

class MockActor {
    constructor({ id, name, traits = [], ownership = {}, items = [], level = 1, classSlug = undefined, summoner = undefined } = {}) {
        this.id = id;
        this.uuid = `Actor.${id}`;
        this.name = name;
        this.img = `tokens/${id}.webp`;
        this.ownership = ownership;
        this.class = classSlug ? { slug: classSlug } : undefined;
        this.items = items;
        this.itemTypes = { condition: [] };
        this.system = {
            traits: { value: traits },
            details: { level: { value: level } },
            attributes: { hp: { value: 20, max: 20 }, speed: { total: 30 } },
            resources: { reactions: { max: 1 } }
        };
        this.flags = {};
        if (summoner) {
            this.flags[SUMMONS_ASSISTANT_ID] = { summoner };
        }
    }

    isOfType(type) {
        return type === "creature";
    }

    getFlag(scope, key) {
        return this.flags?.[scope]?.[key];
    }

    hasCondition(_slug) {
        return false;
    }
}

class MockTokenDoc {
    constructor({ id, name, actor } = {}) {
        this.id = id;
        this.name = name || actor?.name;
        this.actorId = actor?.id;
        this.actor = actor;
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
        if (this.flags[scope]) delete this.flags[scope][key];
        return this;
    }
}

class MockCombatant {
    constructor({ id, actor } = {}) {
        this.id = id;
        this.actorId = actor?.id;
        this.actor = actor;
        this.name = actor?.name;
        this.flags = {};
    }

    getFlag(scope, key) {
        return this.flags?.[scope]?.[key];
    }

    async setFlag(scope, key, val) {
        if (!this.flags[scope]) this.flags[scope] = {};
        this.flags[scope][key] = val;
        return this;
    }

    async update(updateData) {
        for (const [k, v] of Object.entries(updateData)) {
            if (k.startsWith(`flags.${SCOPE}.`)) {
                const flagKey = k.slice(`flags.${SCOPE}.`.length);
                if (!this.flags[SCOPE]) this.flags[SCOPE] = {};
                this.flags[SCOPE][flagKey] = v;
            }
        }
        return this;
    }
}

globalThis.CONST = {
    DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
    USER_ROLES: { PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 }
};

const gmUser = { id: "user-gm", name: "GM", role: 4, isGM: true, active: true };
const assistantUser = { id: "user-asst", name: "AsstGM", role: 3, isGM: true, active: true };
const assistantUser2 = { id: "user-asst2", name: "AsstGM2", role: 3, isGM: true, active: true };
const player1 = { id: "user-p1", name: "Alice", role: 1, isGM: false, active: true };
const player2 = { id: "user-p2", name: "Bob", role: 1, isGM: false, active: true };

let isCompanionCompendiaActive = true;

globalThis.game = {
    user: gmUser,
    users: [gmUser, assistantUser, assistantUser2, player1, player2],
    modules: {
        get: (id) => (id === "pf2e-animal-companions" ? { active: isCompanionCompendiaActive } : undefined)
    },
    settings: {
        settings: { has: (k) => mockSettings.has(k) },
        get: (scope, key) => mockSettings.get(`${scope}.${key}`)
    },
    messages: new Map(),
    combat: null
};

globalThis.canvas = { scene: { tokens: [] } };
globalThis.ui = { combat: { render: () => {} } };

// --- Setup Actors & Combat ---
const druidActor = new MockActor({
    id: "druid-1",
    name: "Valeros Druid",
    ownership: { [gmUser.id]: 3, [player1.id]: 3 }
});
const fighterActor = new MockActor({
    id: "fighter-1",
    name: "Seelah Fighter",
    ownership: { [gmUser.id]: 3, [player2.id]: 3 }
});
const asstPcActor = new MockActor({
    id: "asst-pc",
    name: "Asst PC",
    ownership: { [gmUser.id]: 3, [assistantUser.id]: 3 }
});

const druidCombatant = new MockCombatant({ id: "c-druid", actor: druidActor });
const fighterCombatant = new MockCombatant({ id: "c-fighter", actor: fighterActor });
const asstCombatant = new MockCombatant({ id: "c-asst", actor: asstPcActor });

const combat = {
    id: "combat-ac-1",
    active: true,
    started: true,
    combatant: druidCombatant,
    combatants: [druidCombatant, fighterCombatant, asstCombatant],
    scene: null
};
globalThis.game.combat = combat;

// 1. detectOwner() priority & exclusions
{
    // Player + Assistant + GM all own -> Player wins
    const wolf = new MockActor({
        id: "wolf-1",
        name: "Timber Wolf",
        traits: ["animal", "minion"],
        ownership: { [gmUser.id]: 3, [assistantUser.id]: 3, [player1.id]: 3 }
    });
    const res = detectOwner(wolf, combat);
    assert.equal(res?.user?.id, player1.id, "Player owner should take priority over GM and Assistant GM");
    assert.equal(res?.controllerCombatant?.id, druidCombatant.id);

    // Assistant GM only (no player, GM also owns) -> Assistant GM wins
    const hawk = new MockActor({
        id: "hawk-1",
        name: "Hawk",
        traits: ["animal", "minion"],
        ownership: { [gmUser.id]: 3, [assistantUser.id]: 3 }
    });
    const resAsst = detectOwner(hawk, combat);
    assert.equal(resAsst?.user?.id, assistantUser.id, "Assistant GM should be used when no player owns companion");
    assert.equal(resAsst?.controllerCombatant?.id, asstCombatant.id);

    // GM only -> excluded
    const gmOnly = new MockActor({
        id: "rat-1",
        name: "GM Rat",
        traits: ["animal", "minion"],
        ownership: { [gmUser.id]: 3 }
    });
    assert.equal(detectOwner(gmOnly, combat), undefined, "GM-only companion should be excluded");

    // 2+ players -> warnAlways (no banner) and exclude
    capturedWarnings.length = 0;
    const sharedBear = new MockActor({
        id: "bear-shared",
        name: "Shared Bear",
        traits: ["animal", "minion"],
        ownership: { [player1.id]: 3, [player2.id]: 3 }
    });
    assert.equal(detectOwner(sharedBear, combat), undefined, "2+ player owners should exclude companion");
    assert.equal(capturedWarnings.length, 1, "Should log exactly one warning for 2+ player owners");
    assert.match(capturedWarnings[0], /PF2E Auto Action Tracker \|/);
    // Calling again in same combat should not spam warning
    assert.equal(detectOwner(sharedBear, combat), undefined);
    assert.equal(capturedWarnings.length, 1, "Warning should be deduplicated per combat");

    // Default = OWNER (3) with P1 explicitly OWNER and P2 inheriting default -> 2+ player owners, warn & exclude
    clearOwnerWarningCache(combat.id);
    capturedWarnings.length = 0;
    const defaultOwnerBear = new MockActor({
        id: "bear-default-owner",
        name: "Default Owner Bear",
        traits: ["animal", "minion"],
        ownership: { default: 3, [player1.id]: 3, [player2.id]: -1 }
    });
    assert.equal(detectOwner(defaultOwnerBear, combat), undefined, "Default=OWNER with 2+ players should exclude companion");
    assert.equal(capturedWarnings.length, 1, "Should log warning when default=OWNER grants ownership to multiple players");

    // 2+ assistant GMs -> warnAlways and exclude
    clearOwnerWarningCache(combat.id);
    capturedWarnings.length = 0;
    const sharedAsst = new MockActor({
        id: "owl-shared",
        name: "Shared Owl",
        traits: ["animal", "minion"],
        ownership: { [assistantUser.id]: 3, [assistantUser2.id]: 3 }
    });
    assert.equal(detectOwner(sharedAsst, combat), undefined);
    assert.equal(capturedWarnings.length, 1, "Should log warning for 2+ assistant GM owners");

    // Eidolons and Summons Assistant summons are not animal companions
    const eidolon = new MockActor({ id: "eid-1", name: "Eidolon", traits: ["eidolon", "minion"] });
    const summon = new MockActor({ id: "sum-1", name: "Summon", traits: ["minion"], summoner: { id: druidActor.id } });
    assert.equal(isAnimalCompanionActor(eidolon), false);
    assert.equal(isAnimalCompanionActor(summon), false);
}

// 2. Maturity detection
{
    const youngBear = new MockActor({
        id: "bear-young",
        name: "Young Bear",
        traits: ["animal", "minion"],
        level: 3,
        items: [{ type: "feat", slug: "young-animal-companion", name: "Young Animal Companion" }]
    });
    const matureBear = new MockActor({
        id: "bear-mature",
        name: "Mature Bear",
        traits: ["animal", "minion"],
        level: 4,
        items: [{ type: "feat", slug: "mature-animal-companion", name: "Mature Animal Companion" }]
    });
    const nimbleWolf = new MockActor({
        id: "wolf-nimble",
        name: "Nimble Wolf",
        traits: ["animal", "minion"],
        level: 8,
        items: [{ type: "feat", slug: "nimble-animal-companion", name: "Nimble Animal Companion" }]
    });
    const level11Bear = new MockActor({
        id: "bear-11",
        name: "High Level Bear",
        traits: ["animal", "minion"],
        level: 11,
        items: []
    });

    assert.equal(isMatureAnimalCompanion(youngBear), false);
    assert.equal(isMatureAnimalCompanion(matureBear), true);
    assert.equal(isMatureAnimalCompanion(nimbleWolf), true);
    assert.equal(isMatureAnimalCompanion(level11Bear), false, "Level alone without Mature+ feat should not grant maturity");
}

// 3. Mature Companion 1 free action, Command upgrade (1 -> 2), Undo (2 -> 1), and RAW lockout
{
    const matureWolf = new MockActor({
        id: "wolf-mature",
        name: "Mature Wolf",
        traits: ["animal", "minion"],
        level: 4,
        ownership: { [player1.id]: 3 },
        items: [{ type: "feat", slug: "mature-animal-companion", name: "Mature Animal Companion" }]
    });
    const wolfToken = new MockTokenDoc({ id: "tok-wolf", actor: matureWolf });
    globalThis.canvas.scene.tokens = [wolfToken];
    combat.scene = globalThis.canvas.scene;

    const minions = SummonManager.getSummonedMinionsForCombatant(druidCombatant, combat);
    assert.equal(minions.length, 1);
    const virtualWolf = minions[0];

    assert.equal(virtualWolf.isAnimalCompanion, true);
    assert.equal(virtualWolf.isMatureCompanion, true);
    assert.equal(SummonManager.getDefaultActions(virtualWolf), 1);
    assert.equal(SummonManager.getGrantedActions(virtualWolf), 1, "Mature companion starts with 1 free action");
    assert.equal(SummonManager.isMinionCommanded(virtualWolf), false);
    assert.equal(SummonManager.isEligibleToBeCommanded(virtualWolf), true);

    // Pip rendering: 1 active pip + 1 locked pip
    const slots1 = ActorManager.getSlots(virtualWolf, "action");
    assert.equal(slots1.length, 1);
    assert.equal(slots1[0].restrictionLabel, "Stride or Strike");
    const pips1 = TrackerPipRenderer.buildActionPipModels(slots1, [], true, false);
    assert.equal(pips1.length, 2);
    assert.equal(pips1[0].isLocked, false);
    assert.equal(pips1[1].isLocked, true);

    // Command an Animal upgrades 1 -> 2
    await SummonManager.handleControllerActionAdded(druidCombatant, {
        msgId: "msg-cmd-1",
        slug: "command-an-animal",
        label: "Command an Animal"
    }, combat);
    assert.equal(SummonManager.getGrantedActions(virtualWolf), 2);
    assert.equal(SummonManager.isMinionCommanded(virtualWolf), true);

    // Undo Command an Animal reverts 2 -> 1
    await SummonManager.handleControllerActionRemoved(druidCombatant, "msg-cmd-1", combat);
    assert.equal(SummonManager.getGrantedActions(virtualWolf), 1);
    assert.equal(SummonManager.isMinionCommanded(virtualWolf), false);

    // Toggle manual grant: 1 <-> 2
    await SummonManager.toggleManualGrant(virtualWolf);
    assert.equal(SummonManager.getGrantedActions(virtualWolf), 2);
    await SummonManager.toggleManualGrant(virtualWolf);
    assert.equal(SummonManager.getGrantedActions(virtualWolf), 1);

    // RAW Lockout: If Mature companion already spent its 1 free action, Command an Animal cannot grant 2 actions
    await virtualWolf.update({
        [`flags.${SCOPE}.log`]: [{ msgId: "msg-stride-1", type: "action", cost: 1, label: "Stride", category: "movement" }]
    });
    assert.equal(SummonManager.isEligibleToBeCommanded(virtualWolf), false, "Cannot Command after spending 1 free action");
    await SummonManager.handleControllerActionAdded(druidCombatant, {
        msgId: "msg-cmd-2",
        slug: "command-an-animal",
        label: "Command an Animal"
    }, combat);
    assert.equal(SummonManager.getGrantedActions(virtualWolf), 1, "Granted actions should remain 1 after lockout");

    // Turn-start reset restores Mature companion to 1 action with cleared log
    await ActionManager.handleStartOfTurn(druidCombatant);
    assert.equal(SummonManager.getGrantedActions(virtualWolf), 1);
    assert.deepEqual(virtualWolf.getFlag(SCOPE, "log"), []);

    // Free 1-action scope: Stride/Fly/Strike allowed, Support/Step overspend when uncommanded
    const strideAlloc = ActorManager.allocateSlots(virtualWolf, [
        { msgId: "m1", type: "action", cost: 1, label: "Fly", slug: "fly", isQuickenedEligible: true, category: "movement" }
    ], "action");
    assert.equal(strideAlloc.overspent.length, 0, "Fly/Stride should be allowed on Mature free action");

    const strikeAlloc = ActorManager.allocateSlots(virtualWolf, [
        { msgId: "m2", type: "action", cost: 1, label: "Strike", slug: "strike", isQuickenedEligible: true, category: "attack" }
    ], "action");
    assert.equal(strikeAlloc.overspent.length, 0, "Strike should be allowed on Mature free action");

    const supportAlloc = ActorManager.allocateSlots(virtualWolf, [
        { msgId: "m3", type: "action", cost: 1, label: "Support", slug: "support", isQuickenedEligible: false, category: "generic" }
    ], "action");
    assert.equal(supportAlloc.overspent.length, 1, "Support should NOT be allowed on uncommanded Mature free action");

    const stepAlloc = ActorManager.allocateSlots(virtualWolf, [
        { msgId: "m4", type: "action", cost: 1, label: "Step", slug: "step", isQuickenedEligible: true, category: "movement" }
    ], "action");
    assert.equal(stepAlloc.overspent.length, 0, "Step (5-ft Stride) should be allowed on uncommanded Mature free action");
}

// 4. Token HUD Exclusion per combat
{
    const wolfToken = globalThis.canvas.scene.tokens[0];
    await wolfToken.setFlag(SCOPE, "excludedCombatId", combat.id);
    assert.equal(SummonManager.isTokenExcludedFromCombat(wolfToken, combat), true);
    assert.equal(SummonManager.getSummonedMinionsForCombatant(druidCombatant, combat).length, 0);
    assert.equal(SummonManager.resolveMinionCombatant(combat, wolfToken.id), undefined);

    // In a new combat, it is automatically included again
    const newCombat = { ...combat, id: "combat-ac-2" };
    assert.equal(SummonManager.isTokenExcludedFromCombat(wolfToken, newCombat), false);
    assert.equal(SummonManager.getSummonedMinionsForCombatant(druidCombatant, newCombat).length, 1);
}

// 5. Module gating on pf2e-animal-companions
{
    assert.equal(SummonManager.isAnimalCompanionsEnabled(), true);
    isCompanionCompendiaActive = false;
    assert.equal(SummonManager.isAnimalCompanionsEnabled(), false);
    isCompanionCompendiaActive = true;
}

// 6. Localized restrictionLabel verification
{
    const prevI18n = globalThis.game.i18n;
    globalThis.game.i18n = {
        localize: (key) => ({
            "PF2E_ACTION_TRACKER.Minion.RestrictionStrideOrStrike": "Marcher ou Frapper",
            "PF2E_ACTION_TRACKER.Minion.RestrictionStride": "Marcher",
        }[key] ?? key),
    };
    try {
        const matureWolf = new MockActor({
            id: "wolf-mature-i18n",
            name: "Mature Wolf",
            traits: ["animal", "minion"],
            level: 4,
            ownership: { [player1.id]: 3 },
            items: [{ type: "feat", slug: "mature-animal-companion", name: "Mature Animal Companion" }]
        });
        const wolfToken = new MockTokenDoc({ id: "tok-wolf-i18n", actor: matureWolf });
        globalThis.canvas.scene.tokens = [wolfToken];
        const minions = SummonManager.getSummonedMinionsForCombatant(druidCombatant, combat);
        const slots = ActorManager.getSlots(minions[0], "action");
        assert.equal(slots[0].restrictionLabel, "Marcher ou Frapper");
    } finally {
        globalThis.game.i18n = prevI18n;
    }
}

console.warn = originalWarn;
console.log("All animal companion tests passed!");
