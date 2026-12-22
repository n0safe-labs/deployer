import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * PROJECT-WIDE TIME MACHINE CONTRACT (I05-5).
 *
 * Standalone module: it is deliberately NOT re-exported from the project
 * package's index yet; the primary wires it into the service router/BFF when
 * applying the bundle integration snippets. Procedures:
 *
 *  - capture / list / get: persisted whole-project redacted snapshots;
 *  - diff: live state against a snapshot id or a timestamp T (no effects);
 *  - restorePreview: exact field diff + skipped secrets, no writes;
 *  - restore: confirmed restore through the transactional project writer,
 *    pre-captures a `pre_restore` snapshot, and records a restore point;
 *  - restorePoints: the durable restore attempt ledger (audit read).
 */

export const projectSnapshotSourceSchema = z.enum([
    'manual',
    'scheduled',
    'config_write',
    'restore',
    'pre_restore',
])
export type ProjectSnapshotSource = z.infer<typeof projectSnapshotSourceSchema>

export const projectSnapshotSummarySchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    capturedAt: z.iso.datetime(),
    source: projectSnapshotSourceSchema,
    snapshotHash: z.string().min(1),
    parentSnapshotId: z.uuid().nullable(),
    actorId: z.string().nullable(),
    note: z.string().nullable(),
    createdAt: z.iso.datetime(),
})
export type ProjectSnapshotSummary = z.infer<
    typeof projectSnapshotSummarySchema
>

export const projectSnapshotViewSchema = projectSnapshotSummarySchema.extend({
    snapshot: z.record(z.string(), z.unknown()),
})
export type ProjectSnapshotView = z.infer<typeof projectSnapshotViewSchema>

export const projectSnapshotDiffChangeSchema = z.object({
    path: z.string(),
    kind: z.enum(['added', 'removed', 'changed']),
    redacted: z.boolean(),
    before: z.unknown(),
    after: z.unknown(),
})
export type ProjectSnapshotDiffChange = z.infer<
    typeof projectSnapshotDiffChangeSchema
>

export const projectSnapshotDiffKeySchema = z.object({
    key: z.string(),
    kind: z.enum(['added', 'removed', 'changed']),
})

export const projectSnapshotSectionCountsSchema = z.record(
    z.string(),
    z.number().int().nonnegative()
)

export const projectSnapshotCaptureResultSchema = z.object({
    snapshot: projectSnapshotViewSchema,
    redactedPaths: z.array(z.string()),
    sectionCounts: projectSnapshotSectionCountsSchema,
})
export type ProjectSnapshotCaptureResult = z.infer<
    typeof projectSnapshotCaptureResultSchema
>

export const projectSnapshotListInputSchema = z.object({
    projectId: z.uuid(),
    limit: z.number().int().min(1).max(200).default(50),
})
export const projectSnapshotListResultSchema = z.object({
    snapshots: z.array(projectSnapshotViewSchema),
})

export const projectSnapshotGetInputSchema = z.object({
    projectId: z.uuid(),
    snapshotId: z.uuid(),
})

export const projectSnapshotDiffInputSchema = z
    .object({
        projectId: z.uuid(),
        snapshotId: z.uuid().optional(),
        /** ISO timestamp: resolves the newest snapshot captured at or before T. */
        at: z.iso.datetime().optional(),
    })
    .refine(
        (input) =>
            (input.snapshotId === undefined) !== (input.at === undefined),
        { message: 'provide exactly one of snapshotId or at' }
    )

export const projectSnapshotDiffResultSchema = z.object({
    snapshot: projectSnapshotViewSchema,
    currentSnapshotHash: z.string().min(1),
    changes: z.array(projectSnapshotDiffChangeSchema),
    keys: z.array(projectSnapshotDiffKeySchema),
    sectionCounts: projectSnapshotSectionCountsSchema,
    skippedSecrets: z.array(z.string()),
    unchanged: z.boolean(),
})
export type ProjectSnapshotDiffResult = z.infer<
    typeof projectSnapshotDiffResultSchema
>

export const projectSnapshotDegradedSchema = z.object({
    surface: z.string(),
    reason: z.string(),
})

export const projectSnapshotPreviewResultSchema = z.object({
    snapshot: projectSnapshotViewSchema,
    changes: z.array(projectSnapshotDiffChangeSchema),
    keys: z.array(projectSnapshotDiffKeySchema),
    sectionCounts: projectSnapshotSectionCountsSchema,
    skippedSecrets: z.array(z.string()),
    unchanged: z.boolean(),
    degraded: z.array(projectSnapshotDegradedSchema),
})
export type ProjectSnapshotPreviewResult = z.infer<
    typeof projectSnapshotPreviewResultSchema
>

export const projectSnapshotRestoreInputSchema = z.object({
    projectId: z.uuid(),
    snapshotId: z.uuid(),
    /** A restore is irreversible config write; false/missing is refused typed. */
    confirm: z.boolean().default(false),
})
export type ProjectSnapshotRestoreInput = z.infer<
    typeof projectSnapshotRestoreInputSchema
>

export const projectRestorePointStatusSchema = z.enum([
    'planned',
    'previewed',
    'running',
    'completed',
    'failed',
    'rolled_back',
])
export type ProjectRestorePointStatus = z.infer<
    typeof projectRestorePointStatusSchema
>

export const projectRestorePointSummarySchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    snapshotId: z.uuid(),
    preRestoreSnapshotId: z.uuid().nullable(),
    targetTime: z.iso.datetime(),
    status: projectRestorePointStatusSchema,
    targetHash: z.string().nullable(),
    applied: z.record(z.string(), z.unknown()).nullable(),
    verification: z.record(z.string(), z.unknown()).nullable(),
    refusalCode: z.string().nullable(),
    refusalReason: z.string().nullable(),
    error: z.string().nullable(),
    requestedBy: z.string(),
    confirmedBy: z.string().nullable(),
    startedAt: z.iso.datetime().nullable(),
    completedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type ProjectRestorePointSummary = z.infer<
    typeof projectRestorePointSummarySchema
>

export const projectSnapshotRestoreResultSchema = z.object({
    restorePoint: projectRestorePointSummarySchema,
    snapshot: projectSnapshotViewSchema,
    preRestoreSnapshotId: z.uuid().nullable(),
    skippedSecrets: z.array(z.string()),
    applied: z.record(z.string(), z.number().int().nonnegative()),
    skippedRemovals: z.array(z.string()),
    appliedAt: z.iso.datetime(),
    changes: z.array(projectSnapshotDiffChangeSchema),
    keys: z.array(projectSnapshotDiffKeySchema),
    verification: z.record(z.string(), z.unknown()),
})
export type ProjectSnapshotRestoreResult = z.infer<
    typeof projectSnapshotRestoreResultSchema
>

export const projectRestorePointsInputSchema = z.object({
    projectId: z.uuid(),
    limit: z.number().int().min(1).max(200).default(50),
})
export const projectRestorePointsResultSchema = z.object({
    restorePoints: z.array(projectRestorePointSummarySchema),
})

// ─── Procedures ─────────────────────────────────────────────────────────────

const captureOps = standard.zod(
    projectSnapshotCaptureResultSchema,
    'projectSnapshotCapture'
)
export const projectSnapshotCaptureContract = captureOps
    .create()
    .summary('Capture a persisted redacted whole-project snapshot (admin)')
    .path('/projects/config-history/capture')
    .input((b) =>
        b.body(
            z.object({
                projectId: z.uuid(),
                source: z
                    .enum(['manual', 'scheduled', 'config_write'])
                    .default('manual'),
                note: z.string().trim().max(500).nullable().optional(),
            })
        )
    )
    .output(projectSnapshotCaptureResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const listOps = standard.zod(
    projectSnapshotListResultSchema,
    'projectSnapshotList'
)
export const projectSnapshotListContract = listOps
    .create()
    .summary('List project snapshots, newest first')
    .path('/projects/config-history/list')
    .input((b) => b.body(projectSnapshotListInputSchema))
    .output(projectSnapshotListResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const getOps = standard.zod(
    projectSnapshotCaptureResultSchema,
    'projectSnapshotGet'
)
export const projectSnapshotGetContract = getOps
    .create()
    .summary('Read one persisted project snapshot (redacted)')
    .path('/projects/config-history/get')
    .input((b) => b.body(projectSnapshotGetInputSchema))
    .output(projectSnapshotCaptureResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const diffOps = standard.zod(
    projectSnapshotDiffResultSchema,
    'projectSnapshotDiff'
)
export const projectSnapshotDiffContract = diffOps
    .create()
    .summary(
        'Diff live project config against a snapshot id or timestamp T (no effects)'
    )
    .path('/projects/config-history/diff')
    .input((b) => b.body(projectSnapshotDiffInputSchema))
    .output(projectSnapshotDiffResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const previewOps = standard.zod(
    projectSnapshotPreviewResultSchema,
    'projectSnapshotPreview'
)
export const projectSnapshotPreviewContract = previewOps
    .create()
    .summary(
        'Preview restoring a snapshot: changes, keys and skipped secrets (no writes)'
    )
    .path('/projects/config-history/restore/preview')
    .input((b) => b.body(projectSnapshotGetInputSchema))
    .output(projectSnapshotPreviewResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const restoreOps = standard.zod(
    projectSnapshotRestoreResultSchema,
    'projectSnapshotRestore'
)
export const projectSnapshotRestoreContract = restoreOps
    .create()
    .summary(
        'Restore a snapshot (requires confirm: true; secrets left live/redacted)'
    )
    .path('/projects/config-history/restore')
    .input((b) => b.body(projectSnapshotRestoreInputSchema))
    .output(projectSnapshotRestoreResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const restorePointsOps = standard.zod(
    projectRestorePointsResultSchema,
    'projectRestorePoints'
)
export const projectRestorePointsContract = restorePointsOps
    .create()
    .summary('List durable restore-point attempts for a project')
    .path('/projects/config-history/restore-points')
    .input((b) => b.body(projectRestorePointsInputSchema))
    .output(projectRestorePointsResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectTimeMachineContract = oc.router({
    capture: projectSnapshotCaptureContract,
    list: projectSnapshotListContract,
    get: projectSnapshotGetContract,
    diff: projectSnapshotDiffContract,
    previewRestore: projectSnapshotPreviewContract,
    restore: projectSnapshotRestoreContract,
    restorePoints: projectRestorePointsContract,
})
export type ProjectTimeMachineContract = typeof projectTimeMachineContract
