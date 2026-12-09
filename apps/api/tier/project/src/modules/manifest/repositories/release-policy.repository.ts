import { eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { services } from '@deployer/nest-schema/global/project/deployment'
import { serviceReleasePolicies } from '@deployer/nest-schema/global/project/release-policy'

import {
    ProjectConflict,
    ProjectInvalid,
} from '@/modules/project/domain/project.errors'
import { attempt, type AttemptFailure } from '@/modules/project/project-effects'

import { DatabasePort } from '@project/core/database/database.port'

/** The row a read returns, in the shape the service normalises. */
export type ReleasePolicyRow = {
    readonly serviceId: string
    readonly policy: unknown
    readonly version: number
    readonly updatedAt: Date
    readonly updatedBy: string | null
}

export type ReleasePolicyServiceFacts = {
    readonly projectId: string
    readonly providerConfig: Record<string, unknown> | null
    readonly builderConfig: Record<string, unknown> | null
}

export type ReleasePolicyRepositoryShape = {
    /** The service's project and the two config maps a default/derived policy needs. */
    readonly serviceFacts: (
        serviceId: string
    ) => Effect.Effect<
        ReleasePolicyServiceFacts | null,
        AttemptFailure,
        DatabasePort
    >
    readonly read: (
        serviceId: string
    ) => Effect.Effect<ReleasePolicyRow | null, AttemptFailure, DatabasePort>
    /** One query for the manifest generator: service id → row. */
    readonly readMany: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        ReadonlyMap<string, ReleasePolicyRow>,
        AttemptFailure,
        DatabasePort
    >
    /**
     * Replace the policy and mirror its hook scripts into the service's builder
     * config, in ONE transaction. `expectedVersion` null means "create if absent";
     * otherwise the stored version must match or the write is a conflict.
     */
    readonly write: (
        serviceId: string,
        policy: unknown,
        expectedVersion: number | null,
        updatedBy: string | null
    ) => Effect.Effect<ReleasePolicyRow, AttemptFailure, DatabasePort>
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringOf(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' ? value : null
}

/**
 * The tag glob the webhook sources should gate on.
 *
 * The policy's own `tag` wins; a rules-mode policy without one falls back to the
 * first enabled tag/release rule. Null means "no pattern", which the sources
 * read as "every tag".
 */
function tagPatternFromPolicy(policy: unknown): string | null {
    if (!isRecord(policy)) return null
    const tag = stringOf(policy, 'tag')?.trim() ?? ''
    if (tag !== '') return tag
    const rules = Array.isArray(policy.rules) ? policy.rules : []
    for (const rule of rules) {
        if (!isRecord(rule) || rule.enabled !== true) continue
        if (rule.event !== 'tag' && rule.event !== 'release') continue
        const ruleTag = stringOf(rule, 'tag')?.trim() ?? ''
        if (ruleTag !== '') return ruleTag
    }
    return null
}

/** The two hook commands a policy owns; null removes a stale value. */
function lifecycleFromPolicy(policy: unknown): {
    preDeployCommand: string | null
    postDeployCommand: string | null
} {
    if (!isRecord(policy) || !isRecord(policy.scripts)) {
        return { preDeployCommand: null, postDeployCommand: null }
    }
    const before = stringOf(policy.scripts, 'before')?.trim() ?? ''
    const after = stringOf(policy.scripts, 'after')?.trim() ?? ''
    return {
        preDeployCommand: before === '' ? null : before,
        postDeployCommand: after === '' ? null : after,
    }
}

export class ReleasePolicyRepository extends Context.Service<
    ReleasePolicyRepository,
    ReleasePolicyRepositoryShape
>()('project/ReleasePolicyRepository') {
    static readonly live = class ReleasePolicyRepositoryImpl implements ReleasePolicyRepositoryShape {
        serviceFacts(
            serviceId: string
        ): ReturnType<ReleasePolicyRepositoryShape['serviceFacts']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const [row] = await db
                        .select({
                            projectId: services.projectId,
                            providerConfig: services.providerConfig,
                            builderConfig: services.builderConfig,
                        })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                    if (row === undefined) return null
                    return {
                        projectId: row.projectId,
                        providerConfig: isRecord(row.providerConfig)
                            ? row.providerConfig
                            : null,
                        builderConfig: isRecord(row.builderConfig)
                            ? row.builderConfig
                            : null,
                    } satisfies ReleasePolicyServiceFacts
                })
            })
        }

        read(
            serviceId: string
        ): ReturnType<ReleasePolicyRepositoryShape['read']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const [row] = await db
                        .select({
                            serviceId: serviceReleasePolicies.serviceId,
                            policy: serviceReleasePolicies.policy,
                            version: serviceReleasePolicies.version,
                            updatedAt: serviceReleasePolicies.updatedAt,
                            updatedBy: serviceReleasePolicies.updatedBy,
                        })
                        .from(serviceReleasePolicies)
                        .where(eq(serviceReleasePolicies.serviceId, serviceId))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        readMany(
            serviceIds: readonly string[]
        ): ReturnType<ReleasePolicyRepositoryShape['readMany']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                if (serviceIds.length === 0) return new Map()
                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            serviceId: serviceReleasePolicies.serviceId,
                            policy: serviceReleasePolicies.policy,
                            version: serviceReleasePolicies.version,
                            updatedAt: serviceReleasePolicies.updatedAt,
                            updatedBy: serviceReleasePolicies.updatedBy,
                        })
                        .from(serviceReleasePolicies)
                        .where(
                            inArray(serviceReleasePolicies.serviceId, [
                                ...serviceIds,
                            ])
                        )
                    return new Map(rows.map((row) => [row.serviceId, row]))
                })
            })
        }

        write(
            serviceId: string,
            policy: unknown,
            expectedVersion: number | null,
            updatedBy: string | null
        ): ReturnType<ReleasePolicyRepositoryShape['write']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    return await db.transaction(async (tx) => {
                        const [service] = await tx
                            .select({
                                id: services.id,
                                builderConfig: services.builderConfig,
                                providerConfig: services.providerConfig,
                            })
                            .from(services)
                            .where(eq(services.id, serviceId))
                            .limit(1)
                        if (service === undefined) {
                            throw new ProjectInvalid({
                                reason: `Service '${serviceId}' does not exist.`,
                            })
                        }
                        const [existing] = await tx
                            .select({
                                id: serviceReleasePolicies.id,
                                version: serviceReleasePolicies.version,
                            })
                            .from(serviceReleasePolicies)
                            .where(
                                eq(serviceReleasePolicies.serviceId, serviceId)
                            )
                            .limit(1)

                        const storedVersion = existing?.version ?? 0
                        if (
                            expectedVersion !== null &&
                            expectedVersion !== storedVersion
                        ) {
                            throw new ProjectConflict({
                                reason: `The release policy changed since it was read (expected version ${String(expectedVersion)}, stored ${String(storedVersion)}). Reload and edit again.`,
                            })
                        }

                        const nextVersion = storedVersion + 1
                        let written:
                            | {
                                  serviceId: string
                                  policy: unknown
                                  version: number
                                  updatedAt: Date
                                  updatedBy: string | null
                              }
                            | undefined
                        if (existing === undefined) {
                            const [inserted] = await tx
                                .insert(serviceReleasePolicies)
                                .values({
                                    serviceId,
                                    policy,
                                    version: nextVersion,
                                    updatedBy,
                                })
                                .returning({
                                    serviceId: serviceReleasePolicies.serviceId,
                                    policy: serviceReleasePolicies.policy,
                                    version: serviceReleasePolicies.version,
                                    updatedAt: serviceReleasePolicies.updatedAt,
                                    updatedBy: serviceReleasePolicies.updatedBy,
                                })
                            written = inserted
                        } else {
                            const [updated] = await tx
                                .update(serviceReleasePolicies)
                                .set({
                                    policy,
                                    version: nextVersion,
                                    updatedBy,
                                    updatedAt: new Date(),
                                })
                                .where(
                                    eq(
                                        serviceReleasePolicies.serviceId,
                                        serviceId
                                    )
                                )
                                .returning({
                                    serviceId: serviceReleasePolicies.serviceId,
                                    policy: serviceReleasePolicies.policy,
                                    version: serviceReleasePolicies.version,
                                    updatedAt: serviceReleasePolicies.updatedAt,
                                    updatedBy: serviceReleasePolicies.updatedBy,
                                })
                            written = updated
                        }
                        if (written === undefined) {
                            throw new ProjectInvalid({
                                reason: `The release policy of service '${serviceId}' could not be written.`,
                            })
                        }

                        // The runtime reads builder_config.preDeployCommand /
                        // postDeployCommand. The policy is their writer: mirroring
                        // them here is what makes the hook fields non-orphaned.
                        const lifecycle = lifecycleFromPolicy(policy)
                        const builderConfig = isRecord(service.builderConfig)
                            ? service.builderConfig
                            : {}
                        // The webhook sources read the tag/release glob from the
                        // provider config: the runtime never sees the policy row.
                        // Mirroring it here keeps one author and no second store.
                        const providerConfig = isRecord(service.providerConfig)
                            ? service.providerConfig
                            : {}
                        const tagPattern = tagPatternFromPolicy(policy)
                        await tx
                            .update(services)
                            .set({
                                builderConfig: {
                                    ...builderConfig,
                                    ...(lifecycle.preDeployCommand === null
                                        ? { preDeployCommand: null }
                                        : {
                                              preDeployCommand:
                                                  lifecycle.preDeployCommand,
                                          }),
                                    ...(lifecycle.postDeployCommand === null
                                        ? { postDeployCommand: null }
                                        : {
                                              postDeployCommand:
                                                  lifecycle.postDeployCommand,
                                          }),
                                },
                                providerConfig: {
                                    ...providerConfig,
                                    tagPattern: tagPattern ?? null,
                                    releasePattern: tagPattern ?? null,
                                },
                                updatedAt: new Date(),
                            })
                            .where(eq(services.id, serviceId))

                        return {
                            serviceId: written.serviceId,
                            policy: written.policy,
                            version: written.version,
                            updatedAt: written.updatedAt,
                            updatedBy: written.updatedBy,
                        } satisfies ReleasePolicyRow
                    })
                })
            })
        }
    }
}
