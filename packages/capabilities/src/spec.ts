import { evaluate, type EvaluationContext } from './evaluate'

import type { Condition } from './condition'
import type { CapabilityFacts, Json } from './ids'
import type { MaybeValue } from './json'

/** Where a value lives. An environment may only set a key whose scope is `environment`. */
export type SettingScope = 'service' | 'environment'

/**
 * How a value combines down the tree: `override` replaces, `default` applies only when nothing
 * below sets it, `merge` unions arrays and maps.
 */
export type SettingMode = 'override' | 'default' | 'merge'

export type SettingSectionId = string

/** Who reads the key. A `none` key is not a setting: it is listed read-only and refused on write. */
export type SettingBinding = {
    readonly consumer: 'plan' | 'display' | 'none'
    /** The compiler accessor or plan target, when `consumer` is `plan`. */
    readonly target?: string
    readonly reason?: string
}

export type SettingCheck = {
    readonly code: string
    readonly message: string
    /** Dotted path of the offending value, e.g. `runtime.health.timeoutSeconds`. */
    readonly path: string
    readonly when: Condition
}

export type SelectOption = {
    readonly value: string
    readonly label?: string
    readonly disabled?: boolean
}

export type RowColumn = {
    readonly key: string
    readonly label: string
    readonly control: SettingControl
}

export type SettingControl =
    | {
          readonly kind: 'text'
          readonly placeholder?: string
          readonly mono?: boolean
          readonly multiline?: boolean
      }
    | {
          readonly kind: 'number'
          readonly min?: number
          readonly max?: number
          readonly step?: number
          readonly unit?: string
      }
    | {
          readonly kind: 'quantity'
          readonly unit: 'cores' | 'bytes' | 'mib' | 'seconds' | 'minutes'
      }
    | { readonly kind: 'boolean' }
    | {
          readonly kind: 'select'
          readonly options: readonly SelectOption[]
      }
    | {
          readonly kind: 'multiselect'
          readonly options: readonly SelectOption[]
          readonly ordered?: boolean
      }
    | { readonly kind: 'secret' }
    | {
          readonly kind: 'map'
          readonly keyLabel?: string
          readonly valueLabel?: string
      }
    | {
          readonly kind: 'list'
          readonly item: 'text' | 'number'
          readonly ordered?: boolean
      }
    | {
          readonly kind: 'rows'
          readonly columns: readonly RowColumn[]
          readonly ordered?: boolean
          readonly uniqueBy?: string
      }
    | {
          readonly kind: 'union'
          readonly discriminant: string
          readonly variants: readonly {
              readonly value: string
              readonly label: string
          }[]
      }

/** A capability selector: an empty/absent list means "every value". */
export type SettingSupports = {
    readonly runner?: readonly string[]
    readonly builder?: readonly string[]
    readonly stack?: readonly string[]
    readonly primitive?: readonly string[]
    readonly provider?: readonly string[]
    readonly environmentKind?: readonly string[]
}

/**
 * A problem with one value, beyond what its control can express: a path that must be absolute,
 * a port that is not declared, two rows that collide. `code` defaults to `check`.
 */
export type SettingValueProblem = {
    readonly path: string
    readonly message: string
    readonly code?: 'type' | 'range' | 'check'
}

export type SettingSpec = {
    /** Dotted, unique: `runtime.replicas`, `build.dockerfilePath`. */
    readonly key: string
    readonly section: SettingSectionId
    readonly label: string
    readonly hint?: string
    readonly order?: number
    readonly control: SettingControl
    readonly default?: Json
    /** Another key whose value is the default (must have a lower `order`; cycle-checked). */
    readonly defaultFrom?: string
    readonly mode: SettingMode
    readonly scope: SettingScope
    /** May a group lock it? */
    readonly enforceable?: boolean
    /** True when the value is a reference to a secret, never the secret itself. */
    readonly secret?: boolean
    /** Hidden unless the predicate holds. */
    readonly appliesWhen?: Condition
    /** Visible but refused when the predicate holds (the row explains why). */
    readonly disabledWhen?: Condition
    readonly supports?: SettingSupports
    readonly checks?: readonly SettingCheck[]
    /**
     * Rules the control schema cannot state (format, cross-field, rows vs other rows). It runs on
     * the PROPOSED values, so a rule can see the field it depends on in the same save.
     */
    readonly validate?: (
        value: Json,
        values: Readonly<Record<string, MaybeValue>>,
        facts: CapabilityFacts
    ) => readonly SettingValueProblem[]
    readonly binding: SettingBinding
}

export type Availability =
    | { readonly visible: false }
    | { readonly visible: true; readonly enabled: true }
    | {
          readonly visible: true
          readonly enabled: false
          /** Names the fact that refuses it, so the form can say "not on the docker runner". */
          readonly reason: string
      }

const supportsRefusal = (
    spec: SettingSpec,
    context: EvaluationContext
): string | null => {
    const supports = spec.supports
    if (supports === undefined) return null
    const facts = context.facts
    const checks: readonly [string, readonly string[] | undefined, unknown][] =
        [
            ['runner', supports.runner, facts.runner],
            ['builder', supports.builder, facts.builder],
            ['stack', supports.stack, facts.stack],
            ['primitive', supports.primitive, facts.primitive],
            [
                'environment',
                supports.environmentKind,
                facts.environmentKind,
            ],
        ]
    for (const [label, allowed, actual] of checks) {
        if (allowed === undefined || allowed.length === 0) continue
        if (typeof actual === 'string' && allowed.includes(actual)) continue
        return `Only on ${label} ${allowed.join(', ')}`
    }
    if (supports.provider !== undefined && supports.provider.length > 0) {
        const matched = supports.provider.some((provider) =>
            facts.providers.includes(provider)
        )
        if (!matched) return `Only with ${supports.provider.join(', ')}`
    }
    return null
}

/**
 * Whether the form shows the field, and whether it can be edited.
 *
 * Hidden is not disabled: a field whose `appliesWhen` fails is not rendered at all; a field the
 * current runner cannot honour stays visible with its reason, so the operator learns why instead
 * of losing a value silently (`20b-settings-ux.md` §3).
 */
export function availabilityOf(
    spec: SettingSpec,
    context: EvaluationContext
): Availability {
    if (spec.appliesWhen !== undefined && !evaluate(spec.appliesWhen, context)) {
        return { visible: false }
    }
    const capability = supportsRefusal(spec, context)
    if (capability !== null) {
        return { visible: true, enabled: false, reason: capability }
    }
    if (
        spec.disabledWhen !== undefined &&
        evaluate(spec.disabledWhen, context)
    ) {
        return {
            visible: true,
            enabled: false,
            reason: 'This value is fixed by the rule above',
        }
    }
    return { visible: true, enabled: true }
}

/** A key nobody reads is not a setting; the writer refuses it rather than pretending it works. */
export function isSettable(spec: SettingSpec): boolean {
    return spec.binding.consumer !== 'none'
}
