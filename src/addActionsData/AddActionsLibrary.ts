import type { ExtraSlotDefinition } from "./types.d.ts";
import { translate } from "../i18n.ts";

export const AddActionsLibrary: Record<string, ExtraSlotDefinition> = {
    "quickened": {
        get name() { return translate("Slots.Quickened"); },
        slug: "quickened",
        type: "action",
        grants: 1,
        allowedSlugs: ["strike", "stride", "step", "interact", "sustain-a-spell"]
    },
    "tactical-reflexes": {
        get name() { return translate("Slots.TacticalReflexes"); },
        slug: "tactical-reflexes",
        type: "reaction",
        grants: 1,
        allowedSlugs: ["reactive-strike"]
    },
    "combat-reflexes": {
        get name() { return translate("Slots.CombatReflexes"); },
        slug: "combat-reflexes",
        type: "reaction",
        grants: 1,
        allowedSlugs: ["reactive-strike"]
    },
    "divine-reflexes": {
        get name() { return translate("Slots.DivineReflexes"); },
        slug: "divine-reflexes",
        type: "reaction",
        grants: 1,
        allowedSlugs: ["retributive-strike", "glimpse-of-redemption", "liberating-step", "iron-command", "selfish-shield", "destructive-vengeance"]
    },
    "esoteric-reflexes": {
        get name() { return translate("Slots.EsotericReflexes"); },
        slug: "esoteric-reflexes",
        type: "reaction",
        grants: 1,
        allowedSlugs: ["implements-interruption", "amulets-abeyance", "bells-disruption"]
    },
    "reaction-time": {
        name: "Reaction Time",
        slug: "reaction-time",
        type: "reaction",
        grants: 1,
        allowedSlugs: ["clang!", "clang", "intercept-attack", "not-so-fast!", "not-so-fast", "reactive-shield", "reactive-strike", "shield-block", "shield-from-arrows"]
    }
};
