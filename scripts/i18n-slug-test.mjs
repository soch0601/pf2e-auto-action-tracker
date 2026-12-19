import assert from "node:assert/strict";

// Tests for language-safe slug resolution (localization Phase 1).
// No DOM here, so the header-text fallback / subtype paths are not exercised; these cover the
// language-safe sources that should win before the header is ever consulted.

globalThis.fromUuidSync = (uuid) => (uuid === "Item.raise" ? { slug: "raise-a-shield" } : null);

const { getSlugFromMessage } = await import("../src/chatTypeDetectors/detectorUtilities.ts");
const { MovementManager } = await import("../src/MovementManager.ts").catch(() => ({}));

// German header text must not matter when system data has the slug
const germanFlavor = `<h4 class="action"><strong>Schild hochheben</strong></h4>`;

// 1. context.action wins
assert.equal(getSlugFromMessage({ flags: { pf2e: { context: { action: "Demoralize" } } }, flavor: germanFlavor }), "demoralize");

// 1b. context.action can be skipped
assert.equal(
    getSlugFromMessage({ item: { slug: "healing-potion" }, flags: { pf2e: { context: { action: "x" } } } }, "", { useContextAction: false }),
    "healing-potion"
);

// 2. item.slug
assert.equal(getSlugFromMessage({ item: { slug: "raise-a-shield" }, flavor: germanFlavor }), "raise-a-shield");

// 3. origin uuid -> item slug
assert.equal(getSlugFromMessage({ flags: { pf2e: { origin: { uuid: "Item.raise" } } }, flavor: germanFlavor }), "raise-a-shield");

// 4. roll options
assert.equal(
    getSlugFromMessage({ flags: { pf2e: { context: { options: ["self:level:3", "origin:item:slug:sudden-charge"] } } } }),
    "sudden-charge"
);
assert.equal(getSlugFromMessage({ flags: { pf2e: { context: { options: ["item:slug:seek"] } } } }), "seek");

// isStep helper (MovementManager may not import cleanly without Foundry globals)
if (MovementManager?.isStep) {
    assert.equal(MovementManager.isStep(5, 1, "stride", false), true);
    assert.equal(MovementManager.isStep(5, 1, "stride", true), false);
    assert.equal(MovementManager.isStep(10, 1, "stride", false), false);
    assert.equal(MovementManager.isStep(5, 1, "fly", false), false);
}

console.log("Localization slug resolution tests passed!");
