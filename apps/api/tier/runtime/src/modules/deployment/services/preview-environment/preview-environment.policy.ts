import { isRecord } from '@n0safe-labs/type-guards'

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
}): {
    base: Record<string, string>
    overlay: Record<string, string>
    strategy: PreviewEnvOverlayStrategy
} {
    if (input.isFork) {
        return { base: {}, overlay: {}, strategy: 'replace' }
    }
    return { base: input.base, overlay: input.overlay, strategy: 'merge' }
}
