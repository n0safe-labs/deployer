import {
    FLEET_NODE_LABEL_KEY_MAX,
    FLEET_NODE_LABEL_VALUE_MAX,
    FLEET_RESERVED_NODE_LABEL_KEYS,
} from '@deployer/fleet-contracts'

/**
 * Node label patch policy — the pure rules behind `nodes.setNodeLabels`.
 *
 * The engine holds the scheduling truth for a node's labels; this module
 * only decides whether a requested patch may be offered to it. The checks
 * run in a fixed order so the operator always gets the most useful refusal
 * first: a reserved key (owned by the role/ingress settings) is a conflict,
 * a key sent twice in one request is a conflict, and only then are grammar
 * and value length reported as invalid input. Duplicates are exact matches
 * only — no case-folding, though the grammar already refuses uppercase.
 */

const KEY_RULE = `keys use only lowercase letters, digits, "-" and ".", must start and end with a letter or digit, each dot-separated part must start and end with a letter or digit and be at most 63 characters, and the whole key must be at most ${String(FLEET_NODE_LABEL_KEY_MAX)} characters`

/**
 * Why `key` is not a usable node label key, as a sentence for the client,
 * or null when it is. Grammar: lowercase `a-z0-9`, `-` and `.` only; the
 * key (and each dot-separated part) starts and ends with a letter or digit;
 * each part is 1–63 characters; the whole key is at most 253 characters.
 */
export function nodeLabelKeyProblem(key: string): string | null {
    if (key.length === 0) {
        return `A label key must not be empty: ${KEY_RULE}.`
    }
    if (key.length > FLEET_NODE_LABEL_KEY_MAX) {
        return `Label key "${key}" is too long at ${String(key.length)} characters: ${KEY_RULE}.`
    }
    if (!/^[a-z0-9.-]+$/.test(key)) {
        return `Label key "${key}" is invalid: ${KEY_RULE}.`
    }
    if (!/^[a-z0-9]/.test(key) || !/[a-z0-9]$/.test(key)) {
        return `Label key "${key}" is invalid: ${KEY_RULE}.`
    }
    for (const segment of key.split('.')) {
        if (segment.length === 0) {
            return `Label key "${key}" is invalid: ${KEY_RULE}.`
        }
        if (segment.length > 63) {
            return `Label key "${key}" is invalid: its "${segment}" part is ${String(segment.length)} characters, and each dot-separated part must be at most 63 characters.`
        }
        if (!/^[a-z0-9]/.test(segment) || !/[a-z0-9]$/.test(segment)) {
            return `Label key "${key}" is invalid: ${KEY_RULE}.`
        }
    }
    return null
}

const reservedKeyProblem = (key: string): string =>
    key === 'deployer.node.role'
        ? `Label "${key}" is managed by the node role setting: use the role setting to change it instead of editing this label.`
        : `Label "${key}" is managed by the ingress setting: use the ingress setting to change it instead of editing this label.`

/**
 * The first problem with a label patch, or null when it may be applied.
 * `existing` is the engine's current labels, accepted so callers validate
 * against the state they read; the refusals below are patch-local (reserved
 * keys, duplicates within the request, grammar, value length) and do not
 * depend on which labels already exist.
 */
export function nodeLabelPatchProblem(
    entries: readonly { key: string; value: string | null }[],
    _existing: Readonly<Record<string, string>>
): { kind: 'invalid' | 'conflict'; reason: string } | null {
    for (const entry of entries) {
        if (
            (FLEET_RESERVED_NODE_LABEL_KEYS as readonly string[]).includes(
                entry.key
            )
        ) {
            return { kind: 'conflict', reason: reservedKeyProblem(entry.key) }
        }
    }
    const seen = new Set<string>()
    for (const entry of entries) {
        if (seen.has(entry.key)) {
            return {
                kind: 'conflict',
                reason: `Label "${entry.key}" appears more than once in this request: send each label key only once.`,
            }
        }
        seen.add(entry.key)
    }
    for (const entry of entries) {
        const problem = nodeLabelKeyProblem(entry.key)
        if (problem !== null) {
            return { kind: 'invalid', reason: problem }
        }
    }
    for (const entry of entries) {
        if (
            entry.value !== null &&
            entry.value.length > FLEET_NODE_LABEL_VALUE_MAX
        ) {
            return {
                kind: 'invalid',
                reason: `Label "${entry.key}" has a value of ${String(entry.value.length)} characters: a label value must be at most ${String(FLEET_NODE_LABEL_VALUE_MAX)} characters.`,
            }
        }
    }
    return null
}

/**
 * The engine labels after a patch: `null` deletes the key, a string writes
 * it, and keys the patch does not mention are untouched.
 */
export function applyNodeLabelPatch(
    existing: Readonly<Record<string, string>>,
    entries: readonly { key: string; value: string | null }[]
): Record<string, string> {
    const next = new Map<string, string>(Object.entries(existing))
    for (const entry of entries) {
        if (entry.value === null) {
            next.delete(entry.key)
        } else {
            next.set(entry.key, entry.value)
        }
    }
    return Object.fromEntries(next)
}
