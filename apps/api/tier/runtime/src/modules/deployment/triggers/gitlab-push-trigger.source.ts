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
 * GitLab `push` → deployment.
 *
 * GitLab sends the same facts the GitHub source uses: `ref`, `after`/`checkout_sha`, the
 * per-commit `added`/`modified`/`removed` lists, and `project.web_url`. Fleet verifies the
 * delivery and relays it; this source is the half that resolves the repository to linked
 * services, applies the project's branch trigger / tracked branch / watch paths / auto-deploy
 * toggles, and produces the trigger input the API path would have produced.
 *
 * A push to an unlinked repository, a branch no service tracks, or a branch whose watched paths
 * did not change is a normal no-match, not a failure: GitLab retries failures, and would retry a
 * skip forever.
 */
export class GitlabPushTriggerSource implements DeploymentTriggerSource<TriggerServiceLinkPort> {
    readonly sourceId = 'gitlab-push'

    isEnabled(): boolean {
        // The repo→service bridge is the same one the GitHub push source uses. Whether a
        // particular push deploys depends on the service configuration, not on a capability gap.
        return true
    }

    disabledReason(): string {
        return "GitLab push triggering is enabled; a push deploys only when its project matches a service's configured sourceUrl."
    }

    matches(event: DeploymentTriggerEvent): boolean {
        return (
            event.provider === 'gitlab' &&
            (event.eventName === 'push' ||
                event.eventName === 'tag' ||
                event.eventName === 'tag_push')
        )
    }

    toTriggerInput(event: DeploymentTriggerEvent) {
        const payload = this.asPushPayload(event.payload)
        if (!payload) return Effect.succeed(null)

        // A deleted branch/tag (or deleted project) is not deployable. GitLab uses
        // the all-zero object id and may omit `checkout_sha`.
        if (payload.after === this.ZERO_SHA) return Effect.succeed(null)

        // A push carries a branch or a tag ref. A tag delivery (`Tag Push Hook`)
        // used to be dropped here; a release carries its tag as a field instead.
        const ref = this.refOf(payload, event.eventName)
        if (ref === null) return Effect.succeed(null)

        const commitSha =
            typeof payload.checkout_sha === 'string' &&
            payload.checkout_sha !== ''
                ? payload.checkout_sha
                : payload.after
        if (
            ref.kind === 'branch' &&
            (typeof commitSha !== 'string' || commitSha === '')
        ) {
            return Effect.succeed(null)
        }

        const repositoryUrl =
            payload.project?.web_url ??
            payload.project?.homepage ??
            payload.repository?.homepage
        if (typeof repositoryUrl !== 'string' || repositoryUrl === '') {
            return Effect.succeed(null)
        }
        const defaultBranch =
            typeof payload.project?.default_branch === 'string'
                ? payload.project.default_branch
                : null
        // PROJ-046 / DEPLOY-041: GitLab puts the per-commit file lists on the event, so watch
        // paths are evaluated without a second API call. A tag/release is a deliberate
        // release, not an incremental change: its watch paths do not gate it.
        const changedFiles =
            ref.kind === 'branch' ? changedFilesFromPush(payload) : null

        const findLinkedServices = this.findLinkedServices
        const triggeredEnvironmentFor = this.triggeredEnvironmentFor
        return Effect.gen(function* () {
            const links = yield* TriggerServiceLinkPort
            const linked = yield* findLinkedServices(repositoryUrl)
            if (linked.length === 0) {
                yield* Effect.logWarning(
                    `GitLab ${ref.kind} to ${repositoryUrl} ignored: no service is linked to this repository (${ref.label})`
                )
                return null
            }

            const inputs: DeploymentTriggerInput[] = []
            for (const service of linked) {
                // A tag is gated by the service's saved globs: a repository that
                // deploys every `v*` tag should not also deploy `nightly-*`.
                if (ref.kind === 'tag') {
                    const tagPattern = stringField(
                        service.providerConfig,
                        'tagPattern'
                    )
                    if (
                        tagPattern !== null &&
                        !tagPatternMatches(tagPattern, ref.tag)
                    ) {
                        yield* Effect.logInfo(
                            `GitLab tag ${ref.tag} does not deploy service ${service.serviceId}: it watches ${tagPattern}`
                        )
                        continue
                    }
                    const releasePattern = stringField(
                        service.providerConfig,
                        'releasePattern'
                    )
                    if (
                        event.eventName === 'release' &&
                        releasePattern !== null &&
                        !tagPatternMatches(
                            releasePattern,
                            ref.releaseName ?? ref.tag
                        )
                    ) {
                        yield* Effect.logInfo(
                            `GitLab release ${ref.releaseName ?? ref.tag} does not deploy service ${service.serviceId}: it watches ${releasePattern}`
                        )
                        continue
                    }
                }

                // PROJ-072: the project's trigger is the branch→environment mapping.
                // With no match the old rule stands: a service tracks ONE branch.
                // A tag has no branch mapping; it deploys to the service's own
                // environment (and is skipped when there is none).
                const triggered =
                    ref.kind === 'branch'
                        ? yield* triggeredEnvironmentFor(service.serviceId, {
                              source: 'branch',
                              branch: ref.branch,
                          })
                        : null
                if (ref.kind === 'branch') {
                    const tracked = service.branch ?? defaultBranch
                    if (
                        triggered === null &&
                        tracked !== null &&
                        tracked !== ref.branch
                    ) {
                        yield* Effect.logInfo(
                            `GitLab push to ${repositoryUrl}@${ref.branch} does not deploy service ${service.serviceId}: it tracks ${tracked}`
                        )
                        continue
                    }
                }

                // DEPLOY-096: the same automatic-deploy policy the GitHub source applies —
                // paused environment, disabled link, auto-deploy/webhook/auto-sync toggles,
                // tracked branch and watch paths.
                const environment = triggered ?? service.environment
                // No environment on the service and no branch→environment trigger
                // means there is nothing to name. Skip this service instead of
                // deploying it to an assumed `production`.
                if (environment === null || environment.trim() === '') {
                    yield* Effect.logInfo(
                        `GitLab ${ref.kind} to ${repositoryUrl}@${ref.label} does not deploy service ${service.serviceId}: no environment is configured`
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
                    branch: ref.kind === 'branch' ? ref.branch : null,
                    branchPinnedByTrigger: triggered !== null,
                    changedFiles,
                })
                if (!decision.allowed) {
                    yield* Effect.logInfo(
                        `GitLab ${ref.kind} to ${repositoryUrl}@${ref.label} does not deploy service ${service.serviceId} into ${environment}: ${decision.reason} (${decision.code})`
                    )
                    continue
                }

                inputs.push({
                    serviceId: service.serviceId,
                    environment,
                    source: {
                        sourceType: 'gitlab',
                        repositoryUrl,
                        // A tag is a git revision: the builder's `--branch`
                        // accepts it, so the exact released tree is checked out.
                        branch: ref.kind === 'branch' ? ref.branch : ref.tag,
                        ...(typeof commitSha === 'string' && commitSha !== ''
                            ? { commitSha }
                            : {}),
                    },
                })
            }
            return inputs.length === 0 ? null : inputs
        })
    }

    /**
     * The ref an event names, or null when it names none this source can deploy.
     * A tag is accepted from `tag`/`release` events and from a push whose ref is
     * `refs/tags/…` (GitLab sends both shapes depending on the hook).
     */
    private refOf(
        payload: {
            ref?: unknown
            tag?: unknown
        },
        eventName: string
    ):
        | { kind: 'branch'; branch: string; label: string }
        | {
              kind: 'tag'
              tag: string
              releaseName: string | null
              label: string
          }
        | null {
        if (typeof payload.ref === 'string') {
            if (payload.ref.startsWith('refs/heads/')) {
                const branch = payload.ref.slice('refs/heads/'.length)
                return branch === ''
                    ? null
                    : { kind: 'branch', branch, label: branch }
            }
            if (payload.ref.startsWith('refs/tags/')) {
                const tag = payload.ref.slice('refs/tags/'.length)
                return tag === ''
                    ? null
                    : { kind: 'tag', tag, releaseName: null, label: tag }
            }
        }
        if (eventName === 'release' && typeof payload.tag === 'string') {
            const tag = payload.tag.trim()
            return tag === ''
                ? null
                : {
                      kind: 'tag',
                      tag,
                      releaseName: tag,
                      label: `release ${tag}`,
                  }
        }
        return null
    }

    /** A push/`tag` event's tag is gated by the service's saved tag glob. */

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

    /** GitLab's all-zero object id, which names a deleted ref. */
    private readonly ZERO_SHA = '0000000000000000000000000000000000000000'

    private asPushPayload(payload: unknown): {
        ref?: unknown
        tag?: unknown
        name?: unknown
        after?: unknown
        checkout_sha?: unknown
        commits?: readonly {
            added?: readonly string[]
            modified?: readonly string[]
            removed?: readonly string[]
        }[]
        project?: {
            web_url?: unknown
            homepage?: unknown
            default_branch?: unknown
        } | null
        repository?: { homepage?: unknown } | null
    } | null {
        if (payload === null || typeof payload !== 'object') return null
        return payload
    }
}

/** A saved provider key, trimmed; anything else is not a pattern. */
function stringField(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null
}

/**
 * Whether a tag (or release name) matches a saved glob.
 *
 * `*` is any run of characters (including `/`), `?` is one character, and a
 * `regex:` prefix is accepted for stored patterns. An empty pattern is "every
 * tag" by the caller's decision, not by this function.
 */
export function tagPatternMatches(pattern: string, tag: string): boolean {
    const normalized = pattern.trim()
    if (normalized === '*' || normalized === '**') return true
    if (normalized.startsWith('regex:')) {
        try {
            return new RegExp(normalized.slice('regex:'.length)).test(tag)
        } catch {
            return false
        }
    }
    const source = normalized
        .split('*')
        .map((part) =>
            part
                .split('?')
                .map((piece) => piece.replace(/[.+^${}()|[\]\\]/g, '\\$&'))
                .join('.')
        )
        .join('.*')
    return new RegExp(`^${source}$`).test(tag)
}
