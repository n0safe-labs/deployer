import { Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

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
 * Bitbucket Cloud `repo:push` → deployment.
 *
 * Bitbucket sends one delivery per push, and one delivery can carry several
 * branch/tag changes. Fleet verifies the delivery and relays it; this source is
 * the half that resolves the repository to linked services, applies the
 * project's branch trigger / tracked branch / watch paths / auto-deploy toggles,
 * and produces the trigger input the API path would have produced.
 *
 * A `new.type: "tag"` change is a tag publication: it goes through the release
 * policy's tag gate and checks out the tag (a branch push still checks the push
 * gate). The push payload does NOT carry a per-commit file list (unlike GitHub
 * and GitLab). Watch paths therefore use the files a relay added to the commits
 * (`added`/`modified`/`removed` or `files`); when none are present the policy
 * deploys rather than silently dropping, exactly as it does for a truncated
 * GitLab push. The fleet webhook can enrich the payload from Bitbucket's
 * diffstat endpoint before relaying.
 *
 * A push to an unlinked repository, a branch no service tracks, or a branch
 * whose watched paths did not change is a normal no-match, not a failure:
 * Bitbucket retries failures and would retry a skip forever.
 */
export class BitbucketPushTriggerSource implements DeploymentTriggerSource<TriggerServiceLinkPort> {
    readonly sourceId = 'bitbucket-push'

    isEnabled(): boolean {
        // The repo→service bridge is the same one the GitHub/GitLab push sources
        // use. Whether a particular push deploys depends on the service config.
        return true
    }

    disabledReason(): string {
        return "Bitbucket push triggering is enabled; a push deploys only when its project matches a service's configured sourceUrl."
    }

    matches(event: DeploymentTriggerEvent): boolean {
        return event.provider === 'bitbucket' && event.eventName === 'push'
    }

    toTriggerInput(event: DeploymentTriggerEvent) {
        const payload = this.asPushPayload(event.payload)
        if (payload === null) return Effect.succeed(null)

        const repositoryUrl = this.repositoryUrlOf(payload.repository)
        if (repositoryUrl === null) return Effect.succeed(null)
        const defaultBranch = this.defaultBranchOf(payload.repository)

        const findLinkedServices = this.findLinkedServices
        const triggeredEnvironmentFor = this.triggeredEnvironmentFor
        return Effect.gen(function* () {
            const links = yield* TriggerServiceLinkPort
            const linked = yield* findLinkedServices(repositoryUrl)
            if (linked.length === 0) {
                yield* Effect.logWarning(
                    `Bitbucket push to ${repositoryUrl} ignored: no service is linked to this repository`
                )
                return null
            }

            const inputs: DeploymentTriggerInput[] = []
            const seen = new Set<string>()
            for (const rawChange of payload.push?.changes ?? []) {
                const change = asRecord(rawChange)
                if (change === null) continue
                const newRef = asRecord(change.new)
                if (change.closed === true) continue
                if (newRef === null) continue
                if (newRef.type !== 'branch' && newRef.type !== 'tag') {
                    continue
                }
                const refName =
                    typeof newRef.name === 'string' ? newRef.name : ''
                const target = asRecord(newRef.target)
                const commitSha =
                    typeof target?.hash === 'string' ? target.hash : ''
                if (refName === '' || commitSha === '') continue
                const isTag = newRef.type === 'tag'
                const changedFiles = isTag ? null : changedFilesOf(change)

                for (const service of linked) {
                    if (isTag) {
                        const policyDecision = evaluateTagPolicy({
                            providerConfig: service.providerConfig,
                            tag: refName,
                            releaseName: refName,
                            event: 'tag',
                        })
                        if (!policyDecision.allowed) {
                            yield* Effect.logInfo(
                                `Bitbucket tag ${refName} does not deploy service ${service.serviceId}: ${policyDecision.reason} (${policyDecision.code})`
                            )
                            continue
                        }
                        const environment =
                            policyDecision.environment ?? service.environment
                        if (environment === null || environment.trim() === '') {
                            yield* Effect.logInfo(
                                `Bitbucket tag ${refName} does not deploy service ${service.serviceId}: no environment is configured`
                            )
                            continue
                        }
                        const enforcement = yield* attempt(() =>
                            links.getDeploymentEnforcementSeed(
                                service.serviceId,
                                environment
                            )
                        )
                        const triggerDecision = evaluateDeploymentTriggerPolicy(
                            {
                                origin: 'event',
                                environmentName: environment,
                                environment: enforcement.environment,
                                link: enforcement.link,
                                providerConfig: service.providerConfig,
                                branch: null,
                                branchPinnedByTrigger: false,
                                changedFiles: null,
                            }
                        )
                        if (!triggerDecision.allowed) {
                            yield* Effect.logInfo(
                                `Bitbucket tag ${refName} does not deploy service ${service.serviceId} into ${environment}: ${triggerDecision.reason} (${triggerDecision.code})`
                            )
                            continue
                        }

                        const dedupeKey = `${service.serviceId}:tag:${refName}:${commitSha}`
                        if (seen.has(dedupeKey)) continue
                        seen.add(dedupeKey)
                        inputs.push({
                            serviceId: service.serviceId,
                            environment,
                            source: {
                                sourceType: 'bitbucket',
                                repositoryUrl,
                                branch: refName,
                                commitSha,
                            },
                        })
                        continue
                    }

                    // PROJ-072: the project's trigger is the branch→environment mapping.
                    // With no match the old rule stands: a service tracks ONE branch.
                    const triggered = yield* triggeredEnvironmentFor(
                        service.serviceId,
                        { source: 'branch', branch: refName }
                    )
                    const tracked = service.branch ?? defaultBranch
                    if (
                        triggered === null &&
                        tracked !== null &&
                        tracked !== refName
                    ) {
                        yield* Effect.logInfo(
                            `Bitbucket push to ${repositoryUrl}@${refName} does not deploy service ${service.serviceId}: it tracks ${tracked}`
                        )
                        continue
                    }

                    const policyDecision = evaluatePushPolicy({
                        providerConfig: service.providerConfig,
                        branch: refName,
                        changedFiles,
                    })
                    if (!policyDecision.allowed) {
                        yield* Effect.logInfo(
                            `Bitbucket push to ${repositoryUrl}@${refName} does not deploy service ${service.serviceId}: ${policyDecision.reason} (${policyDecision.code})`
                        )
                        continue
                    }

                    // DEPLOY-096: the same automatic-deploy policy the GitHub and
                    // GitLab sources apply — paused environment, disabled link,
                    // auto-deploy/webhook/auto-sync toggles, tracked branch and
                    // watch paths.
                    const environment =
                        policyDecision.environment ??
                        triggered ??
                        service.environment
                    // No environment on the service and no branch→environment trigger
                    // means there is nothing to name. Skip this service instead of
                    // deploying it to an assumed `production`.
                    if (environment === null || environment.trim() === '') {
                        yield* Effect.logInfo(
                            `Bitbucket push to ${repositoryUrl}@${refName} does not deploy service ${service.serviceId}: no environment is configured`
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
                        branch: refName,
                        branchPinnedByTrigger: triggered !== null,
                        changedFiles,
                    })
                    if (!decision.allowed) {
                        yield* Effect.logInfo(
                            `Bitbucket push to ${repositoryUrl}@${refName} does not deploy service ${service.serviceId} into ${environment}: ${decision.reason} (${decision.code})`
                        )
                        continue
                    }

                    const dedupeKey = `${service.serviceId}:branch:${refName}:${commitSha}`
                    if (seen.has(dedupeKey)) continue
                    seen.add(dedupeKey)

                    // The shared trigger union now has the `bitbucket` arm; this is
                    // the push (branch) shape, not a pull-request trigger.
                    inputs.push({
                        serviceId: service.serviceId,
                        environment,
                        source: {
                            sourceType: 'bitbucket',
                            repositoryUrl,
                            branch: refName,
                            commitSha,
                        },
                    })
                }
            }
            return inputs.length === 0 ? null : inputs
        })
    }

    /** PROJ-072: the environment the project maps to the pushed branch, or null. */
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

    private repositoryUrlOf(repository: unknown): string | null {
        const record = asRecord(repository)
        if (record === null) return null
        const links = asRecord(record.links)
        const html = asRecord(links?.html)
        const href = html?.href
        if (typeof href === 'string' && href.trim() !== '') return href.trim()
        const fullName = record.full_name
        if (typeof fullName === 'string' && fullName.trim() !== '') {
            return `https://bitbucket.org/${fullName
                .trim()
                .replace(/^\/+/, '')
                .replace(/\/+$/, '')}`
        }
        return null
    }

    private defaultBranchOf(repository: unknown): string | null {
        const record = asRecord(repository)
        const mainbranch = asRecord(record?.mainbranch)
        const name = mainbranch?.name
        return typeof name === 'string' && name.trim() !== ''
            ? name.trim()
            : null
    }

    private asPushPayload(payload: unknown): {
        push?: { changes?: readonly unknown[] }
        repository?: unknown
    } | null {
        if (payload === null || typeof payload !== 'object') return null
        return payload
    }
}

/** Collect a change's changed paths, or null when the payload carries no file list. */
function changedFilesOf(change: unknown): string[] | null {
    const record = asRecord(change)
    const commits = Array.isArray(record?.commits) ? record.commits : []
    const files = new Set<string>()
    let sawFiles = false
    for (const raw of commits) {
        const commit = asRecord(raw)
        if (commit === null) continue
        for (const field of [
            'files',
            'added',
            'modified',
            'removed',
        ] as const) {
            const value = commit[field]
            if (!Array.isArray(value)) continue
            sawFiles = true
            for (const path of value) {
                if (typeof path === 'string' && path.trim() !== '') {
                    files.add(path.trim())
                }
            }
        }
    }
    return sawFiles ? [...files] : null
}

/** A local record guard; the repository already imports the shared one for JSON shapes. */
function asRecord(value: unknown): Record<string, unknown> | null {
    return isRecord(value) ? value : null
}
