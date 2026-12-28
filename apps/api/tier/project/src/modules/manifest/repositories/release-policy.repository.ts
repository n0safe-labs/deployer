import { and, eq, inArray, isNull } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { normalizeReleasePolicy } from '@deployer/project-contracts'
import { services } from '@deployer/schema/global/project/deployment'
import { serviceReleasePolicies } from '@deployer/schema/global/project/release-policy'
import { serviceSettings } from '@deployer/schema/global/project/service-settings'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    ProjectConflict,
    ProjectInvalid,
} from '@/modules/project/domain/project/project.errors'
import type { AttemptFailure } from '@/modules/project/project-effects'

import {
    projectStorage,
    projectTransaction,
} from '@project/core/database/project-db'

import { releasePolicyMirror } from '../domain/release-policy-mirror'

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

export class ReleasePolicyRepository extends Context.Service<
    ReleasePolicyRepository,
    ReleasePolicyRepositoryShape
>()('project/ReleasePolicyRepository') {
    static readonly live = class ReleasePolicyRepositoryImpl implements ReleasePolicyRepositoryShape {
        serviceFacts(
            serviceId: string
        ): ReturnType<ReleasePolicyRepositoryShape['serviceFacts']> {
            return Effect.gen(function* () {
                const [row] = yield* projectStorage((db) =>
                    db
                        .select({
                            projectId: services.projectId,
                            providerConfig: services.providerConfig,
                            builderConfig: services.builderConfig,
                        })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                )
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
        }

        read(
            serviceId: string
        ): ReturnType<ReleasePolicyRepositoryShape['read']> {
            return Effect.gen(function* () {
                const [row] = yield* projectStorage((db) =>
                    db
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
                )
                return row ?? null
            })
        }

        readMany(
            serviceIds: readonly string[]
        ): ReturnType<ReleasePolicyRepositoryShape['readMany']> {
            return Effect.gen(function* () {
                if (serviceIds.length === 0) return new Map()
                const rows = yield* projectStorage((db) =>
                    db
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
                )
                return new Map(rows.map((row) => [row.serviceId, row]))
            })
        }

        write(
            serviceId: string,
            policy: unknown,
            expectedVersion: number | null,
            updatedBy: string | null
        ): ReturnType<ReleasePolicyRepositoryShape['write']> {
            return projectTransaction((tx) =>
                Effect.gen(function* () {
                    const [service] = yield* tx
                        .select({
                            id: services.id,
                            builderConfig: services.builderConfig,
                            providerConfig: services.providerConfig,
                        })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                    if (service === undefined) {
                        return yield* Effect.fail(
                            new ProjectInvalid({
                                reason: `Service '${serviceId}' does not exist.`,
                            })
                        )
                    }
                    const [existing] = yield* tx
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
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason: `The release policy changed since it was read (expected version ${String(expectedVersion)}, stored ${String(storedVersion)}). Reload and edit again.`,
                            })
                        )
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
                        const [inserted] = yield* tx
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
                        const [updated] = yield* tx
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
                        return yield* Effect.fail(
                            new ProjectInvalid({
                                reason: `The release policy of service '${serviceId}' could not be written.`,
                            })
                        )
                    }

                    // The runtime reads builder_config.preDeployCommand /
                    // postDeployCommand, the trigger sources read the
                    // provider config, and the deploy gates resolve
                    // service_settings. The policy is their ONE writer:
                    // mirroring them here is what makes those fields
                    // non-orphaned. The mirror is pure and only the
                    // normalised policy is projected.
                    const normalized = normalizeReleasePolicy(policy)
                    if (normalized === null) {
                        return yield* Effect.fail(
                            new ProjectInvalid({
                                reason: `The release policy of service '${serviceId}' is not valid for the current schema.`,
                            })
                        )
                    }
                    const mirror = releasePolicyMirror(normalized)
                    const builderConfig = isRecord(service.builderConfig)
                        ? service.builderConfig
                        : {}
                    const providerConfig = isRecord(service.providerConfig)
                        ? service.providerConfig
                        : {}
                    yield* tx
                        .update(services)
                        .set({
                            builderConfig: {
                                ...builderConfig,
                                ...mirror.builderConfig,
                            },
                            providerConfig: {
                                ...providerConfig,
                                ...mirror.providerConfig,
                            },
                            updatedAt: new Date(),
                        })
                        .where(eq(services.id, serviceId))

                    // The deploy path resolves these settings per service
                    // with env_kind null, exactly like
                    // `service-settings.repository.ts` writes them.
                    for (const [key, value] of Object.entries(
                        mirror.settings
                    )) {
                        const [setting] = yield* tx
                            .select({
                                id: serviceSettings.id,
                                version: serviceSettings.version,
                            })
                            .from(serviceSettings)
                            .where(
                                and(
                                    eq(
                                        serviceSettings.serviceId,
                                        serviceId
                                    ),
                                    eq(serviceSettings.key, key),
                                    isNull(serviceSettings.envKind)
                                )
                            )
                            .limit(1)
                        if (setting === undefined) {
                            yield* tx.insert(serviceSettings).values({
                                serviceId,
                                key,
                                envKind: null,
                                value,
                                version: 1,
                            })
                            continue
                        }
                        yield* tx
                            .update(serviceSettings)
                            .set({
                                value,
                                version: setting.version + 1,
                                updatedAt: new Date(),
                            })
                            .where(eq(serviceSettings.id, setting.id))
                    }

                    return {
                        serviceId: written.serviceId,
                        policy: written.policy,
                        version: written.version,
                        updatedAt: written.updatedAt,
                        updatedBy: written.updatedBy,
                    } satisfies ReleasePolicyRow
                })
            )
        }
    }
}
