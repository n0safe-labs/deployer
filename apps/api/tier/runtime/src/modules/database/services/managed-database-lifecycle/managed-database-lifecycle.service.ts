import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import { Context, Effect, Result } from 'effect'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import type {
    DatabaseBackupScheduleDestination,
    DatabaseDeleteDependents,
    DatabaseDeletePlan,
    DatabaseDeleteResult,
    DatabaseHealth,
    DatabaseOperationErrorCode,
    DatabaseOperationKind,
} from '@deployer/runtime-contracts'
import { backupRemoteCopyPresent } from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { managedDatabasePasswordCommand } from '../../../automation/rotation/rotation.rules'
import { loadVerifiedBackupArtifact } from '../../backup/backup-artifact'
import { openBackup } from '../../backup/backup.rules'
import {
    databaseEngineOfImage,
    databaseHealthStatusOf,
    databaseImageMajor,
    databasePingCommand,
    databaseConnectionStatsCommand,
    databaseRestoreCommand,
    databaseRestoreProbeCommand,
    parseDatabaseConnectionStats,
    parseRestoreProbeCount,
    resizeBoundsViolation,
} from '../../database-lifecycle/database-lifecycle.rules'
import {
    buildManagedDatabaseSpec,
    managedDatabaseTargetServiceName,
} from '../../managed-database/managed-database.rules'
import { DatabaseDependencyStore } from '../../repositories/database-dependency.repository'
import { DatabaseOperationStore } from '../../repositories/database-operation.repository'
import { HaStore } from '../../repositories/ha.repository'
import { ManagedDatabaseStore } from '../../repositories/managed-database.repository'
import { PitrStore } from '../../repositories/pitr.repository'

import {
    DatabaseBackupService,
    databaseBackupDestinationStatus,
} from '../database-backup.service'
import {
    ManagedDatabaseService,
    activePublicPort,
    generatePassword,
} from '../managed-database/managed-database.service'

export type ManagedDatabaseLifecycleServiceShape =
    ManagedDatabaseLifecycleServiceImpl

/** Ten minutes: long enough to read the plan, short enough to not linger. */
const DELETE_CONFIRMATION_TTL_MS = 10 * 60 * 1000

const SAFE_MESSAGE_LIMIT = 400

function reasonOf(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

/** A sentence for the ledger; secrets and shell output never reach it. */
function safeMessage(value: string, secret = ''): string {
    const withoutSecret =
        secret.length === 0 ? value : value.split(secret).join('[redacted]')
    const trimmed = withoutSecret.replaceAll(/\s+/g, ' ').trim()
    return trimmed.length > SAFE_MESSAGE_LIMIT
        ? `${trimmed.slice(0, SAFE_MESSAGE_LIMIT)}…`
        : trimmed
}

/**
 * A refused action changed nothing: it is recorded as `refused` with the code
 * and the typed error the procedure fails with.
 */
type LifecycleRefusal = {
    readonly _tag: 'refusal'
    readonly code: DatabaseOperationErrorCode
    readonly error: RuntimeInvalid | RuntimeConflict | RuntimeNotFound
}

/**
 * The provider answered and the action failed: recorded as `failed`, never as
 * a success with a sad sentence.
 */
type LifecycleFailure = {
    readonly _tag: 'failure'
    readonly code: DatabaseOperationErrorCode
    readonly error: RuntimeConflict
}

type LifecycleError = LifecycleRefusal | LifecycleFailure

function refusal(
    code: DatabaseOperationErrorCode,
    error: RuntimeInvalid | RuntimeConflict | RuntimeNotFound
): LifecycleRefusal {
    return { _tag: 'refusal', code, error }
}

function failure(
    code: DatabaseOperationErrorCode,
    sentence: string
): LifecycleFailure {
    return {
        _tag: 'failure',
        code,
        error: new RuntimeConflict({ reason: safeMessage(sentence) }),
    }
}

function isLifecycleError(value: unknown): value is LifecycleError {
    if (typeof value !== 'object' || value === null || !('_tag' in value)) {
        return false
    }
    const tag = (value as { _tag?: unknown })._tag
    return tag === 'refusal' || tag === 'failure'
}

function hashConfirmationToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
}

function sameConfirmationHash(left: string, right: string): boolean {
    if (left.length !== right.length) return false
    const a = Buffer.from(left, 'hex')
    const b = Buffer.from(right, 'hex')
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
}

/** The operation's `result` is JSON: only an object can be stored as-is. */
function toResultRecord(value: unknown): Record<string, unknown> {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        return value as Record<string, unknown>
    }
    return { value }
}

/**
 * The managed-database lifecycle (C08).
 *
 * Every action writes an operation row BEFORE its side effect and closes it
 * after the provider answered. A refusal is a closed row plus a typed error; a
 * provider failure is a failed row plus a typed error. Nothing here reports a
 * success the engine did not confirm, and nothing returns a credential.
 *
 * The engine primitive is shared: credential rotation uses the same pure
 * command builder B09's scheduled rotation uses, but writes no second rotation
 * ledger — this operation row is the record of a MANUAL rotation.
 */
export class ManagedDatabaseLifecycleServiceImpl {
    // ── reads ───────────────────────────────────────────────────────────────

    operations(input: { readonly databaseId: string; readonly limit: number }) {
        return Effect.gen(function* () {
            const operations = yield* DatabaseOperationStore
            return {
                data: yield* operations.listByDatabase(
                    input.databaseId,
                    input.limit
                ),
            }
        })
    }

    operation(input: {
        readonly databaseId: string
        readonly operationId: string
    }) {
        return Effect.gen(function* () {
            const operations = yield* DatabaseOperationStore
            const row = yield* operations.findById(input.operationId)
            if (row?.databaseId !== input.databaseId) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Database operation "${input.operationId}" was not found`,
                    })
                )
            }
            return row
        })
    }

    /**
     * The real health read. `ready` requires the engine's own probe to answer;
     * a recorded `running` row with no task is `unreachable`, not ready.
     */
    health(databaseId: string) {
        return Effect.gen({ self: this }, function* () {
            const database = yield* this.requireDatabase(databaseId)
            const docker = yield* DockerEngine
            const serviceName = managedDatabaseTargetServiceName(database)

            const inspected = yield* docker.swarmServices
                .inspect(serviceName)
                .pipe(Effect.result)
            const desired = Result.isSuccess(inspected)
                ? (inspected.success.Spec.Mode?.Replicated?.Replicas ?? 0)
                : 0

            const tasks = yield* docker.swarmServices
                .listTasks(serviceName)
                .pipe(Effect.catch(() => Effect.succeed([])))
            const runningTasks = tasks.filter(
                (task) =>
                    task.Status.State === 'running' &&
                    task.Status.ContainerStatus?.ContainerID !== undefined
            )
            const containerId =
                runningTasks[0]?.Status.ContainerStatus?.ContainerID
            const checkedAt = new Date()

            let probe: DatabaseHealth['probe'] = null
            let connections: DatabaseHealth['connections'] = null
            if (containerId !== undefined) {
                yield* docker.containers.health(containerId)
                const startedMs = Date.now()
                const answered = yield* docker.exec.capture(
                    containerId,
                    databasePingCommand(database.engine)
                )
                const latencyMs = Math.max(0, Date.now() - startedMs)
                const ok = answered.exitCode === 0
                probe = {
                    ok,
                    detail: ok
                        ? `${database.engine} answered its ping inside the container`
                        : safeMessage(
                              `The ${database.engine} ping exited ${String(answered.exitCode)}: ${answered.output}`
                          ),
                    latencyMs,
                }
                const stats = yield* docker.exec.capture(
                    containerId,
                    databaseConnectionStatsCommand(database.engine)
                )
                if (stats.exitCode === 0) {
                    const parsed = parseDatabaseConnectionStats(
                        database.engine,
                        stats.output
                    )
                    if (parsed !== null) {
                        connections = { ...parsed, source: 'engine' }
                    }
                }
            }

            const status = databaseHealthStatusOf({
                recordedStatus: database.status,
                desiredReplicas: desired,
                runningReplicas: runningTasks.length,
                probeOk: probe === null ? null : probe.ok,
            })

            return {
                databaseId: database.id,
                status,
                recordedStatus: database.status,
                replicas: {
                    desired,
                    running: runningTasks.length,
                },
                probe,
                connections,
                checkedAt: checkedAt.toISOString(),
            } satisfies DatabaseHealth
        })
    }

    // ── resize ──────────────────────────────────────────────────────────────

    /**
     * Apply CPU/memory limits to the database's own Swarm service and persist
     * them only after `reconcile` answered. A stopped database can be resized
     * (the next start uses the new spec); one that is provisioning, failing or
     * being removed cannot.
     */
    resize(input: {
        readonly databaseId: string
        readonly cpuMillicores: number
        readonly memoryMb: number
        readonly actor: string | null
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const docker = yield* DockerEngine
            const database = yield* this.requireDatabase(input.databaseId)

            const outcome = yield* this.runOperation(
                {
                    kind: 'resize',
                    database,
                    actor: input.actor,
                    failureCode: 'provider_unavailable',
                    params: {
                        cpuMillicores: input.cpuMillicores,
                        memoryMb: input.memoryMb,
                    },
                },
                Effect.gen({ self: this }, function* () {
                    const violation = resizeBoundsViolation(input)
                    if (violation !== null) {
                        return yield* Effect.fail(
                            refusal(
                                'resize_out_of_bounds',
                                new RuntimeInvalid({ reason: violation })
                            )
                        )
                    }
                    if (
                        database.status !== 'running' &&
                        database.status !== 'stopped'
                    ) {
                        return yield* Effect.fail(
                            refusal(
                                'database_not_ready',
                                new RuntimeConflict({
                                    reason: `Managed database "${database.name}" is ${database.status}; a resize needs a running or stopped database`,
                                })
                            )
                        )
                    }

                    const credentials = yield* store.findCredentials(
                        database.id
                    )
                    if (credentials === null) {
                        return yield* Effect.fail(
                            new RuntimeNotFound({
                                reason: `Managed database "${database.name}" was not found`,
                            })
                        )
                    }
                    const spec = yield* this.rebuildSpec(credentials, {
                        resources: {
                            cpuMillicores: input.cpuMillicores,
                            memoryMb: input.memoryMb,
                        },
                    })
                    yield* docker.swarmServices
                        .reconcile(spec)
                        .pipe(
                            Effect.mapError((cause) =>
                                failure(
                                    'provider_unavailable',
                                    `The database service was not resized: ${safeMessage(reasonOf(cause), credentials.password)}`
                                )
                            )
                        )
                    yield* store.updateApplication(database.id, {
                        cpuLimitMillicores: input.cpuMillicores,
                        memoryLimitMb: input.memoryMb,
                    })
                    return {
                        cpuMillicores: input.cpuMillicores,
                        memoryMb: input.memoryMb,
                        serviceName: spec.name,
                    }
                })
            )
            return outcome.operation
        })
    }

    // ── engine upgrade ──────────────────────────────────────────────────────

    /**
     * Same-engine, same-major image update. A major change is REFUSED with the
     * manual path: back up, create a new managed database of the target
     * version, restore into it, switch the connection. No in-place major
     * upgrade is fabricated.
     */
    upgradeEngine(input: {
        readonly databaseId: string
        readonly image: string
        readonly actor: string | null
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const docker = yield* DockerEngine
            const database = yield* this.requireDatabase(input.databaseId)

            const outcome = yield* this.runOperation(
                {
                    kind: 'upgrade_engine',
                    database,
                    actor: input.actor,
                    failureCode: 'provider_unavailable',
                    params: { image: input.image },
                },
                Effect.gen({ self: this }, function* () {
                    const requestedEngine = databaseEngineOfImage(input.image)
                    if (requestedEngine !== database.engine) {
                        return yield* Effect.fail(
                            refusal(
                                'engine_unsupported',
                                new RuntimeInvalid({
                                    reason: `Image "${input.image}" is ${requestedEngine ?? 'not a known database engine'}; database "${database.name}" runs ${database.engine}. An in-place update must stay on the same engine.`,
                                })
                            )
                        )
                    }

                    const requestedMajor = databaseImageMajor(input.image)
                    const currentMajor = databaseImageMajor(database.image)
                    if (requestedMajor === null || currentMajor === null) {
                        return yield* Effect.fail(
                            refusal(
                                'engine_unsupported',
                                new RuntimeInvalid({
                                    reason: `Image "${input.image}" does not name a major version (tag it, e.g. "${database.engine}:16"), so an in-place same-major update cannot be proven.`,
                                })
                            )
                        )
                    }
                    if (requestedMajor !== currentMajor) {
                        return yield* Effect.fail(
                            refusal(
                                'engine_upgrade_requires_restore',
                                new RuntimeInvalid({
                                    reason: `Database "${database.name}" runs major ${String(currentMajor)} (${database.image}); "${input.image}" is major ${String(requestedMajor)}. A major engine change is not an in-place update: take a backup, create a new managed database on the target version, restore the backup into it, and switch the connection.`,
                                })
                            )
                        )
                    }

                    if (
                        database.status !== 'running' &&
                        database.status !== 'stopped'
                    ) {
                        return yield* Effect.fail(
                            refusal(
                                'database_not_ready',
                                new RuntimeConflict({
                                    reason: `Managed database "${database.name}" is ${database.status}; an engine update needs a running or stopped database`,
                                })
                            )
                        )
                    }

                    const credentials = yield* store.findCredentials(
                        database.id
                    )
                    if (credentials === null) {
                        return yield* Effect.fail(
                            new RuntimeNotFound({
                                reason: `Managed database "${database.name}" was not found`,
                            })
                        )
                    }
                    const spec = yield* this.rebuildSpec(credentials, {
                        image: input.image,
                    })
                    yield* docker.swarmServices
                        .reconcile(spec)
                        .pipe(
                            Effect.mapError((cause) =>
                                failure(
                                    'provider_unavailable',
                                    `The engine image was not updated: ${safeMessage(reasonOf(cause), credentials.password)}`
                                )
                            )
                        )
                    yield* store.updateApplication(database.id, {
                        image: input.image,
                    })
                    return {
                        image: input.image,
                        previousImage: database.image,
                        engine: database.engine,
                        major: requestedMajor,
                    }
                })
            )
            return outcome.operation
        })
    }

    // ── credential rotation ─────────────────────────────────────────────────

    /**
     * A MANUAL rotation: change the engine user's password, then seal and store
     * the new value. The password never appears in the result, the row or a
     * log. The B09 rotation ledger stays the owner of policy-driven rotation;
     * this writes no second rotation history.
     */
    rotateCredentials(input: {
        readonly databaseId: string
        readonly actor: string | null
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const docker = yield* DockerEngine
            const databases = yield* ManagedDatabaseService
            const database = yield* this.requireDatabase(input.databaseId)

            const outcome = yield* this.runOperation(
                {
                    kind: 'rotate_credentials',
                    database,
                    actor: input.actor,
                    failureCode: 'credential_rotation_failed',
                },
                Effect.gen({ self: this }, function* () {
                    if (database.engine === 'redis') {
                        return yield* Effect.fail(
                            refusal(
                                'engine_unsupported',
                                new RuntimeInvalid({
                                    reason: 'Redis has no per-user password rotation on this platform; its credential is the server password baked into the command line. Recreate the database to change it.',
                                })
                            )
                        )
                    }

                    const password = generatePassword()
                    const command = managedDatabasePasswordCommand({
                        engine: database.engine,
                        username: database.username,
                        databaseName: database.databaseName,
                        password,
                    })
                    if (!command.supported) {
                        return yield* Effect.fail(
                            refusal(
                                'engine_unsupported',
                                new RuntimeInvalid({ reason: command.reason })
                            )
                        )
                    }

                    const running = yield* databases
                        .findRunningContainer(database.id)
                        .pipe(
                            Effect.mapError((cause) =>
                                refusal(
                                    'database_not_ready',
                                    new RuntimeConflict({
                                        reason: reasonOf(cause),
                                    })
                                )
                            )
                        )
                    yield* docker.exec
                        .run(running.containerId, command.command)
                        .pipe(
                            Effect.mapError(() =>
                                // Never echo the exec output: the command carries
                                // the new password and a SQL error can quote it.
                                failure(
                                    'credential_rotation_failed',
                                    `The ${database.engine} password change failed; the engine rejected the command. The stored credential was not changed.`
                                )
                            )
                        )
                    const stored = yield* store
                        .updatePassword(database.id, password)
                        .pipe(
                            Effect.mapError(() =>
                                failure(
                                    'credential_rotation_failed',
                                    `The ${database.engine} engine accepted a new password but the platform could not store it. The database now holds a credential the platform does not know; rotate again or restore the previous password manually.`
                                )
                            )
                        )
                    return {
                        rotated: true,
                        engine: database.engine,
                        databaseId: stored.id,
                    }
                })
            )
            return outcome.operation
        })
    }

    // ── restore ─────────────────────────────────────────────────────────────

    /**
     * Restore a succeeded artifact into the LIVE database and probe it. The
     * artifact's checksum is verified before decryption; a failed probe fails
     * the operation, so a restore is never reported as a success it cannot
     * substantiate. Redis is refused: an RDB has no logical restore path.
     */
    restore(input: {
        readonly databaseId: string
        readonly executionId: string
        readonly actor: string | null
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const docker = yield* DockerEngine
            const databases = yield* ManagedDatabaseService
            const database = yield* this.requireDatabase(input.databaseId)

            const outcome = yield* this.runOperation(
                {
                    kind: 'restore',
                    database,
                    actor: input.actor,
                    failureCode: 'provider_unavailable',
                    params: { executionId: input.executionId },
                },
                Effect.gen({ self: this }, function* () {
                    const command = databaseRestoreCommand(database.engine)
                    if (!command.supported) {
                        return yield* Effect.fail(
                            refusal(
                                'restore_unsupported',
                                new RuntimeInvalid({ reason: command.reason })
                            )
                        )
                    }

                    const execution = yield* store.findExecution(
                        input.executionId
                    )
                    if (execution?.databaseId !== database.id) {
                        return yield* Effect.fail(
                            refusal(
                                'backup_missing',
                                new RuntimeNotFound({
                                    reason: `Backup execution "${input.executionId}" was not found for database "${database.name}"`,
                                })
                            )
                        )
                    }
                    if (execution.status !== 'succeeded') {
                        return yield* Effect.fail(
                            refusal(
                                'backup_not_restorable',
                                new RuntimeConflict({
                                    reason: `Backup execution "${execution.id}" is ${execution.status}; only a succeeded artifact can be restored`,
                                })
                            )
                        )
                    }
                    const hasRemoteCopy =
                        backupRemoteCopyPresent(execution.remote) ||
                        backupRemoteCopyPresent(execution.secondary)
                    if (
                        execution.checksum === null ||
                        (execution.storageKey === null && !hasRemoteCopy)
                    ) {
                        return yield* Effect.fail(
                            refusal(
                                'backup_not_restorable',
                                new RuntimeConflict({
                                    reason: `Backup execution "${execution.id}" has no artifact path or checksum; it cannot be verified for a restore`,
                                })
                            )
                        )
                    }

                    // The local artifact directory must be configured: no
                    // writable-layer fallback. A missing local file may then
                    // fall back to the recorded (checksum-verified) offsite copy.
                    const localDestination = databaseBackupDestinationStatus()
                    if (
                        !localDestination.configured ||
                        localDestination.path === null
                    ) {
                        return yield* Effect.fail(
                            refusal(
                                'backup_destination_not_configured',
                                new RuntimeInvalid({
                                    reason:
                                        localDestination.reason ??
                                        'backup_destination_not_configured: DATABASE_BACKUP_DIR is not set',
                                })
                            )
                        )
                    }
                    // A local artifact is preferred; a missing local file falls
                    // back to the recorded (checksum-verified) offsite copy. The
                    // helper proves the SHA-256 before anything is decrypted.
                    const loaded = yield* loadVerifiedBackupArtifact({
                        root: localDestination.path,
                        execution: {
                            id: execution.id,
                            storageKey: execution.storageKey,
                            checksum: execution.checksum,
                            remote: execution.remote,
                            secondary: execution.secondary,
                        },
                    }).pipe(
                        Effect.mapError((error): LifecycleError => {
                            if (error.code === 'missing') {
                                return refusal(
                                    'backup_missing',
                                    new RuntimeNotFound({
                                        reason: error.reason,
                                    })
                                )
                            }
                            if (error.code === 'unreadable') {
                                return failure(
                                    'backup_not_restorable',
                                    error.reason
                                )
                            }
                            return refusal(
                                'backup_not_restorable',
                                new RuntimeConflict({ reason: error.reason })
                            )
                        })
                    )
                    const sealed = loaded.bytes

                    const secretService = yield* PlatformSecret
                    const secret = yield* secretService
                        .get()
                        .pipe(
                            Effect.mapError(() =>
                                failure(
                                    'provider_unavailable',
                                    'The platform secret is unavailable; the artifact cannot be decrypted'
                                )
                            )
                        )
                    if (secret === null || secret.length === 0) {
                        return yield* Effect.fail(
                            refusal(
                                'backup_not_restorable',
                                new RuntimeConflict({
                                    reason: 'The platform secret is unavailable; the artifact cannot be decrypted',
                                })
                            )
                        )
                    }
                    const plaintext = yield* Effect.try({
                        try: () => openBackup(sealed, secret),
                        catch: (cause) =>
                            refusal(
                                'backup_not_restorable',
                                new RuntimeConflict({
                                    reason: `The artifact could not be decrypted: ${safeMessage(reasonOf(cause))}`,
                                })
                            ),
                    })

                    const running = yield* databases
                        .findRunningContainer(database.id)
                        .pipe(
                            Effect.mapError((cause) =>
                                refusal(
                                    'database_not_ready',
                                    new RuntimeConflict({
                                        reason: reasonOf(cause),
                                    })
                                )
                            )
                        )

                    const startedMs = Date.now()
                    yield* docker.exec
                        .run(
                            running.containerId,
                            [...command.command],
                            plaintext.toString('base64')
                        )
                        .pipe(
                            Effect.mapError(() =>
                                failure(
                                    'backup_not_restorable',
                                    `The restore command failed inside the ${database.engine} container; the artifact was not applied.`
                                )
                            )
                        )

                    const probeCommand = databaseRestoreProbeCommand(
                        database.engine
                    )
                    if (probeCommand === null) {
                        return yield* Effect.fail(
                            refusal(
                                'restore_unsupported',
                                new RuntimeInvalid({
                                    reason: `The ${database.engine} engine has no logical restore probe on this platform`,
                                })
                            )
                        )
                    }
                    const probed = yield* docker.exec.capture(
                        running.containerId,
                        probeCommand
                    )
                    const tableCount =
                        probed.exitCode === 0
                            ? parseRestoreProbeCount(probed.output)
                            : null
                    if (tableCount === null) {
                        return yield* Effect.fail(
                            failure(
                                'database_not_ready',
                                `The restored database did not answer its probe (exit ${String(probed.exitCode)}); the restore is not a success.`
                            )
                        )
                    }
                    const latencyMs = Math.max(0, Date.now() - startedMs)
                    return {
                        executionId: execution.id,
                        engine: database.engine,
                        tableCount,
                        probe: {
                            ok: true,
                            detail: `${database.engine} answered the restore probe with ${String(tableCount)} objects`,
                            latencyMs,
                        },
                    }
                })
            )
            return outcome.operation
        })
    }

    // ── delete ──────────────────────────────────────────────────────────────

    /**
     * The plan: what depends on the database and a one-shot token (10 minutes,
     * stored only as its SHA-256). The PENDING operation row is the record of
     * this delete attempt; `delete` adopts it instead of writing a second row.
     */
    deletePlan(input: {
        readonly databaseId: string
        readonly actor: string | null
    }) {
        return Effect.gen({ self: this }, function* () {
            const operations = yield* DatabaseOperationStore
            const database = yield* this.requireDatabase(input.databaseId)
            const dependents = yield* this.loadDependents(database.id)
            const warnings = deletePlanWarnings(dependents)
            const token = randomBytes(24).toString('base64url')
            const expiresAt = new Date(Date.now() + DELETE_CONFIRMATION_TTL_MS)

            yield* operations.insert({
                projectId: database.projectId,
                databaseId: database.id,
                serviceId: database.serviceId,
                databaseName: database.name,
                kind: 'delete',
                actor: input.actor,
                params: { dependents },
                confirmationTokenHash: hashConfirmationToken(token),
                confirmationExpiresAt: expiresAt,
            })

            return {
                databaseId: database.id,
                databaseName: database.name,
                // Returned ONCE. The row above keeps only the hash.
                confirmationToken: token,
                expiresAt: expiresAt.toISOString(),
                volumeName: database.volumeName,
                dependents,
                warnings: [
                    ...warnings,
                    `The confirmation token expires at ${expiresAt.toISOString()} and is not stored; request a new plan if it passes.`,
                ],
            } satisfies DatabaseDeletePlan
        })
    }

    /**
     * Delete the service and the row, after the plan's token matches and no
     * active branch or running backup would be lost. Every provider error is
     * reported: a Docker failure fails the operation and leaves the row.
     */
    delete(input: {
        readonly databaseId: string
        readonly confirmationToken: string
        readonly keepVolume: boolean
        readonly actor: string | null
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const operations = yield* DatabaseOperationStore
            const docker = yield* DockerEngine
            const ha = yield* HaStore
            const database = yield* this.requireDatabase(input.databaseId)
            const plan = yield* operations.newestPendingDelete(database.id)

            if (plan === null || input.confirmationToken.trim().length === 0) {
                // A missing token is `confirmation_required`, never a mismatch:
                // there is nothing to compare. The pending plan, when one
                // exists, is closed as refused so it cannot be replayed later.
                if (plan !== null) {
                    yield* operations.refuse(
                        plan.id,
                        'confirmation_required',
                        'The delete was called without a confirmation token'
                    )
                }
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `confirmation_required: request a delete plan for "${database.name}" and pass its one-shot token before deleting it`,
                    })
                )
            }
            const tokenHash = hashConfirmationToken(input.confirmationToken)
            if (
                plan.confirmationTokenHash === null ||
                !sameConfirmationHash(plan.confirmationTokenHash, tokenHash)
            ) {
                yield* operations.refuse(
                    plan.id,
                    'confirmation_invalid',
                    'The confirmation token does not match the newest delete plan'
                )
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `confirmation_invalid: the token does not match the newest delete plan for "${database.name}"`,
                    })
                )
            }
            if (
                plan.confirmationExpiresAt !== null &&
                plan.confirmationExpiresAt.getTime() <= Date.now()
            ) {
                yield* operations.refuse(
                    plan.id,
                    'confirmation_expired',
                    'The delete confirmation token expired'
                )
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `confirmation_expired: the delete plan for "${database.name}" expired; request a new one`,
                    })
                )
            }

            const dependents = yield* this.loadDependents(database.id)
            if (dependents.branches > 0) {
                const sentence = `dependent_branches: ${String(dependents.branches)} active branch${dependents.branches === 1 ? '' : 'es'} still reference "${database.name}"; delete the branch${dependents.branches === 1 ? '' : 'es'} first. The database was not removed.`
                yield* operations.refuse(
                    plan.id,
                    'dependent_branches',
                    safeMessage(sentence)
                )
                return yield* Effect.fail(
                    new RuntimeConflict({ reason: sentence })
                )
            }
            if (dependents.runningBackups > 0) {
                const sentence = `operation_in_progress: ${String(dependents.runningBackups)} backup execution${dependents.runningBackups === 1 ? ' is' : 's are'} still running for "${database.name}"; wait for it to finish. The database was not removed.`
                yield* operations.refuse(
                    plan.id,
                    'operation_in_progress',
                    safeMessage(sentence)
                )
                return yield* Effect.fail(
                    new RuntimeConflict({ reason: sentence })
                )
            }

            const warnings = deleteWarnings(dependents, input.keepVolume)
            yield* operations.markRunning(plan.id)

            const removal = Effect.gen(function* () {
                yield* store.updateStatus(database.id, 'removing')
                const serviceName = managedDatabaseTargetServiceName(database)
                const bundle = yield* ha.findReplicaSet(database.id)
                if (bundle !== null) {
                    for (const member of bundle.members) {
                        if (member.serviceName === serviceName) continue
                        yield* docker.swarmServices.remove(member.serviceName)
                    }
                }
                yield* docker.swarmServices.remove(serviceName)
                if (!input.keepVolume) {
                    yield* docker.volumes.remove(database.volumeName)
                }
                const removed = yield* store.remove(database.id)
                if (!removed) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `The database row for "${database.name}" could not be removed`,
                        })
                    )
                }
                return {
                    volumeKept: input.keepVolume,
                    serviceRemoved: true,
                    volumeName: database.volumeName,
                }
            }).pipe(Effect.result)

            const outcome = yield* removal
            if (Result.isFailure(outcome)) {
                const sentence = safeMessage(reasonOf(outcome.failure))
                yield* operations.fail(
                    plan.id,
                    'provider_unavailable',
                    sentence
                )
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `The database was not removed: ${sentence}`,
                    })
                )
            }

            yield* operations.succeed(plan.id, outcome.success)
            return {
                success: true,
                message: input.keepVolume
                    ? `Database removed; volume ${database.volumeName} was kept`
                    : `Database removed with its volume ${database.volumeName}`,
                operationId: plan.id,
                warnings,
            } satisfies DatabaseDeleteResult
        })
    }

    // ── backup ──────────────────────────────────────────────────────────────

    /**
     * Run a backup and record it as an operation. The execution row is the
     * artifact's ledger; this row answers "who asked for it". A failed
     * execution fails the operation (the enum has `backup_failed`) and the
     * procedure, naming the execution id and the safe error.
     */
    backup(input: {
        readonly databaseId: string
        readonly scheduleId?: string | undefined
        readonly destination?: DatabaseBackupScheduleDestination | undefined
        readonly actor: string | null
    }) {
        return Effect.gen({ self: this }, function* () {
            const backups = yield* DatabaseBackupService
            const database = yield* this.requireDatabase(input.databaseId)

            const outcome = yield* this.runOperation(
                {
                    kind: 'backup',
                    database,
                    actor: input.actor,
                    failureCode: 'backup_failed',
                    params: {
                        ...(input.scheduleId === undefined
                            ? {}
                            : { scheduleId: input.scheduleId }),
                        ...(input.destination === undefined
                            ? {}
                            : { destination: input.destination }),
                    },
                },
                Effect.gen(function* () {
                    const execution = yield* backups.runBackup({
                        databaseId: database.id,
                        ...(input.scheduleId === undefined
                            ? {}
                            : { scheduleId: input.scheduleId }),
                        ...(input.destination === undefined
                            ? {}
                            : { destination: input.destination }),
                    })
                    if (execution.status === 'failed') {
                        return yield* Effect.fail(
                            failure(
                                'backup_failed',
                                `Backup execution "${execution.id}" failed: ${execution.error ?? 'the runtime recorded no reason'}`
                            )
                        )
                    }
                    return execution
                })
            )
            return outcome.value
        })
    }

    // ── internals ───────────────────────────────────────────────────────────

    private runOperation<A, R>(
        input: {
            readonly kind: DatabaseOperationKind
            readonly database: ManagedDatabase
            readonly actor: string | null
            readonly failureCode: DatabaseOperationErrorCode
            readonly params?: Record<string, unknown>
        },
        body: Effect.Effect<A, unknown, R>
    ) {
        return Effect.gen({ self: this }, function* () {
            const operations = yield* DatabaseOperationStore
            const operation = yield* operations.insert({
                projectId: input.database.projectId,
                databaseId: input.database.id,
                serviceId: input.database.serviceId,
                databaseName: input.database.name,
                kind: input.kind,
                actor: input.actor,
                params: input.params ?? null,
            })
            yield* operations.markRunning(operation.id)

            const outcome = yield* body.pipe(Effect.result)
            const finishedAt = new Date()
            if (Result.isFailure(outcome)) {
                const cause = outcome.failure
                if (isLifecycleError(cause)) {
                    if (cause._tag === 'refusal') {
                        yield* operations.refuse(
                            operation.id,
                            cause.code,
                            safeMessage(cause.error.publicMessage()),
                            finishedAt
                        )
                        return yield* Effect.fail(cause.error)
                    }
                    yield* operations.fail(
                        operation.id,
                        cause.code,
                        safeMessage(cause.error.publicMessage()),
                        finishedAt
                    )
                    return yield* Effect.fail(cause.error)
                }
                const failed = failure(
                    input.failureCode,
                    `The action failed after the request was accepted: ${safeMessage(reasonOf(cause))}`
                )
                yield* operations.fail(
                    operation.id,
                    failed.code,
                    safeMessage(failed.error.publicMessage()),
                    finishedAt
                )
                return yield* Effect.fail(failed.error)
            }

            const updated = yield* operations.succeed(
                operation.id,
                toResultRecord(outcome.success),
                finishedAt
            )
            return { operation: updated, value: outcome.success }
        })
    }

    private requireDatabase(databaseId: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const database = yield* store.findById(databaseId)
            if (database === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${databaseId}" was not found`,
                    })
                )
            }
            return database
        })
    }

    /**
     * Build the current service spec, preserving the facts a resize must not
     * erase: the active published port and a PITR archive mount. The password
     * comes from the one sanctioned credential read and is passed straight into
     * the sealed environment.
     */
    private rebuildSpec(
        credentials: ManagedDatabase & { readonly password: string },
        overrides: {
            readonly image?: string
            readonly resources?: {
                readonly cpuMillicores: number
                readonly memoryMb: number
            }
        }
    ) {
        return Effect.gen(function* () {
            const pitr = yield* PitrStore
            const config = yield* pitr.findConfig(credentials.id)
            return buildManagedDatabaseSpec({
                engine: credentials.engine,
                serviceName: managedDatabaseTargetServiceName(credentials),
                image: overrides.image ?? credentials.image,
                port: credentials.port,
                volumeName: credentials.volumeName,
                databaseName: credentials.databaseName,
                username: credentials.username,
                password: credentials.password,
                publicPort: activePublicPort(credentials),
                labels: { 'deployer.database_id': credentials.id },
                ...(overrides.resources === undefined
                    ? {}
                    : { resources: overrides.resources }),
                ...(config?.enabled
                    ? { pitr: { archiveVolume: config.archiveVolume } }
                    : {}),
            })
        })
    }

    private loadDependents(databaseId: string) {
        return Effect.gen(function* () {
            const dependencies = yield* DatabaseDependencyStore
            const store = yield* ManagedDatabaseStore
            const pitr = yield* PitrStore
            const ha = yield* HaStore
            const branches = yield* dependencies.countActiveBranches(databaseId)
            const schedules = yield* store.listSchedules(databaseId)
            const executions = yield* store.listExecutions({
                databaseId,
                limit: 200,
            })
            const config = yield* pitr.findConfig(databaseId)
            const bundle = yield* ha.findReplicaSet(databaseId)
            return {
                branches,
                backupSchedules: schedules.length,
                runningBackups: executions.filter(
                    (execution) => execution.status === 'running'
                ).length,
                pitrEnabled: config?.enabled ?? false,
                haEnabled:
                    bundle !== null &&
                    bundle.set.topology === 'replica-set' &&
                    bundle.set.status !== 'disabled',
            } satisfies DatabaseDeleteDependents
        })
    }
}

function deletePlanWarnings(dependents: DatabaseDeleteDependents): string[] {
    const warnings: string[] = []
    if (dependents.branches > 0) {
        warnings.push(
            `${String(dependents.branches)} active branch${dependents.branches === 1 ? '' : 'es'} reference this database; delete is refused until they are removed.`
        )
    }
    if (dependents.backupSchedules > 0) {
        warnings.push(
            `${String(dependents.backupSchedules)} backup schedule${dependents.backupSchedules === 1 ? '' : 's'} will be removed with the database row.`
        )
    }
    if (dependents.runningBackups > 0) {
        warnings.push(
            `${String(dependents.runningBackups)} backup execution${dependents.runningBackups === 1 ? ' is' : 's are'} running; delete is refused until they finish.`
        )
    }
    if (dependents.pitrEnabled) {
        warnings.push(
            'Point-in-time recovery is enabled. Its WAL archive volume is not the data volume and is never removed by a delete; remove it separately when you are sure.'
        )
    }
    if (dependents.haEnabled) {
        warnings.push(
            'High availability is enabled. Its standby services are removed with the primary.'
        )
    }
    warnings.push(
        'Backup artifacts stay on disk after the database row is removed; prune them yourself.',
        'The project service entry that lists the database is kept.'
    )
    return warnings
}

function deleteWarnings(
    dependents: DatabaseDeleteDependents,
    keepVolume: boolean
): string[] {
    const warnings = deletePlanWarnings(dependents)
    if (keepVolume) {
        warnings.push(
            'The data volume was kept; remove it with docker volume rm when you are sure the data is no longer needed.'
        )
    }
    return warnings
}

export class ManagedDatabaseLifecycleService extends Context.Service<
    ManagedDatabaseLifecycleService,
    ManagedDatabaseLifecycleServiceShape
>()('runtime/ManagedDatabaseLifecycleService') {
    static readonly live: ManagedDatabaseLifecycleServiceShape =
        new ManagedDatabaseLifecycleServiceImpl()
}
