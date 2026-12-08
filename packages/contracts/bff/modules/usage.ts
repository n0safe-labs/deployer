import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Usage — screen-shaped procedures for the dashboard's `/settings/usage` screen.
 *
 * ── WHAT THE SCREEN READS ───────────────────────────────────────────────────
 * Consumption   identity's deployment analytics for the chosen window: the per-day
 *               release series, its total, and the per-project breakdown
 * Reports       identity's stored reports (list, generate, delete, download)
 * Schedules     identity's report configurations (list, create, pause/resume, delete)
 *
 * ── WHY MOST FIGURES ARE NULL, NOT ZERO ─────────────────────────────────────
 * Identity measures deployments and the host's CURRENT resource reading. It records no
 * CPU-hour, memory-hour or outbound-traffic history, and it attributes no disk usage to
 * a project. A `null` says "no source records this"; a `0` would say "this platform
 * consumed nothing", which is a different (and false) claim. The screen renders null as
 * "Not reported".
 *
 * ── WHY `notChecked` AND `denied` ARE TWO LISTS ─────────────────────────────
 * A source that failed and a source this caller may not read have different next steps
 * ("try again" against "ask an administrator"). Both leave their blocks empty, and
 * neither is ever drawn as a healthy zero.
 *
 * ── WHY A REPORT HAS NO KIND ───────────────────────────────────────────────
 * Identity stores what a report contains (its sections), not a screen-level category, so
 * a stored report carries its own `name` and no invented `kind`. The generate action
 * still asks for one; that choice selects the sections to build.
 *
 * Every exported symbol is prefixed `usage…`: `index.ts` re-exports every module with
 * `export *`.
 */

// ─── Window and provenance ──────────────────────────────────────────────────

export const usageRangeSchema = z.enum(['7d', '30d', '90d'])
export type UsageRange = z.output<typeof usageRangeSchema>

/** The sources this screen reads. A failed one is `notChecked`, a refused one `denied`. */
export const usageSourceSchema = z.enum(['deployments', 'reports', 'schedules'])
export type UsageSource = z.output<typeof usageSourceSchema>

/** One series, oldest first. `times[i]` belongs to `values[i]`. */
export const usageSeriesSchema = z.object({
    times: z.array(z.string()),
    values: z.array(z.number()),
})
export type UsageSeries = z.output<typeof usageSeriesSchema>

/** The figures the Consumption panel states. `null` means no source records it. */
export const usageFiguresSchema = z.object({
    cpuHours: z.number().nullable(),
    memoryGibHours: z.number().nullable(),
    egressBytes: z.number().nullable(),
    releases: z.number().nullable(),
})
export type UsageFigures = z.output<typeof usageFiguresSchema>

/** One row of the by-group table. Only releases and rollbacks have a source today. */
export const usageGroupRowSchema = z.object({
    /** The group's key as identity folds it: the project name. */
    key: z.string(),
    name: z.string(),
    cpuHours: z.number().nullable(),
    memoryGibHours: z.number().nullable(),
    storageBytes: z.number().nullable(),
    egressBytes: z.number().nullable(),
    releases: z.number().nullable(),
    rollbacks: z.number(),
})
export type UsageGroupRow = z.output<typeof usageGroupRowSchema>

// ─── Reports ────────────────────────────────────────────────────────────────

export const usageReportKindSchema = z.enum(['usage', 'deployments', 'audit'])
export type UsageReportKind = z.output<typeof usageReportKindSchema>

export const usageReportFormatSchema = z.enum(['csv', 'json', 'pdf'])
export type UsageReportFormat = z.output<typeof usageReportFormatSchema>

export const usageReportStatusSchema = z.enum([
    'pending',
    'generating',
    'completed',
    'failed',
])
export type UsageReportStatus = z.output<typeof usageReportStatusSchema>

export const usageReportSchema = z.object({
    id: z.string(),
    name: z.string(),
    status: usageReportStatusSchema,
    /** `pdf` is legacy: generation no longer accepts it, but a stored row still names it. */
    format: usageReportFormatSchema,
    /** Null while the report has not finished, or when the producer recorded no size. */
    sizeBytes: z.number().nullable(),
    /** When it was generated; null while it is still running. */
    createdAt: z.string().nullable(),
    periodStart: z.string(),
    periodEnd: z.string(),
})
export type UsageReport = z.output<typeof usageReportSchema>

/** The handle a generation answers: the stored row is read back with the screen. */
export const usageReportGeneratedSchema = z.object({
    reportId: z.string(),
    status: usageReportStatusSchema,
    message: z.string(),
})
export type UsageReportGenerated = z.output<typeof usageReportGeneratedSchema>

/** The file behind a completed report, ready for the browser to save. */
export const usageReportFileSchema = z.object({
    filename: z.string(),
    mediaType: z.string(),
    text: z.string(),
})
export type UsageReportFile = z.output<typeof usageReportFileSchema>

// ─── Schedules (report configurations) ──────────────────────────────────────

export const usageScheduleCadenceSchema = z.enum(['daily', 'weekly', 'monthly'])
export type UsageScheduleCadence = z.output<typeof usageScheduleCadenceSchema>

/** The outcome of one scheduled run, as the ledger records it. */
export const usageScheduleDeliverySchema = z.object({
    status: z.enum(['delivered', 'failed']),
    /** When the delivery succeeded, or the failed attempt's time. */
    at: z.string(),
    periodStart: z.string(),
    periodEnd: z.string(),
    recipients: z.array(z.string()),
    format: z.string(),
    error: z.string().nullable(),
})
export type UsageScheduleDelivery = z.output<typeof usageScheduleDeliverySchema>

export const usageScheduleSchema = z.object({
    id: z.string(),
    name: z.string(),
    /** Derived from the metrics the configuration selects; null when it selects none we know. */
    kind: usageReportKindSchema.nullable(),
    /** Null when the schedule is paused (`none`), so the screen says "paused", not `none`. */
    cadence: usageScheduleCadenceSchema.nullable(),
    enabled: z.boolean(),
    recipients: z.array(z.string()),
    /** The file format a delivery renders. CSV unless the schedule declared PDF. */
    format: usageReportFormatSchema.nullable(),
    /** The newest delivery attempt, or null when the schedule has not run yet. */
    lastDelivery: usageScheduleDeliverySchema.nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type UsageSchedule = z.output<typeof usageScheduleSchema>

// ─── The screen read ────────────────────────────────────────────────────────

export const usageScreenSchema = z.object({
    range: usageRangeSchema,
    figures: usageFiguresSchema,
    series: z.object({
        cpu: usageSeriesSchema.nullable(),
        memory: usageSeriesSchema.nullable(),
        egress: usageSeriesSchema.nullable(),
        releases: usageSeriesSchema.nullable(),
    }),
    groups: z.array(usageGroupRowSchema),
    reports: z.array(usageReportSchema),
    schedules: z.array(usageScheduleSchema),
    /** Sources that did not answer: their blocks are empty, not healthy. */
    notChecked: z.array(usageSourceSchema),
    /** Sources this caller may not read. */
    denied: z.array(usageSourceSchema),
    generatedAt: z.string(),
})
export type UsageScreen = z.output<typeof usageScreenSchema>

export const usageQuerySchema = z.object({
    range: usageRangeSchema.default('30d'),
})

// ─── Inputs ─────────────────────────────────────────────────────────────────

export const usageReportGenerateInputSchema = z.object({
    kind: usageReportKindSchema,
    range: usageRangeSchema,
    format: z.enum(['csv', 'json']),
})

export const usageReportIdInputSchema = z.object({
    reportId: z.string().min(1),
})

export const usageScheduleCreateInputSchema = z.object({
    kind: usageReportKindSchema,
    cadence: z.enum(['weekly', 'monthly']),
    recipient: z.email(),
    /** CSV is the default; PDF goes through the declared report renderer. */
    format: z.enum(['csv', 'pdf']).default('csv'),
})

/**
 * Pause (`enabled: false`) or resume. Identity stores `none` for a paused configuration and
 * loses the cadence it had, so a resume names the cadence to use.
 */
export const usageScheduleUpdateInputSchema = z.object({
    id: z.string().min(1),
    enabled: z.boolean(),
    cadence: z.enum(['weekly', 'monthly']).optional(),
})

export const usageScheduleIdInputSchema = z.object({
    id: z.string().min(1),
})

export const usageReportDeletedSchema = z.object({
    deleted: z.boolean(),
})

export const usageScheduleDeletedSchema = z.object({
    deleted: z.boolean(),
})

// ─── Procedures ─────────────────────────────────────────────────────────────

const usageOps = standard.zod(usageScreenSchema, 'usageGet')
const reportGenerateOps = standard.zod(
    usageReportGeneratedSchema,
    'usageReportGenerate'
)
const reportDeleteOps = standard.zod(
    usageReportDeletedSchema,
    'usageReportDelete'
)
const reportFileOps = standard.zod(usageReportFileSchema, 'usageReportFile')
const scheduleCreateOps = standard.zod(
    usageScheduleSchema,
    'usageScheduleCreate'
)
const scheduleUpdateOps = standard.zod(
    usageScheduleSchema,
    'usageScheduleUpdate'
)
const scheduleDeleteOps = standard.zod(
    usageScheduleDeletedSchema,
    'usageScheduleDelete'
)

/** Consumption, by-group, reports and schedules in one round trip. */
export const usageGetContract = usageOps
    .list()
    .path('/usage')
    .input((input) => input.query(usageQuerySchema))
    .output(usageScreenSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Build a report over the chosen window. It is stored and appears in the list. */
export const usageReportGenerateContract = reportGenerateOps
    .create()
    .path('/usage/reports/generate')
    .input((b) => b.body(usageReportGenerateInputSchema))
    .output(usageReportGeneratedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Remove a stored report. */
export const usageReportDeleteContract = reportDeleteOps
    .create()
    .path('/usage/reports/delete')
    .input((b) => b.body(usageReportIdInputSchema))
    .output(usageReportDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The bytes of a completed report. Refused while it has not finished. */
export const usageReportFileContract = reportFileOps
    .create()
    .path('/usage/reports/file')
    .input((b) => b.body(usageReportIdInputSchema))
    .output(usageReportFileSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Schedule one report for one address. */
export const usageScheduleCreateContract = scheduleCreateOps
    .create()
    .path('/usage/schedules/create')
    .input((b) => b.body(usageScheduleCreateInputSchema))
    .output(usageScheduleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Pause or resume a schedule. */
export const usageScheduleUpdateContract = scheduleUpdateOps
    .create()
    .path('/usage/schedules/update')
    .input((b) => b.body(usageScheduleUpdateInputSchema))
    .output(usageScheduleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Remove a schedule. Reports already built stay in the list. */
export const usageScheduleDeleteContract = scheduleDeleteOps
    .create()
    .path('/usage/schedules/delete')
    .input((b) => b.body(usageScheduleIdInputSchema))
    .output(usageScheduleDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const usageContract = oc.router({
    get: usageGetContract,
    reportGenerate: usageReportGenerateContract,
    reportDelete: usageReportDeleteContract,
    reportFile: usageReportFileContract,
    scheduleCreate: usageScheduleCreateContract,
    scheduleUpdate: usageScheduleUpdateContract,
    scheduleDelete: usageScheduleDeleteContract,
})
