import assert from "node:assert/strict";

const { validateSpecialActivity } = await import("../src/complexActions/ComplexActionValidator.ts");
const { ComplexActionRegistry } = await import("../src/complexActions/ComplexActionRegistry.ts");
const { ComplexActionEngine } = await import("../src/complexActions/ComplexActionEngine.ts");
const { SPECIAL_ACTIVITIES } = await import("../src/complexActions/library.ts");
const { ActorManager } = await import("../src/ActorManager.ts");
const { SCOPE } = await import("../src/globals.ts");

// ============================================================================
// 1. Validator Tests: Valid Cases & Nested Groups
// ============================================================================

const validFlat = {
    name: "Homebrew Double Strike",
    slug: "homebrew-double-strike",
    childActions: [
        { type: "ACTION", properties: { type: "attack", subtype: "strike", modifiers: ["deferMAP"] } },
        { type: "OPERATOR", value: "THEN" },
        { type: "ACTION", properties: { type: "attack", subtype: "strike", minCost: 1, maxCost: 1 } }
    ]
};
assert.equal(validateSpecialActivity(validFlat).valid, true);
assert.equal(validateSpecialActivity({ ...validFlat, schemaVersion: 1 }).valid, true);
assert.equal(validateSpecialActivity({ ...validFlat, schemaVersion: 2 }).valid, false);

const validNestedGroups = {
    name: "Tactical Rush",
    slug: "tactical-rush-2",
    childActions: [
        {
            type: "GROUP",
            value: [
                { type: "ACTION", properties: { type: "move", subtype: "stride", minCost: 1, maxCost: 2 } },
                { type: "OPERATOR", value: "XOR" },
                {
                    type: "GROUP",
                    value: [
                        { type: "ACTION", properties: { type: "move", subtype: "step" } },
                        { type: "OPERATOR", value: "AND" },
                        { type: "ACTION", properties: { type: "action", subtype: "interact", minOccurrences: 0, maxOccurrences: 1 } }
                    ]
                }
            ]
        },
        { type: "OPERATOR", value: "THEN" },
        { type: "ACTION", properties: { type: "attack", subtype: "strike", modifiers: ["combineDamage", "allowInterruption"] } }
    ]
};
assert.equal(validateSpecialActivity(validNestedGroups).valid, true);

// Verify all built-in SPECIAL_ACTIVITIES (except legacy apostrophe slugs) pass strict validation
for (const activity of SPECIAL_ACTIVITIES) {
    if (activity.slug.includes("'")) continue;
    const res = validateSpecialActivity(activity);
    assert.equal(res.valid, true, `Built-in "${activity.slug}" failed validation: ${res.errors.join("; ")}`);
}

// ============================================================================
// 2. Validator Tests: Top-Level & AST Failures
// ============================================================================

assert.equal(validateSpecialActivity(null).valid, false);
assert.equal(validateSpecialActivity([]).valid, false);
assert.equal(validateSpecialActivity({ name: "", slug: "valid-slug", childActions: validFlat.childActions }).valid, false);
assert.equal(validateSpecialActivity({ name: "Test", slug: "Not_Kebab", childActions: validFlat.childActions }).valid, false);
assert.equal(validateSpecialActivity({ name: "Test", slug: "-leading-dash", childActions: validFlat.childActions }).valid, false);
assert.equal(validateSpecialActivity({ name: "Test", slug: "empty-actions", childActions: [] }).valid, false);

// Malformed operator placement
const leadingOperator = {
    name: "Leading Op",
    slug: "leading-op",
    childActions: [
        { type: "OPERATOR", value: "AND" },
        { type: "ACTION", properties: { type: "attack" } }
    ]
};
assert.equal(validateSpecialActivity(leadingOperator).valid, false);

const trailingOperator = {
    name: "Trailing Op",
    slug: "trailing-op",
    childActions: [
        { type: "ACTION", properties: { type: "attack" } },
        { type: "OPERATOR", value: "THEN" }
    ]
};
assert.equal(validateSpecialActivity(trailingOperator).valid, false);

const loneOperator = {
    name: "Lone Op",
    slug: "lone-op",
    childActions: [
        { type: "OPERATOR", value: "OR" }
    ]
};
assert.equal(validateSpecialActivity(loneOperator).valid, false);

const adjacentOperators = {
    name: "Adjacent Ops",
    slug: "adjacent-ops",
    childActions: [
        { type: "ACTION", properties: { type: "move" } },
        { type: "OPERATOR", value: "AND" },
        { type: "OPERATOR", value: "THEN" },
        { type: "ACTION", properties: { type: "attack" } }
    ]
};
assert.equal(validateSpecialActivity(adjacentOperators).valid, false);

const malformedGroupOperator = {
    name: "Bad Group Op",
    slug: "bad-group-op",
    childActions: [
        {
            type: "GROUP",
            value: [
                { type: "ACTION", properties: { type: "move" } },
                { type: "OPERATOR", value: "XOR" }
            ]
        }
    ]
};
assert.equal(validateSpecialActivity(malformedGroupOperator).valid, false);

const emptyGroup = {
    name: "Empty Group",
    slug: "empty-group",
    childActions: [
        { type: "GROUP", value: [] }
    ]
};
assert.equal(validateSpecialActivity(emptyGroup).valid, false);

const invalidOperatorValue = {
    name: "Bad Op Value",
    slug: "bad-op-value",
    childActions: [
        { type: "ACTION", properties: { type: "move" } },
        { type: "OPERATOR", value: "NAND" },
        { type: "ACTION", properties: { type: "attack" } }
    ]
};
assert.equal(validateSpecialActivity(invalidOperatorValue).valid, false);

// Out-of-range cost/occurrence bounds & invalid properties
const costInverted = {
    name: "Inverted Cost",
    slug: "inverted-cost",
    childActions: [
        { type: "ACTION", properties: { type: "spell", minCost: 3, maxCost: 1 } }
    ]
};
assert.equal(validateSpecialActivity(costInverted).valid, false);

const negativeCost = {
    name: "Negative Cost",
    slug: "negative-cost",
    childActions: [
        { type: "ACTION", properties: { type: "spell", minCost: -1 } }
    ]
};
assert.equal(validateSpecialActivity(negativeCost).valid, false);

const occurrencesInverted = {
    name: "Inverted Occurrences",
    slug: "inverted-occ",
    childActions: [
        { type: "ACTION", properties: { type: "attack", minOccurrences: 2, maxOccurrences: 1 } }
    ]
};
assert.equal(validateSpecialActivity(occurrencesInverted).valid, false);

const negativeOccurrences = {
    name: "Negative Occurrences",
    slug: "negative-occ",
    childActions: [
        { type: "ACTION", properties: { type: "attack", minOccurrences: -1 } }
    ]
};
assert.equal(validateSpecialActivity(negativeOccurrences).valid, false);

const invalidActionType = {
    name: "Bad Action Type",
    slug: "bad-action-type",
    childActions: [
        { type: "ACTION", properties: { type: "teleport" } }
    ]
};
assert.equal(validateSpecialActivity(invalidActionType).valid, false);

const invalidModifier = {
    name: "Bad Modifier",
    slug: "bad-modifier",
    childActions: [
        { type: "ACTION", properties: { type: "attack", modifiers: ["notARealModifier"] } }
    ]
};
assert.equal(validateSpecialActivity(invalidModifier).valid, false);

// ============================================================================
// 3. Registry, Override, Graceful Failure & World-Setting JSON Reload Tests
// ============================================================================

ComplexActionRegistry.clearCustomActivities();

const capturedWarnings = [];
const capturedUiWarnings = [];
const origWarn = console.warn;
console.warn = (...args) => capturedWarnings.push(args.join(" "));
globalThis.ui = {
    notifications: {
        warn: (msg) => capturedUiWarnings.push(msg)
    }
};

try {
    // Mixed valid + invalid batch via API
    const batchResult = ComplexActionRegistry.registerActivities([validFlat, trailingOperator], { source: "api" });
    assert.deepEqual(batchResult.registered, ["homebrew-double-strike"]);
    assert.equal(batchResult.rejected.length, 1);
    assert.equal(batchResult.rejected[0].slug, "trailing-op");
    assert.ok(capturedWarnings.some(w => w.includes("trailing-op")));
    assert.ok(capturedUiWarnings.some(w => w.includes("trailing-op")));
    assert.equal(ComplexActionRegistry.get("homebrew-double-strike")?.name, "Homebrew Double Strike");
    assert.equal(ComplexActionRegistry.get("trailing-op"), undefined);

    // Override an existing built-in slug ("sudden-charge") via setting layer
    const customSuddenCharge = {
        name: "Homebrew Sudden Charge",
        slug: "sudden-charge",
        childActions: [
            { type: "ACTION", properties: { type: "move", subtype: "stride" } },
            { type: "OPERATOR", value: "THEN" },
            { type: "ACTION", properties: { type: "attack", subtype: "strike" } }
        ]
    };

    const settingRes = ComplexActionRegistry.reloadFromSettings(JSON.stringify([customSuddenCharge, costInverted]));
    assert.deepEqual(settingRes.registered, ["sudden-charge"]);
    assert.equal(settingRes.rejected.length, 1);
    assert.equal(ComplexActionRegistry.get("sudden-charge")?.name, "Homebrew Sudden Charge");

    // Verify ComplexActionEngine uses the overridden definition
    const started = ComplexActionEngine.maybeStart("sudden-charge", "msg-parent", null);
    assert.ok(started);
    assert.equal(Object.keys(started.leaves).length, 2);

    // Verify clearing/updating settings restores built-in without removing API registrations
    ComplexActionRegistry.reloadFromSettings("[]");
    assert.equal(ComplexActionRegistry.get("sudden-charge")?.name, "Sudden Charge");
    assert.equal(ComplexActionRegistry.get("homebrew-double-strike")?.name, "Homebrew Double Strike");

    // Verify malformed JSON string does not crash and emits warnings
    const prevWarnCount = capturedWarnings.length;
    const badJsonRes = ComplexActionRegistry.reloadFromSettings("{not valid json");
    assert.equal(badJsonRes.registered.length, 0);
    assert.equal(badJsonRes.rejected.length, 1);
    assert.ok(capturedWarnings.length > prevWarnCount);
} finally {
    console.warn = origWarn;
    delete globalThis.ui;
    ComplexActionRegistry.clearCustomActivities();
}

// ============================================================================
// 4. Item-Level Flag Overrides (extraReactions & quickenedSlugs)
// ============================================================================

const mockCombatant = {
    id: "comb-1",
    getFlag: (scope, key) => (scope === SCOPE && key === "isQuickenedSnapshot") ? true : false,
    actor: {
        system: { resources: { reactions: { max: 1 } } },
        hasCondition: (slug) => slug === "quickened",
        items: [
            {
                id: "item-1",
                name: "Homebrew Reflexes",
                slug: "homebrew-reflexes",
                flags: {
                    [SCOPE]: {
                        extraReactions: { grants: 1, allowedSlugs: ["shield-block"] },
                        quickenedSlugs: ["demoralize", "bon-mot"]
                    }
                }
            },
            {
                id: "item-2",
                name: "Unrestricted Bonus Reaction",
                slug: "unrestricted-bonus-reaction",
                flags: {
                    [SCOPE]: {
                        extraReactions: 1
                    }
                }
            }
        ]
    }
};

// quickenedSlugs flag extends Quickened eligibility
assert.equal(ActorManager.isActionQuickenedEligible(mockCombatant, "demoralize"), true);
assert.equal(ActorManager.isActionQuickenedEligible(mockCombatant, "bon-mot"), true);
assert.equal(ActorManager.isActionQuickenedEligible(mockCombatant, "trip"), false);

// extraReactions flag grants 1 base + 1 restricted + 1 unrestricted = 3 reaction slots
const reactionSlots = ActorManager.getSlots(mockCombatant, "reaction");
assert.equal(reactionSlots.length, 3);

const reactionLogs = [
    { msgId: "r1", type: "reaction", slug: "shield-block", cost: 0 },
    { msgId: "r2", type: "reaction", slug: "reactive-strike", cost: 0 },
    { msgId: "r3", type: "reaction", slug: "counterspell", cost: 0 }
];
const alloc = ActorManager.allocateSlots(mockCombatant, reactionLogs, "reaction");
assert.equal(alloc.overspent.length, 0);
assert.equal(alloc.slots.filter(s => s.spentBy).length, 3);

console.log("All homebrew complex action tests passed!");
