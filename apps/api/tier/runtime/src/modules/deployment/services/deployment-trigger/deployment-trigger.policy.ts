import { isRecord } from '@n0safe-labs/type-guards'

import { watchPathsMatch } from '@deployer/contracts-entities'

import type { DeploymentRefusalCode } from '../../../../core/runtime.errors'

/**
 * DEPLOY-008/DEPLOY-096: whether a trigger may deploy at all.
 *
 * `isActive` ("deployments paused"), `service_environments.isEnabled`, the link `overrides`, the
 * environment `rules.autoDeployEnabled`, and the saved git-provider `webhookEnabled` /
 * `autoSyncEnabled` / `branch` were all stored and never consulted: a push deployed a paused
 * environment and a disabled service while the UI showed both as off. This is the ONE place that
 * reads them; the trigger resolution (`DeploymentService`), the push trigger source and the
 * webhook path all call it, so they cannot disagree.
 *
 * Pure: the facts are passed in, so the rule is testable without a database.
 */

/** `manual` = a person asked. `event` = a provider event (push/PR) triggered it. `auto-update` = the runtime's image-digest sweep asked for a new release. */
export type DeploymentOrigin = 'manual' | 'event' | 'auto-update'

export type DeploymentEnvironmentFacts = {
    readonly isActive: boolean
    /** `stable | preview | ephemeral`; a preview env is not pinned to one branch. */
    readonly kind: string
    readonly rules: Record<string, unknown> | null
    readonly deploymentConfig: Record<string, unknown> | null
}

export type DeploymentLinkFacts = {
    readonly isEnabled: boolean
    readonly overrides: Record<string, unknown> | null
}

export type DeploymentTriggerPolicyInput = {
    readonly origin: DeploymentOrigin
    readonly environmentName: string
    /** null when the project has no environment under that name. */
    readonly environment: DeploymentEnvironmentFacts | null
    /** null when the service was never explicitly linked to this environment. */
    readonly link: DeploymentLinkFacts | null
    readonly providerConfig: Record<string, unknown> | null
    /** The ref this deployment would build; null when the trigger names none. */
    readonly branch: string | null
    /** PROJ-072: a matching environment trigger already pinned the branch; do not re-apply the tracked-branch rule. */
    readonly branchPinnedByTrigger?: boolean
    /**
     * PROJ-046 / DEPLOY-041: the files a push touched, when the trigger knows them.
     * `null`/absent means "not a push" (a manual or API deploy), so watch paths
     * cannot refuse it.
     */
    readonly changedFiles?: readonly string[] | null
}

export type DeploymentTriggerRefusal = {
    readonly allowed: false
    readonly code: DeploymentRefusalCode
    readonly reason: string
}

export type DeploymentTriggerDecision =
    | {
          readonly allowed: true
          /** The link `overrides` the plan consumes, applied to the effective config. */
          readonly overrides: Record<string, unknown>
      }
    | DeploymentTriggerRefusal

function booleanField(
    record: Record<string, unknown> | null | undefined,
    key: string
): boolean | null {
    const value = record?.[key]
    return typeof value === 'boolean' ? value : null
}

function stringField(
    record: Record<string, unknown> | null | undefined,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

/** The saved watch list; anything that is not a string is not a pattern. */
function watchPathsField(
    record: Record<string, unknown> | null | undefined
): string[] {
    const value = record?.watchPaths
    return Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : []
}

function refuse(
    code: DeploymentRefusalCode,
    reason: string
): DeploymentTriggerRefusal {
    return { allowed: false, code, reason }
}

/**
 * The link `overrides` the deploy plan actually consumes. `disabled` is a refusal (not a patch);
 * `replicas`/`strategy` are merged into the effective config, which the sealed manifest records.
 * `providerRefOverride`/`runnerRefOverride` name a profile no resolver exists for yet, so they are
 * left to PROJ rather than silently ignored here.
 */
function overridePatch(
    overrides: Record<string, unknown> | null
): Record<string, unknown> {
    if (!overrides) return {}
    const replicas = isRecord(overrides.replicas) ? overrides.replicas : null
    const strategy = stringField(overrides, 'strategy')
    return {
        ...(replicas ? { replicas } : {}),
        ...(strategy ? { deploymentStrategy: strategy } : {}),
    }
}

export function evaluateDeploymentTriggerPolicy(
    input: DeploymentTriggerPolicyInput
): DeploymentTriggerDecision {
    const environment = input.environment

    if (environment === null) {
        return refuse(
            'environment_not_found',
            `Environment '${input.environmentName}' does not exist in this project; create it before deploying to it`
        )
    }

    if (!environment.isActive) {
        return refuse(
            'environment_inactive',
            `Environment '${input.environmentName}' is inactive: deployments to it are paused`
        )
    }

    const link = input.link
    if (link) {
        if (booleanField(link.overrides, 'disabled') === true) {
            return refuse(
                'environment_link_disabled',
                `Service is disabled in environment '${input.environmentName}' by its environment override`
            )
        }
        if (!link.isEnabled) {
            return refuse(
                'environment_link_disabled',
                `Service is not enabled in environment '${input.environmentName}'`
            )
        }
    }

    // A person may deploy what the saved configuration would not deploy by itself: these toggles
    // govern AUTOMATIC deploys only. Blocking a manual deploy here would make the deploy button
    // lie about its own preconditions.
    //
    // An image auto-update is automatic too, so the environment's auto-deploy switch applies.
    // It is NOT a provider event, though: the webhook/auto-sync/branch/watch-path rules
    // describe git pushes, and applying them to a prebuilt image would refuse every update.
    if (input.origin !== 'manual') {
        const autoDeployEnabled =
            booleanField(environment.rules, 'autoDeployEnabled') ??
            booleanField(environment.deploymentConfig, 'autoDeployEnabled') ??
            true
        if (!autoDeployEnabled) {
            return refuse(
                'auto_deploy_disabled',
                `Automatic deployment is disabled for environment '${input.environmentName}'; deploy it manually`
            )
        }
    }

    if (input.origin === 'event') {
        // The git-provider toggles describe the TRACKED BRANCH: a push to it may deploy, a PR
        // preview is not it. A preview env is named after the PR/branch it serves, so those rules
        // do not apply there — the wizard's default (`webhookEnabled: false`) would otherwise make
        // every PR preview dead on arrival.
        if (environment.kind === 'stable') {
            if (
                booleanField(input.providerConfig, 'webhookEnabled') === false
            ) {
                return refuse(
                    'webhook_disabled',
                    'Webhooks are disabled for this service, so a provider event cannot deploy it'
                )
            }

            if (
                booleanField(input.providerConfig, 'autoSyncEnabled') === false
            ) {
                return refuse(
                    'auto_sync_disabled',
                    'Auto-sync is disabled for this service, so a new commit does not deploy it'
                )
            }

            const trackedBranch = stringField(input.providerConfig, 'branch')
            if (
                input.branchPinnedByTrigger !== true &&
                trackedBranch !== null &&
                input.branch !== null &&
                input.branch !== trackedBranch
            ) {
                return refuse(
                    'branch_not_tracked',
                    `Branch '${input.branch}' is not the tracked branch '${trackedBranch}'; a push deploys only the tracked branch`
                )
            }
        }

        // PROJ-046 / DEPLOY-041: watch paths are the monorepo filter — a push that
        // touched none of the service's paths is not that service's release. Only a
        // trigger that knows the changed files can decide, so a payload without them
        // (force push, truncated event) still deploys rather than silently dropping.
        if (input.changedFiles) {
            const watchPaths = watchPathsField(input.providerConfig)
            if (!watchPathsMatch(watchPaths, input.changedFiles)) {
                const named = watchPaths.slice(0, 3).join(', ')
                const more =
                    watchPaths.length > 3
                        ? ` and ${String(watchPaths.length - 3)} more`
                        : ''
                return refuse(
                    'watch_paths_unmatched',
                    `No changed file matches the service's watch paths (${named}${more}); this push does not deploy it`
                )
            }
        }
    }

    return { allowed: true, overrides: overridePatch(link?.overrides ?? null) }
}
