import { ABSENT, sameValue, type MaybeValue } from '../json/json'

import type { Condition, Comparison } from '../condition'
import type { CapabilityFacts } from '../ids'

/** What a predicate reads: the resolved values, the service's facts, and its position. */
export type EvaluationContext = {
    /** Resolved values keyed by registry key. A missing key is `ABSENT`, never `undefined`. */
    readonly values: Readonly<Record<string, MaybeValue>>
    readonly facts: CapabilityFacts
    readonly group?: boolean
    readonly service?: boolean
}

const MAX_DEPTH = 64

const valueOf = (context: EvaluationContext, key: string): MaybeValue =>
    // `??` would turn a stored `null` into "absent"; null is a value.
    Object.prototype.hasOwnProperty.call(context.values, key)
        ? (context.values[key] as MaybeValue)
        : ABSENT

const isSet = (value: MaybeValue): boolean => value !== ABSENT

/** `1`, `'true'`, a non-empty array, a non-empty object and `true` are truthy. `0`, `''`, `[]`, `{}` are not. */
export function truthy(value: MaybeValue): boolean {
    if (value === ABSENT || value === null) return false
    if (typeof value === 'boolean') return value
    if (typeof value === 'number') return value !== 0
    if (typeof value === 'string') return value.length > 0
    if (Array.isArray(value)) return value.length > 0
    if (typeof value === 'object') return Object.keys(value).length > 0
    return false
}

function asNumber(value: MaybeValue): number | null {
    if (value === ABSENT || value === null) return null
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : null
    }
    return null
}

function compare(left: number, cmp: Comparison, right: number): boolean {
    switch (cmp) {
        case 'eq':
            return left === right
        case 'ne':
            return left !== right
        case 'lt':
            return left < right
        case 'lte':
            return left <= right
        case 'gt':
            return left > right
        case 'gte':
            return left >= right
    }
}

const sizeOf = (value: MaybeValue): number => {
    if (Array.isArray(value)) return value.length
    if (typeof value === 'string') return value.length
    if (value !== null && typeof value === 'object') {
        return Object.keys(value).length
    }
    return 0
}

const FACT_KEYS = {
    'env-kind': 'environmentKind',
    runner: 'runner',
    builder: 'builder',
    stack: 'stack',
    primitive: 'primitive',
} as const

/** Does `condition` hold? Pure; the same function runs in the server and in the browser. */
export function evaluate(
    condition: Condition,
    context: EvaluationContext,
    depth = 0
): boolean {
    if (depth > MAX_DEPTH) {
        throw new RangeError('evaluate: condition too deep (cycle?)')
    }
    if ('all' in condition) {
        return condition.all.every((entry) =>
            evaluate(entry, context, depth + 1)
        )
    }
    if ('any' in condition) {
        return condition.any.some((entry) =>
            evaluate(entry, context, depth + 1)
        )
    }
    if ('not' in condition) return !evaluate(condition.not, context, depth + 1)

    switch (condition.op) {
        case 'eq':
        case 'ne': {
            const equal = sameValue(
                valueOf(context, condition.key),
                condition.value
            )
            return condition.op === 'eq' ? equal : !equal
        }
        case 'in': {
            const value = valueOf(context, condition.key)
            return condition.values.some((candidate) =>
                sameValue(value, candidate)
            )
        }
        case 'set':
            return isSet(valueOf(context, condition.key))
        case 'unset':
            return !isSet(valueOf(context, condition.key))
        case 'truthy':
            return truthy(valueOf(context, condition.key))
        case 'falsy':
            return !truthy(valueOf(context, condition.key))
        case 'lt':
        case 'lte':
        case 'gt':
        case 'gte': {
            const value = asNumber(valueOf(context, condition.key))
            return (
                value !== null && compare(value, condition.op, condition.value)
            )
        }
        case 'matches': {
            const value = valueOf(context, condition.key)
            if (typeof value !== 'string') return false
            try {
                return new RegExp(condition.pattern).test(value)
            } catch {
                // An invalid pattern is a registry error, never a hidden field.
                return false
            }
        }
        case 'count':
            return compare(
                sizeOf(valueOf(context, condition.key)),
                condition.cmp,
                condition.value
            )
        case 'same':
            return sameValue(
                valueOf(context, condition.keys[0]),
                valueOf(context, condition.keys[1])
            )
        case 'compare': {
            const left = asNumber(valueOf(context, condition.keys[0]))
            const right = asNumber(valueOf(context, condition.keys[1]))
            return (
                left !== null &&
                right !== null &&
                compare(left, condition.cmp, right)
            )
        }
        case 'requires-key':
            // Validation semantics: the condition is "satisfied" when the key is set whenever
            // `when` holds. Visibility must not use this op.
            return (
                !evaluate(condition.when, context, depth + 1) ||
                isSet(valueOf(context, condition.key))
            )
        case 'env-kind':
        case 'runner':
        case 'builder':
        case 'stack':
        case 'primitive': {
            const actual = context.facts[FACT_KEYS[condition.op]]
            return (
                actual !== null &&
                condition.values.some((candidate) => candidate === actual)
            )
        }
        case 'provider':
            return condition.values.some((candidate) =>
                context.facts.providers.includes(candidate)
            )
        case 'has-provider':
            return context.facts.providers.includes(condition.provider)
        case 'is-group':
            return (context.group ?? false) === condition.value
        case 'is-service':
            return (context.service ?? false) === condition.value
    }
}
