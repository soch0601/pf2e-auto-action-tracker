import assert from 'node:assert/strict';

import '../src/complexActions/ComplexActionFormatter.ts';
import { ComplexActionEngine } from '../src/complexActions/ComplexActionEngine.ts';
import {
    getSystemId,
    isSF2e,
    getSystemConfigKey,
    getSystemGlobalKey,
    getSystemFlagsNamespace,
    getSystemFlags,
    hasSystemFlagsUpdate,
    resolveSystemI18nKey
} from '../src/systemCompat.ts';
import { tSystem } from '../src/i18n.ts';
import { AttackDetector } from '../src/chatTypeDetectors/AttackDetector.ts';
import { SkillDetector } from '../src/chatTypeDetectors/SkillDetector.ts';
import { SpellDetector } from '../src/chatTypeDetectors/SpellDetector.ts';
import { ConsumableDetector } from '../src/chatTypeDetectors/ConsumableDetector.ts';
import { HardIgnoreDetector } from '../src/chatTypeDetectors/HardIgnoreDetector.ts';
import { SustainDetector } from '../src/chatTypeDetectors/SustainDetector.ts';
import { getInteractSubtype, getSlugFromMessage } from '../src/chatTypeDetectors/detectorUtilities.ts';
import { SCOPE } from '../src/globals.ts';

const prevGame = globalThis.game;
const prevConfig = globalThis.CONFIG;
const prevFromUuidSync = globalThis.fromUuidSync;

try {
    // 1. Default / PF2e mode
    globalThis.game = { system: { id: 'pf2e' }, pf2e: {} };
    globalThis.CONFIG = { PF2E: {} };

    assert.equal(getSystemId(), 'pf2e');
    assert.equal(isSF2e(), false);
    assert.equal(getSystemConfigKey(), 'PF2E');
    assert.equal(getSystemGlobalKey(), 'pf2e');
    assert.equal(getSystemFlagsNamespace(), 'pf2e');

    // 2. SF2e mode with SF2E config/global/i18n
    const sf2eStrings = {
        'SF2E.Actions.Stride': 'Stride',
        'SF2E.Actions.Interact.Subtitle.Reload': 'Reload'
    };
    globalThis.game = {
        system: { id: 'sf2e' },
        sf2e: {},
        i18n: {
            has: (k) => Object.prototype.hasOwnProperty.call(sf2eStrings, k),
            localize: (k) => sf2eStrings[k] ?? k
        }
    };
    globalThis.CONFIG = { SF2E: {} };

    assert.equal(getSystemId(), 'sf2e');
    assert.equal(isSF2e(), true);
    assert.equal(getSystemConfigKey(), 'SF2E');
    assert.equal(getSystemGlobalKey(), 'sf2e');
    assert.equal(getSystemFlagsNamespace(), 'sf2e');
    assert.equal(resolveSystemI18nKey('PF2E.Actions.Stride'), 'SF2E.Actions.Stride');
    assert.equal(resolveSystemI18nKey('PF2E.Actions.Unknown'), 'PF2E.Actions.Unknown');
    assert.equal(tSystem('PF2E.Actions.Stride'), 'Stride');
    assert.equal(getInteractSubtype('(Reload)'), 'reload');

    // 3. SF2e fallback if SF2e still aliases CONFIG.PF2E / game.pf2e
    globalThis.game = { system: { id: 'sf2e' }, pf2e: {} };
    globalThis.CONFIG = { PF2E: {} };
    assert.equal(getSystemConfigKey(), 'PF2E');
    assert.equal(getSystemGlobalKey(), 'pf2e');

    // 4. Flags extraction & update detection
    const sf2eMsg = { flags: { sf2e: { context: { type: 'attack-roll', action: 'strike' } } } };
    assert.deepEqual(getSystemFlags(sf2eMsg), { context: { type: 'attack-roll', action: 'strike' } });
    assert.equal(getSystemFlagsNamespace(sf2eMsg), 'sf2e');
    assert.equal(hasSystemFlagsUpdate({ flags: { sf2e: {} } }), true);
    assert.equal(hasSystemFlagsUpdate({ flags: { pf2e: {} } }), true);
    assert.equal(hasSystemFlagsUpdate({ whisper: [] }), false);

    // 5. Chat detectors with flags.sf2e
    assert.equal(AttackDetector.isType(sf2eMsg), true);
    assert.equal(AttackDetector.shouldBreak({ flags: { sf2e: { context: { type: 'damage-roll' } } } }), true);

    const skillMsg = {
        flags: {
            sf2e: {
                context: {
                    type: 'skill-check',
                    action: 'demoralize',
                    options: ['check:statistic:intimidation']
                }
            }
        }
    };
    assert.equal(SkillDetector.isType(skillMsg), true);
    assert.equal(SkillDetector.getDetails(skillMsg).slug, 'demoralize');

    const spellMsg = {
        item: { type: 'spell', name: 'Laser Bolt', slug: 'laser-bolt' },
        flags: {
            sf2e: { origin: { castRank: 1 } },
            [SCOPE]: { isExplicitUse: true }
        }
    };
    assert.equal(SpellDetector.shouldBreak(spellMsg), false);
    assert.equal(SpellDetector.isType(spellMsg), true);

    const consumableMsg = {
        item: { type: 'consumable', name: 'Medpatch', slug: 'medpatch' },
        flags: {
            sf2e: { origin: { type: 'consumable' } },
            [SCOPE]: { isExplicitUse: true }
        }
    };
    assert.equal(ConsumableDetector.shouldBreak(consumableMsg), false);
    assert.equal(ConsumableDetector.isType(consumableMsg), true);

    const sustainMsg = {
        flags: { sf2e: { origin: { slug: 'sustain-a-spell' } } }
    };
    assert.equal(SustainDetector.isType(sustainMsg), true);

    globalThis.fromUuidSync = () => ({ name: 'Test Item', system: { selfEffect: { uuid: 'Compendium.sf2e.effects.1' } } });
    const sf2eItemCard = {
        id: 'msg-1',
        content: '<div class="sf2e chat-card item-card"></div>',
        flags: { sf2e: { origin: { uuid: 'Item.abc' } } }
    };
    assert.equal(HardIgnoreDetector.shouldBreak(sf2eItemCard), true);

    assert.equal(getSlugFromMessage(sf2eMsg, ''), 'strike');

    // 6. Sprint multi-drag overrideParentCostRules
    const sprintState = ComplexActionEngine.maybeStart('sprint', 'msg-sprint', null);
    assert.ok(sprintState);
    const leaf = sprintState.leaves['0'];
    leaf.childActions.push({ msgId: 'm1', measuredCost: 2, cost: 0 });
    leaf.satisfied = true;
    assert.equal(ComplexActionEngine.getOverrideCost(sprintState), undefined);
    leaf.childActions[0] = { msgId: 'm2', measuredCost: 5, cost: 0 };
    assert.equal(ComplexActionEngine.getOverrideCost(sprintState), 3);

    // 7. Nested completable ComplexActionState (e.g. pivot-strike -> leap -> high-jump) allows THEN to proceed to strike
    const pivotState = ComplexActionEngine.maybeStart('pivot-strike', 'msg-pivot', null);
    assert.ok(pivotState);
    const highJumpState = ComplexActionEngine.maybeStart('high-jump', 'msg-hj', null);
    assert.ok(highJumpState);
    highJumpState.leaves['0'].childActions.push({ msgId: 'hj-stride', cost: 0 });
    highJumpState.leaves['0'].satisfied = true;
    highJumpState.leaves['2'].childActions.push({ msgId: 'hj-ath', cost: 0 });
    highJumpState.leaves['2'].satisfied = true;
    assert.equal(ComplexActionEngine.canComplete(highJumpState), true);
    assert.equal(highJumpState.completedBy, undefined);

    const leapState = ComplexActionEngine.maybeStart('leap', 'msg-leap', null);
    assert.ok(leapState);
    leapState.leaves['2-0'].childActions.push({ msgId: 'msg-hj', cost: 0, ComplexActionState: highJumpState });
    leapState.leaves['2-0'].satisfied = true;
    assert.equal(ComplexActionEngine.canComplete(leapState), true);
    assert.equal(leapState.completedBy, undefined);

    pivotState.leaves['0'].childActions.push({ msgId: 'msg-leap', cost: 0, ComplexActionState: leapState });
    pivotState.leaves['0'].satisfied = true;
    pivotState.orderedActivityChildActions.push({ msgId: 'msg-leap', cost: 0, ComplexActionState: leapState });

    const strikeEval = ComplexActionEngine.evaluate(
        pivotState,
        { type: 'attack', slug: 'strike', cost: 1, action: { msgId: 'msg-strike', cost: 1, slug: 'strike', label: 'Strike' } },
        {}
    );
    assert.equal(strikeEval.claimed, true);
    assert.equal(strikeEval.newState.leaves['2'].childActions.length, 1);
    assert.ok(strikeEval.newState.leaves['0'].childActions[0].ComplexActionState.completedBy);

    // 8. skillActionOrCheck supports both legacy action cards (action:<slug>) and direct [[/act]] skill checks (skill:<skill>)
    const stampedeStateA = ComplexActionEngine.maybeStart('underfoot-stampede', 'msg-us-a', null);
    assert.ok(stampedeStateA);
    const stampedeActionTrip = ComplexActionEngine.evaluate(
        stampedeStateA,
        { type: 'action', slug: 'trip', cost: 1, action: { msgId: 'msg-trip-card', cost: 1, slug: 'trip', label: 'Trip' } },
        {}
    );
    assert.equal(stampedeActionTrip.claimed, true);

    const stampedeStateB = ComplexActionEngine.maybeStart('underfoot-stampede', 'msg-us-b', null);
    assert.ok(stampedeStateB);
    const stampedeSkillCheck = ComplexActionEngine.evaluate(
        stampedeStateB,
        { type: 'skill', slug: 'athletics', cost: 1, action: { msgId: 'msg-trip-roll', cost: 1, slug: 'athletics', label: 'Trip (Athletics Check)' } },
        {}
    );
    assert.equal(stampedeSkillCheck.claimed, true);

    // XOR closes the other branch once one is claimed (e.g. disarming-shot: strike -> disarm OR athletics)
    const disarmShotState = ComplexActionEngine.maybeStart('disarming-shot', 'msg-ds', null);
    assert.ok(disarmShotState);
    const dsStrike = ComplexActionEngine.evaluate(
        disarmShotState,
        { type: 'attack', slug: 'strike', cost: 1, action: { msgId: 'msg-ds-strike', cost: 1, slug: 'strike', label: 'Strike' } },
        {}
    );
    assert.equal(dsStrike.claimed, true);
    const dsSkill = ComplexActionEngine.evaluate(
        dsStrike.newState,
        { type: 'skill', slug: 'athletics', cost: 1, action: { msgId: 'msg-ds-ath', cost: 1, slug: 'athletics', label: 'Disarm (Athletics Check)' } },
        {}
    );
    assert.equal(dsSkill.claimed, true);
    assert.ok(dsSkill.newState.completedBy);

    console.log('All SF2e compatibility tests passed!');
} finally {
    globalThis.game = prevGame;
    globalThis.CONFIG = prevConfig;
    globalThis.fromUuidSync = prevFromUuidSync;
}
