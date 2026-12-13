import type { ActionModifier, ActionType, OperatorValue } from "./types.d.ts";

export interface ValidationResult {
    valid: boolean;
    errors: string[];
}

const VALID_OPERATOR_VALUES: ReadonlySet<OperatorValue> = new Set<OperatorValue>([
    "AND",
    "OR",
    "THEN",
    "XOR"
]);

const VALID_ACTION_TYPES: ReadonlySet<ActionType> = new Set<ActionType>([
    "move",
    "attack",
    "spell",
    "consumable",
    "skill",
    "action",
    "interact",
    "any"
]);

const VALID_ACTION_MODIFIERS: ReadonlySet<ActionModifier> = new Set<ActionModifier>([
    "combineDamage",
    "deferMAP",
    "manualFinish",
    "fixedMAP2",
    "allowInterruption",
    "mapIncrease2",
    "actTogetherPartner"
]);

const VALID_ACTOR_ROLES: ReadonlySet<string> = new Set([
    "summoner",
    "eidolon",
    "companion"
]);

// Lowercase kebab-case (allows optional apostrophe/colon? No, strict kebab-case for homebrew: a-z0-9 separated by -)
const KEBAB_CASE_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateNonNegativeNumber(
    value: unknown,
    fieldPath: string,
    errors: string[]
): value is number | undefined {
    if (value === undefined) return true;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        errors.push(`${fieldPath} must be a non-negative finite number.`);
        return false;
    }
    return true;
}

function validateActionNode(node: Record<string, unknown>, path: string, errors: string[]): void {
    if (node.id !== undefined && (typeof node.id !== "string" || node.id.trim().length === 0)) {
        errors.push(`${path}.id must be a non-empty string when provided.`);
    }

    if (!isPlainObject(node.properties)) {
        errors.push(`${path}.properties must be a plain object.`);
        return;
    }

    const props = node.properties;

    if (typeof props.type !== "string" || !VALID_ACTION_TYPES.has(props.type as ActionType)) {
        errors.push(
            `${path}.properties.type "${String(props.type)}" is invalid. Expected one of: ${Array.from(VALID_ACTION_TYPES).join(", ")}.`
        );
    }

    if (props.subtype !== undefined && typeof props.subtype !== "string") {
        errors.push(`${path}.properties.subtype must be a string when provided.`);
    }

    if (props.actorRole !== undefined && (typeof props.actorRole !== "string" || !VALID_ACTOR_ROLES.has(props.actorRole))) {
        errors.push(
            `${path}.properties.actorRole "${String(props.actorRole)}" is invalid. Expected one of: ${Array.from(VALID_ACTOR_ROLES).join(", ")}.`
        );
    }

    if (props.modifiers !== undefined) {
        if (!Array.isArray(props.modifiers)) {
            errors.push(`${path}.properties.modifiers must be an array when provided.`);
        } else {
            props.modifiers.forEach((mod, modIdx) => {
                if (typeof mod !== "string" || !VALID_ACTION_MODIFIERS.has(mod as ActionModifier)) {
                    errors.push(
                        `${path}.properties.modifiers[${modIdx}] "${String(mod)}" is invalid. Expected one of: ${Array.from(VALID_ACTION_MODIFIERS).join(", ")}.`
                    );
                }
            });
        }
    }

    const validMinCost = validateNonNegativeNumber(props.minCost, `${path}.properties.minCost`, errors);
    const validMaxCost = validateNonNegativeNumber(props.maxCost, `${path}.properties.maxCost`, errors);
    if (
        validMinCost &&
        validMaxCost &&
        typeof props.minCost === "number" &&
        typeof props.maxCost === "number" &&
        props.minCost > props.maxCost
    ) {
        errors.push(`${path}.properties.minCost (${props.minCost}) cannot exceed maxCost (${props.maxCost}).`);
    }

    const validMinOcc = validateNonNegativeNumber(props.minOccurrences, `${path}.properties.minOccurrences`, errors);
    const validMaxOcc = validateNonNegativeNumber(props.maxOccurrences, `${path}.properties.maxOccurrences`, errors);
    if (
        validMinOcc &&
        validMaxOcc &&
        typeof props.minOccurrences === "number" &&
        typeof props.maxOccurrences === "number" &&
        props.minOccurrences > props.maxOccurrences
    ) {
        errors.push(
            `${path}.properties.minOccurrences (${props.minOccurrences}) cannot exceed maxOccurrences (${props.maxOccurrences}).`
        );
    }

    validateNonNegativeNumber(props.overrideParentCost, `${path}.properties.overrideParentCost`, errors);
}

function validateNodeSequence(nodes: unknown, path: string, errors: string[]): void {
    if (!Array.isArray(nodes) || nodes.length === 0) {
        errors.push(`${path} must be a non-empty array.`);
        return;
    }

    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const nodePath = `${path}[${i}]`;

        if (!isPlainObject(node)) {
            errors.push(`${nodePath} must be a plain object.`);
            continue;
        }

        const nodeType = node.type;
        if (nodeType !== "ACTION" && nodeType !== "OPERATOR" && nodeType !== "GROUP") {
            errors.push(`${nodePath}.type "${String(nodeType)}" is invalid. Expected "ACTION", "OPERATOR", or "GROUP".`);
            continue;
        }

        if (nodeType === "OPERATOR") {
            if (typeof node.value !== "string" || !VALID_OPERATOR_VALUES.has(node.value as OperatorValue)) {
                errors.push(
                    `${nodePath}.value "${String(node.value)}" is invalid. Expected one of: ${Array.from(VALID_OPERATOR_VALUES).join(", ")}.`
                );
            }

            if (nodes.length === 1) {
                errors.push(`${nodePath} cannot be a lone OPERATOR without operands.`);
            } else if (i === 0) {
                errors.push(`${nodePath} cannot be a leading OPERATOR.`);
            } else if (i === nodes.length - 1) {
                errors.push(`${nodePath} cannot be a trailing OPERATOR.`);
            } else {
                const prev = nodes[i - 1];
                if (isPlainObject(prev) && prev.type === "OPERATOR") {
                    errors.push(`${nodePath} cannot be adjacent to another OPERATOR at ${path}[${i - 1}].`);
                }
            }
        } else if (nodeType === "GROUP") {
            if (!Array.isArray(node.value) || node.value.length === 0) {
                errors.push(`${nodePath}.value must be a non-empty array.`);
            } else {
                validateNodeSequence(node.value, `${nodePath}.value`, errors);
            }
        } else {
            validateActionNode(node, nodePath, errors);
        }
    }
}

/**
 * Validates a SpecialActivity definition against the runtime AST schema.
 */
export function validateSpecialActivity(entry: unknown): ValidationResult {
    const errors: string[] = [];

    if (!isPlainObject(entry)) {
        return {
            valid: false,
            errors: ["Activity entry must be a plain object."]
        };
    }

    if (entry.schemaVersion !== undefined && entry.schemaVersion !== 1) {
        errors.push(`Unsupported schemaVersion "${String(entry.schemaVersion)}". Expected 1.`);
    }

    if (typeof entry.name !== "string" || entry.name.trim().length === 0) {
        errors.push("name must be a non-empty string.");
    }

    if (typeof entry.slug !== "string" || entry.slug.trim().length === 0) {
        errors.push("slug must be a non-empty string.");
    } else if (!KEBAB_CASE_REGEX.test(entry.slug)) {
        errors.push(`slug "${entry.slug}" must be kebab-case (lowercase letters, numbers, and single hyphens).`);
    }

    if (!Array.isArray(entry.childActions) || entry.childActions.length === 0) {
        errors.push("childActions must be a non-empty array.");
    } else {
        validateNodeSequence(entry.childActions, "childActions", errors);
    }

    return {
        valid: errors.length === 0,
        errors
    };
}
