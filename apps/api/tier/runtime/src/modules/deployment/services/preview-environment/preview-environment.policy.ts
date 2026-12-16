import { isRecord } from '@n0safe-labs/type-guards'

import {
    previewPolicyProblems,
    resolvePreviewPolicy,
    type PreviewPolicy,
    type PreviewRunPlan,
    type PreviewSecretClassificationValue,
    type PreviewSecretInheritance,
    type PreviewSecretsPolicy,
} from '@deployer/runtime-contracts'
import type { PreviewEnvOverlayStrategy } from '@deployer/shared/core/modules/deployment/services/preview-env-overlay.service'

import { RuntimeForbidden } from '../../../../core/runtime.errors'

/**
 * DEPLOY-105 / DEPLOY-106: the preview environment is the SAME service run with a
 * preview-scoped environment. Two rules live here, both pure:
 *
 *  - the overlay is applied only for `preview`, and a preview of a FORK pull request
 *    never inherits the service's environment (which is the production one);
 *  - a project must opt in before a fork pull request builds at all (default off).
 */
export type PreviewEnvironmentPolicy = {
    /**
     * Whether a pull request opened from a fork may build a preview. Off unless the
     * project saved `allowForkPrPreviews`; untrusted code is not run by default.
     */
    readonly allowForkPrPreviews: boolean
}

export function resolvePreviewEnvironmentPolicy(
    projectSettings: Record<string, unknown> | null | undefined
): PreviewEnvironmentPolicy {
    const settings = isRecord(projectSettings ?? null) ? projectSettings : null
    return {
        allowForkPrPreviews: settings?.allowForkPrPreviews === true,
    }
}

/**
 * DEPLOY-106: refuse a fork pull request's preview when the project has not opted in.
 * A non-fork preview is always allowed here (the preview-enabled checks are separate).
 */
export function assertPreviewForkAllowed(input: {
    policy: PreviewEnvironmentPolicy
    environment: string
    isFork: boolean
}): void {
    if (input.environment !== 'preview' || !input.isFork) return
    if (input.policy.allowForkPrPreviews) return
    throw new RuntimeForbidden({
        reason: 'Preview deployments for pull requests opened from a fork are disabled for this project. A project admin can enable them in project settings (allowForkPrPreviews).',
    })
}

/**
 * DEPLOY-105: what the overlay service combines. A trusted preview merges the
 * preview environment's own variables over the service's; a fork preview carries
 * NONE of the base values, because the base is where the production secrets are
 * and a value cannot be classified as a secret here.
 */
export function previewEnvironmentOverlay(input: {
    base: Record<string, string>
    overlay: Record<string, string>
    isFork: boolean
    /** F05 preview secrets policy; omitted keeps the legacy merge behaviour. */
    secretsPolicy?: PreviewSecretsPolicy
    /** F05 preview-secret bindings resolved from `preview_secret_bindings`. */
    bindingValues?: Record<string, string>
    /** Explicit inheritance rule; legacy `secretsPolicy` keeps its old default when absent. */
    secretInheritance?: PreviewSecretInheritance
    /** Explicit per-key classification; unclassified keys are treated as secrets. */
    secretClassification?: Readonly<
        Record<string, PreviewSecretClassificationValue>
    >
    /** Classification of a binding value (`sealed` refs are preserved verbatim). */
    bindingClassification?: Readonly<
        Record<string, PreviewSecretClassificationValue>
    >
    /** Bindings that come from the baseline: only applied when inheritance allows the key. */
    bindingInheritFromBaseline?: Readonly<Record<string, boolean>>
}): {
    base: Record<string, string>
    overlay: Record<string, string>
    strategy: PreviewEnvOverlayStrategy
} {
    // A fork preview never carries any platform value, whatever the policy says.
    if (input.isFork) {
        return { base: {}, overlay: {}, strategy: 'replace' }
    }
    // Legacy callers without a canonical policy keep the original merge.
    if (input.secretsPolicy === undefined) {
        return { base: input.base, overlay: input.overlay, strategy: 'merge' }
    }
    const classification = input.secretClassification
    const explicitInheritance = input.secretInheritance !== undefined
    const mode: 'none' | 'allow-list' | 'all' =
        input.secretInheritance?.mode ??
        (input.secretsPolicy === 'inherit-baseline'
            ? classification === undefined
                ? // Legacy compatibility: inherit-baseline without explicit
                  // classification keeps inheriting the whole baseline.
                  'all'
                : 'allow-list'
            : 'none')
    const allowKeys = new Set(input.secretInheritance?.allowKeys ?? [])
    const baselineAllowed = (key: string): boolean => {
        if (input.secretsPolicy === 'none') return false
        if (mode === 'all') return true
        if (classification?.[key] === 'non-secret') return true
        if (mode === 'allow-list' && allowKeys.has(key)) return true
        return false
    }

    // Withhold baseline secrets unless the explicit inheritance/classification
    // allows the key. Baseline values are never rewritten, only selected.
    const base: Record<string, string> = {}
    for (const [key, value] of Object.entries(input.base)) {
        if (baselineAllowed(key)) base[key] = value
    }

    const bindings: Record<string, string> = {}
    if (input.secretsPolicy !== 'none') {
        for (const [key, value] of Object.entries(input.bindingValues ?? {})) {
            const inheritsFromBaseline =
                input.bindingInheritFromBaseline?.[key] === true
            if (inheritsFromBaseline && !baselineAllowed(key)) continue
            // Sealed references stay exactly as stored; resolution happens at
            // deploy time and never exposes a value here.
            bindings[key] = value
        }
    }

    // Preview-scoped overlay values and bindings win over baseline values.
    return {
        base,
        overlay: {
            ...input.overlay,
            ...bindings,
        },
        strategy: 'merge',
    }
}

/**
 * F05: resolve the canonical runtime preview policy from the effective service
 * settings (which already merge group settings) and legacy project settings.
 */
export function resolveDeploymentPreviewPolicy(seed: {
    settings?: Record<string, unknown> | null
    projectSettings?: Record<string, unknown> | null
}): PreviewPolicy {
    return resolvePreviewPolicy({
        groupSettings: seed.settings ?? null,
        legacyProjectSettings: seed.projectSettings ?? null,
    })
}

/**
 * F05: refuse a preview deployment when the policy disables previews or carries
 * a blocking policy problem (production write/secrets or invalid documents).
 * Non-preview environments are a no-op.
 */
export function assertDeploymentPreviewPolicyAllowed(input: {
    policy: PreviewPolicy
    environment: string
    isFork: boolean
    rawSettings?: Record<string, unknown> | null
}): void {
    if (input.environment !== 'preview') return
    if (!input.policy.enabled) {
        throw new RuntimeForbidden({
            reason: 'previews.enabled is false (previews_disabled)',
        })
    }
    const problems = previewPolicyProblems(input.policy, {
        groupSettings: input.rawSettings ?? null,
    })
    if (problems.length > 0) {
        throw new RuntimeForbidden({
            reason: `preview policy refused (${problems.join(', ')})`,
        })
    }
}

type ProvidesDocument = {
    peer: boolean
    own: boolean
    shared: ReadonlyArray<{
        environmentKind: string
        access: readonly string[]
    }>
    namespaceBy?: string | null
}

function providesOf(
    value: Record<string, unknown> | null
): ProvidesDocument | null {
    if (value === null) return null
    if (typeof value.peer !== 'boolean' || typeof value.own !== 'boolean') {
        return null
    }
    if (!Array.isArray(value.shared)) return null
    for (const entry of value.shared) {
        if (typeof entry !== 'object' || entry === null) return null
        const record = entry as Record<string, unknown>
        if (typeof record.environmentKind !== 'string') return null
        if (
            !Array.isArray(record.access) ||
            !record.access.every((access) => typeof access === 'string')
        ) {
            return null
        }
    }
    if (
        value.namespaceBy !== undefined &&
        value.namespaceBy !== null &&
        typeof value.namespaceBy !== 'string'
    ) {
        return null
    }
    return value as unknown as ProvidesDocument
}

/**
 * F05: enforce the dependency-access and provides policy for a preview run.
 * `read-only` allows only shared/external dependencies; `namespaced` and
 * `read-write` allow every mode. Seeding is only legal on owned resources.
 * A dependency's stored `provides` document decides whether an owned copy
 * (`own`) or a shared/staging instance (`shared`) is allowed.
 */
export function assertPreviewRunPolicy(input: {
    policy: PreviewPolicy
    plan: PreviewRunPlan
    dependencyProvides: ReadonlyArray<{
        serviceId: string | null
        provides: Record<string, unknown> | null
    }>
}): void {
    const providesByService = new Map(
        input.dependencyProvides.map((entry) => [
            entry.serviceId,
            entry.provides,
        ])
    )
    for (const dependency of input.plan.dependencies) {
        const owned =
            dependency.mode === 'isolated' || dependency.mode === 'ephemeral'
        const allowedByPolicy =
            input.policy.dependencies === 'read-only'
                ? dependency.mode === 'shared' || dependency.mode === 'external'
                : true
        if (!allowedByPolicy) {
            throw new RuntimeForbidden({
                reason:
                    `Preview dependency '${dependency.key}' uses mode '${dependency.mode}', ` +
                    `which previews.dependencies='${input.policy.dependencies}' does not allow`,
            })
        }
        if (dependency.seed !== 'none' && !owned) {
            throw new RuntimeForbidden({
                reason:
                    `Preview dependency '${dependency.key}' is '${dependency.mode}' and cannot be seeded; ` +
                    'previews.dependencies refuses writing to a resource this run does not own',
            })
        }
        if (dependency.mode === 'external' && !dependency.externalUrl) {
            throw new RuntimeForbidden({
                reason: `Preview dependency '${dependency.key}' is external but has no externalUrl (previews.dependencies)`,
            })
        }
        if (
            dependency.serviceId === null ||
            dependency.serviceId === undefined ||
            dependency.mode === 'external'
        ) {
            continue
        }
        const rawProvides = providesByService.get(dependency.serviceId) ?? null
        if (rawProvides === null) continue
        const provides = providesOf(rawProvides)
        if (provides === null) {
            throw new RuntimeForbidden({
                reason: `preview_policy_provides_invalid: dependency '${dependency.key}' has a malformed previews.provides document`,
            })
        }
        if (owned && provides.own !== true) {
            throw new RuntimeForbidden({
                reason: `previews.provides for dependency '${dependency.key}' does not allow its own copy (own is not true)`,
            })
        }
        if (
            (dependency.mode === 'shared' || dependency.mode === 'staging') &&
            !provides.shared.some((entry) =>
                entry.access.some(
                    (access) =>
                        access === 'read-only' ||
                        access === 'namespaced' ||
                        access === 'read-write'
                )
            )
        ) {
            throw new RuntimeForbidden({
                reason: `previews.provides for dependency '${dependency.key}' allows no shared/staging access`,
            })
        }
    }
}
