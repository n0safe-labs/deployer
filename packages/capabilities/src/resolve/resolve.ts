import { ABSENT, containsSettingValue, sameValue } from '../json/json'

import type { Json } from '../ids'
import type { MaybeValue } from '../json/json'
import type { SettingSpec } from '../spec/spec'

/**
 * Inheritance resolution (`20-service-settings-model.md` §20.4, D9).
 *
 * Layers are ordered low → high: default, project, group, service, environment. One pure function
 * resolves them, so the read model, the compiler and `explain` cannot disagree about a value.
 *
 * The rules the group tables already encode, restated once:
 * - an `override` at a higher layer replaces a lower one;
 * - a `default` applies only when no layer sets an explicit `override`;
 * - `merge` unions arrays (in layer order) and shallow-merges maps;
 * - an `enforced` value at a lower layer locks the key: higher layers cannot remove or loosen it;
 * - an environment layer only sets keys whose scope is `environment`.
 */

export type SettingLayerId =
    'default' | 'project' | 'group' | 'service' | 'environment'

export type SettingAllow =
    | { readonly kind: 'values'; readonly values: readonly Json[] }
    | {
          readonly kind: 'range'
          readonly min?: number
          readonly max?: number
      }

export type SettingLayer = {
    readonly id: SettingLayerId
    /** Human name of the level (a group's name), used in provenance and explain. */
    readonly label?: string
    /** The concrete row (a group id) behind a `group`/`project` layer. */
    readonly levelId?: string
    readonly values: Readonly<Record<string, MaybeValue>>
    /** Keys this layer pins; a higher layer may add to a merge, never remove. */
    readonly enforced?: readonly string[]
    /** Narrowings this layer applies to keys below it. */
    readonly allows?: Readonly<Record<string, SettingAllow>>
}

export type ResolutionStep = {
    readonly layer: SettingLayerId
    readonly label?: string
    readonly levelId?: string
    readonly action:
        | 'default'
        | 'set'
        | 'merge'
        | 'skip-hidden'
        | 'skip-locked'
        | 'skip-scope'
    readonly value?: MaybeValue
    readonly why: string
}

export type ResolvedSetting = {
    readonly key: string
    /** `ABSENT` when nothing set it; the form renders "not set" rather than a fake default. */
    readonly value: MaybeValue
    readonly source: SettingLayerId | null
    /** The level's display name, when the layer named one. */
    readonly sourceLabel?: string
    readonly sourceLevelId?: string
    readonly locked: boolean
    readonly lockedBy?: SettingLayerId
    readonly steps: readonly ResolutionStep[]
}

export type ResolutionIssue = {
    readonly key: string
    readonly code:
        | 'unknown-key'
        | 'wrong-scope'
        | 'not-allowed'
        | 'out-of-range'
        | 'enforced'
        | 'merge-removes-enforced'
    readonly message: string
}

export type ResolutionResult = {
    readonly settings: ReadonlyMap<string, ResolvedSetting>
    readonly issues: readonly ResolutionIssue[]
}

const isPresent = (value: MaybeValue | undefined): value is MaybeValue =>
    value !== undefined

const isJsonArray = (value: MaybeValue): value is readonly Json[] =>
    Array.isArray(value)

const isJsonObject = (
    value: MaybeValue
): value is Readonly<Record<string, Json>> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

const allowedBy = (allow: SettingAllow, value: MaybeValue): boolean => {
    if (allow.kind === 'values') {
        return allow.values.some((candidate) => sameValue(candidate, value))
    }
    const numeric =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value)
              : null
    if (numeric === null || !Number.isFinite(numeric)) return false
    if (allow.min !== undefined && numeric < allow.min) return false
    if (allow.max !== undefined && numeric > allow.max) return false
    return true
}

function mergeValues(current: MaybeValue, next: MaybeValue): MaybeValue {
    if (isJsonArray(current) && isJsonArray(next)) {
        // Union, keeping the lower layer's order and rejecting duplicates by value.
        const result: Json[] = [...current]
        for (const item of next) {
            if (!result.some((candidate) => sameValue(candidate, item))) {
                result.push(item)
            }
        }
        return result
    }
    if (isJsonObject(current) && isJsonObject(next)) {
        return { ...current, ...next }
    }
    // A merge with scalars is the higher value; validation reports the shape mismatch.
    return next
}

/**
 * Resolve every declared setting through the layers.
 *
 * Unknown keys in a layer are reported, never dropped silently: a key written by a newer dashboard
 * is preserved in `extra` by the caller, and a typo must not look like an unset value.
 */
export function resolveSettings(input: {
    readonly specs: readonly SettingSpec[]
    readonly layers: readonly SettingLayer[]
    readonly environmentKind?: string
}): ResolutionResult {
    const issues: ResolutionIssue[] = []
    const declared = new Map(input.specs.map((spec) => [spec.key, spec]))
    const ordered = [...input.layers]

    for (const layer of ordered) {
        for (const key of Object.keys(layer.values)) {
            if (!declared.has(key)) {
                issues.push({
                    key,
                    code: 'unknown-key',
                    message: `'${key}' is not a declared setting (${layer.id})`,
                })
            }
        }
    }

    const settings = new Map<string, ResolvedSetting>()

    for (const spec of input.specs) {
        const steps: ResolutionStep[] = []
        let value: MaybeValue | undefined
        let source: SettingLayerId | null = null
        let locked = false
        let lockedBy: SettingLayerId | undefined
        let explicit = false
        let pendingDefault: {
            value: MaybeValue
            layer: SettingLayerId
        } | null = null
        /** Narrowings from every layer at or below the one being applied, in layer order. */
        const activeAllows: {
            readonly key: string
            readonly allow: SettingAllow
            readonly from: SettingLayerId
        }[] = []

        for (const layer of ordered) {
            for (const [key, allow] of Object.entries(layer.allows ?? {})) {
                activeAllows.push({ key, allow, from: layer.id })
            }
            const isEnvironment = layer.id === 'environment'
            const at = layer.values[spec.key]

            if (isEnvironment && spec.scope !== 'environment') {
                if (isPresent(at)) {
                    issues.push({
                        key: spec.key,
                        code: 'wrong-scope',
                        message: `'${spec.key}' is service-scoped and cannot be set per environment`,
                    })
                    steps.push({
                        layer: layer.id,
                        action: 'skip-scope',
                        why: 'an environment may only set environment-scoped keys',
                    })
                }
                continue
            }

            if (!isPresent(at)) continue

            if (locked) {
                const kept =
                    spec.mode === 'merge'
                        ? containsSettingValue(value, at)
                        : sameValue(value, at)
                if (!kept) {
                    issues.push({
                        key: spec.key,
                        code:
                            spec.mode === 'merge'
                                ? 'merge-removes-enforced'
                                : 'enforced',
                        message: `'${spec.key}' is enforced by ${String(lockedBy)} and cannot be changed here`,
                    })
                }
                steps.push({
                    layer: layer.id,
                    action: 'skip-locked',
                    why: `enforced by ${String(lockedBy)}`,
                })
                continue
            }

            if (layer.enforced?.includes(spec.key) === true) {
                if (spec.mode === 'merge' && value !== undefined) {
                    const merged = mergeValues(value, at)
                    if (!containsSettingValue(at, merged)) {
                        issues.push({
                            key: spec.key,
                            code: 'merge-removes-enforced',
                            message: `'${spec.key}' may only grow what ${layer.id} enforces`,
                        })
                    }
                    value = merged
                } else {
                    value = at
                }
                source = layer.id
                explicit = true
                locked = true
                lockedBy = layer.id
                steps.push({
                    layer: layer.id,
                    ...(layer.label === undefined
                        ? {}
                        : { label: layer.label }),
                    ...(layer.levelId === undefined
                        ? {}
                        : { levelId: layer.levelId }),
                    action: spec.mode === 'merge' ? 'merge' : 'set',
                    value: at,
                    why: 'enforced here; no layer above may change it',
                })
                continue
            }

            if (spec.mode === 'default' && explicit) {
                steps.push({
                    layer: layer.id,
                    action: 'skip-locked',
                    why: 'a default never overrides an explicit value',
                })
                continue
            }

            if (spec.mode === 'default') {
                pendingDefault = { value: at, layer: layer.id }
                steps.push({
                    layer: layer.id,
                    action: 'default',
                    value: at,
                    why: 'applies only while nothing sets it explicitly',
                })
                continue
            }

            if (spec.mode === 'merge' && value !== undefined) {
                value = mergeValues(value, at)
                source = layer.id
                steps.push({
                    layer: layer.id,
                    action: 'merge',
                    value: at,
                    why: 'unioned with the layers below',
                })
                continue
            }

            value = at
            source = layer.id
            explicit = true
            steps.push({
                layer: layer.id,
                ...(layer.label === undefined ? {} : { label: layer.label }),
                ...(layer.levelId === undefined
                    ? {}
                    : { levelId: layer.levelId }),
                action: 'set',
                value: at,
                why: 'replaces the layers below',
            })

            for (const active of activeAllows) {
                if (active.key !== spec.key || allowedBy(active.allow, at))
                    continue
                issues.push({
                    key: spec.key,
                    code:
                        active.allow.kind === 'values'
                            ? 'not-allowed'
                            : 'out-of-range',
                    message:
                        active.allow.kind === 'values'
                            ? `'${spec.key}' is narrowed by ${active.from} to ${active.allow.values
                                  .map((entry) => JSON.stringify(entry))
                                  .join(', ')}`
                            : `'${spec.key}' must be between ${String(active.allow.min ?? '-∞')} and ${String(active.allow.max ?? '∞')} (narrowed by ${active.from})`,
                })
            }
        }

        const resolved: MaybeValue | undefined = value ?? pendingDefault?.value
        if (resolved === undefined) {
            settings.set(spec.key, {
                key: spec.key,
                value: ABSENT,
                source: null,
                locked: false,
                steps,
            })
            continue
        }
        if (value === undefined && pendingDefault !== null) {
            source = pendingDefault.layer
        }
        const sourceLayer = ordered.find((layer) => layer.id === source)
        settings.set(spec.key, {
            key: spec.key,
            value: resolved,
            source,
            ...(sourceLayer?.label === undefined
                ? {}
                : { sourceLabel: sourceLayer.label }),
            ...(sourceLayer?.levelId === undefined
                ? {}
                : { sourceLevelId: sourceLayer.levelId }),
            locked,
            ...(lockedBy === undefined ? {} : { lockedBy }),
            steps,
        })
    }

    return { settings, issues }
}

/** The answer to "why is this value this?" — the steps that led to it, newest last. */
export function explainSetting(
    key: string,
    layers: readonly SettingLayer[],
    specs: readonly SettingSpec[]
): {
    readonly key: string
    readonly value: MaybeValue
    readonly source: SettingLayerId | null
    readonly steps: readonly ResolutionStep[]
} {
    const result = resolveSettings({ specs, layers })
    const resolved = result.settings.get(key)
    if (resolved === undefined) {
        return { key, value: ABSENT, source: null, steps: [] }
    }
    return {
        key,
        value: resolved.value,
        source: resolved.source,
        steps: resolved.steps,
    }
}
