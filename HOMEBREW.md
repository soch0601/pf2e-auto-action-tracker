# Homebrew & Custom Complex Actions

PF2e Automated Action Tracker supports custom complex activities, overrides of built-in activities, and lightweight item-level flag overrides without modifying the module's source code.

---

## 1. GM JSON Configuration (No Code Required)

GMs can paste or upload a JSON array of `SpecialActivity` definitions directly in Foundry:

1. Open **Configure Settings → PF2E Automated Action Tracker → Configure Homebrew JSON**.
2. Paste a JSON array (or click **Upload JSON File** to load a `.json` file).
3. Click **Save Activities**.

Changes are stored in the world-scoped `homebrewComplexActions` setting and automatically re-validated. Invalid entries are skipped with a console and UI warning without crashing the tracker.

### Example JSON

```json
[
  {
    "schemaVersion": 1,
    "name": "Step & Strike",
    "slug": "step-and-strike",
    "childActions": [
      {
        "type": "ACTION",
        "properties": {
          "type": "move",
          "subtype": "step"
        }
      },
      {
        "type": "OPERATOR",
        "value": "THEN"
      },
      {
        "type": "ACTION",
        "properties": {
          "type": "attack",
          "subtype": "strike",
          "modifiers": ["deferMAP"]
        }
      }
    ]
  }
]
```

> **Tip:** Registering an existing built-in `slug` (such as `sudden-charge`) overrides the built-in definition. Removing it or clicking **Reset to Empty** restores the built-in definition.

---

## 2. `SpecialActivity` AST Schema

Each entry in the JSON array (or passed to the API) must match:

* **`schemaVersion`** *(optional)*: `1` (omitted defaults to `1`).
* **`name`** *(required)*: Non-empty display name.
* **`slug`** *(required)*: Non-empty lowercase kebab-case identifier (e.g., `"step-and-strike"`).
* **`childActions`** *(required)*: Non-empty array of `ACTION`, `OPERATOR`, and `GROUP` nodes.

### Node Types

#### `ACTION`
```ts
{
  type: "ACTION",
  id?: string,
  properties: {
    type: "move" | "attack" | "spell" | "consumable" | "skill" | "action" | "interact" | "any",
    subtype?: string,              // e.g. "stride", "step", "strike", "interact:reload"
    actorRole?: "summoner" | "eidolon" | "companion",
    minCost?: number,              // non-negative
    maxCost?: number,              // >= minCost
    minOccurrences?: number,       // non-negative (defaults to 1)
    maxOccurrences?: number,       // >= minOccurrences (defaults to 1)
    overrideParentCost?: number,   // non-negative
    overrideParentCostRules?: Array<{
      minCost: number,             // child action cost threshold (>=)
      overrideParentCost: number   // parent activity cost when threshold is met
    }>,
    modifiers?: Array<
      | "combineDamage"
      | "deferMAP"
      | "manualFinish"
      | "fixedMAP2"
      | "allowInterruption"
      | "mapIncrease2"
      | "actTogetherPartner"
    >
  }
}
```
Use `overrideParentCostRules` when an activity's parent cost scales with the child's measured/spent cost (for example, Sprint staying 2 actions for 1–4 Strides and bumping to 3 actions once cumulative Strides reach 5+):
```js
{
  type: "ACTION",
  properties: {
    type: "move",
    subtype: "stride",
    minCost: 1,
    maxCost: 6,
    overrideParentCostRules: [{ minCost: 5, overrideParentCost: 3 }],
    modifiers: ["allowInterruption", "manualFinish"]
  }
}
```

#### `OPERATOR`
```ts
{
  type: "OPERATOR",
  value: "AND" | "OR" | "THEN" | "XOR"
}
```
Operators must appear strictly between operands (no leading, trailing, lone, or adjacent operators).

#### `GROUP`
```ts
{
  type: "GROUP",
  value: Array<ActionNode | OperatorNode | GroupNode> // non-empty
}
```

---

## 3. Public API & Hook (World Scripts / Modules)

External modules and World Scripts can register activities programmatically.

### Public API (`game.modules.get("pf2e-auto-action-tracker").api`)

```js
const api = game.modules.get("pf2e-auto-action-tracker")?.api;

// Register one or an array of SpecialActivity definitions (v1 API: api.apiVersion === 1)
const result = api.registerActivities([
  {
    name: "Flurry of Blows (Homebrew)",
    slug: "flurry-of-blows",
    childActions: [
      {
        type: "ACTION",
        properties: {
          type: "attack",
          subtype: "strike",
          minOccurrences: 2,
          maxOccurrences: 2,
          modifiers: ["combineDamage"]
        }
      }
    ]
  }
]);

// Other helpers:
api.getActivity("flurry-of-blows");
api.getAllActivities();
api.validateSpecialActivity(entry); // -> { valid: boolean, errors: string[] }
```

### Registration Hook (`pf2e-auto-action-tracker.registerActivities`)

Fired during `ready` so third-party modules can inject definitions before combat begins:

```js
Hooks.on("pf2e-auto-action-tracker.registerActivities", (registry) => {
  registry.registerActivities({
    name: "Custom Rush",
    slug: "custom-rush",
    childActions: [
      { type: "ACTION", properties: { type: "move", subtype: "stride" } },
      { type: "OPERATOR", value: "THEN" },
      { type: "ACTION", properties: { type: "attack", subtype: "strike" } }
    ]
  });
});
```

### Layer Precedence
Definitions are resolved in order: **Built-in** → **API / Hook (`external`)** → **GM World Setting JSON (`setting`)**, so the GM's JSON configuration always takes final precedence.

---

## 4. Item-Level Flag Overrides

For simple homebrew feats or effects that only grant extra reactions or expand Quickened eligibility, you can set module flags directly on a PF2e `Item` document instead of writing an AST definition:

* **`flags.pf2e-auto-action-tracker.extraReactions`**:
  * Number: `1` (grants 1 unrestricted extra reaction slot)
  * Object: `{ grants: 1, allowedSlugs: ["reactive-strike", "shield-block"] }`
  * Array of objects for multiple reaction groups
* **`flags.pf2e-auto-action-tracker.quickenedSlugs`**:
  * Array of slugs: `["demoralize", "bon-mot"]` (or comma-separated string `"demoralize, bon-mot"`)
  * Allows those actions to consume a Quickened slot when the actor starts their turn Quickened.
