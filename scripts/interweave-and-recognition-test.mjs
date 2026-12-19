import assert from "node:assert/strict";

const SCOPE = "pf2e-auto-action-tracker";

const mockSettingsStore = new Map([
    [`${SCOPE}.whisperOverspend`, false],
    [`${SCOPE}.whisperReactionOverspend`, false],
    [`${SCOPE}.whisperComplexAction`, false],
    [`${SCOPE}.enhancedUndo`, false],
    [`${SCOPE}.whisperUndoCleanup`, false],
    [`${SCOPE}.enableEidolonTracking`, false],
    [`${SCOPE}.enableAnimalCompanionsTracking`, false],
    [`${SCOPE}.enableSummonsTracking`, false],
    [`${SCOPE}.enableFamiliarsTracking`, false],
    [`${SCOPE}.enableMountsTracking`, false],
    [`${SCOPE}.debugMode`, false]
]);

globalThis.CONST = {
    DOCUMENT_OWNERSHIP_LEVELS: { INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
    USER_ROLES: { NONE: 0, PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 }
};

globalThis.ChatMessage = {
    create: async (data) => data
};

globalThis.document = {
    createElement: () => ({
        innerHTML: "",
        querySelector: () => null
    })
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
const { DBManager } = await import("../src/DBManager.ts");
const { SkillDetector } = await import("../src/chatTypeDetectors/SkillDetector.ts");
const { ComplexActionEngine } = await import("../src/complexActions/ComplexActionEngine.ts");

function createMockCombatant({ id, name, items = [], skills = undefined }) {
    const flags = {};
    return {
        id,
        name,
        actorId: `${id}-actor`,
        tokenId: `${id}-token`,
        token: { id: `${id}-token`, name, _movementHistory: [] },
        actor: {
            id: `${id}-actor`,
            name,
            items,
            skills,
            itemTypes: { condition: [] },
            system: { resources: { actions: { max: 3 }, reactions: { max: 1 } } },
            hasCondition: () => false
        },
        getFlag: (scope, key) => (scope === SCOPE ? flags[key] : undefined),
        setFlag: async (scope, key, val) => {
            if (scope === SCOPE) flags[key] = val;
        },
        unsetFlag: async (scope, key) => {
            if (scope === SCOPE) delete flags[key];
        },
        update: async (data) => {
            for (const [k, v] of Object.entries(data || {})) {
                const prefix = `flags.${SCOPE}.`;
                if (k.startsWith(prefix)) {
                    const key = k.slice(prefix.length);
                    if (key.startsWith("-=")) {
                        delete flags[key.slice(2)];
                    } else {
                        flags[key] = v;
                    }
                }
            }
        }
    };
}

const goblin = createMockCombatant({ id: "goblin-1", name: "Goblin" });
game.combat.combatant = goblin;

// --- 1. SkillDetector: Recognize Spell skill check ---
const recognizeMsg = {
    id: "msg-rec-skill",
    flags: {
        pf2e: {
            context: {
                type: "skill-check",
                action: "recognize-spell",
                title: "Recognize Spell (Arcana)",
                options: ["check:statistic:arcana"]
            }
        }
    },
    flavor: "",
    content: ""
};
assert.equal(SkillDetector.isType(recognizeMsg), true);
const skillDetails = SkillDetector.getDetails(recognizeMsg);
assert.equal(skillDetails.slug, "recognize-spell");
assert.equal(skillDetails.cost, 0);
assert.equal(skillDetails.isReaction, true);
assert.equal(skillDetails.skillSlug, "arcana");

// --- 2. Without Quick Recognition: Recognize Spell consumes reaction ---
const normalWizard = createMockCombatant({
    id: "wiz-normal",
    name: "Normal Wizard",
    items: [{ slug: "recognize-spell" }],
    skills: { arcana: { rank: 3 } }
});
game.combat.combatants = [goblin, normalWizard];

await ActionManager.addAction(normalWizard, {
    msgId: "rec-normal-1",
    label: "Recognize Spell",
    type: "reaction",
    cost: 0,
    slug: "recognize-spell",
    skillSlug: "arcana",
    category: "skill",
    isQuickenedEligible: false,
    linkedMessages: []
});
let normalLog = DBManager.getLog(normalWizard);
assert.equal(normalLog.length, 1);
assert.equal(normalLog[0].type, "reaction");
assert.equal(normalLog[0].costType, "reaction");

// --- 3. Quick Recognition as a 0-cost complex action that eats recognize-spell ---
const quickWizard = createMockCombatant({
    id: "wiz-quick",
    name: "Quick Wizard",
    items: [{ slug: "recognize-spell" }, { slug: "quick-recognition" }]
});
game.combat.combatants = [goblin, quickWizard];

// Start Quick Recognition (free action, cost 0, out of turn)
await ActionManager.addAction(quickWizard, {
    msgId: "qr-parent-1",
    label: "Quick Recognition",
    type: "action",
    cost: 0,
    slug: "quick-recognition",
    category: "action",
    isQuickenedEligible: false,
    linkedMessages: []
});
let quickLog = DBManager.getLog(quickWizard);
assert.equal(quickLog.length, 1);
assert.equal(quickLog[0].type, "action");
assert.equal(quickLog[0].cost, 0);
assert.equal(quickLog[0].costType, "free");
assert.deepEqual(quickLog[0].turnContext, { activeActorName: "Goblin", round: 1 });
assert.equal(ComplexActionEngine.isComplete(quickLog[0].ComplexActionState), false);

// Recognize Spell (skill check, cost 0) is eaten by Quick Recognition, overall cost stays 0
await ActionManager.addAction(quickWizard, {
    msgId: "qr-child-1",
    label: "Recognize Spell (Arcana)",
    type: "reaction",
    cost: 0,
    slug: "recognize-spell",
    skillSlug: "arcana",
    category: "skill",
    isQuickenedEligible: false,
    linkedMessages: []
});
quickLog = DBManager.getLog(quickWizard);
assert.equal(quickLog.length, 1, "recognize-spell should be eaten by quick-recognition");
assert.equal(quickLog[0].type, "action");
assert.equal(quickLog[0].cost, 0);
assert.equal(quickLog[0].costType, "free");
assert.equal(ComplexActionEngine.isComplete(quickLog[0].ComplexActionState), true);

// --- 4. Interweave Dispel full ActionManager integration ---
await ActionManager.handleStartOfTurn(quickWizard);
game.combat.combatant = quickWizard;

await ActionManager.addAction(quickWizard, {
    msgId: "iw-parent",
    label: "Interweave Dispel",
    type: "action",
    cost: 1,
    slug: "interweave-dispel",
    category: "action",
    isQuickenedEligible: false,
    linkedMessages: []
});
let iwLog = DBManager.getLog(quickWizard);
assert.equal(iwLog.length, 1);
assert.equal(iwLog[0].cost, 1);
assert.equal(iwLog[0].baseCost, 1);
assert.equal(iwLog[0].actionCount, 1);

// Cast 2-action spell -> parent cost becomes 3, actionCount becomes 3
await ActionManager.addAction(quickWizard, {
    msgId: "iw-spell",
    label: "Telekinetic Projectile",
    type: "action",
    cost: 2,
    slug: "telekinetic-projectile",
    category: "spell",
    isQuickenedEligible: false,
    linkedMessages: []
});
iwLog = DBManager.getLog(quickWizard);
assert.equal(iwLog.length, 1);
assert.equal(iwLog[0].cost, 3);
assert.equal(iwLog[0].actionCount, 3);
assert.equal(ComplexActionEngine.isComplete(iwLog[0].ComplexActionState), false);

// Cast Dispel Magic -> claimed by Interweave Dispel, cost stays 3, sequence completes
await ActionManager.addAction(quickWizard, {
    msgId: "iw-dispel",
    label: "Dispel Magic",
    type: "action",
    cost: 2,
    slug: "dispel-magic",
    category: "spell",
    isQuickenedEligible: false,
    linkedMessages: []
});
iwLog = DBManager.getLog(quickWizard);
assert.equal(iwLog.length, 1);
assert.equal(iwLog[0].cost, 3);
assert.equal(iwLog[0].actionCount, 3);
assert.equal(ComplexActionEngine.isComplete(iwLog[0].ComplexActionState), true);

// Undo the 2-action spell -> parent cost reverts to baseCost (1)
await ActionManager.removeAction(quickWizard, "iw-spell");
iwLog = DBManager.getLog(quickWizard);
assert.equal(iwLog[0].cost, 1);
assert.equal(iwLog[0].actionCount, 1);

console.log("All Interweave Dispel & Quick Recognition tests passed!");
