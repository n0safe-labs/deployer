/**
 * FEAT-051 — the node-wide cleanup policy in the existing `app_config` KV table.
 *
 * `app_config` is the platform's runtime-settings store (`key`, JSON `value`,
 * `updatedBy`), so no migration is needed: the policy is one key, shared by the
 * runtime processes that drive this platform, and survives restarts. A
 * malformed or absent row reads as the safe default (disabled), which is also
 * what a fresh install gets.
 */

import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import { appConfig } from '@deployer/nest-schema/global/platform/app-config'
import {
    dockerCleanupPolicySchema,
    type DockerCleanupPolicy,
} from '@deployer/runtime-contracts/modules/docker/cleanup'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'

import { normalizeCleanupPolicy } from './docker-cleanup.policy'

type DbRequirements = RuntimeDb | RuntimeDatabasePort

export const DOCKER_CLEANUP_POLICY_KEY = 'docker.cleanup.policy'
export const DOCKER_CLEANUP_POLICY_DESCRIPTION =
    'Node-wide Docker cleanup policy (FEAT-051)'

export type DockerCleanupPolicyStoreShape = {
    /** Never fails: an unreadable row is the disabled default, logged once per read. */
    readonly get: () => Effect.Effect<
        DockerCleanupPolicy,
        never,
        DbRequirements
    >
    readonly save: (
        policy: DockerCleanupPolicy,
        actorId: string | null
    ) => Effect.Effect<DockerCleanupPolicy, DbError, DbRequirements>
}

export class DockerCleanupPolicyStore extends Context.Service<
    DockerCleanupPolicyStore,
    DockerCleanupPolicyStoreShape
>()('runtime/DockerCleanupPolicyStore') {
    static readonly live = class DockerCleanupPolicyStoreImpl implements DockerCleanupPolicyStoreShape {
        get(): ReturnType<DockerCleanupPolicyStoreShape['get']> {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                const rows = yield* database
                    .use(async (db) =>
                        db
                            .select({ value: appConfig.value })
                            .from(appConfig)
                            .where(eq(appConfig.key, DOCKER_CLEANUP_POLICY_KEY))
                            .limit(1)
                    )
                    .pipe(
                        Effect.catch((error: DbError) =>
                            Effect.logWarning(
                                `Docker cleanup policy could not be read; using the disabled default: ${String(error)}`
                            ).pipe(Effect.as([] as { value: string }[]))
                        )
                    )
                const raw = rows[0]?.value
                if (raw === undefined) return normalizeCleanupPolicy(null)
                const parsedJson = yield* Effect.try({
                    try: () => JSON.parse(raw) as unknown,
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `Docker cleanup policy is not valid JSON; using the disabled default: ${String(cause)}`
                        ).pipe(Effect.as(null))
                    )
                )
                return normalizeCleanupPolicy(parsedJson)
            })
        }

        save(
            policy: DockerCleanupPolicy,
            actorId: string | null
        ): ReturnType<DockerCleanupPolicyStoreShape['save']> {
            return Effect.gen(function* () {
                const normalized = dockerCleanupPolicySchema.parse(policy)
                const database = yield* RuntimeDb
                yield* database.use(async (db) => {
                    await db
                        .insert(appConfig)
                        .values({
                            key: DOCKER_CLEANUP_POLICY_KEY,
                            value: JSON.stringify(normalized),
                            description: DOCKER_CLEANUP_POLICY_DESCRIPTION,
                            updatedBy: actorId,
                        })
                        .onConflictDoUpdate({
                            target: appConfig.key,
                            set: {
                                value: JSON.stringify(normalized),
                                description: DOCKER_CLEANUP_POLICY_DESCRIPTION,
                                updatedBy: actorId,
                                updatedAt: new Date(),
                            },
                        })
                })
                return normalized
            })
        }
    }
}
