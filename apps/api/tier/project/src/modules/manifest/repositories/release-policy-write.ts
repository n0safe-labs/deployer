import { and, eq, isNull } from 'drizzle-orm'
import type { EffectDrizzleQueryError } from 'drizzle-orm/effect-core'
import { Effect } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

import { normalizeReleasePolicy } from '@deployer/project-contracts'
import { services } from '@deployer/schema/global/project/deployment'
import { serviceReleasePolicies } from '@deployer/schema/global/project/release-policy'
import { serviceSettings } from '@deployer/schema/global/project/service-settings'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/global/global-database/global-database.service'

import {
    ProjectConflict,
    ProjectInvalid,
} from '@/modules/project/domain/project/project.errors'

import { releasePolicyMirror } from '../domain/release-policy-mirror'

/**
 * The slice of a Drizzle handle this helper needs: a database or a transaction.
 * Both expose the same query builder, so the writer can run inside the caller's
 * transaction without opening one of its own.
 */
export type ReleasePolicyWriteDb = Pick<
    GlobalDatabase,
    'select' | 'insert' | 'update'
>

export type UpsertReleasePolicyOptions = {
    /** The actor recorded on the row and its settings. */
    readonly updatedBy: string | null
    /**
     * Optimistic-concurrency token. `null`/`undefined` writes unconditionally
     * (a file-managed apply owns the policy); a number must match the stored
     * version or the write is a conflict.
     */
    readonly expectedVersion?: number | null
}

export type UpsertReleasePolicyResult = {
    readonly serviceId: string
    readonly version: number
    /** True when no policy row existed before this write. */
    readonly created: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Write one release policy and its mirrors, inside the caller's transaction.
 *
 * This is the transaction-agnostic half of `ReleasePolicyRepository.write`:
 * the repository keeps its public read/write surface, while a bulk apply (the
 * config repo / manifest writer) calls this with the transaction it already
 * opened, so the service row, the policy row, the mirrored config and the five
 * settings rows commit (or roll back) together.
 *
 * Three places are written for ONE policy, exactly like the repository:
 *  - `service_release_policies` — the document the editor reads;
 *  - `services.provider_config` / `builder_config` — the runtime's trigger and
 *    hook fields, merged over the current config;
 *  - `service_settings` with `env_kind = null` — the deploy gates' keys.
 */
export function upsertReleasePolicy(
    db: ReleasePolicyWriteDb,
    serviceId: string,
    policy: unknown,
    options: UpsertReleasePolicyOptions
): Effect.Effect<
    UpsertReleasePolicyResult,
    ProjectInvalid | ProjectConflict | EffectDrizzleQueryError | SqlError
> {
    return Effect.gen(function* () {
        const normalized = normalizeReleasePolicy(policy)
        if (normalized === null) {
            return yield* Effect.fail(
                new ProjectInvalid({
                    reason: `The release policy of service '${serviceId}' is not valid for the current schema.`,
                })
            )
        }

        const [service] = yield* db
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

        const [existing] = yield* db
            .select({
                id: serviceReleasePolicies.id,
                version: serviceReleasePolicies.version,
            })
            .from(serviceReleasePolicies)
            .where(eq(serviceReleasePolicies.serviceId, serviceId))
            .limit(1)

        const storedVersion = existing?.version ?? 0
        if (
            options.expectedVersion !== undefined &&
            options.expectedVersion !== null &&
            options.expectedVersion !== storedVersion
        ) {
            return yield* Effect.fail(
                new ProjectConflict({
                    reason: `The release policy changed since it was read (expected version ${String(options.expectedVersion)}, stored ${String(storedVersion)}). Reload and edit again.`,
                })
            )
        }

        const nextVersion = storedVersion + 1
        if (existing === undefined) {
            yield* db.insert(serviceReleasePolicies).values({
                serviceId,
                policy: normalized,
                version: nextVersion,
                updatedBy: options.updatedBy,
            })
        } else {
            yield* db
                .update(serviceReleasePolicies)
                .set({
                    policy: normalized,
                    version: nextVersion,
                    updatedBy: options.updatedBy,
                    updatedAt: new Date(),
                })
                .where(eq(serviceReleasePolicies.serviceId, serviceId))
        }

        const mirror = releasePolicyMirror(normalized)
        const builderConfig = isRecord(service.builderConfig)
            ? service.builderConfig
            : {}
        const providerConfig = isRecord(service.providerConfig)
            ? service.providerConfig
            : {}
        yield* db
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

        // The deploy path resolves these per service with `env_kind = null`,
        // exactly like `service-settings.repository.ts` writes them.
        for (const [key, value] of Object.entries(mirror.settings)) {
            const [setting] = yield* db
                .select({
                    id: serviceSettings.id,
                    version: serviceSettings.version,
                })
                .from(serviceSettings)
                .where(
                    and(
                        eq(serviceSettings.serviceId, serviceId),
                        eq(serviceSettings.key, key),
                        isNull(serviceSettings.envKind)
                    )
                )
                .limit(1)
            if (setting === undefined) {
                yield* db.insert(serviceSettings).values({
                    serviceId,
                    key,
                    envKind: null,
                    value,
                    version: 1,
                })
                continue
            }
            yield* db
                .update(serviceSettings)
                .set({
                    value,
                    version: setting.version + 1,
                    updatedAt: new Date(),
                })
                .where(eq(serviceSettings.id, setting.id))
        }

        return {
            serviceId,
            version: nextVersion,
            created: existing === undefined,
        }
    })
}
