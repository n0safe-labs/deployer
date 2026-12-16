import { randomBytes } from 'node:crypto'

import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'

import { managedDatabaseTargetServiceName } from '../../../database/managed-database/managed-database.rules'

import {
    managedDatabasePasswordCommand,
    type RotationTarget,
} from '../rotation.rules'
import { SecretRotationRepository } from '../repositories/secret-rotation.repository'

import type {
    RotationAttemptContext,
    RotationTargetResult,
} from './rotation-target.types'

export type ManagedDatabaseRotationContext = RotationAttemptContext & {
    readonly target: Extract<RotationTarget, { kind: 'managed_database_user' }>
}

export type ManagedDatabaseRotationTargetShape = {
    /**
     * Change the managed database user's password in the engine, then store the
     * new value in the sealed `managed_databases.password` column.
     *
     * The order is deliberate: the engine is the source of truth, so the
     * platform only records a password the database accepted. If storing it
     * fails, the adapter tries to change the password back; a run that cannot
     * even do that is `failed` and the operator is told the database may hold a
     * password the platform does not know. Running workloads keep the OLD
     * credential until their next redeploy — the documented degraded path.
     */
    readonly rotate: (
        context: ManagedDatabaseRotationContext
    ) => Effect.Effect<
        RotationTargetResult,
        never,
        | SecretRotationRepository
        | DockerEngine
        | RuntimeDb
        | RuntimeDatabasePort
    >
}

export class ManagedDatabaseRotationTarget extends Context.Service<
    ManagedDatabaseRotationTarget,
    ManagedDatabaseRotationTargetShape
>()('runtime/ManagedDatabaseRotationTarget') {
    static readonly live = class ManagedDatabaseRotationTargetImpl implements ManagedDatabaseRotationTargetShape {
        rotate(
            context: ManagedDatabaseRotationContext
        ): ReturnType<ManagedDatabaseRotationTargetShape['rotate']> {
            return Effect.gen(function* () {
                const repository = yield* SecretRotationRepository
                const docker = yield* DockerEngine

                const database = yield* repository
                    .findManagedDatabase(context.target.databaseId)
                    .pipe(Effect.result)
                if (database._tag === 'Failure') {
                    return {
                        status: 'failed' as const,
                        reason: `the managed database could not be read: ${database.failure.publicMessage()}`,
                    }
                }
                if (database.success === null) {
                    return {
                        status: 'failed' as const,
                        reason: `managed database "${context.target.databaseId}" was not found`,
                    }
                }
                const row = database.success
                const newPassword = randomBytes(24).toString('hex')
                const command = managedDatabasePasswordCommand({
                    engine: row.engine,
                    username: row.username,
                    databaseName: row.databaseName,
                    password: newPassword,
                    previousPassword: row.password,
                })
                if (!command.supported) {
                    return {
                        status: 'unsupported' as const,
                        reason: command.reason,
                    }
                }

                const serviceName = managedDatabaseTargetServiceName({
                    projectId: row.projectId,
                    name: row.name,
                    metadata: row.metadata,
                })
                const tasks = yield* docker.swarmServices
                    .listTasks(serviceName)
                    .pipe(Effect.catch(() => Effect.succeed([])))
                const containerId = tasks.find(
                    (task) =>
                        task.Status.State === 'running' &&
                        task.Status.ContainerStatus?.ContainerID !== undefined
                )?.Status.ContainerStatus?.ContainerID
                if (containerId === undefined) {
                    return {
                        status: 'failed' as const,
                        reason: `managed database "${row.name}" has no running task; start it and retry`,
                    }
                }

                const altered = yield* docker.exec
                    .run(containerId, command.command)
                    .pipe(Effect.result)
                if (altered._tag === 'Failure') {
                    return {
                        status: 'failed' as const,
                        // Never echo the exec output: the command contains the
                        // new password, and a shell/SQL error can quote it.
                        reason: `the ${row.engine} password change failed; the engine rejected the command (check the database container logs)`,
                    }
                }

                const stored = yield* repository
                    .updateManagedDatabasePassword(row.id, newPassword)
                    .pipe(Effect.result)
                if (stored._tag === 'Success') {
                    return {
                        status: 'succeeded' as const,
                        detail: {
                            adapter: 'docker-exec',
                            databaseId: row.id,
                            engine: row.engine,
                            username: row.username,
                            storage: 'managed_databases.password',
                            // The engine already knows the new password; running
                            // containers keep the old one in their environment.
                            redeployRequired: true,
                        },
                    }
                }

                const rollback = managedDatabasePasswordCommand({
                    engine: row.engine,
                    username: row.username,
                    databaseName: row.databaseName,
                    password: row.password,
                    previousPassword: newPassword,
                })
                let rollbackNote = 'the previous password could not be restored'
                if (rollback.supported) {
                    const restored = yield* docker.exec
                        .run(containerId, rollback.command)
                        .pipe(Effect.result)
                    rollbackNote =
                        restored._tag === 'Success'
                            ? 'the previous password was restored'
                            : 'restoring the previous password also failed'
                }
                return {
                    status: 'failed' as const,
                    reason: `the new password could not be stored; ${rollbackNote}. Redeploy services using this database after the next successful rotation.`,
                }
            })
        }
    }
}
