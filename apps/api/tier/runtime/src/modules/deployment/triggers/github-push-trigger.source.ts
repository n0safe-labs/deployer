import { Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import { changedFilesFromPush } from '@deployer/contracts-entities'
import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { attempt } from '../../../core/effects'
import { evaluateDeploymentTriggerPolicy } from '../services/deployment-trigger.policy'
import {
    resolveTriggeredEnvironment,
    type TriggerSelector,
    type TriggeredEnvironment,
} from '../services/environment-trigger.resolution'

import { TriggerServiceLinkPort } from './deployment-trigger.ports'

import type {
    DeploymentTriggerEvent,
    DeploymentTriggerSource,
} from './base/deployment-trigger-source.interface'

/**
 * GitHub `push` → deployment.
 *
 * ── THIS WAS ABSENT, DELIBERATELY NOT-BUILT ──────────────────────────────
 * `github.webhooks.controller.ts:74-78` explicitly logged and SKIPPED `push`, and the
 * repo→service resolution it needs was left as `TODO(T032)`. So "auto-deploy on push" —
 * the single most expected feature of a PaaS — did not exist, and could not be added
 * without editing the webhook controller.
 *
 * This source is the other half of that: it claims `github/push`, resolves the repository
 * to a linked service, and produces the trigger input the API path would have produced.
 * The webhook controller calls the registry; it no longer contains push logic.
 *
 * ── CORRECTION (this file previously reported itself DISABLED) ─────────────
 * An earlier version of this source claimed the repo→service bridge did not exist and
 * had `isEnabled()` return `typeof repo.findServiceBySourceUrl === "function"` through a
 * duck-typed cast. That was wrong in a way that made a working feature inert:
 *
 *   DeploymentRepository.findServicesBySourceUrl(sourceUrl)
 *     → selects services, matches normalized `providerConfig.sourceUrl`, returns every linked row
 *
 * It is fully implemented and has been all along. The source therefore reports ENABLED,
 * and whether a particular push deploys depends on whether a service has a `sourceUrl`
 * configured (and tracks the pushed branch) — a normal runtime condition (logged and
 * skipped), not a capability gap.
 */
export class GithubPushTriggerSource implements DeploymentTriggerSource<TriggerServiceLinkPort> {
    readonly sourceId = 'github-push'

    isEnabled(): boolean {
        // The bridge exists (see the correction above). A push that matches no service is
        // a runtime no-match, handled in `toTriggerInput`, not a disabled source.
        return true
    }

    disabledReason(): string {
        return "GitHub push triggering is enabled; a push deploys only when its repository matches a service's configured sourceUrl."
    }

    matches(event: DeploymentTriggerEvent): boolean {
        return event.provider === 'github' && event.eventName === 'push'
    }

    toTriggerInput(event: DeploymentTriggerEvent) {
        const payload = this.asPushPayload(event.payload)
        if (!payload) return Effect.succeed(null)

        // A push to a deleted branch, or a deleted repo, is not deployable.
        if (payload.deleted === true) return Effect.succeed(null)
        const commitSha = payload.head_commit?.id ?? payload.after
        if (typeof commitSha !== 'string' || commitSha.length === 0)
            return Effect.succeed(null)

        const branch =
            typeof payload.ref === 'string'
                ? payload.ref.replace(/^refs\/heads\//, '')
                : null
        if (branch === null) return Effect.succeed(null)

        const repositoryUrl = payload.repository?.html_url
        if (typeof repositoryUrl !== 'string') return Effect.succeed(null)
        const defaultBranch =
            typeof payload.repository?.default_branch === 'string'
                ? payload.repository.default_branch
                : null
        // PROJ-046 / DEPLOY-041: the per-commit diff lists GitHub already puts on the
        // event; evaluating them here avoids a second API call per linked service.
        const changedFiles = changedFilesFromPush(payload)

        const findLinkedServices = this.findLinkedServices
        const triggeredEnvironmentFor = this.triggeredEnvironmentFor
        return Effect.gen(function* () {
            const links = yield* TriggerServiceLinkPort
            const linked = yield* findLinkedServices(repositoryUrl)
            if (linked.length === 0) {
                yield* Effect.logWarning(
                    `push to ${repositoryUrl} ignored: no service is linked to this repository (branch ${branch}, ${commitSha.slice(0, 7)})`
                )
                return null
            }

            const inputs: DeploymentTriggerInput[] = []
            for (const service of linked) {
                // PROJ-072: the project's `trigger` is the branch→environment mapping.
                // A matching trigger names the target (and is why the push may deploy
                // a branch other than the tracked one); with no match the old rule
                // stands: a service tracks ONE branch.
                const triggered = yield* triggeredEnvironmentFor(
                    service.serviceId,
                    { source: 'branch', branch }
                )
                const tracked = service.branch ?? defaultBranch
                if (
                    triggered === null &&
                    tracked !== null &&
                    tracked !== branch
                ) {
                    yield* Effect.logInfo(
                        `push to ${repositoryUrl}@${branch} does not deploy service ${service.serviceId}: it tracks ${tracked}`
                    )
                    continue
                }

                // DEPLOY-096: a tracked branch is necessary, not sufficient. The environment may
                // be paused, the service↔environment link disabled, and the saved provider flags
                // (auto-deploy / webhook / auto-sync) may all say "do not deploy this by itself".
                // Refusing HERE keeps the webhook a 2xx skip GitHub will not retry; the same
                // policy runs again in the trigger resolution, so nothing can route around it.
                const environment = triggered ?? service.environment
                // No environment on the service and no branch→environment trigger
                // means there is nothing to name. Skip this service instead of
                // deploying it to an assumed `production`.
                if (environment === null || environment.trim() === '') {
                    yield* Effect.logInfo(
                        `GitHub push to ${repositoryUrl}@${branch} does not deploy service ${service.serviceId}: no environment is configured`
                    )
                    continue
                }
                const enforcement = yield* attempt(() =>
                    links.getDeploymentEnforcementSeed(
                        service.serviceId,
                        environment
                    )
                )
                const decision = evaluateDeploymentTriggerPolicy({
                    origin: 'event',
                    environmentName: environment,
                    environment: enforcement.environment,
                    link: enforcement.link,
                    providerConfig: service.providerConfig,
                    branch,
                    branchPinnedByTrigger: triggered !== null,
                    changedFiles,
                })
                if (!decision.allowed) {
                    yield* Effect.logInfo(
                        `push to ${repositoryUrl}@${branch} does not deploy service ${service.serviceId} into ${environment}: ${decision.reason} (${decision.code})`
                    )
                    continue
                }

                inputs.push({
                    serviceId: service.serviceId,
                    environment,
                    source: {
                        sourceType: 'github',
                        repositoryUrl,
                        branch,
                        commitSha,
                    },
                })
            }
            // Every linked service tracks another branch: nothing to deploy, not an error.
            return inputs.length === 0 ? null : inputs
        })
    }

    /**
     * PROJ-072: the environment this service's project maps to the event, or null
     * when no trigger matches (the saved tracked-branch/environment answer then wins).
     * A read failure is a no-match, never a failed push delivery: the trigger is an
     * optional mapping, and the fallback behaviour is still correct.
     */
    private readonly triggeredEnvironmentFor = (
        serviceId: string,
        selector: TriggerSelector
    ) =>
        Effect.gen(function* () {
            const links = yield* TriggerServiceLinkPort
            const environments = yield* attempt(() =>
                links.findEnvironmentTriggers(serviceId)
            ).pipe(
                Effect.catch(() => Effect.succeed([] as TriggeredEnvironment[]))
            )
            return resolveTriggeredEnvironment(environments, selector)
        })

    /** The bridge to repo→service mapping, kept in one place so the shape is type-checked. */
    private readonly findLinkedServices = (repositoryUrl: string) => {
        return Effect.gen(function* () {
            const links = yield* TriggerServiceLinkPort
            const found = yield* attempt(() =>
                links.findServicesBySourceUrl(repositoryUrl)
            )
            // `services` has no `environment` column — environments are separate rows. The
            // target environment for a push is therefore the default, unless the service's
            // provider config pins one. `branch` is the branch the service tracks.
            return found.map((service) => {
                const config = service.providerConfig as {
                    branch?: unknown
                    environment?: unknown
                } | null
                return {
                    serviceId: service.id,
                    branch:
                        typeof config?.branch === 'string' &&
                        config.branch.length > 0
                            ? config.branch
                            : null,
                    environment:
                        typeof config?.environment === 'string'
                            ? config.environment
                            : null,
                    providerConfig: isRecord(service.providerConfig)
                        ? service.providerConfig
                        : null,
                }
            })
        })
    }

    private asPushPayload(payload: unknown): {
        ref?: unknown
        after?: unknown
        deleted?: unknown
        head_commit?: { id?: unknown } | null
        commits?: readonly {
            added?: readonly string[]
            modified?: readonly string[]
            removed?: readonly string[]
        }[]
        repository?: {
            html_url?: unknown
            default_branch?: unknown
        } | null
    } | null {
        if (payload === null || typeof payload !== 'object') return null
        return payload
    }
}
