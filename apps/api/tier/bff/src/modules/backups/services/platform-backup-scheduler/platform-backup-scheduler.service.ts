import { createHash } from 'node:crypto'
import { hostname } from 'node:os'

import { Context, Effect, Option, Result, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import {
    backupDestinationAdapterContract,
    type BackupDestinationAdapterInput,
} from '@deployer/runtime-contracts/modules/backup-destinations'
import {
    platformDbBackupContract,
    type PlatformDbBackup,
} from '@deployer/runtime-contracts'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { BackupDestinationRepository } from '../../backup-destinations.port'
import type { BackupDestinationCredentialRecord } from '../../backup-destinations.port'
import {
    sanitizeBackupDestinationReason,
    secretsOfCredentials,
} from '../../backup-destinations.rules'
import { BackupsClientsPort } from '../../backups.clients.port'
import { BackupRunRepository } from '../../repositories/backup-run.repository'
import {
    BackupScheduleRepository,
    isScheduleDue,
} from '../../repositories/backup-schedule.repository'
import { backgroundCredentialConfigured } from '../backup-schedule/backup-schedule.service'

/** The tick cadence override; the env is not in this workspace's schema to edit. */
export const PLATFORM_BACKUP_SCHEDULER_TICK_ENV =
    'PLATFORM_BACKUP_SCHEDULER_TICK_MS'
export const PLATFORM_BACKUP_SCHEDULER_TICK_DEFAULT_MS = 30_000
export const PLATFORM_BACKUP_SCHEDULER_TICK_MIN_MS = 5_000

/**
 * How long a claimed tick may own the row.
 *
 * A dump is synchronous and may run up to the client registry's 120 s deadline;
 * a drill and the retention step follow. Fifteen minutes covers the worst case
 * without leaving a dead replica's lease in place for a whole day.
 */
export const PLATFORM_BACKUP_SCHEDULER_LEASE_TTL_MS = 15 * 60_000

/**
 * The refusal a tick records when the BFF has no background credential.
 *
 * The sentence is printed in the ledger, so it names the variable and the
 * alternative instead of implying the archive failed to dump.
 */
export const SCHEDULER_NO_BACKGROUND_CREDENTIAL =
    'The scheduler has no background credential (OBSERVABILITY_BACKGROUND_API_KEY is not set), so the runtime would refuse the call. Set it for the BFF to let scheduled backups run; manual backups use the operator session.'

/** The refusal when a key exists but the runtime did not accept it. */
export const SCHEDULER_CREDENTIAL_REFUSED =
    'The runtime refused the scheduler’s background credential. Check that OBSERVABILITY_BACKGROUND_API_KEY belongs to a platform administrator or operator; manual backups use the operator session.'

const SAFE_MESSAGE_MAX_LENGTH = 1_000

function adapterInputOf(
    record: BackupDestinationCredentialRecord
): BackupDestinationAdapterInput {
    return {
        kind: record.kind,
        endpoint: record.endpoint,
        region: record.region,
        bucket: record.bucket,
        prefix: record.prefix,
        forcePathStyle: record.forcePathStyle,
        accessKeyId: record.accessKeyId,
        mountPath: record.mountPath,
        host: record.host,
        port: record.port,
        username: record.username,
        remotePath: record.remotePath,
        options: { ...record.options },
        credentials: record.credentials ?? {},
    }
}

/**
 * Parse the tick interval.
 *
 * A typo falls back to the default rather than the minimum: a broken value must
 * not turn a daily schedule into a once-a-minute loop. A parseable value below
 * the floor is raised to it, because the floor is a safety bound.
 */
export function readPlatformBackupSchedulerTickMs(
    env: Readonly<Record<string, string | undefined>> = process.env
): number {
    const raw = env.PLATFORM_BACKUP_SCHEDULER_TICK_MS
    if (raw === undefined) return PLATFORM_BACKUP_SCHEDULER_TICK_DEFAULT_MS
    const value = Number(raw.trim())
    if (!Number.isSafeInteger(value) || value <= 0) {
        return PLATFORM_BACKUP_SCHEDULER_TICK_DEFAULT_MS
    }
    return Math.max(value, PLATFORM_BACKUP_SCHEDULER_TICK_MIN_MS)
}

function messageOf(cause: unknown): string {
    if (typeof cause === 'object' && cause !== null) {
        const publicMessage = (cause as { readonly publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            const message: unknown = (publicMessage as () => unknown).call(
                cause
            )
            if (typeof message === 'string' && message.trim() !== '') {
                return message
            }
        }
        const message = (cause as { readonly message?: unknown }).message
        if (typeof message === 'string' && message.trim() !== '') {
            return message
        }
    }
    if (cause instanceof Error && cause.message.trim() !== '') {
        return cause.message
    }
    return String(cause)
}

/**
 * A safe sentence for the ledger.
 *
 * A domain error's `publicMessage()` is safe by construction; anything else
 * falls back to the message. The runtime already redacts its database password,
 * and the ledger column is bounded so one long failure cannot dominate the row.
 */
export function safeSchedulerMessage(cause: unknown): string {
    return messageOf(cause).trim().slice(0, SAFE_MESSAGE_MAX_LENGTH)
}

function errorField(
    cause: unknown,
    key: 'kind' | 'code' | 'status' | '_tag'
): unknown {
    if (typeof cause !== 'object' || cause === null) return undefined
    return (cause as Record<string, unknown>)[key]
}

function dataField(cause: unknown, key: 'code' | 'status'): unknown {
    if (typeof cause !== 'object' || cause === null) return undefined
    const data = (cause as { readonly data?: unknown }).data
    if (typeof data !== 'object' || data === null) return undefined
    return (data as Record<string, unknown>)[key]
}

/**
 * Did the runtime refuse the scheduler's identity?
 *
 * The client reconstructs an oRPC error with a code/status and sometimes a
 * domain `kind`; all three are checked so a credential problem is named rather
 * than shown as a mystery failure.
 */
export function isCredentialRefusal(cause: unknown): boolean {
    const kind = errorField(cause, 'kind')
    const code = errorField(cause, 'code')
    const status = errorField(cause, 'status')
    return (
        kind === 'forbidden' ||
        kind === 'unauthorized' ||
        code === 'FORBIDDEN' ||
        code === 'UNAUTHORIZED' ||
        status === 401 ||
        status === 403 ||
        dataField(cause, 'code') === 'FORBIDDEN' ||
        dataField(cause, 'code') === 'UNAUTHORIZED' ||
        dataField(cause, 'status') === 401 ||
        dataField(cause, 'status') === 403 ||
        errorField(cause, '_tag') === 'RuntimeForbidden' ||
        errorField(cause, '_tag') === 'RuntimeUnauthorized'
    )
}

/** A delete of an archive another actor already removed is the retention goal met. */
function isNotFound(cause: unknown): boolean {
    return (
        errorField(cause, 'kind') === 'not_found' ||
        errorField(cause, 'code') === 'NOT_FOUND' ||
        errorField(cause, 'status') === 404 ||
        dataField(cause, 'code') === 'NOT_FOUND' ||
        dataField(cause, 'status') === 404 ||
        errorField(cause, '_tag') === 'RuntimeNotFound'
    )
}

export type PlatformBackupSchedulerRequirements =
    | BackupScheduleRepository
    | BackupRunRepository
    | BackupsClientsPort
    | DatabasePort

export type PlatformBackupSchedulerShape =
    ServiceLifecycleShape<PlatformBackupSchedulerRequirements> & {
        /**
         * One tick.
         *
         * Returns true only when this tick claimed the lease and attempted a
         * backup; a disabled schedule, a not-due schedule and a peer's live
         * lease all return false without writing a ledger row.
         */
        readonly tick: () => Effect.Effect<
            boolean,
            unknown,
            PlatformBackupSchedulerRequirements
        >
    }

export type PlatformBackupSchedulerOptions = {
    /** Injected so a spec controls "due". */
    readonly now?: () => Date
    /** The lease owner; defaults to `<hostname>:<pid>`. */
    readonly owner?: string
    readonly tickMs?: number
    readonly leaseTtlMs?: number
    /** Injected so a spec controls the background-credential flag. */
    readonly env?: Readonly<Record<string, string | undefined>>
}

type PruneOutcome = {
    readonly pruned: number
    readonly warning: string | null
}

/**
 * The BFF's scheduled platform self-backup.
 *
 * ── WHY THE BFF AND NOT THE RUNTIME ─────────────────────────────────────────
 * The stored schedule lives in the platform database so an operator can change
 * it without a deploy, and every BFF replica reads the same row. The runtime
 * still owns the dump, the archive volume, encryption and retention semantics;
 * this loop decides WHEN and records WHAT HAPPENED.
 *
 * ── WHY A LEASE, NOT A LOCK TABLE ───────────────────────────────────────────
 * Every replica ticks. The claim is one conditional UPDATE; the replica that
 * matches no row skips the interval, because the winner is about to write the
 * evidence for it. The lease is released in `finally`, and a crashed replica's
 * lease expires rather than blocking the schedule forever.
 *
 * ── WHY A FAILED TICK DOES NOT STOP THE LOOP ────────────────────────────────
 * A runtime outage, a refused credential and a failed drill are all outcomes to
 * record, not reasons to stop backing up later. Only the tick's own body can
 * fail the tick; `run` logs that and sleeps to the next one.
 */
export class PlatformBackupScheduler extends Context.Service<
    PlatformBackupScheduler,
    PlatformBackupSchedulerShape
>()('bff/PlatformBackupScheduler') {
    static readonly live = class PlatformBackupSchedulerImpl implements PlatformBackupSchedulerShape {
        constructor(
            private readonly options: PlatformBackupSchedulerOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private env(): Readonly<Record<string, string | undefined>> {
            return this.options.env ?? process.env
        }

        private tickMs(): number {
            return Math.max(
                PLATFORM_BACKUP_SCHEDULER_TICK_MIN_MS,
                Math.trunc(
                    this.options.tickMs ??
                        readPlatformBackupSchedulerTickMs(this.env())
                )
            )
        }

        private leaseTtlMs(): number {
            return Math.max(
                this.tickMs(),
                Math.trunc(
                    this.options.leaseTtlMs ??
                        PLATFORM_BACKUP_SCHEDULER_LEASE_TTL_MS
                )
            )
        }

        private owner(): string {
            return this.options.owner ?? `${hostname()}:${String(process.pid)}`
        }

        run(): Effect.Effect<void, never, PlatformBackupSchedulerRequirements> {
            return Effect.repeat(
                Effect.suspend(() => this.tick()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Platform backup scheduler tick failed: ${String(cause)}`
                        )
                    )
                ),
                Schedule.spaced(this.tickMs())
            ).pipe(Effect.asVoid)
        }

        tick(): ReturnType<PlatformBackupSchedulerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                const schedules = yield* BackupScheduleRepository
                const row = yield* schedules.read()
                const at = this.now()
                // A missing row and a disabled row are the same instruction:
                // do not back up. The absence of a row is never read as enabled.
                if (row === null || !isScheduleDue(row, at)) return false

                const owner = this.owner()
                const claimed = yield* schedules.claimLease({
                    owner,
                    ttlMs: this.leaseTtlMs(),
                })
                if (!claimed) return false

                yield* this.runClaimed(row.drillAfter, row.retentionKeep).pipe(
                    Effect.ensuring(
                        schedules
                            .releaseLease(owner)
                            .pipe(
                                Effect.catchCause((cause) =>
                                    Effect.logWarning(
                                        `Platform backup scheduler could not release its lease: ${String(cause)}`
                                    )
                                )
                            )
                    )
                )
                return true
            })
        }

        /**
         * The claimed body: attempt, record, drill, prune.
         *
         * Every runtime refusal is persisted and returns normally; the caller's
         * lease is released in `ensuring` whether this fails or not.
         */
        private runClaimed(
            drillAfter: boolean,
            retentionKeep: number
        ): Effect.Effect<void, unknown, PlatformBackupSchedulerRequirements> {
            return Effect.gen({ self: this }, function* () {
                const schedules = yield* BackupScheduleRepository
                const runs = yield* BackupRunRepository
                const clients = yield* BackupsClientsPort
                const startedAt = this.now()

                // Written before the dump: a tick that never returns still shows
                // that the schedule ran, and the next attempt waits an interval.
                yield* schedules.markAttempt(startedAt)
                const run = yield* runs.startRun({
                    trigger: 'scheduled',
                    startedAt,
                })

                if (!backgroundCredentialConfigured(this.env())) {
                    yield* this.failRun(
                        run.id,
                        SCHEDULER_NO_BACKGROUND_CREDENTIAL,
                        this.now()
                    )
                    return
                }

                const runtime = clients.effectFor(
                    'runtime',
                    platformDbBackupContract
                )
                const adapterRuntime = clients.effectFor(
                    'runtime',
                    backupDestinationAdapterContract
                )
                const bindingOption = yield* Effect.serviceOption(
                    BackupDestinationRepository
                )
                const bound =
                    Option.isSome(bindingOption) &&
                    bindingOption.value.readScheduleDestinationCredential !==
                        undefined
                        ? yield* bindingOption.value.readScheduleDestinationCredential()
                        : null
                const boundDestination =
                    bound !== null &&
                    bound.binding.destinationId !== null &&
                    bound.destination !== null
                        ? bound.destination
                        : null
                if (
                    bound !== null &&
                    bound.binding.destinationId !== null &&
                    bound.destination === null
                ) {
                    yield* this.failRun(
                        run.id,
                        'backup_destination_dependency_missing: the bound backup destination no longer exists in its organization; manual path: rebind or clear the schedule destination in Backup destinations and retry.',
                        this.now()
                    )
                    return
                }
                if (boundDestination !== null) {
                    const secrets = secretsOfCredentials(
                        boundDestination.credentials
                    )
                    const probe = yield* Effect.result(
                        adapterRuntime.test(adapterInputOf(boundDestination))
                    )
                    if (Result.isFailure(probe)) {
                        const reason = sanitizeBackupDestinationReason(
                            messageOf(probe.failure),
                            secrets
                        )
                        yield* this.failRun(
                            run.id,
                            `backup_destination_test_failed: ${reason}`,
                            this.now()
                        )
                        return
                    }
                    if (probe.success.status === 'dependency_missing') {
                        yield* this.failRun(
                            run.id,
                            `backup_destination_dependency_missing: ${probe.success.dependency ?? 'external dependency'} is unavailable; manual path: ${probe.success.manualPath ?? 'perform the destination check manually'}`,
                            this.now()
                        )
                        return
                    }
                    if (probe.success.status === 'failed') {
                        const reason = sanitizeBackupDestinationReason(
                            probe.success.reason ??
                                'the adapter reported failure without a reason',
                            secrets
                        )
                        yield* this.failRun(
                            run.id,
                            `backup_destination_test_failed: ${reason}`,
                            this.now()
                        )
                        return
                    }
                }

                const attempted = yield* Effect.result(runtime.create({}))
                if (Result.isFailure(attempted)) {
                    const message = isCredentialRefusal(attempted.failure)
                        ? SCHEDULER_CREDENTIAL_REFUSED
                        : safeSchedulerMessage(attempted.failure)
                    yield* this.failRun(run.id, message, this.now())
                    return
                }

                const backup = attempted.success
                if (boundDestination !== null) {
                    const fileAttempt = yield* Effect.result(
                        runtime.download({ params: { backupId: backup.id } })
                    )
                    if (Result.isFailure(fileAttempt)) {
                        yield* this.failRunAfterArchive(
                            run.id,
                            backup,
                            `The local backup ${backup.id} completed, but its archive could not be read for the bound destination: ${safeSchedulerMessage(fileAttempt.failure)}`,
                            this.now()
                        )
                        return
                    }
                    const file = fileAttempt.success
                    const body = Buffer.from(file.content, 'base64')
                    const sha256 =
                        backup.sha256 ??
                        createHash('sha256').update(body).digest('hex')
                    const uploadAttempt = yield* Effect.result(
                        adapterRuntime.upload({
                            destination: adapterInputOf(boundDestination),
                            objectKey: `platform-db/${backup.id}.dump`,
                            bodyBase64: file.content,
                            sha256,
                        })
                    )
                    const uploadMessage = Result.isFailure(uploadAttempt)
                        ? `backup_destination_upload_failed: ${safeSchedulerMessage(uploadAttempt.failure)}`
                        : uploadAttempt.success.status === 'ok'
                          ? null
                          : uploadAttempt.success.status ===
                              'dependency_missing'
                            ? `backup_destination_dependency_missing: ${uploadAttempt.success.dependency ?? 'external dependency'} is unavailable; manual path: ${uploadAttempt.success.manualPath ?? 'upload the archive manually'}`
                            : `backup_destination_upload_failed: ${sanitizeBackupDestinationReason(uploadAttempt.success.reason ?? 'the adapter reported failure without a reason', secretsOfCredentials(boundDestination.credentials))}`
                    if (uploadMessage !== null) {
                        yield* this.failRunAfterArchive(
                            run.id,
                            backup,
                            `The local backup ${backup.id} completed, but the bound destination upload failed: ${uploadMessage}`,
                            this.now()
                        )
                        return
                    }
                }
                const finishedAt = this.now()
                yield* this.completeRun(run.id, backup, finishedAt)
                yield* schedules.markSuccess({
                    at: finishedAt,
                    backupId: backup.id,
                })
                yield* Effect.logInfo(
                    `Scheduled platform database backup ${backup.id} completed (${String(backup.sizeBytes)} bytes)`
                )

                if (drillAfter) {
                    const drillStatus = yield* this.drill(run.id, backup.id)
                    if (drillStatus === 'failed') {
                        yield* Effect.logWarning(
                            `Scheduled restore drill for platform database backup ${backup.id} failed; the archive is still recorded as completed`
                        )
                    }
                }

                const retention = yield* this.prune(retentionKeep)
                yield* runs.recordPruned({
                    id: run.id,
                    pruned: retention.pruned,
                })
                if (retention.warning !== null) {
                    // A partially failed prune must not hide the completed
                    // archive; the warning lives beside it on the schedule.
                    yield* schedules.markError(retention.warning)
                    yield* Effect.logWarning(retention.warning)
                }
            })
        }

        private completeRun(
            runId: string,
            backup: PlatformDbBackup,
            finishedAt: Date
        ): Effect.Effect<void, unknown, BackupRunRepository | DatabasePort> {
            return Effect.gen(function* () {
                const runs = yield* BackupRunRepository
                yield* runs.finishRun({
                    id: runId,
                    status: 'completed',
                    backupId: backup.id,
                    sizeBytes: backup.sizeBytes,
                    sha256: backup.sha256,
                    drillStatus: 'not-requested',
                    drillMessage: null,
                    pruned: 0,
                    error: null,
                    finishedAt,
                })
            })
        }

        private failRunAfterArchive(
            runId: string,
            backup: PlatformDbBackup,
            message: string,
            finishedAt: Date
        ): Effect.Effect<
            void,
            unknown,
            BackupRunRepository | BackupScheduleRepository | DatabasePort
        > {
            return Effect.gen(function* () {
                const runs = yield* BackupRunRepository
                const schedules = yield* BackupScheduleRepository
                const bounded = message.slice(0, SAFE_MESSAGE_MAX_LENGTH)
                yield* runs.finishRun({
                    id: runId,
                    status: 'failed',
                    backupId: backup.id,
                    sizeBytes: backup.sizeBytes,
                    sha256: backup.sha256,
                    drillStatus: 'not-requested',
                    drillMessage: null,
                    pruned: 0,
                    error: bounded,
                    finishedAt,
                })
                yield* schedules.markError(bounded)
                yield* Effect.logWarning(
                    `Scheduled platform database backup destination upload failed: ${bounded}`
                )
            })
        }

        private failRun(
            runId: string,
            message: string,
            finishedAt: Date
        ): Effect.Effect<
            void,
            unknown,
            BackupRunRepository | BackupScheduleRepository | DatabasePort
        > {
            return Effect.gen(function* () {
                const runs = yield* BackupRunRepository
                const schedules = yield* BackupScheduleRepository
                yield* runs.finishRun({
                    id: runId,
                    status: 'failed',
                    backupId: null,
                    sizeBytes: null,
                    sha256: null,
                    drillStatus: 'not-requested',
                    drillMessage: null,
                    pruned: 0,
                    error: message,
                    finishedAt,
                })
                yield* schedules.markError(message)
                yield* Effect.logWarning(
                    `Scheduled platform database backup failed: ${message}`
                )
            })
        }

        /**
         * Drill the archive the tick just made.
         *
         * A failed drill is a failed drill, not a failed backup: the archive is
         * already recorded, and the run row carries the drill's own message.
         */
        private drill(
            runId: string,
            backupId: string
        ): Effect.Effect<
            'passed' | 'failed',
            unknown,
            BackupsClientsPort | BackupRunRepository | DatabasePort
        > {
            return Effect.gen(function* () {
                const clients = yield* BackupsClientsPort
                const runs = yield* BackupRunRepository
                const runtime = clients.effectFor(
                    'runtime',
                    platformDbBackupContract
                )
                const outcome = yield* Effect.result(
                    runtime.drill({ params: { backupId } })
                )
                const drillStatus =
                    Result.isSuccess(outcome) &&
                    outcome.success.drill.status === 'passed'
                        ? 'passed'
                        : 'failed'
                const message = Result.isSuccess(outcome)
                    ? outcome.success.message
                    : safeSchedulerMessage(outcome.failure)
                yield* runs.recordDrill({
                    id: runId,
                    drillStatus,
                    drillMessage: message,
                })
                return drillStatus
            })
        }

        /**
         * Make the stored retention real.
         *
         * Keep the newest `retentionKeep` COMPLETED archives and delete older
         * ones oldest first. The newest is kept even if the configured count is
         * lower, and an archive another actor already removed is a success. A
         * delete failure becomes a safe warning, never a reason to hide the
         * completed backup or to fail the tick.
         */
        private prune(
            retentionKeep: number
        ): Effect.Effect<
            PruneOutcome,
            unknown,
            BackupsClientsPort | DatabasePort
        > {
            return Effect.gen(function* () {
                const clients = yield* BackupsClientsPort
                const runtime = clients.effectFor(
                    'runtime',
                    platformDbBackupContract
                )
                const listed = yield* Effect.result(runtime.list({}))
                if (Result.isFailure(listed)) {
                    return {
                        pruned: 0,
                        warning: `The scheduled backup completed, but retention could not read the runtime archive list: ${safeSchedulerMessage(listed.failure)}`,
                    }
                }
                const completed = listed.success.backups
                    .filter((backup) => backup.status === 'completed')
                    .sort(
                        (left, right) =>
                            Date.parse(right.createdAt) -
                            Date.parse(left.createdAt)
                    )
                const keep = Math.max(1, Math.trunc(retentionKeep))
                const stale = completed.slice(keep).reverse()
                const failures: string[] = []
                let pruned = 0

                for (const backup of stale) {
                    const removed = yield* Effect.result(
                        runtime.delete({ params: { backupId: backup.id } })
                    )
                    if (
                        Result.isSuccess(removed) ||
                        (Result.isFailure(removed) &&
                            isNotFound(removed.failure))
                    ) {
                        pruned += 1
                        continue
                    }
                    failures.push(
                        `${backup.id}: ${safeSchedulerMessage(removed.failure)}`
                    )
                }

                if (failures.length === 0) return { pruned, warning: null }
                return {
                    pruned,
                    warning: `The scheduled backup completed, but retention pruned ${String(pruned)} older completed ${pruned === 1 ? 'archive' : 'archives'} and could not delete ${String(failures.length)}: ${failures.slice(0, 3).join('; ')}`,
                }
            })
        }
    }
}
