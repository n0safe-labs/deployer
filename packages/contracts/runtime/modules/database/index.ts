import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    databaseBackupScheduleSchema,
    managedDatabaseCreateInputSchema,
    managedDatabaseSchema,
} from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    standardDomainErrorContracts,
    type ComputeInputSchema,
} from '@deployer/orpc-utils'

import {
    databaseBackupDestinationStatusSchema,
    databaseBackupDrillInputSchema,
    databaseBackupDrillOutcomeSchema,
    databaseBackupExecutionDetailSchema,
    databaseBackupRunInputSchema,
    databaseBackupScheduleCreateInputSchema,
    databaseBackupScheduleDetailSchema,
    databaseBackupScheduleEventListSchema,
    databaseBackupSchedulePauseInputSchema,
    databaseBackupScheduleUpdateInputSchema,
} from './backups'
import { databaseConnectionHelperSchema } from './connection-helper'
import {
    databaseHaEnableInputSchema,
    databaseHaFailoverInputSchema,
    databaseHaFailoverResultSchema,
    databaseHaStatusResponseSchema,
    databaseHaUpdateInputSchema,
} from './ha'
import {
    databaseImportExecutionListSchema,
    databaseImportExecutionSchema,
    databaseImportInputSchema,
} from './import'
import {
    databaseDeleteInputSchema,
    databaseDeletePlanSchema,
    databaseDeleteResultSchema,
    databaseHealthSchema,
    databaseOperationListSchema,
    databaseOperationSchema,
    databaseResizeInputSchema,
    databaseRestoreInputSchema,
    databaseUpgradeEngineInputSchema,
} from './lifecycle'
import {
    managedDatabaseNonDockerDeleteContract,
    managedDatabaseNonDockerProvisionContract,
    managedDatabaseNonDockerReconcileContract,
    managedDatabaseNonDockerResourcesContract,
    managedDatabaseNonDockerStatusContract,
    managedDatabaseNonDockerUpdateContract,
} from './non-docker-lifecycle'
import {
    databasePitrBaseBackupResponseSchema,
    databasePitrEnableInputSchema,
    databasePitrRestoreHistoryResponseSchema,
    databasePitrRestoreInputSchema,
    databasePitrRestorePlanSchema,
    databasePitrRestoreResultSchema,
    databasePitrRestoreTargetSchema,
    databasePitrRollbackInputSchema,
    databasePitrRollbackResultSchema,
    databasePitrStatusResponseSchema,
    databasePitrWalStatusResponseSchema,
} from './pitr'
import {
    serviceVolumeBackupRunListSchema,
    serviceVolumeBackupScheduleCreateInputSchema,
    serviceVolumeBackupScheduleDeleteResultSchema,
    serviceVolumeBackupScheduleListSchema,
    serviceVolumeBackupScheduleRunResultSchema,
    serviceVolumeBackupScheduleSchema,
    serviceVolumeBackupScheduleUpdateInputSchema,
} from './volume-backup-schedules'

export * from './backups'
// The branch router carries its own `/databases` prefix. It is exported as a
// sibling contract (and composed by the BFF under `databases.branches`), not
// nested inside `databaseContract`, which already owns the `/databases` prefix:
// nesting the prefixed router would double it.
export * from './branching'
export * from './connection-helper'
export * from './ha'
export * from './import'
export * from './lifecycle'
export * from './non-docker-lifecycle'
export * from './pitr'
export * from './volume-backup-schedules'

const databaseOps = standard.zod(managedDatabaseSchema, 'managedDatabase')
const backupScheduleOps = standard.zod(
    databaseBackupScheduleSchema,
    'databaseBackupSchedule'
)
const backupExecutionOps = standard.zod(
    databaseBackupExecutionDetailSchema,
    'databaseBackupExecution'
)
const backupDrillOps = standard.zod(
    databaseBackupDrillOutcomeSchema,
    'databaseBackupDrill'
)
const pitrStatusOps = standard.zod(
    databasePitrStatusResponseSchema,
    'databasePitrStatus'
)
const pitrBaseBackupOps = standard.zod(
    databasePitrBaseBackupResponseSchema,
    'databasePitrBaseBackup'
)
const pitrRestorePlanOps = standard.zod(
    databasePitrRestorePlanSchema,
    'databasePitrRestorePlan'
)
const pitrRestoreOps = standard.zod(
    databasePitrRestoreResultSchema,
    'databasePitrRestore'
)
const pitrWalOps = standard.zod(
    databasePitrWalStatusResponseSchema,
    'databasePitrWal'
)
const haStatusOps = standard.zod(
    databaseHaStatusResponseSchema,
    'databaseHaStatus'
)
const haFailoverOps = standard.zod(
    databaseHaFailoverResultSchema,
    'databaseHaFailover'
)
const importExecutionOps = standard.zod(
    databaseImportExecutionSchema,
    'databaseImportExecution'
)
const importExecutionListOps = standard.zod(
    databaseImportExecutionListSchema,
    'databaseImportExecutionList'
)
const connectionHelperOps = standard.zod(
    databaseConnectionHelperSchema,
    'databaseConnectionHelper'
)
const operationOps = standard.zod(databaseOperationSchema, 'databaseOperation')
const pitrRestoreHistoryOps = standard.zod(
    databasePitrRestoreHistoryResponseSchema,
    'databasePitrRestoreHistory'
)
const pitrRollbackOps = standard.zod(
    databasePitrRollbackResultSchema,
    'databasePitrRollback'
)
const volumeScheduleOps = standard.zod(
    serviceVolumeBackupScheduleSchema,
    'serviceVolumeBackupSchedule'
)
const volumeScheduleListOps = standard.zod(
    serviceVolumeBackupScheduleListSchema,
    'serviceVolumeBackupScheduleList'
)
const volumeRunListOps = standard.zod(
    serviceVolumeBackupRunListSchema,
    'serviceVolumeBackupRunList'
)
const volumeScheduleRunResultOps = standard.zod(
    serviceVolumeBackupScheduleRunResultSchema,
    'serviceVolumeBackupScheduleRun'
)
const volumeScheduleDeleteOps = standard.zod(
    serviceVolumeBackupScheduleDeleteResultSchema,
    'serviceVolumeBackupScheduleDelete'
)

export const databaseListConfigSchemas = createFilterConfig(databaseOps)
    .withPagination({
        defaultLimit: 20,
        maxLimit: 100,
        includeOffset: true,
    } as const)
    .withSorting(['createdAt', 'updatedAt', 'name', 'engine'] as const, {
        defaultField: 'updatedAt',
        defaultDirection: 'desc',
    })
    .withFiltering({
        projectId: {
            schema: managedDatabaseSchema.shape.projectId,
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
        engine: {
            schema: managedDatabaseSchema.shape.engine,
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
        status: {
            schema: managedDatabaseSchema.shape.status,
            operators: ['eq', 'ne', 'in', 'notIn'] as const,
        },
        name: {
            schema: managedDatabaseSchema.shape.name,
            operators: ['eq', 'like', 'ilike'] as const,
        },
    })
    .buildConfig()

export type DatabaseListInput = ComputeInputSchema<
    typeof databaseListConfigSchemas
>

/** GET /databases */
export const databaseListContract = databaseOps
    .list(databaseListConfigSchemas)
    .path('/')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases — provisions a REAL swarm service with a persistent volume. */
export const databaseCreateContract = databaseOps
    .create()
    .path('/')
    .input((b) => b.body(managedDatabaseCreateInputSchema))
    .output(managedDatabaseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /databases/:id */
export const databaseFindByIdContract = databaseOps
    .read()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}`))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * DELETE /databases/:id — removes the service and the row after a one-shot
 * confirmation token minted by `deletePlan`. The operation row is written by
 * the plan and closed here, so the history survives the database it removes.
 * The data volume is kept unless `keepVolume: false` is explicit.
 */
export const databaseDeleteContract = databaseOps
    .delete()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}`)
            .body(databaseDeleteInputSchema)
    )
    .output(databaseDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseStartContract = databaseOps
    .create()
    .input((b) =>
        b.params((p) => p`/${p('id', z.uuid())}/start`).body(z.object({}))
    )
    .output(managedDatabaseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseStopContract = databaseOps
    .create()
    .input((b) =>
        b.params((p) => p`/${p('id', z.uuid())}/stop`).body(z.object({}))
    )
    .output(managedDatabaseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseRestartContract = databaseOps
    .create()
    .input((b) =>
        b.params((p) => p`/${p('id', z.uuid())}/restart`).body(z.object({}))
    )
    .output(managedDatabaseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/connection-string — the one-shot reveal. The plaintext
 * password is returned here and only here; nothing else reads it back.
 */
export const databaseConnectionStringContract = databaseOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/connection-string`)
            .body(z.object({}))
    )
    .output(
        z.object({
            url: z.string(),
            host: z.string(),
            port: z.number().int(),
            database: z.string(),
            username: z.string(),
            password: z.string(),
            publicPort: z.number().int().nullable(),
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/import — accept a text SQL dump (or a mongodump archive)
 * for loading into the existing database. The runtime validates everything
 * (engine, running database, size, confirmation) before it returns, writes the
 * `running` ledger row and runs the Docker load as a job: the response is the
 * accepted row, not the final result. Follow `importExecutionStream` for the
 * terminal status. Redis, a stopped database, an oversized/non-text payload and
 * an unconfirmed replacement are refused here.
 */
export const databaseImportContract = importExecutionOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/import`)
            .body(databaseImportInputSchema)
    )
    .output(databaseImportExecutionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /databases/:id/imports — the safe import ledger, newest first. */
export const databaseImportExecutionListContract = importExecutionListOps
    .list()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/imports`)
            .query(
                z
                    .object({
                        limit: z.number().int().min(1).max(100).default(20),
                    })
                    .default({ limit: 20 })
            )
    )
    .output(databaseImportExecutionListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * GET /databases/:id/imports/:executionId — one ledger row. The stream follows
 * a running job; this read lets a screen reconnect to the result after a reload
 * and shows a terminal row without opening a subscription.
 */
export const databaseImportExecutionGetContract = importExecutionOps
    .read()
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('id', z.uuid())}/imports/${p('executionId', z.uuid())}`
        )
    )
    .output(databaseImportExecutionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * GET /databases/:id/imports/:executionId/stream — the accepted job's ledger
 * row as it changes, ending with the terminal row. `importDump` returns before
 * the Docker load finishes; this is how the screen follows it without polling.
 */
export const databaseImportExecutionStreamContract = importExecutionOps
    .list()
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('id', z.uuid())}/imports/${p('executionId', z.uuid())}/stream`
        )
    )
    .output((b) => b.observable(databaseImportExecutionSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * GET /databases/:id/connection-helper — copy-ready commands and a `.env`
 * snippet with a `<password>` placeholder. Never reads the sealed password.
 */
export const databaseConnectionHelperContract = connectionHelperOps
    .read()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/connection-helper`))
    .output(databaseConnectionHelperSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Lifecycle ledger (C08) ─────────────────────────────────────────────────

/** GET /databases/:id/operations — newest first; the row a screen reads back. */
export const databaseOperationListContract = operationOps
    .list()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/operations`)
            .query(
                z
                    .object({
                        limit: z.number().int().min(1).max(100).default(25),
                    })
                    .default({ limit: 25 })
            )
    )
    .output(databaseOperationListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /databases/:id/operations/:operationId — one ledger row. */
export const databaseOperationContract = operationOps
    .read()
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('id', z.uuid())}/operations/${p('operationId', z.uuid())}`
        )
    )
    .output(databaseOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * GET /databases/:id/health — the row's recorded status, the desired/running
 * replicas, the container health and an ENGINE probe. `ready` is answered only
 * when the probe succeeds; a missing service reports zero replicas.
 */
export const databaseHealthContract = operationOps
    .read()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/health`))
    .output(databaseHealthSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/resize — apply CPU/memory limits to the running service
 * and persist the last applied values. A provider failure is a failed
 * operation, never a silent success.
 */
export const databaseResizeContract = operationOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/resize`)
            .body(databaseResizeInputSchema)
    )
    .output(databaseOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/upgrade — same-engine, same-major image update. A major
 * change is refused with `engine_upgrade_requires_restore`: the manual path is
 * back up, create a new managed database of the target version, restore into
 * it, and switch the connection. No in-place major upgrade is fabricated.
 */
export const databaseUpgradeEngineContract = operationOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/upgrade`)
            .body(databaseUpgradeEngineInputSchema)
    )
    .output(databaseOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/rotate-credentials — never returns the password. */
export const databaseRotateCredentialsContract = operationOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/rotate-credentials`)
            .body(z.object({}))
    )
    .output(databaseOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/restore — restore a succeeded encrypted artifact into
 * the LIVE database and probe it. `confirm: true` is mandatory; Redis is
 * refused (`restore_unsupported`).
 */
export const databaseRestoreContract = operationOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/restore`)
            .body(databaseRestoreInputSchema)
    )
    .output(databaseOperationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/delete-plan — the dependents and a one-shot token (10
 * minutes). The token is returned once; the ledger keeps its SHA-256.
 */
export const databaseDeletePlanContract = operationOps
    .create()
    .input((b) =>
        b.params((p) => p`/${p('id', z.uuid())}/delete-plan`).body(z.object({}))
    )
    .output(databaseDeletePlanSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Backups (FEAT-012) ─────────────────────────────────────────────────────

export const databaseBackupScheduleListContract = backupScheduleOps
    .list()
    .path('/backups/schedules')
    .input((b) =>
        b.query(z.object({ databaseId: z.uuid().optional() }).default({}))
    )
    .output(z.object({ data: z.array(databaseBackupScheduleDetailSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseBackupScheduleCreateContract = backupScheduleOps
    .create()
    .path('/backups/schedules')
    .input((b) => b.body(databaseBackupScheduleCreateInputSchema))
    .output(databaseBackupScheduleDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** PATCH /databases/backups/schedules/{id} — update cron/retention/destination. */
export const databaseBackupScheduleUpdateContract = backupScheduleOps
    .update({ idFieldName: 'id' })
    .method('PATCH')
    .path('/backups/schedules/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(databaseBackupScheduleUpdateInputSchema)
    )
    .output(databaseBackupScheduleDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/backups/schedules/{id}/pause — pause without deleting. */
export const databaseBackupSchedulePauseContract = backupScheduleOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/backups/schedules/${p('id', z.uuid())}/pause`)
            .body(databaseBackupSchedulePauseInputSchema)
    )
    .output(databaseBackupScheduleDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/backups/schedules/{id}/resume — clear pause and re-arm. */
export const databaseBackupScheduleResumeContract = backupScheduleOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/backups/schedules/${p('id', z.uuid())}/resume`)
            .body(z.object({}))
    )
    .output(databaseBackupScheduleDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /databases/{id}/backups/schedule-events — newest schedule audit rows. */
export const databaseBackupScheduleEventsContract = backupScheduleOps
    .list()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/backups/schedule-events`)
            .query(
                z
                    .object({
                        limit: z.number().int().min(1).max(200).default(50),
                    })
                    .default({ limit: 50 })
            )
    )
    .output(databaseBackupScheduleEventListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /databases/{id}/backups/destination — safe S3 destination status. */
export const databaseBackupDestinationStatusContract = backupScheduleOps
    .read()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/backups/destination`))
    .output(databaseBackupDestinationStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseBackupScheduleDeleteContract = backupScheduleOps
    .delete()
    .input((b) => b.params((p) => p`/backups/schedules/${p('id', z.uuid())}`))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseBackupExecutionListContract = backupExecutionOps
    .list()
    .path('/backups/executions')
    .input((b) =>
        b.query(
            z
                .object({
                    databaseId: z.uuid().optional(),
                    limit: z.number().int().min(1).max(200).default(50),
                })
                .default({ limit: 50 })
        )
    )
    .output(z.object({ data: z.array(databaseBackupExecutionDetailSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/backups/drill — restore one artifact into a generated
 * scratch database, verify its checksum and row probes, then drop it again.
 * The failure is recorded on the execution row before it is returned, so the
 * history still shows what happened.
 */
export const databaseBackupDrillContract = backupDrillOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/backups/drill`)
            .body(databaseBackupDrillInputSchema)
    )
    .output(databaseBackupDrillOutcomeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/backups — run a backup now (same engine as a schedule). */
export const databaseBackupRunContract = backupExecutionOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/backups`)
            .body(databaseBackupRunInputSchema)
    )
    .output(databaseBackupExecutionDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Point-in-time recovery (design 44, phases 1–2) ─────────────────────────

/** GET /databases/:id/pitr — config, recoverable window, bases and WAL health. */
export const databasePitrStatusContract = pitrStatusOps
    .read()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/pitr`))
    .output(databasePitrStatusResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/pitr/enable — mount the separate WAL volume and restart
 * Postgres with `wal_level=replica` and an archive_command. Refused for a
 * non-Postgres engine or a layout whose data directory is not one named volume.
 */
export const databasePitrEnableContract = pitrStatusOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/pitr/enable`)
            .body(databasePitrEnableInputSchema)
    )
    .output(databasePitrStatusResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/pitr/disable — stop archiving; the archive is kept. */
export const databasePitrDisableContract = pitrStatusOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/pitr/disable`)
            .body(z.object({}))
    )
    .output(databasePitrStatusResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/pitr/base — run `pg_basebackup` into the archive volume. */
export const databasePitrBaseBackupContract = pitrBaseBackupOps
    .create()
    .input((b) =>
        b.params((p) => p`/${p('id', z.uuid())}/pitr/base`).body(z.object({}))
    )
    .output(databasePitrBaseBackupResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/pitr/restore/plan — resolve a timestamp without changing anything. */
export const databasePitrRestorePlanContract = pitrRestorePlanOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/pitr/restore/plan`)
            .body(databasePitrRestoreTargetSchema)
    )
    .output(databasePitrRestorePlanSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/pitr/restore — recover into a scratch volume, verify it,
 * and only then cut the live service over. `confirm: true` is mandatory.
 */
export const databasePitrRestoreContract = pitrRestoreOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/pitr/restore`)
            .body(databasePitrRestoreInputSchema)
    )
    .output(databasePitrRestoreResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /databases/:id/pitr/wal — scan the archive volume and report every segment. */
export const databasePitrWalStatusContract = pitrWalOps
    .read()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/pitr/wal`))
    .output(databasePitrWalStatusResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /databases/:id/pitr/restores — persisted restore history, newest first. */
export const databasePitrRestoreHistoryContract = pitrRestoreHistoryOps
    .list()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/pitr/restores`)
            .query(
                z
                    .object({
                        limit: z.number().int().min(1).max(100).default(25),
                    })
                    .default({ limit: 25 })
            )
    )
    .output(databasePitrRestoreHistoryResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/pitr/rollback — return to the previous volume with confirm. */
export const databasePitrRollbackContract = pitrRollbackOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/pitr/rollback`)
            .body(databasePitrRollbackInputSchema)
    )
    .output(databasePitrRollbackResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Streaming replication HA (design 44, phase 4) ──────────────────────────

/** GET /databases/:id/ha — topology, roles, lag, lease and the last audit event. */
export const databaseHaStatusContract = haStatusOps
    .read()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/ha`))
    .output(databaseHaStatusResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/ha/enable — converge a primary plus N streaming standbys.
 * Refused for a non-Postgres engine or a deployment that cannot place a second
 * member; such a database reports `single-node` instead.
 */
export const databaseHaEnableContract = haStatusOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/ha/enable`)
            .body(databaseHaEnableInputSchema)
    )
    .output(databaseHaStatusResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/ha/disable — stop the standbys; the primary keeps running. */
export const databaseHaDisableContract = haStatusOps
    .create()
    .input((b) =>
        b.params((p) => p`/${p('id', z.uuid())}/ha/disable`).body(z.object({}))
    )
    .output(databaseHaStatusResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/ha/failover — manual promotion of the most advanced
 * healthy standby. `confirm: true` is mandatory; the old primary is fenced
 * before the standby is promoted and the new primary must accept writes.
 */
export const databaseHaFailoverContract = haFailoverOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/ha/failover`)
            .body(databaseHaFailoverInputSchema)
    )
    .output(databaseHaFailoverResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/ha/update — persist autoFailover / resize standbys. */
export const databaseHaUpdateContract = haStatusOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/ha/update`)
            .body(databaseHaUpdateInputSchema)
    )
    .output(databaseHaStatusResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Scheduled service-volume backups (G09 F4) ──────────────────────────────

export const serviceVolumeBackupScheduleListContract = volumeScheduleListOps
    .list()
    .path('/volume-backup-schedules')
    .input((b) =>
        b.query(
            z
                .object({
                    serviceId: z.uuid().optional(),
                    limit: z.number().int().min(1).max(200).default(100),
                })
                .default({ limit: 100 })
        )
    )
    .output(serviceVolumeBackupScheduleListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceVolumeBackupScheduleCreateContract = volumeScheduleOps
    .create()
    .path('/volume-backup-schedules')
    .input((b) => b.body(serviceVolumeBackupScheduleCreateInputSchema))
    .output(serviceVolumeBackupScheduleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceVolumeBackupScheduleUpdateContract = volumeScheduleOps
    .update({ idFieldName: 'id' })
    .method('PATCH')
    .path('/volume-backup-schedules/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(serviceVolumeBackupScheduleUpdateInputSchema)
    )
    .output(serviceVolumeBackupScheduleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceVolumeBackupScheduleDeleteContract = volumeScheduleDeleteOps
    .delete({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/volume-backup-schedules/${p('id', z.uuid())}`)
    )
    .output(serviceVolumeBackupScheduleDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceVolumeBackupScheduleRunContract = volumeScheduleRunResultOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/volume-backup-schedules/${p('id', z.uuid())}/run`)
            .body(z.object({}))
    )
    .output(serviceVolumeBackupScheduleRunResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceVolumeBackupScheduleRunsContract = volumeRunListOps
    .list()
    .input((b) =>
        b
            .params(
                (p) => p`/volume-backup-schedules/${p('id', z.uuid())}/runs`
            )
            .query(
                z
                    .object({
                        limit: z.number().int().min(1).max(100).default(25),
                    })
                    .default({ limit: 25 })
            )
    )
    .output(serviceVolumeBackupRunListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseContract = oc
    .meta(openapi({ tags: ['Databases'], prefix: '/databases' }))
    .router({
        list: databaseListContract,
        create: databaseCreateContract,
        findById: databaseFindByIdContract,
        delete: databaseDeleteContract,
        start: databaseStartContract,
        stop: databaseStopContract,
        restart: databaseRestartContract,
        connectionString: databaseConnectionStringContract,
        operations: databaseOperationListContract,
        operation: databaseOperationContract,
        health: databaseHealthContract,
        resize: databaseResizeContract,
        upgradeEngine: databaseUpgradeEngineContract,
        rotateCredentials: databaseRotateCredentialsContract,
        restore: databaseRestoreContract,
        deletePlan: databaseDeletePlanContract,
        importDump: databaseImportContract,
        importExecutionList: databaseImportExecutionListContract,
        importExecutionGet: databaseImportExecutionGetContract,
        importExecutionStream: databaseImportExecutionStreamContract,
        connectionHelper: databaseConnectionHelperContract,
        backupScheduleList: databaseBackupScheduleListContract,
        backupScheduleCreate: databaseBackupScheduleCreateContract,
        backupScheduleUpdate: databaseBackupScheduleUpdateContract,
        backupSchedulePause: databaseBackupSchedulePauseContract,
        backupScheduleResume: databaseBackupScheduleResumeContract,
        backupScheduleEvents: databaseBackupScheduleEventsContract,
        backupDestinationStatus: databaseBackupDestinationStatusContract,
        backupScheduleDelete: databaseBackupScheduleDeleteContract,
        backupExecutionList: databaseBackupExecutionListContract,
        backupRun: databaseBackupRunContract,
        backupDrill: databaseBackupDrillContract,
        pitrStatus: databasePitrStatusContract,
        pitrEnable: databasePitrEnableContract,
        pitrDisable: databasePitrDisableContract,
        pitrBaseBackup: databasePitrBaseBackupContract,
        pitrRestorePlan: databasePitrRestorePlanContract,
        pitrRestore: databasePitrRestoreContract,
        pitrWal: databasePitrWalStatusContract,
        pitrRestoreHistory: databasePitrRestoreHistoryContract,
        pitrRollback: databasePitrRollbackContract,
        haStatus: databaseHaStatusContract,
        haEnable: databaseHaEnableContract,
        haDisable: databaseHaDisableContract,
        haFailover: databaseHaFailoverContract,
        haUpdate: databaseHaUpdateContract,
        volumeBackupScheduleList: serviceVolumeBackupScheduleListContract,
        volumeBackupScheduleCreate: serviceVolumeBackupScheduleCreateContract,
        volumeBackupScheduleUpdate: serviceVolumeBackupScheduleUpdateContract,
        volumeBackupScheduleDelete: serviceVolumeBackupScheduleDeleteContract,
        volumeBackupScheduleRun: serviceVolumeBackupScheduleRunContract,
        volumeBackupScheduleRuns: serviceVolumeBackupScheduleRunsContract,
        nonDockerProvision: managedDatabaseNonDockerProvisionContract,
        nonDockerUpdate: managedDatabaseNonDockerUpdateContract,
        nonDockerDelete: managedDatabaseNonDockerDeleteContract,
        nonDockerReconcile: managedDatabaseNonDockerReconcileContract,
        nonDockerStatus: managedDatabaseNonDockerStatusContract,
        nonDockerResources: managedDatabaseNonDockerResourcesContract,
    })
