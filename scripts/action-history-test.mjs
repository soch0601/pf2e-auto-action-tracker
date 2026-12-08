import assert from "node:assert/strict";

const SCOPE = "pf2e-auto-action-tracker";

const mockSettingsStore = new Map([
    [`${SCOPE}.whisperOverspend`, true],
    [`${SCOPE}.whisperReactionOverspend`, true],
    [`${SCOPE}.enhancedUndo`, false],
    [`${SCOPE}.whisperUndoCleanup`, false],
    [`${SCOPE}.enableEidolonTracking`, false],
    [`${SCOPE}.enableAnimalCompanionsTracking`, false],
    [`${SCOPE}.enableSummonsTracking`, false],
    [`${SCOPE}.enableFamiliarsTracking`, false],
    [`${SCOPE}.enableMountsTracking`, false],
    [`${SCOPE}.debugMode`, false]
]);

const createdAlerts = [];

globalThis.CONST = {
    DOCUMENT_OWNERSHIP_LEVELS: { INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
    USER_ROLES: { NONE: 0, PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 }
};

globalThis.ChatMessage = {
    create: async (data) => {
        createdAlerts.push(data);
        return data;
    }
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
        round: 3,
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
const {
    buildChronologicalHistory,
    buildHistoryTooltipHtml,
    formatTurnContext,
    getActionGlyph,
    getCombatantDisplayName,
    getHistoryTabs
} = await import("../src/ActionHistoryService.ts");
const { ComplexActionEngine } = await import("../src/complexActions/ComplexActionEngine.ts");
const { ComplexActionFormatter } = await import("../src/complexActions/ComplexActionFormatter.ts");

ComplexActionEngine.registerFormatter((s) => ComplexActionFormatter.toString(s));

function makeCombatant({ id, name, actorId, quickened = false }) {
    const flags = { [SCOPE]: { isQuickenedSnapshot: quickened } };
    const conditions = quickened ? [{ slug: "quickened", name: "Quickened", system: { rules: [] } }] : [];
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
        system: { attributes: { hp: { value: 30, max: 30 } } }
    };
    return {
        id,
        name,
        actorId,
        actor,
        flags,
        getFlag(scope, key) {
            return this.flags[scope]?.[key];
        },
        async setFlag(scope, key, val) {
            if (!this.flags[scope]) this.flags[scope] = {};
            this.flags[scope][key] = val;
        },
        async update(data) {
            for (const [k, v] of Object.entries(data)) {
                if (k.startsWith(`flags.${SCOPE}.`)) {
                    const sub = k.slice(`flags.${SCOPE}.`.length);
                    this.flags[SCOPE][sub] = v;
                }
            }
        }
    };
}

// 1. Reaction Context Formatting
assert.equal(
    formatTurnContext({ activeActorName: "Swftar", round: 3 }),
    "Used during Swftar's turn in Round 3"
);
assert.equal(
    formatTurnContext({ round: 3 }),
    "Used in Round 3"
);
assert.equal(
    formatTurnContext(undefined, 3),
    "Used in Round 3"
);
assert.equal(
    formatTurnContext({ activeActorName: "Swftar" }),
    "Used during Swftar's turn"
);
assert.equal(formatTurnContext(), "");

// 2. Empty state tooltip
const emptyCombatant = makeCombatant({ id: "c-empty", name: "Albino", actorId: "a-empty" });
assert.deepEqual(buildChronologicalHistory(emptyCombatant), []);
assert.ok(buildHistoryTooltipHtml([]).includes("No actions logged this turn"));

// 3. Chronological ordering across mixed standard, free, and reaction actions
const albino = makeCombatant({ id: "c-albino", name: "Albino", actorId: "a-albino" });
const swftar = makeCombatant({ id: "c-swftar", name: "Swftar", actorId: "a-swftar" });
globalThis.game.combat.combatants = [albino, swftar];
globalThis.game.combat.combatant = albino;
globalThis.game.combat.round = 3;

await ActionManager.addAction(albino, {
    msgId: "msg-stride",
    label: "Stride (25 ft)",
    type: "action",
    cost: 1,
    isQuickenedEligible: true,
    category: "move",
    linkedMessages: []
});

await ActionManager.addAction(albino, {
    msgId: "msg-quickened-casting",
    label: "Quickened Casting",
    slug: "quickened-casting",
    type: "action",
    cost: 0,
    isQuickenedEligible: false,
    category: "feat",
    linkedMessages: []
});

await ActionManager.addAction(albino, {
    msgId: "msg-fireball",
    label: "Fireball",
    type: "action",
    cost: 2,
    isQuickenedEligible: false,
    category: "spell",
    linkedMessages: []
});

// Switch active turn to Swftar, then Albino uses a Reaction
globalThis.game.combat.combatant = swftar;
await ActionManager.addAction(albino, {
    msgId: "msg-shield-block",
    label: "Shield Block",
    type: "reaction",
    cost: 1,
    isQuickenedEligible: false,
    category: "reaction",
    linkedMessages: []
});

const history = buildChronologicalHistory(albino, { isGM: true, canModify: true });
assert.equal(history.length, 4);
assert.deepEqual(
    history.map(h => [h.sequenceLabel, h.glyph, h.costType, h.label]),
    [
        ["1.", "A", "action", "Stride (25 ft)"],
        ["2.", "F", "free", "Quickened Casting"],
        ["3.", "A", "action", "Fireball"], // Reduced from 2 to 1 by Quickened Casting!
        ["4.", "R", "reaction", "Shield Block"]
    ]
);
assert.equal(history[3].turnContextText, "Used during Swftar's turn in Round 3");
assert.equal(history[3].round, 3);
assert.equal(history[0].id, "msg-stride");

const tooltipHtml = buildHistoryTooltipHtml(history);
assert.ok(tooltipHtml.includes(">A<") && tooltipHtml.includes("Stride (25 ft)"));
assert.ok(tooltipHtml.includes(">F<") && tooltipHtml.includes("Quickened Casting"));
assert.ok(tooltipHtml.includes(">R<") && tooltipHtml.includes("Shield Block"));
assert.ok(tooltipHtml.includes("Used during Swftar&#39;s turn in Round 3"));

// 4. Undoing a Free Action (Quickened Casting) updates spell cost & skips overspend alert!
createdAlerts.length = 0;
await ActionManager.removeAction(albino, "msg-quickened-casting");

const historyAfterUndo = buildChronologicalHistory(albino, { isGM: true, canModify: true });
assert.equal(historyAfterUndo.length, 3);
assert.deepEqual(
    historyAfterUndo.map(h => [h.sequenceLabel, h.glyph, h.label]),
    [
        ["1.", "A", "Stride (25 ft)"],
        ["2.", "D", "Fireball"], // Restored to 2 actions (combined D glyph)!
        ["3.", "R", "Shield Block"]
    ]
);
assert.equal(createdAlerts.length, 0, "Undoing Quickened Casting must NOT trigger overspend alerts");

// 5. Nested Complex Actions indentation (Double Slice + nested complex action)
const fighter = makeCombatant({ id: "c-fighter", name: "Valeros", actorId: "a-fighter" });
globalThis.game.combat.combatant = fighter;
await fighter.setFlag(SCOPE, "log", [
    {
        id: "msg-ds",
        msgId: "msg-ds",
        label: "Double Slice - Complete",
        type: "action",
        cost: 2,
        isQuickenedEligible: false,
        category: "feat",
        linkedMessages: [],
        ComplexActionState: {
            activitySlug: "double-slice",
            parentMessageId: "msg-ds",
            completedBy: "msg-s2",
            leaves: {},
            orderedActivityChildActions: [
                {
                    id: "msg-s1",
                    msgId: "msg-s1",
                    label: "Strike (Longsword)",
                    type: "action",
                    cost: 1,
                    isQuickenedEligible: false,
                    category: "attack",
                    linkedMessages: [],
                    ComplexActionState: {
                        activitySlug: "double-slice",
                        parentMessageId: "msg-s1",
                        completedBy: "msg-nested",
                        leaves: {},
                        orderedActivityChildActions: [
                            {
                                id: "msg-nested",
                                msgId: "msg-nested",
                                label: "Nested Sub-Strike",
                                type: "action",
                                cost: 1,
                                isQuickenedEligible: false,
                                category: "attack",
                                linkedMessages: []
                            }
                        ]
                    }
                },
                {
                    id: "msg-s2",
                    msgId: "msg-s2",
                    label: "Strike (Shortsword)",
                    type: "action",
                    cost: 1,
                    isQuickenedEligible: false,
                    category: "attack",
                    linkedMessages: []
                }
            ]
        }
    }
]);

const nestedHistory = buildChronologicalHistory(fighter, { isGM: true, canModify: true });
assert.equal(nestedHistory.length, 4);
assert.deepEqual(
    nestedHistory.map(h => [h.depth, h.sequenceLabel, h.label]),
    [
        [0, "1.", "Double Slice"],
        [1, "", "Double Slice"],
        [2, "", "Nested Sub-Strike"],
        [1, "", "Strike (Shortsword)"]
    ]
);

const nestedTooltip = buildHistoryTooltipHtml(nestedHistory);
assert.ok(nestedTooltip.includes("padding-left: 14px;"));
assert.ok(nestedTooltip.includes("padding-left: 28px;"));

// Verify glyph helper for 3-action (combined T glyph)
assert.equal(getActionGlyph("action", 3), "T");

// Verify combatant/token name is preferred over actor.name
assert.equal(
    getCombatantDisplayName({ name: "Albino", actor: { name: "Platero McCleod" } }),
    "Albino"
);
assert.equal(getHistoryTabs(albino).length, 0, "No tabs rendered when combatant has no subordinates");

// 6. Monotonic seq assignment across interleaved master & subordinate actions (including synchronous back-to-back calls)
mockSettingsStore.set(`${SCOPE}.enableMountsTracking`, true);
globalThis.game.modules.get = (id) => id === "Rideable" ? { active: true } : { active: false };

const master = makeCombatant({ id: "c-master", name: "Valeros", actorId: "a-master" });
const mountActor = {
    id: "a-mount",
    name: "Gutter Mount",
    isOwner: true,
    ownership: { default: 3 },
    hasCondition: () => false,
    itemTypes: { condition: [], feat: [], effect: [] },
    items: { filter: () => [], some: () => false },
    system: { attributes: { hp: { value: 25, max: 25 } } }
};
const mountTokenDoc = {
    id: "tok-mount",
    uuid: "Scene.scene1.Token.tok-mount",
    name: "Gutter Mount",
    actor: mountActor,
    texture: { src: "mount.png" },
    flags: { Rideable: { RidersFlag: ["Scene.scene1.Token.tok-master"] } },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; }
};
const masterTokenDoc = {
    id: "tok-master",
    uuid: "Scene.scene1.Token.tok-master",
    name: "Valeros",
    actor: master.actor,
    flags: {}
};
master.token = masterTokenDoc;
master.tokenId = "tok-master";

const sceneTokens = [masterTokenDoc, mountTokenDoc];
globalThis.game.scenes.active = {
    tokens: {
        contents: sceneTokens,
        get: (id) => sceneTokens.find(t => t.id === id),
        [Symbol.iterator]: () => sceneTokens[Symbol.iterator]()
    }
};

globalThis.game.combat.combatants = [master];
const { SummonManager } = await import("../src/summons/index.ts");
const minionLogHolder = SummonManager.getOrCreateVirtualCombatant(mountTokenDoc, master);
globalThis.game.combat.combatant = master;

// Fire synchronous back-to-back calls before DB writes resolve
await Promise.all([
    ActionManager.addAction(master, {
        msgId: "seq-1",
        label: "Command an Animal",
        type: "action",
        cost: 1,
        isQuickenedEligible: false,
        category: "action",
        linkedMessages: []
    }),
    ActionManager.addAction(minionLogHolder, {
        msgId: "seq-2",
        label: "Stride: 30ft",
        slug: "stride",
        type: "action",
        cost: 1,
        isQuickenedEligible: true,
        category: "move",
        linkedMessages: []
    }),
    ActionManager.addAction(master, {
        msgId: "seq-3",
        label: "Strike (Longsword)",
        slug: "strike",
        type: "action",
        cost: 1,
        isQuickenedEligible: true,
        category: "attack",
        linkedMessages: []
    })
]);

const unified = buildChronologicalHistory(master, { isGM: true, canModify: true });
assert.equal(unified.length, 3);
assert.deepEqual(
    unified.map(u => [u.seq, u.sequenceLabel, u.showActorBadge, u.isCombinedSubordinateRow, u.actorName, u.label]),
    [
        [1, "1.", false, false, "Valeros", "Command an Animal"],
        [2, "2.", true, true, "Gutter Mount", "Stride: 30ft"],
        [3, "3.", false, false, "Valeros", "Strike (Longsword)"]
    ]
);

const tabs = getHistoryTabs(master, "combined");
assert.deepEqual(tabs.map(t => [t.id, t.label, t.isActive]), [
    ["combined", "Combined", true],
    ["master", "Valeros", false],
    ["minion-tok-mount", "Gutter Mount", false]
]);

const masterOnly = buildChronologicalHistory(master, { isGM: true, canModify: true, filter: "master" });
assert.deepEqual(masterOnly.map(m => m.msgId), ["seq-1", "seq-3"]);

// Subordinate scoped view filters to Gutter Mount's own action
const scopedMount = buildChronologicalHistory(minionLogHolder, { isGM: true, canModify: true });
assert.equal(scopedMount.length, 1);
assert.equal(scopedMount[0].label, "Stride: 30ft");
assert.equal(scopedMount[0].showActorBadge, false);

// Undo subordinate entry from unified timeline
await ActionManager.removeAction(minionLogHolder, "seq-2");
const unifiedAfterSubUndo = buildChronologicalHistory(master, { isGM: true, canModify: true });
assert.equal(unifiedAfterSubUndo.length, 2);
assert.deepEqual(unifiedAfterSubUndo.map(u => u.msgId), ["seq-1", "seq-3"]);

// 7. Cross-Actor Activity: Cavalier's Charge (Mount Stride 40ft -> Rider Strike -> Mount Stride 20ft)
await ActionManager.handleStartOfTurn(master);
await minionLogHolder.setFlag(SCOPE, "log", []);

await ActionManager.addAction(master, {
    msgId: "cav-1",
    slug: "cavalier's-charge",
    label: "Cavalier's Charge",
    type: "action",
    cost: 2,
    isQuickenedEligible: false,
    category: "action",
    linkedMessages: []
});

// Mount Stride 1 (claimed into Cavalier's Charge, NOT mount's separate log)
await ActionManager.addAction(minionLogHolder, {
    msgId: "cav-mount-1",
    slug: "stride",
    label: "Stride: 40ft",
    type: "action",
    cost: 1,
    isQuickenedEligible: true,
    category: "move",
    linkedMessages: []
});

// Rider Strike
await ActionManager.addAction(master, {
    msgId: "cav-rider-strike",
    slug: "strike",
    label: "Melee Strike",
    type: "action",
    cost: 1,
    isQuickenedEligible: true,
    category: "attack",
    linkedMessages: []
});

// Mount Stride 2
await ActionManager.addAction(minionLogHolder, {
    msgId: "cav-mount-2",
    slug: "stride",
    label: "Stride: 20ft",
    type: "action",
    cost: 1,
    isQuickenedEligible: true,
    category: "move",
    linkedMessages: []
});

assert.equal((minionLogHolder.getFlag(SCOPE, "log") || []).length, 0, "Mount's separate log remains empty during Cavalier's Charge");

const cavUnified = buildChronologicalHistory(master, { isGM: true, canModify: true });
assert.equal(cavUnified.length, 4);
assert.deepEqual(
    cavUnified.map(h => [h.depth, h.showActorBadge, h.actorName, h.label]),
    [
        [0, false, "Valeros", "Cavalier's Charge"],
        [1, true, "Gutter Mount", "Stride: 40ft"],
        [1, false, "Valeros", "Melee Strike"],
        [1, true, "Gutter Mount", "Stride: 20ft"]
    ]
);

// Subordinate scoped view includes Cavalier's Charge parent + Gutter Mount's child Strides
const cavScoped = buildChronologicalHistory(minionLogHolder, { isGM: true, canModify: true });
assert.equal(cavScoped.length, 3);
assert.deepEqual(
    cavScoped.map(h => [h.depth, h.label]),
    [
        [0, "Cavalier's Charge"],
        [1, "Stride: 40ft"],
        [1, "Stride: 20ft"]
    ]
);

// Undoing a cross-actor child action from the subordinate row removes it from master's Cavalier's Charge
await ActionManager.removeAction(minionLogHolder, "cav-mount-2");
const cavAfterUndo = buildChronologicalHistory(master, { isGM: true, canModify: true });
assert.equal(cavAfterUndo.length, 3);
assert.deepEqual(cavAfterUndo.map(h => h.msgId), ["cav-1", "cav-mount-1", "cav-rider-strike"]);

// 8. System condition drain (Slowed 1) gets monotonic seq=1 at start of turn and stays anchored at #1
const slowedMaster = makeCombatant({ id: "c-slowed", name: "SlowedHero", actorId: "a-slowed" });
slowedMaster.actor.hasCondition = (slug) => slug === "slowed";
slowedMaster.actor.itemTypes.condition = [{ slug: "slowed", name: "Slowed", value: 1 }];
globalThis.game.combat.combatant = slowedMaster;

await ActionManager.handleStartOfTurn(slowedMaster);
await ActionManager.addAction(slowedMaster, {
    msgId: "slow-act-1",
    label: "Stride: 25ft",
    slug: "stride",
    type: "action",
    cost: 1,
    isQuickenedEligible: true,
    category: "move",
    linkedMessages: []
});
await ActionManager.addAction(slowedMaster, {
    msgId: "slow-act-2",
    label: "Strike (Sword)",
    slug: "strike",
    type: "action",
    cost: 1,
    isQuickenedEligible: true,
    category: "attack",
    linkedMessages: []
});

const slowedHistory = buildChronologicalHistory(slowedMaster, { isGM: true, canModify: true });
assert.deepEqual(
    slowedHistory.map(h => [h.seq, h.sequenceLabel, h.label, h.canUndo]),
    [
        [1, "1.", "Slowed 1", false],
        [2, "2.", "Stride: 25ft", true],
        [3, "3.", "Strike (Sword)", true]
    ]
);
// Movement action msgId starting with move- is also not undoable from history window
await ActionManager.addAction(slowedMaster, {
    msgId: "move-tok-123",
    label: "Stride: 20ft",
    slug: "stride",
    type: "action",
    cost: 1,
    isQuickenedEligible: true,
    category: "move",
    linkedMessages: []
});
const slowedWithMove = buildChronologicalHistory(slowedMaster, { isGM: true, canModify: true });
assert.equal(slowedWithMove[3].canUndo, false, "Movement entries cannot be undone from history window");
assert.equal(unified[2].canUndo, true, "Top-level master Strike can be undone from history window");
assert.equal(nestedHistory[1].canUndo, false, "Nested child entries cannot be undone from history window");

// Top-level minion Strike has canUndo=true and can be undone from the history window
await ActionManager.addAction(minionLogHolder, {
    msgId: "minion-strike-1",
    label: "Strike (Jaws)",
    slug: "strike",
    type: "action",
    cost: 1,
    isQuickenedEligible: true,
    category: "attack",
    linkedMessages: []
});
const withMinionStrike = buildChronologicalHistory(master, { isGM: true, canModify: true });
const minionStrikeItem = withMinionStrike.find(i => i.msgId === "minion-strike-1");
assert.equal(minionStrikeItem?.canUndo, true, "Top-level minion Strike can be undone from history window");
await ActionManager.removeAction(minionLogHolder, "minion-strike-1");
assert.equal(buildChronologicalHistory(master, { isGM: true, canModify: true }).some(i => i.msgId === "minion-strike-1"), false);

// 9. Minions not listed in the combat tracker are hidden from tabs and history
mockSettingsStore.set(`${SCOPE}.enableMountsTracking`, false);
assert.equal(getHistoryTabs(master, "combined").length, 0, "Tabs hidden when minion is not listed in tracker");
const hiddenMinionHistory = buildChronologicalHistory(master, { isGM: true, canModify: true });
assert.ok(hiddenMinionHistory.every(h => !h.isSubordinate), "Unlisted minion actions are hidden");
mockSettingsStore.set(`${SCOPE}.enableMountsTracking`, true);

// 10. Reaction turnContext is shown only on top-level parent (Shield of Reckoning), not nested children (Shield Block / Glimpse of Redemption)
const champ = makeCombatant({ id: "c-champ", name: "Valeros", actorId: "a-champ" });
await champ.setFlag(SCOPE, "log", [
    {
        id: "sor-1",
        msgId: "sor-1",
        seq: 1,
        label: "Shield of Reckoning - Complete",
        type: "reaction",
        cost: 0,
        round: 140,
        turnContext: { activeActorName: "Swftar", round: 140 },
        isQuickenedEligible: false,
        category: "action",
        linkedMessages: [],
        ComplexActionState: {
            activitySlug: "shield-of-reckoning",
            parentMessageId: "sor-1",
            completedBy: "gor-1",
            leaves: {},
            orderedActivityChildActions: [
                {
                    id: "sb-1",
                    msgId: "sb-1",
                    seq: 2,
                    label: "Shield Block",
                    type: "reaction",
                    cost: 0,
                    round: 140,
                    turnContext: { activeActorName: "Swftar", round: 140 },
                    isQuickenedEligible: false,
                    category: "action",
                    linkedMessages: []
                },
                {
                    id: "gor-1",
                    msgId: "gor-1",
                    seq: 3,
                    label: "Glimpse of Redemption",
                    type: "reaction",
                    cost: 0,
                    round: 140,
                    turnContext: { activeActorName: "Swftar", round: 140 },
                    isQuickenedEligible: false,
                    category: "action",
                    linkedMessages: []
                }
            ]
        }
    }
]);

const sorHistory = buildChronologicalHistory(champ, { isGM: true, canModify: true });
assert.deepEqual(
    sorHistory.map(h => [h.depth, h.label, h.turnContextText]),
    [
        [0, "Shield of Reckoning", "Used during Swftar's turn in Round 140"],
        [1, "Shield Block", ""],
        [1, "Glimpse of Redemption", ""]
    ]
);

console.log("All action history tests passed!");
