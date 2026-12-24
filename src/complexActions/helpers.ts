import type { ActionNode, ActionType, GroupNode } from './types.d.ts';

type SkillActionProps = Omit<ActionNode['properties'], 'type' | 'subtype'> & {
    actionType?: ActionType;
};

/**
 * Maps single-skill action slugs to their underlying Foundry skill check slug.
 * Supports both the legacy action card (e.g. `action:trip`) and direct `[[/act ...]]`
 * skill check rolls (e.g. `skill:athletics`).
 */
export const SINGLE_SKILL_ACTION_MAP = {
    'administer-first-aid': 'medicine',
    'battle-medicine': 'medicine',
    'bon-mot': 'diplomacy',
    'command-an-animal': 'nature',
    'conceal-an-object': 'stealth',
    'create-a-diversion': 'deception',
    'demoralize': 'intimidation',
    'disable-device': 'thievery',
    'disarm': 'athletics',
    'feint': 'deception',
    'force-open': 'athletics',
    'grapple': 'athletics',
    'hide': 'stealth',
    'lie': 'deception',
    'maneuver-in-flight': 'acrobatics',
    'palm-an-object': 'thievery',
    'pick-a-lock': 'thievery',
    'reposition': 'athletics',
    'seek': 'perception',
    'shove': 'athletics',
    'sneak': 'stealth',
    'steal': 'thievery',
    'treat-condition': 'medicine',
    'treat-poison': 'medicine',
    'trip': 'athletics',
    'tumble-through': 'acrobatics',
} as const;

export type SingleSkillActionSlug = keyof typeof SINGLE_SKILL_ACTION_MAP;

/**
 * Creates a GROUP node matching either the legacy action card (`action:<slug>`)
 * or a direct `[[/act ...]]` skill check (`skill:<skill>`).
 */
export function skillActionOrCheck(
    actionSlug: SingleSkillActionSlug,
    props: SkillActionProps = {}
): GroupNode {
    const { actionType = 'action', ...rest } = props;
    const skillSlug = SINGLE_SKILL_ACTION_MAP[actionSlug];
    return {
        type: 'GROUP',
        value: [
            { type: 'ACTION', properties: { type: actionType, subtype: actionSlug, ...rest } },
            { type: 'OPERATOR', value: 'XOR' },
            { type: 'ACTION', properties: { type: 'skill', subtype: skillSlug, ...rest } }
        ]
    };
}
