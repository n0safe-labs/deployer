import z from 'zod/v4'

/**
 * Scheduled service-volume backups (G09 F4).
 *
 * One persisted cron schedule per (service, volume). Each due tick invokes the
 * existing VolumeBackup service (encrypted tar into the platform backup volume
 * with the optional S3 copies) and writes an append-only run ledger row before
 * the side effect so a failed/refused run is visible, never a fake success.
 */
export const serviceVolumeBackupScheduleStatusSchema = z.enum([
    'running',
    'succeeded',
    'failed',
])
export type ServiceVolumeBackupScheduleStatus = z.output<
    typeof serviceVolumeBackupScheduleStatusSchema
>

export const serviceVolumeBackupScheduleSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    volumeName: z.string().min(1).max(255),
    cron: z.string().min(1).max(120),
    enabled: z.boolean(),
    retention: z.number().int().min(1).max(100),
    lastRunAt: z.date().nullable(),
    nextRunAt: z.date().nullable(),
    lastStatus: serviceVolumeBackupScheduleStatusSchema.nullable(),
    lastError: z.string().nullable(),
    createdBy: z.string(),
    updatedBy: z.string(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type ServiceVolumeBackupSchedule = z.output<
    typeof serviceVolumeBackupScheduleSchema
>

export const serviceVolumeBackupScheduleListSchema = z.object({
    data: z.array(serviceVolumeBackupScheduleSchema),
})
export type ServiceVolumeBackupScheduleList = z.output<
    typeof serviceVolumeBackupScheduleListSchema
>

export const serviceVolumeBackupScheduleCreateInputSchema = z.object({
    serviceId: z.uuid(),
    volumeName: z.string().min(1).max(255),
    cron: z.string().min(1).max(120),
    enabled: z.boolean().default(true),
    retention: z.number().int().min(1).max(100).default(7),
})
export type ServiceVolumeBackupScheduleCreateInput = z.input<
    typeof serviceVolumeBackupScheduleCreateInputSchema
>

export const serviceVolumeBackupScheduleUpdateInputSchema = z.object({
    cron: z.string().min(1).max(120).optional(),
    enabled: z.boolean().optional(),
    retention: z.number().int().min(1).max(100).optional(),
})
export type ServiceVolumeBackupScheduleUpdateInput = z.input<
    typeof serviceVolumeBackupScheduleUpdateInputSchema
>

export const serviceVolumeBackupRunStatusSchema = z.enum([
    'running',
    'succeeded',
    'failed',
])
export type ServiceVolumeBackupRunStatus = z.output<
    typeof serviceVolumeBackupRunStatusSchema
>

export const serviceVolumeBackupRunSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid().nullable(),
    serviceId: z.uuid(),
    volumeName: z.string().min(1),
    trigger: z.enum(['scheduled', 'manual']),
    status: serviceVolumeBackupRunStatusSchema,
    backupId: z.uuid().nullable(),
    sizeBytes: z.number().int().nonnegative(),
    error: z.string().nullable(),
    startedAt: z.date(),
    finishedAt: z.date().nullable(),
})
export type ServiceVolumeBackupRun = z.output<
    typeof serviceVolumeBackupRunSchema
>

export const serviceVolumeBackupRunListSchema = z.object({
    data: z.array(serviceVolumeBackupRunSchema),
})
export type ServiceVolumeBackupRunList = z.output<
    typeof serviceVolumeBackupRunListSchema
>

export const serviceVolumeBackupScheduleRunResultSchema = z.object({
    schedule: serviceVolumeBackupScheduleSchema,
    run: serviceVolumeBackupRunSchema,
})
export type ServiceVolumeBackupScheduleRunResult = z.output<
    typeof serviceVolumeBackupScheduleRunResultSchema
>

export const serviceVolumeBackupScheduleDeleteResultSchema = z.object({
    success: z.literal(true),
    id: z.uuid(),
    message: z.string(),
})
export type ServiceVolumeBackupScheduleDeleteResult = z.output<
    typeof serviceVolumeBackupScheduleDeleteResultSchema
>
