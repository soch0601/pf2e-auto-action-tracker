import { ComplexActionRegistry } from "./ComplexActionRegistry.ts";
import type { ActiveActivityState, LeafState, GroupNode, ActionNode, OperatorNode, SpecialActivity } from "./types.d.ts";
import { ComplexActionEngine } from "./ComplexActionEngine.ts";
import { translate } from "../i18n.ts";
import { resolveSystemI18nKey } from "../systemCompat.ts";

export class ComplexActionFormatter {

    static toString(state: ActiveActivityState): string {
        const definition = ComplexActionRegistry.get(state.activitySlug);
        if (!definition) return "Unknown Activity";

        const activityName = ComplexActionFormatter._getActivityName(definition);

        if (state.completedBy) {
            return translate("ComplexActions.Status.Complete", { activity: activityName });
        }

        // Format top-level childActions
        const topLevelActiveChildren: { index: number; lines: string[] }[] = [];
        definition.childActions.forEach((child, idx) => {
            if (child.type !== 'OPERATOR') {
                const childLines = ComplexActionFormatter._formatNode(child, [idx], state);
                if (childLines.length > 0) {
                    topLevelActiveChildren.push({ index: idx, lines: childLines });
                }
            }
        });

        if (topLevelActiveChildren.length > 0) {
            const topLevelLines: string[] = [];
            for (let i = 0; i < topLevelActiveChildren.length; i++) {
                if (i > 0) {
                    const prevIdx = topLevelActiveChildren[i - 1].index;
                    const currIdx = topLevelActiveChildren[i].index;
                    let foundOp: "AND" | "OR" | "THEN" | "XOR" = 'AND';
                    const opNode = definition.childActions.find((v, index) =>
                        v.type === 'OPERATOR' && index > prevIdx && index < currIdx
                    );
                    if (opNode && opNode.type === 'OPERATOR') {
                        foundOp = opNode.value;
                    } else {
                        const generalOp = definition.childActions.find(v => v.type === 'OPERATOR');
                        if (generalOp && generalOp.type === 'OPERATOR') foundOp = generalOp.value;
                    }

                    const connectorType = (foundOp === 'THEN') ? 'Then' : (foundOp === 'OR' || foundOp === 'XOR') ? 'Or' : 'And';
                    const connectorText = translate(`ComplexActions.Connectors.${connectorType}`);

                    const opText = `&nbsp;&nbsp;&nbsp;&nbsp;<small><i>${connectorText}</i></small>`;
                    topLevelLines.push(opText);
                }
                topLevelLines.push(...topLevelActiveChildren[i].lines);
            }

            const goalText = topLevelLines.map(line => (line.startsWith(" ") || line.startsWith("&nbsp;")) ? `\n${line}` : `\n• ${line}`).join("");
            return translate("ComplexActions.Status.WaitingFor", { activity: activityName, requirements: goalText });
        }

        if (ComplexActionEngine.canComplete(state)) {
            return translate("ComplexActions.Status.ReadyToFinish", { activity: activityName });
        }

        return activityName;
    }

    private static _getActivityName(definition: SpecialActivity): string {
        const slug = definition.slug;

        // 1. Check if the active PF2e/SF2e system has a localized action key
        // Most base actions are mapped under PF2E.Actions.<PascalCase> (or SF2E.Actions.<PascalCase>)
        const pascalSlug = slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('');
        const systemActionKey = resolveSystemI18nKey(`PF2E.Actions.${pascalSlug}`);
        if (typeof game !== 'undefined' && (game as any)?.i18n?.has(systemActionKey)) {
            return (game as any).i18n.localize(systemActionKey);
        }

        // 2. Module override check (in case you want custom overrides in your own json)
        const moduleKey = `PF2E_ACTION_TRACKER.Activities.${slug}`;
        if (typeof game !== 'undefined' && (game as any)?.i18n?.has(moduleKey)) {
            return (game as any).i18n.localize(moduleKey);
        }

        // 3. Fallback to definition.name from library.ts
        return definition.name;
    }

    private static _getGroupOptionsString(n: any, p: number[], state: ActiveActivityState): string {
        if (n.type === 'ACTION') {
            const id = ComplexActionEngine.generateId(...p);
            const leaf = state.leaves[id];
            if (leaf && !leaf.isClosed) {
                const actionName = ComplexActionFormatter._getActionName(leaf, state);
                const isLeafDone = ComplexActionEngine.leafIsSatisfied(leaf);
                if (isLeafDone) {
                    const remaining = leaf.maxOccurrences - leaf.childActions.length;
                    if (remaining > 0) {
                        let goalLabel = translate("ComplexActions.Modifiers.Optional", { action: actionName });
                        if (leaf.maxOccurrences > 10) {
                            goalLabel = translate("ComplexActions.Modifiers.Repeatable", { action: goalLabel });
                        } else if (remaining > 1) {
                            goalLabel = translate("ComplexActions.Modifiers.UpToMore", { action: goalLabel, count: remaining });
                        }
                        return goalLabel;
                    }
                    return "";
                } else {
                    if (!leaf.satisfied) {
                        return actionName;
                    }
                    const childGoals: string[] = [];
                    for (const childAction of leaf.childActions) {
                        if (childAction.ComplexActionState && !childAction.ComplexActionState.completedBy) {
                            childGoals.push(ComplexActionFormatter.toString(childAction.ComplexActionState));
                        }
                    }
                    return childGoals.join(", ");
                }
            }
            return "";
        }
        if (n.type === 'GROUP') {
            if (ComplexActionEngine.nodeIsClosed(n, state, p)) {
                return "";
            }

            const activeChildrenStrings: string[] = [];
            n.value.forEach((child: any, idx: number) => {
                if (child.type !== 'OPERATOR') {
                    const str = ComplexActionFormatter._getGroupOptionsString(child, [...p, idx], state);
                    if (str) {
                        activeChildrenStrings.push(str);
                    }
                }
            });

            const uniqueStrings = Array.from(new Set(activeChildrenStrings));

            if (uniqueStrings.length === 0) return "";
            if (uniqueStrings.length === 1) return uniqueStrings[0];

            const opNode = n.value.find((v: any) => v.type === 'OPERATOR');
            const foundOp = opNode ? opNode.value : 'AND';
            const connectorType: "and" | "or" | "then" = (foundOp === 'AND') ? 'and' : (foundOp === 'THEN') ? 'then' : 'or';

            return ComplexActionFormatter._formatConjunction(uniqueStrings, connectorType);
        }
        return "";
    }

    private static _isGroupOptional(n: any, p: number[], state: ActiveActivityState): boolean {
        if (ComplexActionEngine.nodeIsSatisfied(n, state, p)) {
            return true;
        }

        let allActiveOptional = true;
        let hasActive = false;
        n.value.forEach((child: any, idx: number) => {
            if (child.type !== 'OPERATOR') {
                const childPath = [...p, idx];
                if (child.type === 'ACTION') {
                    const id = ComplexActionEngine.generateId(...childPath);
                    const leaf = state.leaves[id];
                    if (leaf && !leaf.isClosed) {
                        hasActive = true;
                        if (!ComplexActionEngine.leafIsSatisfied(leaf)) {
                            allActiveOptional = false;
                        }
                    }
                } else if (child.type === 'GROUP') {
                    if (!ComplexActionEngine.nodeIsClosed(child, state, childPath)) {
                        hasActive = true;
                        if (!ComplexActionFormatter._isGroupOptional(child, childPath, state)) {
                            allActiveOptional = false;
                        }
                    }
                }
            }
        });

        return hasActive && allActiveOptional;
    }

    private static _formatNode(node: any, path: number[], state: ActiveActivityState): string[] {
        if (node.type === 'ACTION') {
            const id = ComplexActionEngine.generateId(...path);
            const leaf = state.leaves[id];
            if (!leaf || leaf.isClosed) return [];

            const actionName = ComplexActionFormatter._getActionName(leaf, state);
            const isLeafDone = ComplexActionEngine.leafIsSatisfied(leaf);

            if (isLeafDone) {
                const remaining = leaf.maxOccurrences - leaf.childActions.length;
                if (remaining > 0) {
                    let goalLabel = translate("ComplexActions.Modifiers.Optional", { action: actionName });
                    if (leaf.maxOccurrences > 10) {
                        goalLabel = translate("ComplexActions.Modifiers.Repeatable", { action: goalLabel });
                    } else if (remaining > 1) {
                        goalLabel = translate("ComplexActions.Modifiers.UpToMore", { action: goalLabel, count: remaining });
                    }
                    return [goalLabel];
                }
                return [];
            } else {
                if (!leaf.satisfied) {
                    return [actionName];
                } else {
                    const childGoals: string[] = [];
                    for (const childAction of leaf.childActions) {
                        if (childAction.ComplexActionState && !childAction.ComplexActionState.completedBy) {
                            childGoals.push(ComplexActionFormatter.toString(childAction.ComplexActionState));
                        }
                    }
                    return childGoals;
                }
            }
        }

        if (node.type === 'GROUP') {
            if (ComplexActionEngine.nodeIsClosed(node, state, path)) {
                return [];
            }

            if (node.name) {
                const isOptional = ComplexActionFormatter._isGroupOptional(node, path, state);
                const header = isOptional ? translate("ComplexActions.Modifiers.Optional", { action: node.name }) : node.name;

                let optionsStr = ComplexActionFormatter._getGroupOptionsString(node, path, state);
                if (!optionsStr) return [];

                const optionsLine = `&nbsp;&nbsp;${optionsStr}`;
                return [header, optionsLine];
            }

            let optionsStr = ComplexActionFormatter._getGroupOptionsString(node, path, state);
            if (optionsStr) {
                const isOptional = ComplexActionFormatter._isGroupOptional(node, path, state);
                const resultStr = isOptional ? translate("ComplexActions.Modifiers.Optional", { action: optionsStr }) : optionsStr;
                return [resultStr];
            }

            const activeChildren: { index: number; lines: string[] }[] = [];
            node.value.forEach((child: any, idx: number) => {
                if (child.type !== 'OPERATOR') {
                    const childLines = ComplexActionFormatter._formatNode(child, [...path, idx], state);
                    if (childLines.length > 0) {
                        activeChildren.push({ index: idx, lines: childLines });
                    }
                }
            });

            if (activeChildren.length === 0) return [];
            if (activeChildren.length === 1) return activeChildren[0].lines;

            const resultLines: string[] = [];
            for (let i = 0; i < activeChildren.length; i++) {
                if (i > 0) {
                    const prevIdx = activeChildren[i - 1].index;
                    const currIdx = activeChildren[i].index;
                    let foundOp: "AND" | "OR" | "THEN" | "XOR" = 'AND';
                    const opNode = node.value.find((v: any, index: number) =>
                        v.type === 'OPERATOR' && index > prevIdx && index < currIdx
                    );
                    if (opNode) {
                        foundOp = opNode.value;
                    } else {
                        const generalOp = node.value.find((v: any) => v.type === 'OPERATOR');
                        if (generalOp) foundOp = generalOp.value;
                    }

                    const connectorType = (foundOp === 'THEN') ? 'Then' : (foundOp === 'OR' || foundOp === 'XOR') ? 'Or' : 'And';
                    const connectorText = translate(`ComplexActions.Connectors.${connectorType}`);

                    const opText = `&nbsp;&nbsp;&nbsp;&nbsp;<small><i>${connectorText}</i></small>`;
                    resultLines.push(opText);
                }
                resultLines.push(...activeChildren[i].lines);
            }
            return resultLines;
        }

        return [];
    }

    private static _getActionName(leaf: LeafState, state?: ActiveActivityState): string {
        const key = leaf.subtype || leaf.type;

        let baseName: string;

        // 1. Direct PF2e/SF2e system action string lookup (e.g., PF2E.Action.Stride -> "Stride")
        const pascalKey = key.split(/[-_ ]+/).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join('');
        const systemActionKey = resolveSystemI18nKey(`PF2E.Action.${pascalKey}`);
        if (typeof game !== 'undefined' && (game as any)?.i18n?.has(systemActionKey)) {
            baseName = (game as any).i18n.localize(systemActionKey);
        } else {
            // 2. Module custom sub-action dictionary fallback
            const moduleKey = `PF2E_ACTION_TRACKER.Actions.${key}`;
            if (typeof game !== 'undefined' && (game as any)?.i18n?.has(moduleKey)) {
                baseName = (game as any).i18n.localize(moduleKey);
            } else {
                // 3. Engine definition or slug fallback
                const definition = ComplexActionRegistry.get(key);
                if (definition) {
                    baseName = ComplexActionFormatter._getActivityName(definition);
                } else {
                    baseName = key.split(/[-_ ]+/)
                        .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
                        .join(' ');
                }
            }
        }

        return ComplexActionFormatter._formatRoleLabel(baseName, leaf, state);
    }

    private static _formatRoleLabel(baseName: string, leaf: LeafState, state?: ActiveActivityState): string {
        if (!leaf.actorRole) return baseName;

        const involvedRoles = new Set(
            Object.values(state?.leaves ?? {}).map(l => l.actorRole).filter(Boolean)
        );
        if (involvedRoles.size <= 1) return baseName;

        const roleFallbacks: Record<string, string> = {
            eidolon: 'Eidolon',
            companion: 'Companion',
            summoner: 'Summoner'
        };
        const roleName = state?.actorNames?.[leaf.actorRole] ?? roleFallbacks[leaf.actorRole] ?? 'Summoner';
        return `${baseName}: ${roleName}`;
    }

    private static _formatConjunction(items: string[], connector: "and" | "or" | "then"): string {
        if (items.length === 0) return '';
        if (items.length === 1) return items[0];

        const connectorKey = connector === "then" ? "Then" : connector === "or" ? "Or" : "And";
        const connectorWord = translate(`ComplexActions.Connectors.${connectorKey}`);

        // Detect if any item in the list contains a comma itself
        const hasCommas = items.some(item => item.includes(','));

        if (items.length === 2) {
            const separator = hasCommas ? ';' : '';
            return `${items[0]}${separator} ${connectorWord} ${items[1]}`;
        }

        const last = items[items.length - 1];
        const separator = hasCommas ? '; ' : ', ';
        const finalSeparator = hasCommas ? ';' : ',';
        const initials = items.slice(0, -1).join(separator);
        return `${initials}${finalSeparator} ${connectorWord} ${last}`;
    }
}

ComplexActionEngine.registerFormatter((state) => ComplexActionFormatter.toString(state));
