import assert from "node:assert/strict";
import { SCOPE } from "../src/globals.ts";
import {
    SummonManager,
    SUMMONS_ASSISTANT_ID,
    getSummonerInfoFromActor,
    isAnimalCompanionActor,
    findEidolonController,
    isEligibleMountActor,
    getRideableRiderIds,
    RIDEABLE_MODULE_ID
} from "../src/summons/index.ts";

// Simulate Foundry v14 Document.prototype.getFlag throwing when a flag scope's module is not active
const mockModules = new Map([
    [SCOPE, { active: true }],
    ["pf2e-animal-companions", { active: true }],
    [SUMMONS_ASSISTANT_ID, { active: false }]
]);

const mockSettings = new Map([
    [`${SCOPE}.enableAnimalCompanionsTracking`, true],
    [`${SCOPE}.enableEidolonsTracking`, true],
    [`${SCOPE}.enableFamiliarTracking`, true],
    [`${SCOPE}.enableMountTracking`, true],
    [`${SCOPE}.enableSummonsTracking`, false]
]);

function foundryGetFlag(flags, scope, key) {
    const isSystem = scope === "pf2e";
    const isCore = scope === "core";
    const isActiveModule = Boolean(mockModules.get(scope)?.active);
    if (!isSystem && !isCore && !isActiveModule) {
        throw new Error(`Flag scope "${scope}" is not valid or not currently active`);
    }
    return flags?.[scope]?.[key];
}

class MockActor {
    constructor({ id, name, traits = [], classSlug = undefined, flags = {} } = {}) {
        this.id = id;
        this.uuid = `Actor.${id}`;
        this.name = name;
        this.img = `tokens/${id}.webp`;
        this.class = classSlug ? { slug: classSlug } : undefined;
        this.items = [];
        this.itemTypes = { condition: [] };
        this.ownership = {};
        this.system = {
            traits: { value: traits },
            details: { level: { value: 1 } },
            attributes: { hp: { value: 20, max: 20 }, speed: { total: 30 } },
            resources: { reactions: { max: 1 } }
        };
        this.flags = flags;
    }

    isOfType(type) {
        return type === "creature";
    }

    getFlag(scope, key) {
        return foundryGetFlag(this.flags, scope, key);
    }
}

class MockTokenDoc {
    constructor({ id, name, actor, flags = {} } = {}) {
        this.id = id;
        this.name = name || actor?.name;
        this.actorId = actor?.id;
        this.actor = actor;
        this.flags = flags;
    }

    getFlag(scope, key) {
        return foundryGetFlag(this.flags, scope, key);
    }
}

class MockCombatant {
    constructor({ id, actor, token } = {}) {
        this.id = id;
        this.actorId = actor?.id;
        this.actor = actor;
        this.token = token;
        this.tokenId = token?.id;
        this.name = actor?.name;
        this.flags = {};
    }

    getFlag(scope, key) {
        return foundryGetFlag(this.flags, scope, key);
    }
}

const companionActor = new MockActor({
    id: "companion-1",
    name: "Wolf Companion",
    traits: ["animal", "minion"],
    classSlug: "animal-companion"
});
const companionToken = new MockTokenDoc({ id: "token-comp-1", actor: companionActor });
const companionCombatant = new MockCombatant({ id: "comb-comp-1", actor: companionActor, token: companionToken });

const eidolonActor = new MockActor({
    id: "eidolon-1",
    name: "Angel Eidolon",
    traits: ["eidolon", "angel"]
});
const eidolonToken = new MockTokenDoc({ id: "token-eid-1", actor: eidolonActor });

const familiarActor = new MockActor({
    id: "familiar-1",
    name: "Owl Familiar",
    traits: ["minion"]
});
const familiarToken = new MockTokenDoc({ id: "token-fam-1", actor: familiarActor });
const familiarCombatant = new MockCombatant({ id: "comb-fam-1", actor: familiarActor, token: familiarToken });

const mountActor = new MockActor({
    id: "mount-1",
    name: "Warhorse",
    traits: ["animal", "minion"]
});
const mountToken = new MockTokenDoc({ id: "token-mount-1", actor: mountActor });

const mockCombat = {
    id: "combat-1",
    combatants: [companionCombatant, familiarCombatant],
    turns: [companionCombatant, familiarCombatant]
};

globalThis.game = {
    user: { id: "gm-1", isGM: true },
    users: [],
    actors: { get: () => undefined },
    combat: mockCombat,
    modules: mockModules,
    settings: {
        get: (scope, key) => mockSettings.get(`${scope}.${key}`)
    }
};

// 1. Direct getSummonerInfoFromActor call should not throw when pf2e-summons-assistant is inactive
assert.equal(getSummonerInfoFromActor(companionActor, companionToken), undefined);

// 2. Animal Companion check & filterHiddenTurns (setupTurns wrapper path) should not throw
assert.equal(isAnimalCompanionActor(companionActor, companionToken), true);
const filteredTurns = SummonManager.filterHiddenTurns([companionCombatant, familiarCombatant], mockCombat);
assert.ok(Array.isArray(filteredTurns));

// 3. Eidolon controller lookup should not throw
assert.equal(findEidolonController(eidolonActor, eidolonToken), undefined);

// 4. Mount check should not throw
assert.equal(isEligibleMountActor(mountActor, mountToken), false);

// 5. Familiar / getAlertTargetActor should not throw
assert.equal(SummonManager.getAlertTargetActor(familiarCombatant), familiarActor);

// 6. If flags[SUMMONS_ASSISTANT_ID].summoner is present on the actor, it should still be read safely
const summonedActor = new MockActor({
    id: "summon-1",
    name: "Summoned Wolf",
    traits: ["minion"],
    flags: { [SUMMONS_ASSISTANT_ID]: { summoner: { id: "caster-1", uuid: "Actor.caster-1" } } }
});
assert.deepEqual(getSummonerInfoFromActor(summonedActor), { id: "caster-1", uuid: "Actor.caster-1" });

// 7. When pf2e-summons-assistant is not installed at all (absent from game.modules), it should not throw
mockModules.delete(SUMMONS_ASSISTANT_ID);
assert.equal(getSummonerInfoFromActor(companionActor, companionToken), undefined);

// 8. When pf2e-summons-assistant IS active, actor.getFlag(SUMMONS_ASSISTANT_ID, "summoner") is used
mockModules.set(SUMMONS_ASSISTANT_ID, { active: true });
let getFlagCalled = false;
const activeSummonedActor = {
    id: "summon-2",
    flags: {},
    getFlag(scope, key) {
        if (scope === SUMMONS_ASSISTANT_ID && key === "summoner") {
            getFlagCalled = true;
            return { id: "caster-2", uuid: "Actor.caster-2" };
        }
        return undefined;
    }
};
assert.deepEqual(getSummonerInfoFromActor(activeSummonedActor), { id: "caster-2", uuid: "Actor.caster-2" });
assert.equal(getFlagCalled, true);

// 9. When pf2e-toolbelt is inactive/not installed, findEidolonController must not throw on getFlag("pf2e-toolbelt", ...)
assert.equal(findEidolonController(eidolonActor, eidolonToken), undefined);

// 10. When Rideable is inactive/not installed, getRideableRiderIds must not throw on getFlag("Rideable", ...)
assert.deepEqual(getRideableRiderIds(mountToken), []);
const mountWithStaleRideableFlag = new MockTokenDoc({
    id: "token-mount-2",
    actor: mountActor,
    flags: { [RIDEABLE_MODULE_ID]: { RidersFlag: ["rider-1"] } }
});
assert.deepEqual(getRideableRiderIds(mountWithStaleRideableFlag), ["rider-1"]);

console.log("All inactive external module flag tests passed!");
