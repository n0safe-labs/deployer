import { PREVIEW_EVENTS } from './types'

import type {
    Access,
    Condition,
    EnvironmentKind,
    NamespaceBy,
    PreviewProvides,
    TriggerRule,
} from './types'

/**
 * The two preview documents the tree stores as settings.
 *
 * `previews.triggers` and `previews.provides` are settings of type string, so the dashboard owns
 * their JSON shape. Parsing is strict and returns a readable problem instead of throwing: a
 * stored document edited by hand (or by an older release) must never crash the tab or silently
 * become an empty policy.
 */

const EVENTS = new Set<string>(PREVIEW_EVENTS.map((entry) => entry.value))
const ACTIONS = new Set<TriggerRule['action']>(['create', 'destroy', 'pause'])
const ACCESSES = new Set<Access>(['read-only', 'read-write', 'namespaced'])
const KINDS = new Set<EnvironmentKind>([
    'production',
    'staging',
    'development',
    'custom',
])
const NAMESPACES = new Set<NamespaceBy>([
    'schema',
    'database',
    'prefix',
    'topic',
    'bucket-prefix',
    'tenant',
])
const FIELDS = new Set([
    'event',
    'branch',
    'baseBranch',
    'label',
    'author',
    'team',
    'path',
    'title',
    'draft',
    'fork',
    'comment',
])
const OPS = new Set([
    'is',
    'is_not',
    'in',
    'glob',
    'regex',
    'contains',
    'exists',
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

function isCondition(value: unknown): value is Condition {
    if (!isRecord(value)) return false
    switch (value.type) {
        case 'always':
            return true
        case 'all':
        case 'any':
            return Array.isArray(value.of) && value.of.every(isCondition)
        case 'not':
            return isCondition(value.of)
        case 'match':
            return (
                typeof value.field === 'string' &&
                FIELDS.has(value.field) &&
                typeof value.op === 'string' &&
                OPS.has(value.op) &&
                (typeof value.value === 'string' ||
                    typeof value.value === 'boolean' ||
                    (Array.isArray(value.value) &&
                        value.value.every(
                            (entry) => typeof entry === 'string'
                        )))
            )
        default:
            return false
    }
}

function problemForTrigger(value: unknown, index: number): string | null {
    if (!isRecord(value)) return `Rule ${String(index + 1)} is not an object.`
    if (typeof value.id !== 'string' || value.id.trim() === '')
        return `Rule ${String(index + 1)} has no id.`
    if (typeof value.name !== 'string' || value.name.trim() === '')
        return `Rule ${String(index + 1)} has no name.`
    if (
        !Array.isArray(value.on) ||
        value.on.length === 0 ||
        !value.on.every(
            (entry) => typeof entry === 'string' && EVENTS.has(entry)
        )
    ) {
        return `Rule “${value.name}” needs at least one known event.`
    }
    if (!isCondition(value.when))
        return `Rule “${value.name}” has a condition this build cannot read.`
    if (
        typeof value.action !== 'string' ||
        !ACTIONS.has(value.action as TriggerRule['action'])
    )
        return `Rule “${value.name}” has an unknown action.`
    return null
}

export interface ParsedTriggers {
    rules: TriggerRule[] | null
    error: string | null
}

/** `null` rules means "nothing stored": the caller shows the safe default. */
export function parseTriggerRules(raw: unknown): ParsedTriggers {
    if (raw === undefined || raw === null || raw === '')
        return { rules: null, error: null }
    if (typeof raw !== 'string')
        return { rules: null, error: 'The saved trigger rules are not text.' }
    let parsed: unknown
    try {
        parsed = JSON.parse(raw)
    } catch {
        return {
            rules: null,
            error: 'The saved trigger rules are not valid JSON.',
        }
    }
    if (!Array.isArray(parsed))
        return { rules: null, error: 'The saved trigger rules must be a list.' }
    for (const [index, entry] of parsed.entries()) {
        const problem = problemForTrigger(entry, index)
        if (problem !== null) return { rules: null, error: problem }
    }
    return { rules: parsed as TriggerRule[], error: null }
}

export function serializeTriggerRules(rules: readonly TriggerRule[]): string {
    return JSON.stringify(rules)
}

function accessList(value: unknown): value is Access[] {
    return (
        Array.isArray(value) &&
        value.every(
            (entry) =>
                typeof entry === 'string' && ACCESSES.has(entry as Access)
        )
    )
}

function problemForProvides(value: Record<string, unknown>): string | null {
    if (typeof value.peer !== 'boolean' || typeof value.own !== 'boolean')
        return 'The saved provides document needs peer and own booleans.'
    if (!Array.isArray(value.shared))
        return 'The saved provides document needs a shared list.'
    for (const [index, entry] of value.shared.entries()) {
        if (!isRecord(entry))
            return `Shared access ${String(index + 1)} is not an object.`
        if (
            typeof entry.environmentKind !== 'string' ||
            !KINDS.has(entry.environmentKind as EnvironmentKind)
        )
            return `Shared access ${String(index + 1)} names an unknown environment kind.`
        if (!accessList(entry.access))
            return `Shared access ${String(index + 1)} needs known access values.`
    }
    if (
        value.namespaceBy !== null &&
        (typeof value.namespaceBy !== 'string' ||
            !NAMESPACES.has(value.namespaceBy as NamespaceBy))
    ) {
        return 'The saved provides document names an unknown namespace.'
    }
    return null
}

export interface ParsedProvides {
    provides: PreviewProvides | null
    error: string | null
}

/** `null` provides means "nothing stored": the caller uses the default for the service kind. */
export function parseProvides(raw: unknown): ParsedProvides {
    if (raw === undefined || raw === null || raw === '')
        return { provides: null, error: null }
    if (typeof raw !== 'string')
        return {
            provides: null,
            error: 'The saved provides document is not text.',
        }
    let parsed: unknown
    try {
        parsed = JSON.parse(raw)
    } catch {
        return {
            provides: null,
            error: 'The saved provides document is not valid JSON.',
        }
    }
    if (!isRecord(parsed))
        return {
            provides: null,
            error: 'The saved provides document must be an object.',
        }
    const problem = problemForProvides(parsed)
    if (problem !== null) return { provides: null, error: problem }
    return { provides: parsed as unknown as PreviewProvides, error: null }
}

export function serializeProvides(provides: PreviewProvides): string {
    return JSON.stringify(provides)
}

/** A non-blocking warning: the document allows a namespace but does not say how to make one. */
export function providesWarning(provides: PreviewProvides): string | null {
    const wantsNamespace = provides.shared.some((entry) =>
        entry.access.includes('namespaced')
    )
    if (wantsNamespace && provides.namespaceBy === null)
        return '“Its own namespace” is allowed, but nothing says how to isolate it: those wirings fall back to read-only.'
    return null
}
