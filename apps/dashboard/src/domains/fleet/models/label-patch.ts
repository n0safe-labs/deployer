/**
 * Node labels are edited as text, one `key=value` per line, and sent as a PATCH: a key set to a
 * value is written, `null` removes it, and a key left out is untouched. So a removed line must
 * become an explicit `null`, and an unchanged line must not be sent at all.
 *
 * Validation mirrors the server grammar exactly (lowercase DNS-ish keys, each dot-separated part
 * at most 63 characters, the whole key at most 253, values at most 4096), plus the two rules the
 * text form can break silently: a repeated `key=` line is an error rather than the later line
 * winning, and the reserved role/ingress labels are an error naming the setting that owns them.
 */

const LABEL_KEY_MAX = 253
const LABEL_VALUE_MAX = 4096

const KEY_RULE = `keys use only lowercase letters, digits, "-" and ".", must start and end with a letter or digit, each dot-separated part must start and end with a letter or digit and be at most 63 characters, and the whole key must be at most ${String(LABEL_KEY_MAX)} characters`

const keyProblem = (key: string): string | null => {
    if (key.length === 0) {
        return `A label key must not be empty: ${KEY_RULE}.`
    }
    if (key.length > LABEL_KEY_MAX) {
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

export const RESERVED_LABEL_KEYS = [
    'deployer.node.role',
    'deployer.ingress',
] as const

/** Labels shown in the editor: reserved keys are managed by the role/ingress controls. */
export function editableLabels(
    labels: Readonly<Record<string, string>>
): Record<string, string> {
    const reserved = new Set<string>(RESERVED_LABEL_KEYS)
    return Object.fromEntries(
        Object.entries(labels).filter(([key]) => !reserved.has(key))
    )
}

const reservedKeyError = (key: string, line: number): string | null =>
    key === 'deployer.node.role'
        ? `Line ${String(line)} uses the reserved label "deployer.node.role": that label is managed by the node role setting. Change the role there instead.`
        : key === 'deployer.ingress'
          ? `Line ${String(line)} uses the reserved label "deployer.ingress": that label is managed by the ingress setting. Change the ingress setting there instead.`
          : null

export function labelsToText(labels: Readonly<Record<string, string>>): string {
    return Object.entries(labels)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')
}

export type LabelPatchResult =
    | { ok: true; patch: Record<string, string | null> }
    | { ok: false; error: string }

export function labelsPatch(
    before: Readonly<Record<string, string>>,
    text: string
): LabelPatchResult {
    const next = new Map<string, string>()
    for (const [index, raw] of text.split('\n').entries()) {
        const lineNumber = index + 1
        const line = raw.trim()
        if (line === '') continue
        const at = line.indexOf('=')
        if (at <= 0) {
            return {
                ok: false,
                error: `Line ${String(lineNumber)} needs a key and a value, like zone=eu`,
            }
        }
        const key = line.slice(0, at).trim()
        const reserved = reservedKeyError(key, lineNumber)
        if (reserved !== null) {
            return { ok: false, error: reserved }
        }
        const problem = keyProblem(key)
        if (problem !== null) {
            return {
                ok: false,
                error: `Line ${String(lineNumber)}: ${problem}`,
            }
        }
        if (next.has(key)) {
            return {
                ok: false,
                error: `Line ${String(lineNumber)} repeats label "${key}": send each label key only once.`,
            }
        }
        const value = line.slice(at + 1).trim()
        if (value.length > LABEL_VALUE_MAX) {
            return {
                ok: false,
                error: `Line ${String(lineNumber)} has a value for "${key}" that is ${String(value.length)} characters: a label value must be at most ${String(LABEL_VALUE_MAX)} characters.`,
            }
        }
        next.set(key, value)
    }
    const patch: Record<string, string | null> = {}
    for (const [key, value] of next) {
        if (before[key] !== value) patch[key] = value
    }
    for (const key of Object.keys(before)) {
        if (!next.has(key)) patch[key] = null
    }
    return { ok: true, patch }
}
