import { Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { attempt } from '../../../core/effects'
import { evaluateDeploymentTriggerPolicy } from '../services/deployment-trigger.policy'

import { TriggerServiceLinkPort } from './deployment-trigger.ports'

import type {
    DeploymentTriggerEvent,
    DeploymentTriggerSource,
} from './base/deployment-trigger-source.interface'

/**
 * A GitHub/GitLab RELEASE → deployment.
 *
 * A release is a deliberate, named, immutable-ish tag publication: the team is
 * saying "this tag is a release", which is exactly the event a release policy's
 * `tag`/`release` mode describes. Both providers carry the same three facts —
 * repository URL, tag, release name — so one source owns both.
 *
 * The checkout uses the TAG as the git ref (a clone `--branch <tag>` checks out
 * the tagged tree), so no provider API call is needed to resolve a commit.
 *
 * Actions that are not a publication (draft created, edited, deleted) are a
 * normal no-match, never a failure: the webhook endpoint receives every event.
 */
export class ReleaseTriggerSource implements DeploymentTriggerSource<TriggerServiceLinkPort> {
    readonly sourceId = 'release'

    isEnabled(): boolean {
        return true
    }

    disabledReason(): string {
        return 'Release triggering is enabled; a release deploys only when its repository matches a service and its tag matches the saved pattern.'
    }

    matches(event: DeploymentTriggerEvent): boolean {
        return (
            (event.provider === 'github' || event.provider === 'gitlab') &&
            event.eventName === 'release'
        )
    }

    toTriggerInput(event: DeploymentTriggerEvent) {
        const release = this.releaseOf(event)
        if (release === null) return Effect.succeed(null)

        const findLinkedServices = this.findLinkedServices
        return Effect.gen(function* () {
            const links = yield* TriggerServiceLinkPort
            const linked = yield* findLinkedServices(release.repositoryUrl)
            if (linked.length === 0) {
                yield* Effect.logWarning(
                    `release ${release.tag} on ${release.repositoryUrl} ignored: no service is linked to this repository`
                )
                return null
            }

            const inputs: DeploymentTriggerInput[] = []
            for (const service of linked) {
                const tagPattern = stringField(
                    service.providerConfig,
                    'tagPattern'
                )
                if (
                    tagPattern !== null &&
                    !tagPatternMatches(tagPattern, release.tag)
                ) {
                    yield* Effect.logInfo(
                        `release ${release.tag} does not deploy service ${service.serviceId}: it watches ${tagPattern}`
                    )
                    continue
                }
                const releasePattern = stringField(
                    service.providerConfig,
                    'releasePattern'
                )
                if (
                    releasePattern !== null &&
                    !tagPatternMatches(releasePattern, release.name)
                ) {
                    yield* Effect.logInfo(
                        `release ${release.name} does not deploy service ${service.serviceId}: it watches ${releasePattern}`
                    )
                    continue
                }

                // A release has no branch mapping: it deploys to the service's
                // own environment, and is skipped when none is configured.
                const environment = service.environment
                if (environment === null || environment.trim() === '') {
                    yield* Effect.logInfo(
                        `release ${release.tag} does not deploy service ${service.serviceId}: no environment is configured`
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
                    branch: null,
                    branchPinnedByTrigger: false,
                    // A release is deliberate: watch paths describe incremental
                    // pushes and must not refuse a tagged publication.
                    changedFiles: null,
                })
                if (!decision.allowed) {
                    yield* Effect.logInfo(
                        `release ${release.tag} does not deploy service ${service.serviceId} into ${environment}: ${decision.reason} (${decision.code})`
                    )
                    continue
                }

                inputs.push({
                    serviceId: service.serviceId,
                    environment,
                    source: {
                        sourceType:
                            release.provider === 'github' ? 'github' : 'gitlab',
                        repositoryUrl: release.repositoryUrl,
                        branch: release.tag,
                    },
                })
            }
            return inputs.length === 0 ? null : inputs
        })
    }

    /** The publication a payload names, or null for an action that is not one. */
    private releaseOf(event: DeploymentTriggerEvent): {
        provider: 'github' | 'gitlab'
        repositoryUrl: string
        tag: string
        name: string
    } | null {
        const payload = event.payload
        if (!isRecord(payload)) return null

        if (event.provider === 'github') {
            const action = payload.action
            if (action !== 'published' && action !== 'released') {
                return null
            }
            const release = isRecord(payload.release) ? payload.release : null
            const repository = isRecord(payload.repository)
                ? payload.repository
                : null
            const tag = stringField(release, 'tag_name')
            const repositoryUrl = stringField(repository, 'html_url')
            if (tag === null || repositoryUrl === null) return null
            return {
                provider: 'github',
                repositoryUrl,
                tag,
                name: stringField(release, 'name') ?? tag,
            }
        }

        // GitLab Release Hook: `object_kind: 'release'`, `action: 'create'`.
        const action = payload.action
        if (action !== 'create' && action !== 'update') return null
        const project = isRecord(payload.project) ? payload.project : null
        const tag = stringField(payload, 'tag')
        const repositoryUrl = stringField(project, 'web_url')
        if (tag === null || repositoryUrl === null) return null
        return {
            provider: 'gitlab',
            repositoryUrl,
            tag,
            name: stringField(payload, 'name') ?? tag,
        }
    }

    private readonly findLinkedServices = (repositoryUrl: string) => {
        return Effect.gen(function* () {
            const links = yield* TriggerServiceLinkPort
            const found = yield* attempt(() =>
                links.findServicesBySourceUrl(repositoryUrl)
            )
            return found.map((service) => {
                const config = isRecord(service.providerConfig)
                    ? service.providerConfig
                    : null
                return {
                    serviceId: service.id,
                    environment:
                        typeof config?.environment === 'string'
                            ? config.environment
                            : null,
                    providerConfig: config,
                }
            })
        })
    }
}

function stringField(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null
}

/** The tag/release glob matcher (same reading as the rule evaluator's). */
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
