import assert from "node:assert/strict";
import { SCOPE } from "../src/globals.ts";
import {
    SummonManager,
    isFamiliarActor,
    isIndependentFamiliar,
    isAnimalCompanionActor
} from "../src/summons/index.ts";
import { ActorManager } from "../src/ActorManager.ts";

// --- Mock Foundry Environment ---
const mockSettings = new Map([
    [`${SCOPE}.enableFamiliarsTracking`, true],
    [`${SCOPE}.enableAnimalCompanionsTracking`, true],
    [`${SCOPE}.debugMode`, false]
]);

const mockModules = new Map([
    ["pf2e-animal-companions", { active: true }]
]);

class MockActor {
    constructor({ id, name, type = "npc", traits = [], ownership = {}, items = [], master = undefined } = {}) {
        this.id = id;
        this.uuid = `Actor.${id}`;
        this.name = name;
        this.type = type;
        this.img = `tokens/${id}.webp`;
        this.ownership = ownership;
        this.master = master;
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
    constructor({ id, name, actor } = {}) {
        this.id = id;
        this.uuid = `Scene.scene1.Token.${id}`;
        this.name = name || actor?.name;
        this.actorId = actor?.id;
        this.actor = actor;
        this.texture = { src: `tokens/${id}.webp` };
        this.flags = {};
    }

    getFlag(scope, key) {
        return this.flags?.[scope]?.[key];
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
}

const playerUser = { id: "user-p1", name: "Player 1", role: 1, isGM: false, active: true };
const gmUser = { id: "user-gm", name: "GM", role: 4, isGM: true, active: true };

const wizardActor = new MockActor({
    id: "actor-wiz",
    name: "Wizard",
    type: "character",
    ownership: { default: 0, [playerUser.id]: 3 }
});
const wizardToken = new MockTokenDoc({ id: "tok-wiz", actor: wizardActor });

// Familiar WITHOUT "minion" trait in system.traits.value
const owlActor = new MockActor({
    id: "actor-owl",
    name: "Hoot",
    type: "familiar",
    traits: [],
    ownership: { default: 0, [playerUser.id]: 3 },
    master: wizardActor,
    items: [{ type: "action", name: "Independent", slug: "independent" }]
});
const owlToken = new MockTokenDoc({ id: "tok-owl", actor: owlActor });

const basicFamiliarActor = new MockActor({
    id: "actor-toad",
    name: "Croak",
    type: "familiar",
    traits: ["minion"],
    ownership: { default: 0, [playerUser.id]: 3 }
});
const basicFamiliarToken = new MockTokenDoc({ id: "tok-toad", actor: basicFamiliarActor });

const wizardCombatant = new MockCombatant({ id: "comb-wiz", actor: wizardActor, token: wizardToken });

const sceneTokens = [wizardToken, owlToken, basicFamiliarToken];
const mockCombat = {
    id: "combat-1",
    combatant: wizardCombatant,
    combatants: [wizardCombatant],
    scene: { tokens: sceneTokens }
};

globalThis.CONST = {
    DOCUMENT_OWNERSHIP_LEVELS: { INHERIT: -1, NONE: 0, OBSERVER: 2, OWNER: 3 },
    USER_ROLES: { PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 }
};

globalThis.canvas = { scene: mockCombat.scene };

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

// --- FamiliarHandler Tests ---
assert.equal(isFamiliarActor(owlActor), true, "Owl should be recognized as familiar");
assert.equal(isAnimalCompanionActor(owlActor), false, "Familiar should not be treated as Animal Companion");
assert.equal(isAnimalCompanionActor(basicFamiliarActor), false, "Familiar with minion trait should not be treated as Animal Companion");
assert.equal(isIndependentFamiliar(owlActor), true, "Owl has Independent ability");
assert.equal(isIndependentFamiliar(basicFamiliarActor), false, "Toad does not have Independent ability");

// Familiars work even when pf2e-animal-companions is disabled
mockModules.set("pf2e-animal-companions", { active: false });
assert.equal(SummonManager.isFamiliarsEnabled(), true, "Familiars tracking does not require pf2e-animal-companions");
assert.equal(SummonManager.getHandlerForActor(owlActor, owlToken)?.id, "familiar");

const wizMinions = SummonManager.getSummonedMinionsForCombatant(wizardCombatant, mockCombat);
const owlVirtual = wizMinions.find(m => m.tokenId === owlToken.id);
const toadVirtual = wizMinions.find(m => m.tokenId === basicFamiliarToken.id);
assert.ok(owlVirtual, "Wizard should control Owl familiar via master");
assert.ok(toadVirtual, "Wizard should control Toad familiar via ownership fallback");
assert.equal(SummonManager.getDefaultActions(owlVirtual), 1, "Independent familiar gets 1 default action");
assert.equal(SummonManager.getDefaultActions(toadVirtual), 0, "Basic familiar gets 0 default actions");

// Independent familiar lockout when free action spent
const owlHandler = SummonManager.getHandlerForCombatant(owlVirtual);
assert.equal(SummonManager.hasStrideOrStrikeDefaultRestriction(owlVirtual), false, "Independent familiar is NOT restricted to Stride or Strike");
const owlSlots = ActorManager.getSlots(owlVirtual, "action");
assert.equal(owlSlots.length, 1);
assert.equal(owlSlots[0].restrictionLabel, undefined, "Independent familiar slot should not have Stride or Strike restrictionLabel");
const seekAllocation = ActorManager.allocateSlots(owlVirtual, [{ msgId: "act-1", label: "Seek", slug: "seek", type: "action", cost: 1 }], "action");
assert.equal(seekAllocation.overspent.length, 0, "Independent familiar can spend its free action on Seek without overspending");

assert.equal(owlHandler.isEligibleToBeCommanded(owlVirtual, false), true, "Uncommanded Independent familiar can be commanded before spending free action");
await owlVirtual.setFlag(SCOPE, "log", [{ msgId: "act-1", label: "Seek", type: "action" }]);
assert.equal(owlHandler.isEligibleToBeCommanded(owlVirtual, false), false, "Independent familiar cannot be commanded after spending free action");
await owlVirtual.setFlag(SCOPE, "log", []);

console.log("All familiar tests passed!");
