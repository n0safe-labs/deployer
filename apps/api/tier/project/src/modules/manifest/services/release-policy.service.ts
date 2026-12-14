import { Context, Effect } from 'effect'

import {
    defaultReleasePolicy,
    normalizeReleasePolicy,
    releasePolicyProblems,
    releasePolicySchema,
    toReleasePolicyView,
    type ReleasePolicy,
    type ReleasePolicyRecord,
    type ReleasePolicyWriteInput,
} from '@deployer/project-contracts'

import {
    ProjectInvalid,
    ResourceMissing,
} from '@/modules/project/domain/project/project.errors'
import type { AttemptFailure } from '@/modules/project/project-effects'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { Actor } from '@deployer/shared/core/utils/actor.utils'

import {
    ReleasePolicyRepository,
    type ReleasePolicyServiceFacts,
} from '../repositories/release-policy.repository'

/**
 * The server model of a service's release policy.
 *
 * The repository stores the document and mirrors the hook scripts; this service
 * owns the rules: derive a default from the source when nothing was saved,
 * refuse a policy the manifest would refuse, and never return a webhook secret.
 */
export type ReleasePolicyServiceShape = {
    readonly read: (
        projectId: string,
        serviceId: string
    ) => Effect.Effect<
        ReleasePolicyRecord,
        AttemptFailure,
        ReleasePolicyRepository | DatabasePort
    >
    readonly write: (
        projectId: string,
        serviceId: string,
        input: ReleasePolicyWriteInput,
        actor: Actor
    ) => Effect.Effect<
        ReleasePolicyRecord,
        AttemptFailure,
        ReleasePolicyRepository | DatabasePort
    >
    /** The policy the manifest generator prints, or null when none was saved. */
    readonly savedFor: (
        serviceId: string
    ) => Effect.Effect<
        ReleasePolicy | null,
        unknown,
        ReleasePolicyRepository | DatabasePort
    >
    /** Saved policies of several services, for the generator's one query. */
    readonly savedMany: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        ReadonlyMap<string, ReleasePolicy>,
        unknown,
        ReleasePolicyRepository | DatabasePort
    >
}

function defaultFromFacts(facts: ReleasePolicyServiceFacts): ReleasePolicy {
    const provider = facts.providerConfig
    const branch = typeof provider?.branch === 'string' ? provider.branch : null
    const tag = typeof provider?.tag === 'string' ? provider.tag : null
    const trigger =
        typeof provider?.trigger === 'string' ? provider.trigger : null
    return defaultReleasePolicy({ branch, tag, trigger })
}

/** A stored document that no longer parses is reported, not silently replaced. */
function recordOf(
    input: {
        readonly policy: unknown
        readonly version: number
        readonly updatedAt: Date
        readonly updatedBy: string | null
    },
    fallback: ReleasePolicy
): ReleasePolicyRecord {
    const normalized = normalizeReleasePolicy(input.policy)
    if (normalized === null) {
        return {
            policy: toReleasePolicyView(fallback),
            version: input.version,
            updatedAt: input.updatedAt.toISOString(),
            updatedBy: input.updatedBy,
            problems: [
                'The saved release policy is not valid for the current schema; the editor shows the default until it is saved again.',
            ],
        }
    }
    return {
        policy: toReleasePolicyView(normalized),
        version: input.version,
        updatedAt: input.updatedAt.toISOString(),
        updatedBy: input.updatedBy,
        problems: releasePolicyProblems(normalized),
    }
}

export class ReleasePolicyService extends Context.Service<
    ReleasePolicyService,
    ReleasePolicyServiceShape
>()('project/ReleasePolicyService') {
    static readonly live = class ReleasePolicyServiceImpl implements ReleasePolicyServiceShape {
        read(
            projectId: string,
            serviceId: string
        ): ReturnType<ReleasePolicyServiceShape['read']> {
            return Effect.gen(function* () {
                const repository = yield* ReleasePolicyRepository
                const facts = yield* repository.serviceFacts(serviceId)
                if (facts === null) {
                    return yield* Effect.fail(
                        new ResourceMissing({
                            reason: `Service '${serviceId}' does not exist.`,
                        })
                    )
                }
                if (facts.projectId !== projectId) {
                    return yield* Effect.fail(
                        new ResourceMissing({
                            reason: `Service '${serviceId}' is not in project '${projectId}'.`,
                        })
                    )
                }
                const fallback = defaultFromFacts(facts)
                const row = yield* repository.read(serviceId)
                if (row === null) {
                    return {
                        policy: toReleasePolicyView(fallback),
                        version: 0,
                        updatedAt: null,
                        updatedBy: null,
                        problems: [],
                    } satisfies ReleasePolicyRecord
                }
                return recordOf(row, fallback)
            })
        }

        write(
            projectId: string,
            serviceId: string,
            input: ReleasePolicyWriteInput,
            actor: Actor
        ): ReturnType<ReleasePolicyServiceShape['write']> {
            return Effect.gen(function* () {
                const repository = yield* ReleasePolicyRepository
                const facts = yield* repository.serviceFacts(serviceId)
                if (facts === null) {
                    return yield* Effect.fail(
                        new ResourceMissing({
                            reason: `Service '${serviceId}' does not exist.`,
                        })
                    )
                }
                if (facts.projectId !== projectId) {
                    return yield* Effect.fail(
                        new ResourceMissing({
                            reason: `Service '${serviceId}' is not in project '${projectId}'.`,
                        })
                    )
                }

                const { expectedVersion, ...rest } = input
                // The read view never returns a webhook secret, so a form that
                // re-saves a hook it did not edit would otherwise be refused for
                // a missing secret. Keep the stored secret for the same hook id.
                const existing = yield* repository.read(serviceId)
                const previous =
                    existing === null
                        ? null
                        : normalizeReleasePolicy(existing.policy)
                const previousSecrets = new Map(
                    (previous?.webhooks ?? []).flatMap((hook) =>
                        typeof hook.secret === 'string' && hook.secret !== ''
                            ? [[hook.id, hook.secret] as const]
                            : []
                    )
                )
                const policy = releasePolicySchema.parse({
                    ...rest,
                    webhooks: rest.webhooks.map((hook) =>
                        hook.secret === undefined
                            ? {
                                  ...hook,
                                  ...(previousSecrets.has(hook.id)
                                      ? {
                                            secret: previousSecrets.get(
                                                hook.id
                                            ),
                                        }
                                      : {}),
                              }
                            : hook
                    ),
                })
                const problems = releasePolicyProblems(policy)
                if (problems.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason:
                                problems.length === 1
                                    ? (problems[0] ??
                                      'The release policy is invalid.')
                                    : `${String(problems.length)} release policy problems: ${problems.slice(0, 3).join(' ')}`,
                        })
                    )
                }

                const written = yield* repository.write(
                    serviceId,
                    policy,
                    expectedVersion ?? null,
                    actor.userId
                )
                return recordOf(written, policy)
            })
        }

        savedFor(
            serviceId: string
        ): ReturnType<ReleasePolicyServiceShape['savedFor']> {
            return Effect.gen(function* () {
                const repository = yield* ReleasePolicyRepository
                const row = yield* repository.read(serviceId)
                return row === null ? null : normalizeReleasePolicy(row.policy)
            })
        }

        savedMany(
            serviceIds: readonly string[]
        ): ReturnType<ReleasePolicyServiceShape['savedMany']> {
            return Effect.gen(function* () {
                const repository = yield* ReleasePolicyRepository
                const rows = yield* repository.readMany(serviceIds)
                const policies = new Map<string, ReleasePolicy>()
                for (const [serviceId, row] of rows) {
                    const policy = normalizeReleasePolicy(row.policy)
                    if (policy !== null) policies.set(serviceId, policy)
                }
                return policies
            })
        }
    }
}
