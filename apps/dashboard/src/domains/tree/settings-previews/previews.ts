import {
    visibleEnvironments,
    type VisibleEnvironment,
} from '../environments/environments'
import { pathOfNode } from '../core/path'
import { resolveSetting, type Resolved } from './settings'

import type { TreeState } from '../core/types'

/**
 * Previews at the group level.
 *
 * A preview is not an environment and not a group. It is a temporary instance of one service,
 * cut from an environment (its baseline) for one change. Groups give the defaults: a service
 * starts with whatever the groups above it say, and may override per service.
 *
 * The baseline is `auto` by default: the last non-production environment, or, when production is
 * the only environment, production in a forced safe mode (read-only or namespaced data,
 * preview-scoped secrets, jobs, consumers and webhooks off, sign-in protection).
 *
 * Instance ids read like environment instances with a change in place of the environment:
 * `northwind/storefront/shop@production` (long-lived) and `northwind/storefront/shop@pr-142`
 * (a preview).
 */

/** `auto`, or the name of an environment. Old stored values (`staging`, `development`, `production`) still resolve. */
export type PreviewBaselineKind = string
export type PreviewProtection = 'none' | 'sign-in' | 'token'
export type PreviewAccess = 'read-only' | 'namespaced' | 'read-write'
export type PreviewSecrets = 'preview-scoped' | 'inherit-baseline' | 'none'
export type PreviewTtl = '6h' | '24h' | '3d' | '7d' | 'merged'

export const AUTO_BASELINE = 'auto'

export interface PreviewDefaults {
    enabled: boolean
    /** `auto` or an environment name. The field keeps its old name for the callers that read it. */
    baselineKind: PreviewBaselineKind
    ttl: PreviewTtl
    urlPattern: string
    maxConcurrent: number
    protection: PreviewProtection
    approval: boolean
    access: PreviewAccess
    secrets: PreviewSecrets
}

export const BASE_PREVIEW_DEFAULTS: PreviewDefaults = {
    enabled: false,
    baselineKind: AUTO_BASELINE,
    ttl: '24h',
    urlPattern: 'pr-{number}.{service}.{domain}',
    maxConcurrent: 10,
    protection: 'none',
    approval: false,
    access: 'read-only',
    secrets: 'preview-scoped',
}

export type PreviewKey = keyof PreviewDefaults

const KEY_OF: Record<PreviewKey, string> = {
    enabled: 'previews.enabled',
    baselineKind: 'previews.baseline',
    ttl: 'previews.ttl',
    urlPattern: 'previews.urlPattern',
    maxConcurrent: 'previews.maxConcurrent',
    protection: 'previews.protection',
    approval: 'previews.approval',
    access: 'previews.dependencies',
    secrets: 'previews.secrets',
}

export interface PreviewField<K extends PreviewKey = PreviewKey> {
    value: PreviewDefaults[K]
    /** Where the value comes from: a setting somewhere in the tree, or the platform's own default. */
    source: Resolved | null
}

export type PreviewResolution = { [K in PreviewKey]: PreviewField<K> }

/** Every preview default for a group or service, with where each value comes from. */
export function resolvePreviewDefaults(
    state: TreeState,
    nodeId: string
): PreviewResolution {
    const out: Partial<Record<PreviewKey, PreviewField>> = {}
    for (const key of Object.keys(KEY_OF) as PreviewKey[]) {
        const source = resolveSetting(state, nodeId, KEY_OF[key])
        const raw = source?.value
        const fallback = BASE_PREVIEW_DEFAULTS[key]
        const value =
            raw !== undefined && typeof raw === typeof fallback ? raw : fallback
        out[key] = {
            value,
            source:
                raw !== undefined && typeof raw === typeof fallback
                    ? source
                    : null,
        } as PreviewField
    }
    return out as PreviewResolution
}

export interface BaselineResolution {
    /** The environment a preview borrows, or null when the node sees none. */
    environment: VisibleEnvironment | null
    /** What the setting says: `auto` or a name. */
    requested: string
    /** Picked by `auto` (or by falling back to it). */
    auto: boolean
    /** Production is the baseline because nothing else exists: previews run in forced safe mode. */
    safeMode: boolean
    /** A name was asked for that is not an environment here, so `auto` was used instead. */
    fellBack: boolean
}

function autoBaseline(
    visible: readonly VisibleEnvironment[]
): VisibleEnvironment | null {
    // The non-production one closest to production (last by order) is the most representative copy.
    const others = visible.filter((entry) => entry.tier === 'other')
    return (
        others.at(-1) ??
        visible.find((entry) => entry.tier === 'production') ??
        null
    )
}

/** Which environment a preview borrows, and whether it must run in safe mode. */
export function resolveBaseline(
    state: TreeState,
    nodeId: string,
    choice?: string
): BaselineResolution {
    const requested =
        choice ?? resolvePreviewDefaults(state, nodeId).baselineKind.value
    const visible = visibleEnvironments(state, nodeId)
    const fromAuto = (fellBack: boolean): BaselineResolution => {
        const environment = autoBaseline(visible)
        return {
            environment,
            requested,
            auto: true,
            safeMode: environment?.tier === 'production',
            fellBack,
        }
    }
    if (requested === AUTO_BASELINE) return fromAuto(false)
    const byName = visible.find((entry) => entry.name === requested)
    if (byName !== undefined)
        return {
            environment: byName,
            requested,
            auto: false,
            safeMode: false,
            fellBack: false,
        }
    // Values stored before the tier: the last environment that was stored with that kind.
    const legacy = visible.filter((entry) => entry.kind === requested).at(-1)
    if (legacy !== undefined)
        return {
            environment: legacy,
            requested,
            auto: false,
            safeMode: false,
            fellBack: false,
        }
    return fromAuto(visible.length > 0)
}

/** The environment a preview borrows, or null when the node sees none. */
export function baselineEnvironment(
    state: TreeState,
    nodeId: string,
    choice?: string
): VisibleEnvironment | null {
    return resolveBaseline(state, nodeId, choice).environment
}

export interface BaselineChoice {
    value: string
    label: string
    description: string
}

/** What the baseline control offers: `auto` first, then every environment the node sees by name. */
export function baselineChoices(
    state: TreeState,
    nodeId: string
): BaselineChoice[] {
    const visible = visibleEnvironments(state, nodeId)
    const picked = autoBaseline(visible)
    const autoText =
        picked === null
            ? 'The last non-production environment, or production in safe mode.'
            : picked.tier === 'production'
              ? 'Only production exists here, so previews borrow it in safe mode: read-only, no jobs, no webhooks.'
              : `The last non-production environment. Today that is ${picked.name}.`
    return [
        { value: AUTO_BASELINE, label: 'Automatic', description: autoText },
        ...visible.map((entry) => ({
            value: entry.name,
            label: entry.name,
            description:
                entry.tier === 'production'
                    ? 'Production. Keep access read-only.'
                    : 'Not production. Safe to write to.',
        })),
    ]
}

export interface SafeModePolicy {
    access: 'read-only' | 'namespaced'
    secrets: 'preview-scoped'
    jobs: false
    consumers: false
    webhooks: false
    protection: 'sign-in' | 'token'
}

/** What a preview is held to when production is its baseline by default; null when it is not. */
export function previewSafeMode(
    state: TreeState,
    nodeId: string
): SafeModePolicy | null {
    if (!resolveBaseline(state, nodeId).safeMode) return null
    const resolved = resolvePreviewDefaults(state, nodeId)
    return {
        access:
            resolved.access.value === 'namespaced' ? 'namespaced' : 'read-only',
        secrets: 'preview-scoped',
        jobs: false,
        consumers: false,
        webhooks: false,
        protection: resolved.protection.value === 'token' ? 'token' : 'sign-in',
    }
}

export interface PreviewProblem {
    kind:
        | 'no-baseline'
        | 'no-environments'
        | 'production-write'
        | 'production-baseline'
        | 'pattern'
    message: string
}

/** What stops previews from working well for this node, in words that say what to do. */
export function previewProblems(
    state: TreeState,
    nodeId: string
): PreviewProblem[] {
    const resolved = resolvePreviewDefaults(state, nodeId)
    if (!resolved.enabled.value) return []
    const problems: PreviewProblem[] = []
    const baseline = resolveBaseline(state, nodeId)
    if (baseline.environment === null) {
        problems.push({
            kind: 'no-environments',
            message:
                'Previews need an environment to borrow from. Declare environments on a group above first.',
        })
    } else if (baseline.fellBack) {
        problems.push({
            kind: 'no-baseline',
            message: `"${baseline.requested}" is not an environment here, so previews borrow ${baseline.environment.name} instead. Pick another one, or choose automatic.`,
        })
    }
    if (
        baseline.environment?.tier === 'production' &&
        !baseline.safeMode &&
        resolved.access.value === 'read-write'
    ) {
        problems.push({
            kind: 'production-write',
            message:
                'Previews could write to production data. Choose read-only or namespaced access, or borrow from another environment.',
        })
    }
    if (baseline.safeMode) {
        problems.push({
            kind: 'production-baseline',
            message:
                'Previews read production data and cannot change it. Add a non-production environment to give previews somewhere safe to write.',
        })
    }
    if (
        !resolved.urlPattern.value.includes('{number}') &&
        !resolved.urlPattern.value.includes('{branch}')
    ) {
        problems.push({
            kind: 'pattern',
            message:
                'The address pattern needs {number} or {branch}, or two previews would share one address.',
        })
    }
    return problems
}

/** `northwind/storefront/shop@pr-142`. */
export function previewInstanceId(
    state: TreeState,
    serviceId: string,
    change: string | number
): string {
    const ref = typeof change === 'number' ? `pr-${String(change)}` : change
    return `${pathOfNode(state, serviceId)}@${ref}`
}

/** Whether another preview fits under the limit. */
export function canStartPreview(
    state: TreeState,
    serviceId: string,
    running: number
): { ok: boolean; reason: string } {
    const resolved = resolvePreviewDefaults(state, serviceId)
    if (!resolved.enabled.value)
        return { ok: false, reason: 'Previews are off for this service.' }
    if (running >= resolved.maxConcurrent.value)
        return {
            ok: false,
            reason: `This service already runs ${String(running)} previews, the most it may.`,
        }
    return { ok: true, reason: '' }
}
