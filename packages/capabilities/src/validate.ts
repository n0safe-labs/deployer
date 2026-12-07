import { evaluate } from './evaluate'
import { canonicalJson } from './json'
import { availabilityOf } from './spec'

import type { EvaluationContext } from './evaluate'
import type { Json } from './ids'
import type { MaybeValue } from './json'
import type { SettingSpec } from './spec'

/**
 * Write-time validation over the registry (`20-service-settings-model.md` §20.5).
 *
 * One function is the schema: the browser uses it to place errors before Save, the owner uses it
 * to refuse the write. `Check.when` is the condition that makes the check FAIL.
 */
export type SettingIssue = {
    readonly key: string
    /** Dotted path including a row index, e.g. `build.args[1].name`. */
    readonly path: string
    readonly code:
        | 'unknown-key'
        | 'not-settable'
        | 'not-supported'
        | 'type'
        | 'range'
        | 'option'
        | 'row'
        | 'duplicate'
        | 'check'
    readonly message: string
}

type Input = {
    readonly specs: readonly SettingSpec[]
    readonly values: Readonly<Record<string, MaybeValue>>
    readonly context: EvaluationContext
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

const isJsonArray = (value: unknown): value is readonly Json[] =>
    Array.isArray(value)

function controlIssue(
    spec: SettingSpec,
    value: MaybeValue,
    path: string
): SettingIssue | null {
    const control = spec.control
    const bad = (
        message: string,
        code: SettingIssue['code'] = 'type'
    ): SettingIssue => ({
        key: spec.key,
        path,
        code,
        message,
    })

    switch (control.kind) {
        case 'text':
        case 'secret':
            return typeof value === 'string' ? null : bad('Expected text.')
        case 'boolean':
            return typeof value === 'boolean'
                ? null
                : bad('Expected true or false.')
        case 'number':
        case 'quantity': {
            if (typeof value !== 'number' || !Number.isFinite(value)) {
                return bad('Expected a number.')
            }
            if (control.kind === 'number') {
                if (control.min !== undefined && value < control.min) {
                    return bad(
                        `Must be at least ${String(control.min)}.`,
                        'range'
                    )
                }
                if (control.max !== undefined && value > control.max) {
                    return bad(
                        `Must be at most ${String(control.max)}.`,
                        'range'
                    )
                }
            } else if (value < 0) {
                return bad('Must not be negative.', 'range')
            }
            return null
        }
        case 'select':
            return control.options.some((option) => option.value === value)
                ? null
                : bad(
                      `Choose one of: ${control.options.map((option) => option.value).join(', ')}.`,
                      'option'
                  )
        case 'multiselect': {
            if (!isJsonArray(value)) return bad('Expected a list.')
            const allowed = new Set(
                control.options.map((option) => option.value)
            )
            const unknown = value.find(
                (item) => typeof item !== 'string' || !allowed.has(item)
            )
            return unknown === undefined
                ? null
                : bad(
                      `'${typeof unknown === 'string' ? unknown : canonicalJson(unknown)}' is not an option.`,
                      'option'
                  )
        }
        case 'map':
            return isRecord(value) ? null : bad('Expected key/value pairs.')
        case 'list':
            if (!Array.isArray(value)) return bad('Expected a list.')
            return value.every((item) =>
                control.item === 'number'
                    ? typeof item === 'number'
                    : typeof item === 'string'
            )
                ? null
                : bad(`Every entry must be ${control.item}.`)
        case 'rows': {
            if (!Array.isArray(value)) return bad('Expected rows.')
            for (const [index, row] of value.entries()) {
                if (!isRecord(row)) {
                    return bad(
                        `Row ${String(index + 1)} is not an object.`,
                        'row'
                    )
                }
                for (const column of control.columns) {
                    const cell = row[column.key] as MaybeValue | undefined
                    if (cell === undefined) continue
                    const issue = controlIssue(
                        {
                            ...spec,
                            key: spec.key,
                            control: column.control,
                        },
                        cell,
                        `${path}[${String(index)}].${column.key}`
                    )
                    if (issue !== null) return issue
                }
            }
            if (control.uniqueBy !== undefined) {
                const seen = new Set<string>()
                for (const [index, row] of value.entries()) {
                    const id = String(
                        (row as Record<string, unknown>)[control.uniqueBy]
                    )
                    if (seen.has(id)) {
                        return bad(
                            `Row ${String(index + 1)} repeats '${id}'.`,
                            'duplicate'
                        )
                    }
                    seen.add(id)
                }
            }
            return null
        }
        case 'union': {
            if (!isRecord(value)) return bad('Expected a variant object.')
            const discriminant = value[control.discriminant]
            return control.variants.some(
                (variant) => variant.value === discriminant
            )
                ? null
                : bad('Choose a variant.', 'option')
        }
    }
}

/** Every problem with the proposed values; empty means the write may proceed. */
export function validateSettings(input: Input): readonly SettingIssue[] {
    const issues: SettingIssue[] = []
    const declared = new Map(input.specs.map((spec) => [spec.key, spec]))
    // Checks read the PROPOSED values; the caller's context may already carry other ones.
    const context: EvaluationContext = {
        ...input.context,
        values: { ...input.context.values, ...input.values },
    }

    for (const key of Object.keys(input.values)) {
        if (!declared.has(key)) {
            issues.push({
                key,
                path: key,
                code: 'unknown-key',
                message: `'${key}' is not a declared setting.`,
            })
        }
    }

    for (const spec of input.specs) {
        const value = input.values[spec.key]
        if (value === undefined) {
            const availability = availabilityOf(spec, context)
            // A check on a field the current profile does not show would refuse an unrelated
            // write ("Dockerfile path cannot be empty" on a compose service).
            if (!availability.visible) continue
            for (const check of spec.checks ?? []) {
                // A rule may fail on an absent key (`requires`); evaluate it anyway.
                if (evaluate(check.when, context)) {
                    issues.push({
                        key: spec.key,
                        path: check.path,
                        code: 'check',
                        message: check.message,
                    })
                }
            }
            continue
        }

        if (spec.binding.consumer === 'none') {
            issues.push({
                key: spec.key,
                path: spec.key,
                code: 'not-settable',
                message:
                    spec.binding.reason ??
                    'No component reads this setting yet.',
            })
            continue
        }

        const availability = availabilityOf(spec, context)
        if (availability.visible && !availability.enabled) {
            issues.push({
                key: spec.key,
                path: spec.key,
                code: 'not-supported',
                message: availability.reason,
            })
            continue
        }

        const typeIssue = controlIssue(spec, value, spec.key)
        if (typeIssue !== null) {
            issues.push(typeIssue)
            continue
        }

        for (const check of spec.checks ?? []) {
            if (evaluate(check.when, context)) {
                issues.push({
                    key: spec.key,
                    path: check.path,
                    code: 'check',
                    message: check.message,
                })
            }
        }

        for (const problem of spec.validate?.(
            value as Json,
            context.values,
            context.facts
        ) ?? []) {
            issues.push({
                key: spec.key,
                path: problem.path,
                code: problem.code ?? 'check',
                message: problem.message,
            })
        }
    }

    return issues
}
