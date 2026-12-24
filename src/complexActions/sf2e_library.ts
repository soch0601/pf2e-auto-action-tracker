import type { SpecialActivity } from './types.d.ts';
import { skillActionOrCheck } from './helpers.ts';

export const SF2E_SPECIAL_ACTIVITIES: SpecialActivity[] = [
    {
        name: '360 No Scope',
        slug: '360-no-scope',
        childActions: [
            { type: 'ACTION', properties: { type: 'action', subtype: 'parkour', modifiers: ['allowInterruption'] } },
            { type: 'OPERATOR', value: 'AND' },
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike' } }
        ]
    },
    {
        name: 'Aerial Dash',
        slug: 'aerial-dash',
        childActions: [
            { type: 'ACTION', properties: { type: 'move', subtype: 'fly', minCost: 1, maxCost: 4, modifiers: ['manualFinish'] } }
        ]
    },
    {
        name: 'Binaric Assault',
        slug: 'binaric-assault',
        childActions: [
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', minOccurrences: 2, maxOccurrences: 2, modifiers: ['deferMAP'] } }
        ]
    },
    {
        name: 'Broadside Charge',
        slug: 'broadside-charge',
        childActions: [
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', modifiers: ['deferMAP'] } },
            { type: 'OPERATOR', value: 'THEN' },
            { type: 'ACTION', properties: { type: 'move', minCost: 1, maxCost: 1 } },
            { type: 'OPERATOR', value: 'THEN' },
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', modifiers: ['deferMAP'] } }
        ]
    },
    {
        name: 'Bullet Dance',
        slug: 'bullet-dance',
        childActions: [
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride', minCost: 1, maxCost: 2, modifiers: ['allowInterruption', 'manualFinish'] } },
            { type: 'OPERATOR', value: 'AND' },
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', minOccurrences: 1, maxOccurrences: 3, modifiers: ['deferMAP', 'manualFinish'] } }
        ]
    },
    {
        name: 'Bullet Hell',
        slug: 'bullet-hell',
        childActions: [
            { type: 'ACTION', properties: { type: 'action', subtype: 'area-fire' } },
            { type: 'OPERATOR', value: 'XOR' },
            { type: 'ACTION', properties: { type: 'action', subtype: 'auto-fire' } }
        ]
    },
    {
        name: 'Clustered Shots',
        slug: 'clustered-shots',
        childActions: [
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', minOccurrences: 2, maxOccurrences: 2 } }
        ]
    },
    {
        name: 'Concentrated Shot',
        slug: 'concentrated-shot',
        childActions: [
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike' } }
        ]
    },
    {
        name: 'Coordinated Fire',
        slug: 'coordinated-fire',
        //TODO: How to give allies a reaction here?
        childActions: [
            { type: 'ACTION', properties: { type: 'action', subtype: 'area-fire' } },
            { type: 'OPERATOR', value: 'XOR' },
            { type: 'ACTION', properties: { type: 'action', subtype: 'auto-fire' } }
        ]
    },
    {
        name: 'Death Blossom',
        slug: 'death-blossom',
        childActions: [
            { type: 'ACTION', properties: { type: 'action', subtype: 'area-fire' } }
        ]
    },
    {
        name: 'Destructive Dash',
        slug: 'destructive-dash',
        childActions: [
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride' } }
        ]
    },
    {
        name: 'Disarming Shot',
        slug: 'disarming-shot',
        childActions: [
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', modifiers: ['deferMAP'] } },
            { type: 'OPERATOR', value: 'THEN' },
            skillActionOrCheck('disarm', { minOccurrences: 0, maxOccurrences: 1, modifiers: ['deferMAP'] })
        ]
    },
    {
        name: 'Double Tap',
        slug: 'double-tap',
        childActions: [
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', minOccurrences: 2, maxOccurrences: 2, modifiers: ['combineDamage'] } }
        ]
    },
    {
        name: 'Drill Rush',
        slug: 'drill-rush',
        childActions: [
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride' } },
            { type: 'OPERATOR', value: 'THEN' },
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike' } }
        ]
    },
    {
        name: 'Flicker Strike',
        slug: 'flicker-strike',
        childActions: [
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', modifiers: ['manualFinish'] } },
            { type: 'OPERATOR', value: 'THEN' },
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride' } },
            { type: 'OPERATOR', value: 'THEN' },
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', minOccurrences: 0, modifiers: ['manualFinish'] } }
        ]
    },
    {
        name: 'Hug the World',
        slug: 'hug-the-world',
        childActions: [
            skillActionOrCheck('grapple', { minOccurrences: 1, maxOccurrences: 25, modifiers: ['deferMAP', 'manualFinish'] }),
            { type: 'OPERATOR', value: 'XOR' },
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', minOccurrences: 1, maxOccurrences: 25, modifiers: ['deferMAP', 'manualFinish'] } }
        ]
    },
    // TODO: Support checking for the Quick Jump feat to reduce Launching Jump from 2 actions to 1.
    {
        name: 'Launching Jump',
        slug: 'launching-jump',
        childActions: [
            { type: 'ACTION', properties: { type: 'action', subtype: 'change-posture', minOccurrences: 0, maxOccurrences: 1 } },
            { type: 'OPERATOR', value: 'THEN' },
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride', minOccurrences: 0, maxOccurrences: 1 } },
            { type: 'OPERATOR', value: 'THEN' },
            {
                type: 'GROUP',
                value: [
                    { type: 'ACTION', properties: { type: 'action', subtype: 'high-jump', minOccurrences: 0, maxOccurrences: 1 } },
                    { type: 'OPERATOR', value: 'XOR' },
                    { type: 'ACTION', properties: { type: 'move', subtype: 'leap', minOccurrences: 0, maxOccurrences: 1 } }
                ]
            }
        ]
    },
    {
        name: 'Overwhelming Shot',
        slug: 'overwhelming-shot',
        childActions: [
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike' } }
        ]
    },
    {
        name: 'Parkour',
        slug: 'parkour',
        childActions: [
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride', minOccurrences: 0, maxOccurrences: 1, modifiers: ['manualFinish'] } },
            { type: 'OPERATOR', value: 'OR' },
            {
                type: 'GROUP', value: [
                    { type: 'ACTION', properties: { type: 'action', subtype: 'high-jump' } },
                    { type: 'OPERATOR', value: 'XOR' },
                    { type: 'ACTION', properties: { type: 'action', subtype: 'long-jump' } },
                ]
            }
        ]
    },
    {
        name: 'Rocket Jump',
        slug: 'rocket-jump',
        childActions: [
            { type: 'ACTION', properties: { type: 'action', subtype: 'area-fire' } },
            { type: 'OPERATOR', value: 'THEN' },
            { type: 'ACTION', properties: { type: 'move', subtype: 'leap', minOccurrences: 0, maxOccurrences: 1, modifiers: ['manualFinish'] } }
        ]
    },
    {
        name: 'Run Hot',
        slug: 'run-hot',
        childActions: [
            { type: 'ACTION', properties: { type: 'action', subtype: 'area-fire', minOccurrences: 2, maxOccurrences: 2 } }
        ]
    },
    {
        name: 'Running Shot',
        slug: 'running-shot',
        childActions: [
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride', modifiers: ['allowInterruption'] } },
            { type: 'OPERATOR', value: 'AND' },
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike' } }
        ]
    },
    {
        name: 'Shobhad Special',
        slug: 'shobhad-special',
        childActions: [
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike', minOccurrences: 1, maxOccurrences: 2, modifiers: ['manualFinish'] } }
        ]
    },
    {
        name: 'Shot on the Run',
        slug: 'shot-on-the-run',
        childActions: [
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride' } },
            { type: 'OPERATOR', value: 'THEN' },
            {
                type: 'GROUP',
                value: [
                    { type: 'ACTION', properties: { type: 'action', subtype: 'area-fire' } },
                    { type: 'OPERATOR', value: 'XOR' },
                    { type: 'ACTION', properties: { type: 'action', subtype: 'auto-fire' } }
                ]
            }
        ]
    },
    {
        name: 'Shoving Shot',
        slug: 'shoving-shot',
        childActions: [
            { type: 'ACTION', properties: { type: 'action', subtype: 'area-fire' } },
            { type: 'OPERATOR', value: 'XOR' },
            { type: 'ACTION', properties: { type: 'action', subtype: 'auto-fire' } }
        ]
    },
    {
        name: 'Sprint',
        slug: 'sprint',
        childActions: [
            {
                type: 'ACTION',
                properties: {
                    type: 'move',
                    subtype: 'stride',
                    minCost: 1,
                    maxCost: 6,
                    overrideParentCostRules: [{ minCost: 5, overrideParentCost: 3 }],
                    modifiers: ['allowInterruption', 'manualFinish']
                }
            }
        ]
    },
    {
        name: 'Stellar Rush',
        slug: 'stellar-rush',
        childActions: [
            //TODO add 10 movement speed here
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride', minCost: 1, maxCost: 2, modifiers: ['manualFinish'] } }
        ]
    },
    {
        name: 'Swooping Rescue',
        slug: 'swooping-rescue',
        childActions: [
            { type: 'ACTION', properties: { type: 'move', subtype: 'fly', minCost: 1, maxCost: 2, modifiers: ['allowInterruption', 'manualFinish'] } },
            { type: 'OPERATOR', value: 'AND' },
            skillActionOrCheck('grapple', { minOccurrences: 0, maxOccurrences: 1, modifiers: ['allowInterruption'] })
        ]
    },
    {
        name: 'Toppling Shot',
        slug: 'toppling-shot',
        childActions: [
            { type: 'ACTION', properties: { type: 'attack', subtype: 'strike' } }
        ]
    },
    {
        name: 'Trampling Stride',
        slug: 'trampling-stride',
        childActions: [
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride', minCost: 1, maxCost: 2, modifiers: ['manualFinish'] } }
        ]
    },
    {
        name: 'Underfoot Stampede',
        slug: 'underfoot-stampede',
        childActions: [
            { type: 'ACTION', properties: { type: 'move', subtype: 'stride', minCost: 1, maxCost: 2, modifiers: ['allowInterruption', 'manualFinish'] } },
            { type: 'OPERATOR', value: 'AND' },
            skillActionOrCheck('trip', { minOccurrences: 0, maxOccurrences: 1000, modifiers: ['deferMAP', 'allowInterruption', 'manualFinish'] })
        ]
    },
    {
        name: 'Whirling Swipe',
        slug: 'whirling-swipe',
        childActions: [
            { type: 'ACTION', properties: { type: 'action', subtype: 'area-fire' } }
        ]
    }
];
