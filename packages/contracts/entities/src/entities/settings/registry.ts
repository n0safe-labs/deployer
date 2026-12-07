import { conditionKeys, type SettingSpec } from '@deployer/capabilities'

import { SETTING_SECTIONS, SETTING_SPEC_BY_KEY, SETTING_SPECS } from './specs'

/**
 * The registry's own rules, checked before any consumer reads it.
 *
 * A broken registry is not a runtime bug to discover in a form: an unknown key silently typed in
 * the dashboard would save forever and never reach a plan. `validateRegistry` is called by the
 * registry spec and by the settings schema endpoint, so the same answer reaches CI and production.
 */
export function validateRegistry(
    specs: readonly SettingSpec[] = SETTING_SPECS
): readonly string[] {
    const problems: string[] = []
    const keys = new Set(specs.map((spec) => spec.key))
    const order = new Map<string, number>()

    for (const spec of specs) {
        if (order.has(spec.key)) problems.push(`duplicate key: ${spec.key}`)
        order.set(spec.key, spec.order ?? 0)

        if (
            !SETTING_SECTIONS.includes(
                spec.section as (typeof SETTING_SECTIONS)[number]
            )
        ) {
            problems.push(`${spec.key}: unknown section '${spec.section}'`)
        }
        if (
            spec.binding.consumer === 'plan' &&
            spec.binding.target === undefined
        ) {
            problems.push(`${spec.key}: a plan consumer must name its target`)
        }
        if (
            spec.binding.consumer === 'none' &&
            spec.binding.reason === undefined
        ) {
            problems.push(`${spec.key}: a no-consumer key must say why`)
        }
        if (spec.secret === true && spec.default !== undefined) {
            problems.push(`${spec.key}: a secret cannot have a default`)
        }
        for (const condition of [spec.appliesWhen, spec.disabledWhen]) {
            if (condition === undefined) continue
            for (const key of conditionKeys(condition)) {
                if (!keys.has(key)) {
                    problems.push(
                        `${spec.key}: condition reads undeclared '${key}'`
                    )
                }
            }
        }
        for (const check of spec.checks ?? []) {
            for (const key of conditionKeys(check.when)) {
                if (!keys.has(key)) {
                    problems.push(
                        `${spec.key}: check '${check.code}' reads undeclared '${key}'`
                    )
                }
            }
        }
        if (spec.defaultFrom !== undefined) {
            if (!keys.has(spec.defaultFrom)) {
                problems.push(
                    `${spec.key}: defaultFrom '${spec.defaultFrom}' is undeclared`
                )
            } else if (
                (order.get(spec.defaultFrom) ?? 0) >= (spec.order ?? 0)
            ) {
                problems.push(
                    `${spec.key}: defaultFrom '${spec.defaultFrom}' must have a lower order`
                )
            }
        }
        if (spec.control.kind === 'select' && spec.default !== undefined) {
            const allowed = spec.control.options.map((option) => option.value)
            const defaultText =
                typeof spec.default === 'object'
                    ? JSON.stringify(spec.default)
                    : String(spec.default)
            if (!allowed.includes(defaultText)) {
                problems.push(`${spec.key}: default is not one of the options`)
            }
        }
        const control = spec.control
        if (control.kind === 'rows' && control.uniqueBy !== undefined) {
            const uniqueBy = control.uniqueBy
            if (!control.columns.some((column) => column.key === uniqueBy)) {
                problems.push(
                    `${spec.key}: uniqueBy '${uniqueBy}' is not a column`
                )
            }
        }
    }
    return problems
}

export { SETTING_SECTIONS, SETTING_SPEC_BY_KEY, SETTING_SPECS }
