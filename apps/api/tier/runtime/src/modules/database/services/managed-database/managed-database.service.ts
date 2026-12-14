import { randomBytes } from 'node:crypto'

import { Context, Effect, Result } from 'effect'

import type {
    ManagedDatabase,
    ManagedDatabaseCreateInput,
} from '@deployer/contracts-entities'
import { MANAGED_DATABASE_DEFAULTS } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import type { DatabaseListInput } from '@deployer/runtime-contracts'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { buildDatabaseConnectionHelper } from '../../database-connection/database-connection.rules'
import {
    MANAGED_DATABASE_OVERLAY,
    buildManagedDatabaseSpec,
    databaseConnectionString,
    managedDatabaseServiceName,
    managedDatabaseTargetServiceName,
    managedDatabaseVolumeName,
} from '../../managed-database/managed-database.rules'
import { DatabaseOperationStore } from '../../repositories/database-operation.repository'
import { HaStore } from '../../repositories/ha.repository'
import { ManagedDatabaseStore } from '../../repositories/managed-database.repository'

export type ManagedDatabaseServiceShape = ManagedDatabaseServiceImpl

/**
 * The generated credential. Exported because a manual rotation (C08) must
 * generate a password the same way provisioning did; two generators would be
 * two definitions of "a database credential".
 */
export function generatePassword(): string {
    return randomBytes(24).toString('base64url')
}

/** A published port that outlived its window is no longer published. */
export function activePublicPort(
    row: Pick<ManagedDatabase, 'publicPort' | 'publicPortExpiresAt'>,
    now = new Date()
): number | null {
    if (row.publicPort === null) return null
    if (row.publicPortExpiresAt === null) return row.publicPort
    return row.publicPortExpiresAt.getTime() > now.getTime()
        ? row.publicPort
        : null
}

/**
 * Managed databases (FEAT-006): a typed service kind backed by a REAL swarm
 * service with a persistent named volume.
 *
 * The service row is created by the caller (project service / template
 * install); this service owns the database row, the credentials (sealed by the
 * `encryptedText` column codec) and the swarm spec. The plaintext password is
 * written once at create and only ever returned by `connectionString`.
 */
export class ManagedDatabaseServiceImpl {
    list(input: DatabaseListInput) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            return yield* store.list(input)
        })
    }

    findById(id: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const row = yield* store.findById(id)
            if (row === null)
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${id}" was not found`,
                    })
                )
            return yield* this.expirePublicPort(row)
        })
    }

    create(input: ManagedDatabaseCreateInput) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const docker = yield* DockerEngine

            if (input.serviceId === undefined) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'A managed database needs the service row it belongs to (serviceId)',
                    })
                )
            }
            const service = yield* store.findService(input.serviceId)
            if (service === null)
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Service "${input.serviceId}" was not found`,
                    })
                )
            if (service.projectId !== input.projectId) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'The service does not belong to the named project',
                    })
                )
            }
            if (service.type !== 'database') {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Service "${service.id}" is a ${service.type}; a managed database needs a service of type "database"`,
                    })
                )
            }

            const defaults = MANAGED_DATABASE_DEFAULTS[input.engine]
            const password = generatePassword()
            const volumeName = managedDatabaseVolumeName(service.id)
            const port = defaults.port
            const databaseName = input.databaseName ?? defaults.databaseName
            const username = input.username ?? defaults.username
            const image = input.image ?? defaults.image

            const created = yield* store.insert({
                ...input,
                serviceId: input.serviceId,
                image,
                port,
                databaseName,
                username,
                password,
                volumeName,
                status: 'provisioning',
            })

            // The create ledger row exists before the side effect: a crash
            // during provisioning leaves an operation that says what was asked
            // for, instead of a database row appearing from nowhere.
            const operations = yield* DatabaseOperationStore
            const operation = yield* operations.insert({
                projectId: created.projectId,
                databaseId: created.id,
                serviceId: created.serviceId,
                databaseName: created.name,
                kind: 'create',
                // A provision may be started by a template/system actor.
                actor: null,
                params: {
                    engine: input.engine,
                    image,
                    port,
                },
            })
            yield* operations.markRunning(operation.id)

            const provision = Effect.gen({ self: this }, function* () {
                yield* docker.networks.ensureOverlay({
                    name: MANAGED_DATABASE_OVERLAY,
                    driver: 'overlay',
                    attachable: true,
                    ingress: false,
                    labels: { 'deployer.managed': 'true' },
                    enableIpv6: false,
                })
                yield* docker.volumes.ensure(volumeName)
                const spec = buildManagedDatabaseSpec({
                    engine: input.engine,
                    serviceName: managedDatabaseServiceName(
                        service.projectId,
                        input.name
                    ),
                    image,
                    port,
                    volumeName,
                    databaseName,
                    username,
                    password,
                    publicPort: null,
                    labels: { 'deployer.database_id': created.id },
                })
                yield* docker.swarmServices.reconcile(spec)
            })

            const provisioned = yield* provision.pipe(Effect.result)
            if (Result.isFailure(provisioned)) {
                const sentence = `The database service was not scheduled: ${
                    provisioned.failure instanceof Error
                        ? provisioned.failure.message
                        : String(provisioned.failure)
                }`
                yield* store.updateStatus(created.id, 'failed')
                yield* operations.fail(
                    operation.id,
                    'provider_unavailable',
                    sentence
                )
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: sentence })
                )
            }

            const containerId = yield* this.waitForTaskContainer(
                managedDatabaseServiceName(service.projectId, input.name)
            )
            if (containerId === null) {
                const sentence = `The scheduled task for database "${created.name}" never produced a container; the database is marked failed`
                yield* store.updateStatus(created.id, 'failed')
                yield* operations.fail(
                    operation.id,
                    'database_not_ready',
                    sentence
                )
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: sentence })
                )
            }
            const healthy = yield* docker.containers.waitForHealth(
                containerId,
                { maxRetries: 60, retryIntervalMs: 2000 }
            )
            if (!healthy) {
                const sentence = `Database "${created.name}" did not pass its healthcheck within the readiness window; the database is marked failed`
                yield* store.updateStatus(created.id, 'failed')
                yield* operations.fail(
                    operation.id,
                    'database_not_ready',
                    sentence
                )
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: sentence })
                )
            }

            const running = yield* store.updateStatus(created.id, 'running')
            yield* operations.succeed(operation.id, {
                engine: input.engine,
                image,
                readiness: 'healthy',
            })
            return running
        })
    }

    /**
     * The scheduled task's container, bounded. `waitForHealth` needs a
     * container id; asking until Swarm has placed one is the difference between
     * "provisioned" and "a task was created".
     */
    private waitForTaskContainer(serviceName: string) {
        return Effect.gen(function* () {
            const docker = yield* DockerEngine
            const attempts = 60
            for (let attempt = 0; attempt < attempts; attempt++) {
                const tasks = yield* docker.swarmServices
                    .listTasks(serviceName)
                    .pipe(Effect.catch(() => Effect.succeed([])))
                const containerId = tasks.find(
                    (task) =>
                        task.Status.State === 'running' &&
                        task.Status.ContainerStatus?.ContainerID !== undefined
                )?.Status.ContainerStatus?.ContainerID
                if (containerId !== undefined) return containerId
                yield* Effect.sleep('2 seconds')
            }
            return null
        })
    }

    start(id: string) {
        return this.scale(id, 1, 'running')
    }

    stop(id: string) {
        return this.scale(id, 0, 'stopped')
    }

    restart(id: string) {
        return Effect.gen({ self: this }, function* () {
            yield* this.scale(id, 0, 'stopped')
            yield* Effect.sleep('1 second')
            return yield* this.scale(id, 1, 'running')
        })
    }

    private scale(
        id: string,
        replicas: number,
        status: ManagedDatabase['status']
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const docker = yield* DockerEngine
            const row = yield* store.findById(id)
            if (row === null)
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${id}" was not found`,
                    })
                )
            const port = activePublicPort(row)
            const name = managedDatabaseTargetServiceName(row)
            const ha = yield* HaStore
            const bundle = yield* ha.findReplicaSet(id)
            const targets =
                bundle !== null &&
                bundle.set.topology === 'replica-set' &&
                bundle.set.status !== 'disabled' &&
                bundle.members.length > 0
                    ? bundle.members
                          .filter((member) => member.status !== 'fenced')
                          .map((member) => member.serviceName)
                    : [name]
            const uniqueTargets = [...new Set(targets)]
            for (const target of uniqueTargets) {
                yield* docker.swarmServices.scale(target, replicas).pipe(
                    Effect.mapError(
                        (cause) =>
                            new RuntimeInvalid({
                                reason: `The database service could not be ${
                                    replicas === 0 ? 'stopped' : 'started'
                                }: ${
                                    cause instanceof Error
                                        ? cause.message
                                        : String(cause)
                                }`,
                            })
                    )
                )
            }
            const updated = yield* store.updateStatus(id, status, {
                port,
                expiresAt: port === null ? null : row.publicPortExpiresAt,
            })
            return yield* this.expirePublicPort(updated)
        })
    }

    private expirePublicPort(row: ManagedDatabase) {
        return Effect.gen(function* () {
            if (row.publicPort !== null && activePublicPort(row) === null) {
                const store = yield* ManagedDatabaseStore
                return yield* store.updateStatus(row.id, row.status, {
                    port: null,
                    expiresAt: null,
                })
            }
            return row
        })
    }

    /** The ONE read that returns the plaintext password. */
    connectionString(id: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const row = yield* store.findCredentials(id)
            if (row === null)
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${id}" was not found`,
                    })
                )
            const host = managedDatabaseServiceName(row.projectId, row.name)
            const publicPort = activePublicPort(row)
            return {
                url: databaseConnectionString({
                    engine: row.engine,
                    host,
                    port: row.port,
                    databaseName: row.databaseName,
                    username: row.username,
                    password: row.password,
                }),
                host,
                port: row.port,
                database: row.databaseName,
                username: row.username,
                password: row.password,
                publicPort,
            }
        })
    }

    /**
     * Copy-ready commands and a `.env` snippet. This is a READ: it never selects
     * the sealed password, so the URL carries a `<password>` placeholder and the
     * one-shot reveal stays the only secret-reveal path.
     */
    connectionHelper(id: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const row = yield* store.findById(id)
            if (row === null)
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${id}" was not found`,
                    })
                )
            return buildDatabaseConnectionHelper({
                engine: row.engine,
                host: managedDatabaseTargetServiceName(row),
                port: row.port,
                databaseName: row.databaseName,
                username: row.username,
                publicPort: activePublicPort(row),
            })
        })
    }

    /**
     * Removes the swarm service but KEEPS the data volume: a delete is not a
     * data-destruction primitive, and the volume is the only copy.
     */
    remove(id: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const docker = yield* DockerEngine
            const row = yield* store.findById(id)
            if (row === null)
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${id}" was not found`,
                    })
                )
            const name = managedDatabaseTargetServiceName(row)
            const ha = yield* HaStore
            const bundle = yield* ha.findReplicaSet(id)
            if (bundle !== null) {
                for (const member of bundle.members) {
                    if (member.serviceName === name) continue
                    yield* docker.swarmServices
                        .remove(member.serviceName)
                        .pipe(Effect.catch(() => Effect.void))
                }
            }
            yield* store.updateStatus(id, 'removing')
            yield* docker.swarmServices
                .remove(name)
                .pipe(Effect.catch(() => Effect.void))
            yield* store.remove(id)
            return {
                deleted: true as const,
                id,
                volumeName: row.volumeName,
                note: 'The data volume was kept; remove it with docker volume rm when you are sure',
            } as const
        })
    }

    /** Used by the backup service: the running task's container id, or a reason. */
    findRunningContainer(id: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const docker = yield* DockerEngine
            const row = yield* store.findById(id)
            if (row === null)
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${id}" was not found`,
                    })
                )
            const name = managedDatabaseTargetServiceName(row)
            const tasks = yield* docker.swarmServices
                .listTasks(name)
                .pipe(Effect.catch(() => Effect.succeed([])))
            const task = tasks.find(
                (candidate) =>
                    candidate.Status.State === 'running' &&
                    candidate.Status.ContainerStatus?.ContainerID !== undefined
            )
            const containerId = task?.Status.ContainerStatus?.ContainerID
            if (containerId === undefined) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Managed database "${row.name}" has no running task`,
                    })
                )
            }
            return { database: row, containerId }
        })
    }
}

/** Effect key = NestJS token. */
export class ManagedDatabaseService extends Context.Service<
    ManagedDatabaseService,
    ManagedDatabaseServiceShape
>()('runtime/ManagedDatabaseService') {
    static readonly live: ManagedDatabaseServiceShape =
        new ManagedDatabaseServiceImpl()
}
