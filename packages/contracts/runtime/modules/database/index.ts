import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    databaseBackupExecutionSchema,
    databaseBackupScheduleCreateInputSchema,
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
    databasePitrBaseBackupResponseSchema,
    databasePitrEnableInputSchema,
    databasePitrRestoreInputSchema,
    databasePitrRestorePlanSchema,
    databasePitrRestoreResultSchema,
    databasePitrRestoreTargetSchema,
    databasePitrStatusResponseSchema,
    databasePitrWalStatusResponseSchema,
} from './pitr'

export * from './pitr'

const databaseOps = standard.zod(managedDatabaseSchema, 'managedDatabase')
const backupScheduleOps = standard.zod(
    databaseBackupScheduleSchema,
    'databaseBackupSchedule'
)
const backupExecutionOps = standard.zod(
    databaseBackupExecutionSchema,
    'databaseBackupExecution'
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
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /databases/:id */
export const databaseFindByIdContract = databaseOps
    .read()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}`))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** DELETE /databases/:id — removes the service; the volume is kept. */
export const databaseDeleteContract = databaseOps
    .delete()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}`))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseStartContract = databaseOps
    .create()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/start`))
    .output(managedDatabaseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseStopContract = databaseOps
    .create()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/stop`))
    .output(managedDatabaseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseRestartContract = databaseOps
    .create()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/restart`))
    .output(managedDatabaseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/connection-string — the one-shot reveal. The plaintext
 * password is returned here and only here; nothing else reads it back.
 */
export const databaseConnectionStringContract = databaseOps
    .create()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/connection-string`))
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

// ─── Backups (FEAT-012) ─────────────────────────────────────────────────────

export const databaseBackupScheduleListContract = backupScheduleOps
    .list()
    .path('/backups/schedules')
    .input((b) =>
        b.query(z.object({ databaseId: z.uuid().optional() }).default({}))
    )
    .output(z.object({ data: z.array(databaseBackupScheduleSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseBackupScheduleCreateContract = backupScheduleOps
    .create()
    .path('/backups/schedules')
    .input((b) => b.body(databaseBackupScheduleCreateInputSchema))
    .output(databaseBackupScheduleSchema)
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
    .output(z.object({ data: z.array(databaseBackupExecutionSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/backups — run a backup now (same engine as a schedule). */
export const databaseBackupRunContract = backupExecutionOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/backups`)
            .body(z.object({ scheduleId: z.uuid().optional() }).default({}))
    )
    .output(databaseBackupExecutionSchema)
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
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/pitr/disable`))
    .output(databasePitrStatusResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/pitr/base — run `pg_basebackup` into the archive volume. */
export const databasePitrBaseBackupContract = pitrBaseBackupOps
    .create()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/pitr/base`))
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
        backupScheduleList: databaseBackupScheduleListContract,
        backupScheduleCreate: databaseBackupScheduleCreateContract,
        backupScheduleDelete: databaseBackupScheduleDeleteContract,
        backupExecutionList: databaseBackupExecutionListContract,
        backupRun: databaseBackupRunContract,
        pitrStatus: databasePitrStatusContract,
        pitrEnable: databasePitrEnableContract,
        pitrDisable: databasePitrDisableContract,
        pitrBaseBackup: databasePitrBaseBackupContract,
        pitrRestorePlan: databasePitrRestorePlanContract,
        pitrRestore: databasePitrRestoreContract,
        pitrWal: databasePitrWalStatusContract,
    })
