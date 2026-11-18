import { Effect } from 'effect'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { attempt } from '../../../core/effects'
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

/** The PR actions that deploy code. `closed` is teardown, anything else is not a build. */
const DEPLOYABLE_ACTIONS = new Set(['opened', 'synchronize', 'reopened'])

/**
 * GitHub `pull_request` → PREVIEW deployment of the PR head.
 *
 * Fleet owns the PR lifecycle (DNS, route, preview row) and relays the verified body; this source
 * is the other half: it resolves the repository to a linked service and produces the trigger input
 * the API path would have produced, with `environment: 'preview'` and the PR head as the ref.
 *
 * `pullRequestNumber` is carried on the source so the execution path can name the PR it builds and
 * the preview row can be attached to the deployment this event queued — without it, fleet has to
 * guess "the service's latest deployment".
 *
 * "No service linked" is a normal answer (`null`): a webhook receives every repository's events, and
 * only a linked one has anything to deploy.
 */
export class GithubPullRequestTriggerSource implements DeploymentTriggerSource<TriggerServiceLinkPort> {
    readonly sourceId = 'github-pull-request'

    isEnabled(): boolean {
        // Same repo→service bridge the push source uses; a PR from an unlinked repository is a
        // runtime no-match, not a disabled capability.
        return true
    }

    disabledReason(): string {
        return "GitHub PR previews are enabled; a pull request deploys only when its repository matches a service's configured sourceUrl."
    }

    matches(event: DeploymentTriggerEvent): boolean {
        if (event.provider !== 'github' || event.eventName !== 'pull_request')
            return false
        const action = this.asPrPayload(event.payload)?.action
        return typeof action === 'string' && DEPLOYABLE_ACTIONS.has(action)
    }

    toTriggerInput(event: DeploymentTriggerEvent) {
        const payload = this.asPrPayload(event.payload)
        if (!payload) return Effect.succeed(null)

        const prNumber = payload.pull_request?.number ?? payload.number
        if (typeof prNumber !== 'number' || !Number.isInteger(prNumber))
            return Effect.succeed(null)

        const commitSha = payload.pull_request?.head?.sha
        if (typeof commitSha !== 'string' || commitSha.length === 0)
            return Effect.succeed(null)

        const repositoryUrl = payload.repository?.html_url
        if (typeof repositoryUrl !== 'string') return Effect.succeed(null)

        // DEPLOY-106: provenance from the verified webhook. `head.repo.fork` is false only
        // for a branch in the repository itself; an absent repo (deleted fork) is untrusted,
        // so anything but an explicit `false` requires the project's opt-in.
        const isFork = payload.pull_request?.head?.repo?.fork !== false

        const findLinkedServices = this.findLinkedServices
        const triggeredEnvironmentFor = this.triggeredEnvironmentFor
        return Effect.gen(function* () {
            const linked = yield* findLinkedServices(repositoryUrl)
            if (linked.length === 0) {
                yield* Effect.logWarning(
                    `pull_request #${String(prNumber)} on ${repositoryUrl} ignored: no service is linked to this repository`
                )
                return null
            }

            const inputs: DeploymentTriggerInput[] = []
            for (const service of linked) {
                // PROJ-072: a project may name its own PR-trigger environment;
                // otherwise the seeded `preview` environment is the target.
                const environment =
                    (yield* triggeredEnvironmentFor(service.serviceId, {
                        source: 'pull-request',
                    })) ?? 'preview'
                inputs.push({
                    serviceId: service.serviceId,
                    environment,
                    source: {
                        sourceType: 'github',
                        repositoryUrl,
                        // The PR ref, not `head.ref`: it is what the base repository exposes for
                        // the PR's code (a fork's branch is not on the base remote) and it
                        // overrides the service's saved branch, so the preview builds the PR's commit.
                        branch: `refs/pull/${String(prNumber)}/head`,
                        commitSha,
                        pullRequestNumber: prNumber,
                        ...(isFork ? { isFork: true } : {}),
                    },
                } as DeploymentTriggerInput)
            }
            return inputs
        })
    }

    /**
     * PROJ-072: the environment the project's `pull-request` trigger names, or
     * null to keep the seeded `preview` environment. A read failure is a no-match,
     * never a dropped PR event.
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
                Effect.catch(() =>
                    Effect.succeed([] as TriggeredEnvironment[])
                )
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
            return found.map((service) => ({ serviceId: service.id }))
        })
    }

    private asPrPayload(payload: unknown): {
        action?: unknown
        number?: unknown
        pull_request?: {
            number?: unknown
            head?: {
                ref?: unknown
                sha?: unknown
                /** DEPLOY-106: `false` only for a branch in the repository itself. */
                repo?: { fork?: unknown } | null
            } | null
        } | null
        repository?: { html_url?: unknown } | null
    } | null {
        if (payload === null || typeof payload !== 'object') return null
        return payload
    }
}
