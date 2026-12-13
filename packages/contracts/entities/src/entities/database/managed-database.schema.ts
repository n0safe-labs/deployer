import z from 'zod/v4'

/** Engine kinds a managed database can run (FEAT-006). */
export const managedDatabaseEngineSchema = z.enum([
    'postgres',
    'mysql',
    'mariadb',
    'mongodb',
    'redis',
])
export type ManagedDatabaseEngine = z.infer<typeof managedDatabaseEngineSchema>

export const MANAGED_DATABASE_ENGINES = Object.freeze([
    ...managedDatabaseEngineSchema.options,
])

/** The default image + port for each engine. Templates may override the image. */
export const MANAGED_DATABASE_DEFAULTS = Object.freeze({
    postgres: {
        image: 'postgres:16-alpine',
        port: 5432,
        username: 'app',
        databaseName: 'app',
    },
    mysql: {
        image: 'mysql:8.4',
        port: 3306,
        username: 'app',
        databaseName: 'app',
    },
    mariadb: {
        image: 'mariadb:11',
        port: 3306,
        username: 'app',
        databaseName: 'app',
    },
    mongodb: {
        image: 'mongo:7',
        port: 27017,
        username: 'app',
        databaseName: 'app',
    },
    redis: {
        image: 'redis:7-alpine',
        port: 6379,
        username: 'default',
        databaseName: '0',
    },
} satisfies Record<
    ManagedDatabaseEngine,
    { image: string; port: number; username: string; databaseName: string }
>)

export const managedDatabaseStatusSchema = z.enum([
    'provisioning',
    'running',
    'stopped',
    'failed',
    'removing',
])
export type ManagedDatabaseStatus = z.infer<typeof managedDatabaseStatusSchema>

/**
 * What a caller sees. The password is NOT here: the connection string is a
 * one-shot reveal (`database.connectionString`), never a stored DTO field.
 */
export const managedDatabaseSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    serviceId: z.uuid(),
    name: z.string().min(1),
    engine: managedDatabaseEngineSchema,
    image: z.string().min(1),
    port: z.number().int(),
    databaseName: z.string().min(1),
    username: z.string().min(1),
    volumeName: z.string().min(1),
    status: managedDatabaseStatusSchema,
    publicPort: z.number().int().nullable(),
    publicPortExpiresAt: z.date().nullable(),
    /** CPU limit in millicores; `null` when no limit was recorded (pre-resize rows). */
    cpuLimitMillicores: z.number().int().nullable(),
    /** Memory limit in MiB; `null` when no limit was recorded (pre-resize rows). */
    memoryLimitMb: z.number().int().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type ManagedDatabase = z.infer<typeof managedDatabaseSchema>

export const managedDatabaseCreateInputSchema = z.object({
    projectId: z.uuid(),
    /** Optional: the service row the database is listed under. Created when absent. */
    serviceId: z.uuid().optional(),
    name: z.string().min(1).max(63),
    engine: managedDatabaseEngineSchema,
    image: z.string().min(1).optional(),
    databaseName: z.string().min(1).optional(),
    username: z.string().min(1).optional(),
    /** Publish the port for this many seconds; omitted = internal only. */
    publicPortTimeoutSeconds: z
        .number()
        .int()
        .min(60)
        .max(24 * 60 * 60)
        .optional(),
})
export type ManagedDatabaseCreateInput = z.infer<
    typeof managedDatabaseCreateInputSchema
>

export const backupExecutionStatusSchema = z.enum([
    'running',
    'succeeded',
    'failed',
])
export type BackupExecutionStatus = z.infer<typeof backupExecutionStatusSchema>

export const databaseBackupScheduleSchema = z.object({
    id: z.uuid(),
    databaseId: z.uuid(),
    cron: z.string().min(1),
    enabled: z.boolean(),
    retentionCount: z.number().int(),
    retentionDays: z.number().int(),
    maxStorageBytes: z.number().int(),
    destination: z.string().min(1),
    lastRunAt: z.date().nullable(),
    nextRunAt: z.date().nullable(),
    createdBy: z.string(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type DatabaseBackupSchedule = z.infer<
    typeof databaseBackupScheduleSchema
>

export const databaseBackupScheduleCreateInputSchema = z.object({
    databaseId: z.uuid(),
    cron: z.string().min(1),
    enabled: z.boolean().default(true),
    retentionCount: z.number().int().min(1).max(365).default(7),
    retentionDays: z.number().int().min(0).max(3650).default(0),
    maxStorageBytes: z.number().int().min(0).default(0),
})
export type DatabaseBackupScheduleCreateInput = z.infer<
    typeof databaseBackupScheduleCreateInputSchema
>

export const databaseBackupExecutionSchema = z.object({
    id: z.uuid(),
    databaseId: z.uuid(),
    scheduleId: z.uuid().nullable(),
    status: backupExecutionStatusSchema,
    startedAt: z.date(),
    finishedAt: z.date().nullable(),
    sizeBytes: z.number().int(),
    storageKey: z.string().nullable(),
    /** SHA-256 (hex) of the encrypted artifact; `null` for artifacts written before it was recorded. */
    checksum: z.string().nullable(),
    encryption: z.string(),
    error: z.string().nullable(),
    prunedCount: z.number().int(),
})
export type DatabaseBackupExecution = z.infer<
    typeof databaseBackupExecutionSchema
>
