import { Context, Effect } from 'effect'

import {
    BACKUP_SCHEDULE_INTERVAL_MAX_SECONDS,
    BACKUP_SCHEDULE_INTERVAL_MIN_SECONDS,
    BACKUP_SCHEDULE_RETENTION_MAX,
    BACKUP_SCHEDULE_RETENTION_MIN,
    type BackupsRun,
    type BackupsRuns,
    type BackupsSchedule,
    type BackupsScheduleUpdate,
} from '@deployer/bff-contracts'
import {
    type PlatformBackupRunRow,
    type PlatformBackupScheduleRow,
} from '@deployer/schema/global/platform/platform-backup'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { ServiceClients } from '@deployer/shared/server'

import { BackupRunRepository } from '../../repositories/backup-run.repository'
import {
    BackupScheduleRepository,
    nextRunAtOf,
} from '../../repositories/backup-schedule.repository'

import { BackupScheduleInvalidError } from './backup-schedule.errors'

/**
 * The BFF's background credential.
 *
 * A scheduled tick is a background fiber: it has no request store, so the
 * service client cannot relay an operator's session. The client's one allowed
 * fallback is this key (see `service-auth-context.ts`), and without it the
 * runtime refuses every call the scheduler makes.
 */
export const BACKGROUND_CREDENTIAL_ENV = 'OBSERVABILITY_BACKGROUND_API_KEY'

/** Whether a background fiber born in this process can authenticate at all. */
export function backgroundCredentialConfigured(
    env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
    const value = env.OBSERVABILITY_BACKGROUND_API_KEY
    return value !== undefined && value.trim() !== ''
}

/** The schedule row projected into the contract, with the derived next run. */
export function toSchedule(
    row: PlatformBackupScheduleRow,
    now: Date,
    env: Readonly<Record<string, string | undefined>> = process.env
): BackupsSchedule {
    return {
        enabled: row.enabled,
        intervalSeconds: row.intervalSeconds,
        retentionKeep: row.retentionKeep,
        drillAfter: row.drillAfter,
        nextRunAt: nextRunAtOf(row, now)?.toISOString() ?? null,
        lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
        lastSuccessAt: row.lastSuccessAt?.toISOString() ?? null,
        lastBackupId: row.lastBackupId,
        lastError: row.lastError,
        backgroundCredentialConfigured: backgroundCredentialConfigured(env),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/** One ledger row projected into the contract; a running row has no finish. */
export function toRun(row: PlatformBackupRunRow): BackupsRun {
    return {
        id: row.id,
        trigger: row.trigger,
        status: row.status,
        backupId: row.backupId,
        sizeBytes: row.sizeBytes,
        sha256: row.sha256,
        drillStatus: row.drillStatus,
        drillMessage: row.drillMessage,
        pruned: row.pruned,
        error: row.error,
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null,
    }
}

/** The archive facts a manual create returns; no password, no sidecar. */
export type ManualBackupResult = {
    readonly backupId: string
    readonly sizeBytes: number
    readonly sha256: string | null
}

function invalidScheduleReason(
    input: Pick<BackupsScheduleUpdate, 'intervalSeconds' | 'retentionKeep'>
): string | null {
    const interval = input.intervalSeconds
    if (
        !Number.isSafeInteger(interval) ||
        interval < BACKUP_SCHEDULE_INTERVAL_MIN_SECONDS ||
        interval > BACKUP_SCHEDULE_INTERVAL_MAX_SECONDS
    ) {
        return `The interval must be a whole number of seconds between ${String(BACKUP_SCHEDULE_INTERVAL_MIN_SECONDS)} and ${String(BACKUP_SCHEDULE_INTERVAL_MAX_SECONDS)}.`
    }
    const retention = input.retentionKeep
    if (
        !Number.isSafeInteger(retention) ||
        retention < BACKUP_SCHEDULE_RETENTION_MIN ||
        retention > BACKUP_SCHEDULE_RETENTION_MAX
    ) {
        return `Retention must keep between ${String(BACKUP_SCHEDULE_RETENTION_MIN)} and ${String(BACKUP_SCHEDULE_RETENTION_MAX)} completed backups.`
    }
    return null
}

export type BackupScheduleServiceOptions = {
    /** Injected so a spec is independent of the wall clock. */
    readonly now?: () => Date
    /** Injected so a spec does not depend on the shell that runs it. */
    readonly env?: Readonly<Record<string, string | undefined>>
}

export type BackupScheduleServiceShape = {
    /** The stored schedule plus the scheduler's observations. */
    readonly get: () => Effect.Effect<
        BackupsSchedule,
        unknown,
        BackupScheduleRepository | ServiceClients | PlatformSecret
    >

    /**
     * Replace the schedule.
     *
     * `actorId` is the authenticated session's user id, never a body field; it
     * is what makes `updated_by` evidence instead of a claim.
     */
    readonly update: (
        input: BackupsScheduleUpdate,
        actorId: string
    ) => Effect.Effect<
        BackupsSchedule,
        unknown,
        BackupScheduleRepository | ServiceClients | PlatformSecret
    >

    /** The attempt ledger, newest first. */
    readonly listRuns: (
        limit: number
    ) => Effect.Effect<BackupsRuns, unknown, BackupRunRepository | ServiceClients | PlatformSecret>

    /**
     * Open a manual attempt.
     *
     * A manual backup is started by an operator request but its outcome belongs
     * in the same ledger as a scheduled tick, so the schedule panel can answer
     * "what did the control plane try" without mixing in the runtime's archive
     * list.
     */
    readonly recordManualStart: () => Effect.Effect<
        PlatformBackupRunRow,
        unknown,
        BackupRunRepository | ServiceClients | PlatformSecret
    >

    /** Close a manual attempt that produced an archive. */
    readonly recordManualCompletion: (
        runId: string,
        result: ManualBackupResult
    ) => Effect.Effect<void, unknown, BackupRunRepository | ServiceClients | PlatformSecret>

    /** Close a manual attempt that was refused or failed. */
    readonly recordManualFailure: (
        runId: string,
        error: string
    ) => Effect.Effect<void, unknown, BackupRunRepository | ServiceClients | PlatformSecret>
}

/**
 * The stored backup schedule and the BFF's attempt ledger.
 *
 * ── WHY THE SERVICE OWNS THE LEDGER ─────────────────────────────────────────
 * "Configured" and "ran" are different facts. The schedule row is the source of
 * truth for the first; a run row is the evidence for the second, including a
 * tick that was refused before any archive existed. Both manual and scheduled
 * attempts write here, so a manual backup is never invisible to the panel.
 *
 * ── WHY `backgroundCredentialConfigured` IS REPORTED, NOT ASSUMED ───────────
 * The scheduler has no session. A deployment without the background key would
 * otherwise show a green schedule that silently does nothing; the flag lets the
 * screen name the missing piece before the first failed tick.
 */
export class BackupScheduleService extends Context.Service<
    BackupScheduleService,
    BackupScheduleServiceShape
>()('bff/BackupScheduleService') {
    static readonly live = class BackupScheduleServiceImpl implements BackupScheduleServiceShape {
        constructor(
            private readonly options: BackupScheduleServiceOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private env(): Readonly<Record<string, string | undefined>> {
            return this.options.env ?? process.env
        }

        get(): ReturnType<BackupScheduleServiceShape['get']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* BackupScheduleRepository
                const stored = yield* repository.read()
                const row = stored ?? (yield* repository.ensure())
                return toSchedule(row, this.now(), this.env())
            })
        }

        update(
            input: BackupsScheduleUpdate,
            actorId: string
        ): ReturnType<BackupScheduleServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const reason = invalidScheduleReason(input)
                if (reason !== null) {
                    return yield* new BackupScheduleInvalidError({ reason })
                }
                const repository = yield* BackupScheduleRepository
                const row = yield* repository.update({
                    enabled: input.enabled,
                    intervalSeconds: input.intervalSeconds,
                    retentionKeep: input.retentionKeep,
                    drillAfter: input.drillAfter,
                    updatedBy: actorId,
                })
                return toSchedule(row, this.now(), this.env())
            })
        }

        listRuns(
            limit: number
        ): ReturnType<BackupScheduleServiceShape['listRuns']> {
            return Effect.gen(function* () {
                const repository = yield* BackupRunRepository
                const rows = yield* repository.listRuns(limit)
                return { runs: rows.map(toRun) }
            })
        }

        recordManualStart(): ReturnType<
            BackupScheduleServiceShape['recordManualStart']
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* BackupRunRepository
                return yield* repository.startRun({
                    trigger: 'manual',
                    startedAt: this.now(),
                })
            })
        }

        recordManualCompletion(
            runId: string,
            result: ManualBackupResult
        ): ReturnType<BackupScheduleServiceShape['recordManualCompletion']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* BackupRunRepository
                yield* repository.finishRun({
                    id: runId,
                    status: 'completed',
                    backupId: result.backupId,
                    sizeBytes: result.sizeBytes,
                    sha256: result.sha256,
                    drillStatus: 'not-requested',
                    drillMessage: null,
                    pruned: 0,
                    error: null,
                    finishedAt: this.now(),
                })
            })
        }

        recordManualFailure(
            runId: string,
            error: string
        ): ReturnType<BackupScheduleServiceShape['recordManualFailure']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* BackupRunRepository
                yield* repository.finishRun({
                    id: runId,
                    status: 'failed',
                    backupId: null,
                    sizeBytes: null,
                    sha256: null,
                    drillStatus: 'not-requested',
                    drillMessage: null,
                    pruned: 0,
                    error,
                    finishedAt: this.now(),
                })
            })
        }
    }
}
