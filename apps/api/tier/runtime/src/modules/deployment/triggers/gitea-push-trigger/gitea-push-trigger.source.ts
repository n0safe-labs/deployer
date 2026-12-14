import { Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import { changedFilesFromPush } from '@deployer/contracts-entities'
import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { attempt } from '@deployer/shared/core/utils/effects'
import { evaluateDeploymentTriggerPolicy } from '../../services/deployment-trigger/deployment-trigger.policy'
import {
    resolveTriggeredEnvironment,
    type TriggerSelector,
    type TriggeredEnvironment,
} from '../../services/environment-trigger/environment-trigger.resolution'

import { TriggerServiceLinkPort } from '../deployment-trigger.ports'
import {
    evaluatePushPolicy,
    evaluateTagPolicy,
} from '../release-policy/release-policy.gate'

import type {
    DeploymentTriggerEvent,
    DeploymentTriggerSource,
} from '../base/deployment-trigger-source.interface'

/**
 * Gitea `push` → deployment.
 *
 * Gitea sends the GitHub-compatible facts the policy needs: `ref`, `after`, the per-commit
 * `added`/`modified`/`removed` lists, and `repository.html_url`. Fleet verifies the delivery and
 * relays it; this source resolves the repository to linked services, applies the project's branch
 * trigger / tracked branch / watch paths / auto-deploy toggles, and produces the trigger input the
 * API path would have produced.
 *
 * A `refs/tags/…` push is a tag publication, not a branch: it goes through the tag policy and the
 * checkout uses the tag. A push to an unlinked repository, a branch no service tracks, or a branch
 * whose watched paths did not change is a normal no-match, not a failure: Gitea retries failures,
 * and would retry a skip forever.
 */
export class GiteaPushTriggerSource implements DeploymentTriggerSource<TriggerServiceLinkPort> {
    readonly sourceId = 'gitea-push'

    isEnabled(): boolean {
        // The repo→service bridge is the same one the GitHub and GitLab push sources use. Whether
        // a particular push deploys depends on the service configuration, not a capability gap.
        return true
    }

    disabledReason(): string {
        return "Gitea push triggering is enabled; a push deploys only when its repository matches a service's configured sourceUrl."
    }

    matches(event: DeploymentTriggerEvent): boolean {
        return event.provider === 'gitea' && event.eventName === 'push'
    }

    toTriggerInput(event: DeploymentTriggerEvent) {
        const payload = this.asPushPayload(event.payload)
        if (!payload) return Effect.succeed(null)

        // A deleted branch (or deleted project) is not deployable. Gitea uses the all-zero
        // object id for a deleted ref.
        if (payload.after === this.ZERO_SHA) return Effect.succeed(null)
        if (typeof payload.ref !== 'string') return Effect.succeed(null)

        const ref = payload.ref
        const tag = ref.startsWith('refs/tags/')
            ? ref.slice('refs/tags/'.length)
            : null
        const branch = ref.startsWith('refs/heads/')
            ? ref.slice('refs/heads/'.length)
            : null
        if (tag === '') return Effect.succeed(null)
        if (branch === '') return Effect.succeed(null)
        if (tag === null && branch === null) return Effect.succeed(null)

        const commitSha =
            payload.head_commit && typeof payload.head_commit.id === 'string'
                ? payload.head_commit.id
                : payload.after
        if (
            branch !== null &&
            (typeof commitSha !== 'string' || commitSha === '')
        ) {
            return Effect.succeed(null)
        }

        const repositoryUrl =
            payload.repository?.html_url ??
            (typeof payload.repository?.clone_url === 'string'
                ? payload.repository.clone_url.replace(/\.git$/, '')
                : undefined)
        if (typeof repositoryUrl !== 'string' || repositoryUrl === '') {
            return Effect.succeed(null)
        }
        const defaultBranch =
            typeof payload.repository?.default_branch === 'string'
                ? payload.repository.default_branch
                : null
        // Gitea puts the per-commit file lists on the event, so watch paths are evaluated
        // without a second API call. A tag is a deliberate publication, not a diff.
        const changedFiles =
            branch === null ? null : changedFilesFromPush(payload)

        const findLinkedServices = this.findLinkedServices
        const triggeredEnvironmentFor = this.triggeredEnvironmentFor
        return Effect.gen(function* () {
            const links = yield* TriggerServiceLinkPort
            const linked = yield* findLinkedServices(repositoryUrl)
            if (linked.length === 0) {
                yield* Effect.logWarning(
                    `Gitea push to ${repositoryUrl} ignored: no service is linked to this repository (${
                        branch === null
                            ? `tag ${tag ?? ''}`
                            : `branch ${branch}`
                    })`
                )
                return null
            }

            const inputs: DeploymentTriggerInput[] = []
            for (const service of linked) {
                if (tag !== null) {
                    const policyDecision = evaluateTagPolicy({
                        providerConfig: service.providerConfig,
                        tag,
                        releaseName: tag,
                        event: 'tag',
                    })
                    if (!policyDecision.allowed) {
                        yield* Effect.logInfo(
                            `Gitea tag ${tag} does not deploy service ${service.serviceId}: ${policyDecision.reason} (${policyDecision.code})`
                        )
                        continue
                    }
                    const environment =
                        policyDecision.environment ?? service.environment
                    if (environment === null || environment.trim() === '') {
                        yield* Effect.logInfo(
                            `Gitea tag ${tag} does not deploy service ${service.serviceId}: no environment is configured`
                        )
                        continue
                    }
                    const enforcement = yield* attempt(() =>
                        links.getDeploymentEnforcementSeed(
                            service.serviceId,
                            environment
                        )
                    )
                    const triggerDecision = evaluateDeploymentTriggerPolicy({
                        origin: 'event',
                        environmentName: environment,
                        environment: enforcement.environment,
                        link: enforcement.link,
                        providerConfig: service.providerConfig,
                        branch: null,
                        branchPinnedByTrigger: false,
                        changedFiles: null,
                    })
                    if (!triggerDecision.allowed) {
                        yield* Effect.logInfo(
                            `Gitea tag ${tag} does not deploy service ${service.serviceId} into ${environment}: ${triggerDecision.reason} (${triggerDecision.code})`
                        )
                        continue
                    }
                    inputs.push({
                        serviceId: service.serviceId,
                        environment,
                        source: {
                            sourceType: 'gitea',
                            repositoryUrl,
                            branch: tag,
                            ...(typeof commitSha === 'string' &&
                            commitSha !== ''
                                ? { commitSha }
                                : {}),
                        },
                    })
                    continue
                }

                // The project's trigger is the branch→environment mapping. With no match the old
                // rule stands: a service tracks ONE branch.
                const triggered = yield* triggeredEnvironmentFor(
                    service.serviceId,
                    { source: 'branch', branch: branch ?? '' }
                )
                const tracked = service.branch ?? defaultBranch
                if (
                    triggered === null &&
                    tracked !== null &&
                    tracked !== branch
                ) {
                    yield* Effect.logInfo(
                        `Gitea push to ${repositoryUrl}@${String(branch)} does not deploy service ${service.serviceId}: it tracks ${tracked}`
                    )
                    continue
                }

                const policyDecision = evaluatePushPolicy({
                    providerConfig: service.providerConfig,
                    branch: branch ?? '',
                    changedFiles,
                })
                if (!policyDecision.allowed) {
                    yield* Effect.logInfo(
                        `Gitea push to ${repositoryUrl}@${String(branch)} does not deploy service ${service.serviceId}: ${policyDecision.reason} (${policyDecision.code})`
                    )
                    continue
                }

                // The same automatic-deploy policy the GitHub/GitLab sources apply — paused
                // environment, disabled link, auto-deploy/webhook/auto-sync toggles, tracked
                // branch and watch paths.
                const environment =
                    policyDecision.environment ??
                    triggered ??
                    service.environment
                // No environment on the service and no branch→environment trigger
                // means there is nothing to name. Skip this service instead of
                // deploying it to an assumed `production`.
                if (environment === null || environment.trim() === '') {
                    yield* Effect.logInfo(
                        `Gitea push to ${repositoryUrl}@${String(branch)} does not deploy service ${service.serviceId}: no environment is configured`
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
                    branch: branch ?? '',
                    branchPinnedByTrigger: triggered !== null,
                    changedFiles,
                })
                if (!decision.allowed) {
                    yield* Effect.logInfo(
                        `Gitea push to ${repositoryUrl}@${String(branch)} does not deploy service ${service.serviceId} into ${environment}: ${decision.reason} (${decision.code})`
                    )
                    continue
                }

                inputs.push({
                    serviceId: service.serviceId,
                    environment,
                    source: {
                        sourceType: 'gitea',
                        repositoryUrl,
                        branch: branch ?? '',
                        commitSha:
                            typeof commitSha === 'string' ? commitSha : '',
                    },
                })
            }
            return inputs.length === 0 ? null : inputs
        })
    }

    /** The environment the project maps to the pushed branch, or null. */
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

    /** The repo→service bridge, kept in one place so the shape is type-checked. */
    private readonly findLinkedServices = (repositoryUrl: string) => {
        return Effect.gen(function* () {
            const links = yield* TriggerServiceLinkPort
            const found = yield* attempt(() =>
                links.findServicesBySourceUrl(repositoryUrl)
            )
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

    /** Gitea's all-zero object id, which names a deleted ref. */
    private readonly ZERO_SHA = '0000000000000000000000000000000000000000'

    private asPushPayload(payload: unknown): {
        ref?: unknown
        after?: unknown
        commits?: readonly {
            added?: readonly string[]
            modified?: readonly string[]
            removed?: readonly string[]
        }[]
        head_commit?: { id?: unknown } | null
        repository?: {
            html_url?: unknown
            clone_url?: unknown
            default_branch?: unknown
        } | null
    } | null {
        if (payload === null || typeof payload !== 'object') return null
        return payload
    }
}
