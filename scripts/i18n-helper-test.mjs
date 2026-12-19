import assert from "node:assert/strict";

const { translate, hasTranslation, tSystem } = await import("../src/i18n.ts");

// 1. Without game initialized (fallback behavior)
assert.equal(translate("UI.TestKey"), "PF2E_ACTION_TRACKER.UI.TestKey");
assert.equal(translate("PF2E_ACTION_TRACKER.UI.TestKey"), "PF2E_ACTION_TRACKER.UI.TestKey");
assert.equal(translate("UI.Hello", { name: "World" }), "PF2E_ACTION_TRACKER.UI.Hello"); // fallback replaces {name} if present in string
assert.equal(tSystem("PF2E.Action.Strike", "Strike"), "Strike");
assert.equal(hasTranslation("UI.TestKey"), false);

// 2. With mock game.i18n
globalThis.game = {
    i18n: {
        localize(key) {
            const table = {
                "PF2E_ACTION_TRACKER.UI.Undo": "Undo",
                "PF2E_ACTION_TRACKER.Actions.strike": "Strike",
                "PF2E.Action.Strike": "Strike (System)",
            };
            return table[key] || key;
        },
        format(key, data) {
            if (key === "PF2E_ACTION_TRACKER.UI.Remaining") {
                return `${data.count} actions left`;
            }
            return key;
        },
        has(key) {
            return key === "PF2E_ACTION_TRACKER.UI.Undo" || key === "PF2E.Action.Strike";
        }
    }
};

assert.equal(translate("UI.Undo"), "Undo");
assert.equal(translate("PF2E_ACTION_TRACKER.UI.Undo"), "Undo");
assert.equal(translate("UI.Remaining", { count: 2 }), "2 actions left");
assert.equal(hasTranslation("UI.Undo"), true);
assert.equal(hasTranslation("UI.NonExistent"), false);
assert.equal(tSystem("PF2E.Action.Strike"), "Strike (System)");
assert.equal(tSystem("PF2E.Unknown", "Fallback Action"), "Fallback Action");

// 3. ComplexActionFormatter dynamic PF2e lookup test
const { ComplexActionFormatter } = await import("../src/complexActions/ComplexActionFormatter.ts");
const mockState = {
    activitySlug: "sudden-charge",
    parentMessageId: "msg-sc",
    completedBy: "msg-strike",
    leaves: {},
    orderedActivityChildActions: [],
    historyAnchorIndex: 0
};

// With PF2E.Actions.SuddenCharge present in mock
globalThis.game.i18n.has = (key) => key === "PF2E.Actions.SuddenCharge" || key === "PF2E_ACTION_TRACKER.ComplexActions.Status.Complete";
globalThis.game.i18n.localize = (key) => {
    if (key === "PF2E.Actions.SuddenCharge") return "Plötzlicher Ansturm"; // German translation
    if (key === "PF2E_ACTION_TRACKER.ComplexActions.Status.Complete") return "{activity} - Abgeschlossen";
    return key;
};
globalThis.game.i18n.format = (key, data = {}) => {
    const raw = globalThis.game.i18n.localize(key);
    return Object.entries(data).reduce(
        (acc, [k, v]) => acc.replace(new RegExp(`\\{${k}\\}`, "g"), String(v ?? "")),
        raw
    );
};

const formattedGerman = ComplexActionFormatter.toString(mockState);
assert.equal(formattedGerman, "Plötzlicher Ansturm - Abgeschlossen");

// 4. ComplexActionFormatter active and waiting status test with German locale
const mockActiveState = {
    activitySlug: "sudden-charge",
    parentMessageId: "msg-sc",
    leaves: {
        "0": {
            id: "0",
            type: "move",
            subtype: "stride",
            minOccurrences: 1,
            maxOccurrences: 2,
            satisfied: false,
            isClosed: false,
            childActions: []
        },
        "2": {
            id: "2",
            type: "attack",
            subtype: "strike",
            minOccurrences: 1,
            maxOccurrences: 1,
            satisfied: false,
            isClosed: false,
            childActions: []
        }
    },
    orderedActivityChildActions: [],
    historyAnchorIndex: 0
};

const germanDict = {
    "PF2E.Actions.SuddenCharge": "Plötzlicher Ansturm",
    "PF2E.Action.Stride": "Schreiten",
    "PF2E.Action.Strike": "Zuschlagen",
    "PF2E_ACTION_TRACKER.ComplexActions.Status.WaitingFor": "{activity} — Wartet auf:{requirements}",
    "PF2E_ACTION_TRACKER.ComplexActions.Status.ReadyToFinish": "{activity} — Bereit zum Abschließen",
    "PF2E_ACTION_TRACKER.ComplexActions.Connectors.Then": "dann",
    "PF2E_ACTION_TRACKER.ComplexActions.Connectors.And": "und",
    "PF2E_ACTION_TRACKER.ComplexActions.Connectors.Or": "oder"
};

globalThis.game.i18n.has = (key) => key in germanDict;
globalThis.game.i18n.localize = (key) => germanDict[key] ?? key;

const formattedActiveGerman = ComplexActionFormatter.toString(mockActiveState);
assert.ok(formattedActiveGerman.startsWith("Plötzlicher Ansturm — Wartet auf:"));
assert.ok(formattedActiveGerman.includes("Schreiten"));
assert.ok(formattedActiveGerman.includes("Zuschlagen"));
assert.ok(formattedActiveGerman.includes("dann"));

// 5. Ready to Finish banner test
const mockReadyState = {
    activitySlug: "sudden-charge",
    parentMessageId: "msg-sc",
    leaves: {
        "0": {
            id: "0",
            type: "move",
            subtype: "stride",
            minOccurrences: 1,
            maxOccurrences: 2,
            satisfied: true,
            isClosed: true,
            childActions: [{ msgId: "m1", label: "Schreiten", cost: 1 }]
        },
        "2": {
            id: "2",
            type: "attack",
            subtype: "strike",
            minOccurrences: 1,
            maxOccurrences: 1,
            satisfied: true,
            isClosed: true,
            childActions: [{ msgId: "m2", label: "Zuschlagen", cost: 1 }]
        }
    },
    orderedActivityChildActions: [],
    historyAnchorIndex: 0
};

const formattedReadyGerman = ComplexActionFormatter.toString(mockReadyState);
assert.equal(formattedReadyGerman, "Plötzlicher Ansturm — Bereit zum Abschließen");

console.log("i18n helper unit tests passed!");
