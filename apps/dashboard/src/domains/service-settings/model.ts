import { sameValue } from '@deployer/capabilities'
import type { SettingSpec } from '@deployer/capabilities'
import { SETTING_SPEC_BY_KEY } from '@deployer/contracts-entities'

/** The wire shape the BFF returns; kept structural so the dashboard need not import a service contract. */
export interface SettingsValue {
    readonly key: string
    readonly visible: boolean
    readonly disabledReason?: string
    readonly set: boolean
    readonly value?: unknown
    readonly secret: boolean
    readonly source: string | null
    readonly sourceLabel?: string
    readonly sourceLevelId?: string
    readonly locked: boolean
    readonly lockedBy?: string
}

export interface SettingsIssue {
    readonly key: string
    readonly code: string
    readonly message: string
}

export interface SettingsView {
    readonly values: readonly SettingsValue[]
    readonly issues: readonly SettingsIssue[]
    readonly etag: string
}

/** What the form may send: a key removed is `null`, a key unchanged is absent. */
export type SettingsDraft = Readonly<Record<string, unknown>>

export interface SettingsPatch {
    readonly set: Record<string, unknown>
    readonly unset: string[]
}

/**
 * The draft → wire translation (`20b-settings-ux.md` §2).
 *
 * Only edited paths are sent: a field the operator never touched must not appear in the write,
 * or a group default or a newer dashboard value would be silently pinned. `null` means "unset";
 * an explicit value equal to the effective one is dropped, because sending it would create a
 * service-level override that shadows a default.
 */
export function buildSettingsPatch(
    view: Pick<SettingsView, 'values'>,
    draft: SettingsDraft
): SettingsPatch {
    const current = new Map(view.values.map((entry) => [entry.key, entry]))
    const set: Record<string, unknown> = {}
    const unset: string[] = []

    for (const [key, next] of Object.entries(draft)) {
        const existing = current.get(key)
        if (next === null) {
            if (existing?.set === true) unset.push(key)
            continue
        }
        if (existing?.set === true && sameValue(existing.value, next)) continue
        set[key] = next
    }

    return { set, unset }
}

/** True when there is nothing to save, so the save bar can stay closed. */
export function isCleanPatch(patch: SettingsPatch): boolean {
    return Object.keys(patch.set).length === 0 && patch.unset.length === 0
}

/**
 * Whether two writes describe the same change: key order and unset order do not matter.
 *
 * A key present with `undefined` is NOT the same as an absent key: `undefined` has no JSON
 * representation, so one of the two patches would lose the key on the wire. `sameValue` compares
 * the `set` records as objects (order-insensitively); the unset lists are sorted before comparing.
 */
export function sameSettingsPatch(
    left: SettingsPatch,
    right: SettingsPatch
): boolean {
    if (!sameValue(left.set, right.set)) return false
    if (left.unset.length !== right.unset.length) return false
    const leftUnset = [...left.unset].sort()
    const rightUnset = [...right.unset].sort()
    return leftUnset.every((key, index) => key === rightUnset[index])
}

/** The parts of an impact report the save gate reads; structural so no service contract is imported. */
export interface SettingsImpactReport {
    readonly readyToSave: boolean
    readonly blocked: readonly {
        readonly path: string
        readonly code: string
        readonly message: string
        readonly fix?: string | undefined
    }[]
    readonly confirmations: readonly string[]
    readonly notices: readonly string[]
    readonly truncated: boolean
}

/**
 * A save must not proceed while the preview lists a blocker.
 *
 * `readyToSave` already encodes "no blockers", but the explicit length check keeps a partial or
 * older report from slipping past if the two ever disagree.
 */
export function previewBlocksSave(impact: SettingsImpactReport): boolean {
    return !impact.readyToSave || impact.blocked.length > 0
}

/**
 * A save needs explicit confirmation when the report lists consequences (`confirmations`).
 * `readyToSave` does NOT cover this: a blocked-free report can still recreate a container.
 */
export function needsSaveConfirmation(
    impact: Pick<SettingsImpactReport, 'confirmations'>
): boolean {
    return impact.confirmations.length > 0
}

export interface FormRow {
    readonly key: string
    readonly spec: SettingSpec
    readonly visible: boolean
    readonly disabledReason?: string
    readonly set: boolean
    readonly value?: unknown
    readonly secret: boolean
    readonly source: string | null
    readonly sourceLabel?: string
    readonly sourceLevelId?: string
    readonly locked: boolean
    readonly lockedBy?: string
}

/**
 * The rows the form renders: declared specs in registry order, joined with the view.
 *
 * A key declared by the registry but absent from the read model is shown unset rather than
 * dropped, so an older server cannot hide a field the dashboard knows and then delete it.
 */
export function formRows(
    view: Pick<SettingsView, 'values'>
): readonly FormRow[] {
    const byKey = new Map(view.values.map((entry) => [entry.key, entry]))
    return [...SETTING_SPEC_BY_KEY.values()]
        .sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
        .map((spec) => {
            const entry = byKey.get(spec.key)
            return {
                key: spec.key,
                spec,
                // A key the server did not report is rendered (unset): an older server must not
                // hide a field the dashboard knows. Registry-declared conditions are the server's job.
                visible: entry?.visible ?? true,
                ...(entry?.disabledReason === undefined
                    ? {}
                    : { disabledReason: entry.disabledReason }),
                set: entry?.set ?? false,
                ...(entry !== undefined && 'value' in entry
                    ? { value: entry.value }
                    : {}),
                secret: spec.secret === true,
                source: entry?.source ?? null,
                ...(entry?.sourceLabel === undefined
                    ? {}
                    : { sourceLabel: entry.sourceLabel }),
                locked: entry?.locked ?? false,
                ...(entry?.lockedBy === undefined
                    ? {}
                    : { lockedBy: entry.lockedBy }),
            }
        })
}

/** Errors grouped by the key that owns them, for inline placement. */
export function issuesByKey(
    view: Pick<SettingsView, 'issues'>
): ReadonlyMap<string, SettingsIssue[]> {
    const grouped = new Map<string, SettingsIssue[]>()
    for (const issue of view.issues) {
        const list = grouped.get(issue.key) ?? []
        list.push(issue)
        grouped.set(issue.key, list)
    }
    return grouped
}

/**
 * The explain read's shape, structurally (the dashboard does not import the
 * service contract's zod module here). Values are optional because the server
 * omits them for secret settings; the display helper below enforces the same
 * boundary client-side.
 */
export interface SettingsOriginStep {
    readonly layer: string
    readonly action: string
    readonly value?: unknown
    readonly why: string
}

export interface SettingsOriginExplanation {
    readonly key: string
    readonly value?: unknown
    readonly source: string | null
    readonly steps: readonly SettingsOriginStep[]
}

export interface SettingsOriginDisplay {
    readonly key: string
    readonly source: string | null
    readonly secret: boolean
    readonly value?: unknown
    readonly steps: readonly SettingsOriginStep[]
}

/**
 * What the origins popover may render: for a secret setting, neither the
 * top-level value nor any step's value survives, even if a payload wrongly
 * carried one. Layer, action and why are always kept.
 */
export function originDisplay(
    explanation: SettingsOriginExplanation,
    secret: boolean
): SettingsOriginDisplay {
    return {
        key: explanation.key,
        source: explanation.source,
        secret,
        ...(secret || explanation.value === undefined
            ? {}
            : { value: explanation.value }),
        steps: explanation.steps.map((step) => ({
            layer: step.layer,
            action: step.action,
            why: step.why,
            ...(secret || step.value === undefined
                ? {}
                : { value: step.value }),
        })),
    }
}
