import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const digestSchema = z.string().regex(/^[0-9a-f]{64}$/)

export const runtimeAuditBrokenReasonSchema = z.enum([
    'seq-gap',
    'prev-link',
    'hash-mismatch',
    'checkpoint-digest',
    'checkpoint-head',
    'checkpoint-order',
    'anchor-missing',
    'anchor-mismatch',
])

export const runtimeAuditCheckpointSchema = z.object({
    id: z.number().int().nonnegative(),
    headSeq: z.number().int().nonnegative(),
    headHash: digestSchema,
    digest: digestSchema,
    createdAt: z.number().int().nonnegative(),
})
export type RuntimeAuditCheckpointWire = z.output<
    typeof runtimeAuditCheckpointSchema
>

export const runtimeAuditVerificationSchema = z.object({
    nodeId: z.string().min(1),
    ok: z.boolean(),
    checked: z.number().int().nonnegative(),
    headSeq: z.number().int().nonnegative(),
    headHash: digestSchema,
    firstBroken: z
        .object({
            seq: z.number().int().nonnegative(),
            reason: runtimeAuditBrokenReasonSchema,
        })
        .nullable(),
})
export type RuntimeAuditVerificationWire = z.output<
    typeof runtimeAuditVerificationSchema
>

export const runtimeAuditCheckpointsSchema = z.object({
    nodeId: z.string().min(1),
    checkpoints: z.array(runtimeAuditCheckpointSchema),
})
export type RuntimeAuditCheckpointsWire = z.output<
    typeof runtimeAuditCheckpointsSchema
>

export const runtimeAuditCheckpointCreatedSchema = z.object({
    nodeId: z.string().min(1),
    checkpoint: runtimeAuditCheckpointSchema,
})
export type RuntimeAuditCheckpointCreatedWire = z.output<
    typeof runtimeAuditCheckpointCreatedSchema
>

export const runtimeAuditExportSchema = z.object({
    nodeId: z.string().min(1),
    jsonl: z.string(),
    contentHash: digestSchema,
    eventCount: z.number().int().nonnegative(),
    firstSeq: z.number().int().positive().nullable(),
    lastSeq: z.number().int().positive().nullable(),
})
export type RuntimeAuditExportWire = z.output<typeof runtimeAuditExportSchema>

export const runtimeAuditRetentionStatsSchema = z.object({
    nodeId: z.string().min(1),
    eventCount: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
    oldestSeq: z.number().int().positive().nullable(),
    newestSeq: z.number().int().positive().nullable(),
    oldestOccurredAt: z.number().int().nonnegative().nullable(),
    newestOccurredAt: z.number().int().nonnegative().nullable(),
    checkpointCount: z.number().int().nonnegative(),
    prunedCount: z.number().int().nonnegative(),
})
export type RuntimeAuditRetentionStatsWire = z.output<
    typeof runtimeAuditRetentionStatsSchema
>

export const runtimeAuditApplyRetentionInputSchema = z.object({
    maxAgeMs: z.number().int().positive().nullable().optional(),
    maxEvents: z.number().int().positive().nullable().optional(),
    maxBytes: z.number().int().positive().nullable().optional(),
    dryRun: z.boolean().optional(),
})
export type RuntimeAuditApplyRetentionInput = z.output<
    typeof runtimeAuditApplyRetentionInputSchema
>

export const runtimeAuditRetentionReasonSchema = z.enum([
    'chain_invalid',
    'no_anchored_checkpoint',
    'nothing_to_prune',
])

export const runtimeAuditApplyRetentionResultSchema = z.object({
    nodeId: z.string().min(1),
    ok: z.boolean(),
    pruned: z.number().int().nonnegative(),
    prunedThroughSeq: z.number().int().positive().nullable(),
    retained: z.number().int().nonnegative(),
    reason: runtimeAuditRetentionReasonSchema.nullable(),
})
export type RuntimeAuditApplyRetentionResultWire = z.output<
    typeof runtimeAuditApplyRetentionResultSchema
>

const verifyOps = standard.zod(
    runtimeAuditVerificationSchema,
    'runtimeAuditVerify'
)
const createCheckpointOps = standard.zod(
    runtimeAuditCheckpointCreatedSchema,
    'runtimeAuditCheckpointCreate'
)
const listCheckpointsOps = standard.zod(
    runtimeAuditCheckpointsSchema,
    'runtimeAuditCheckpoints'
)
const exportOps = standard.zod(runtimeAuditExportSchema, 'runtimeAuditExport')
const statsOps = standard.zod(
    runtimeAuditRetentionStatsSchema,
    'runtimeAuditRetentionStats'
)
const applyOps = standard.zod(
    runtimeAuditApplyRetentionResultSchema,
    'runtimeAuditRetentionApply'
)

/** Verify the node-local hash chain + checkpoint anchors. Admin door only. */
export const runtimeAuditVerifyContract = verifyOps
    .create()
    .path('/runtime-audit/verify')
    .input(z.object({}))
    .output(runtimeAuditVerificationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Create a checkpoint at the current chain head. Admin door only. */
export const runtimeAuditCreateCheckpointContract = createCheckpointOps
    .create()
    .path('/runtime-audit/checkpoints')
    .input(z.object({}))
    .output(runtimeAuditCheckpointCreatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAuditListCheckpointsContract = listCheckpointsOps
    .list()
    .path('/runtime-audit/checkpoints')
    .input(z.object({}))
    .output(runtimeAuditCheckpointsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Ordered JSONL export (no trailing newline) with its SHA-256 content hash. Admin door only. */
export const runtimeAuditExportContract = exportOps
    .create()
    .path('/runtime-audit/export')
    .input(z.object({}))
    .output(runtimeAuditExportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAuditRetentionStatsContract = statsOps
    .list()
    .path('/runtime-audit/retention/stats')
    .input(z.object({}))
    .output(runtimeAuditRetentionStatsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Prune anchored audit segments only; unanchored segments are never deleted. Admin door only. */
export const runtimeAuditRetentionApplyContract = applyOps
    .create()
    .path('/runtime-audit/retention/apply')
    .input((b) => b.body(runtimeAuditApplyRetentionInputSchema))
    .output(runtimeAuditApplyRetentionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAuditContract = oc.router({
    verify: runtimeAuditVerifyContract,
    createCheckpoint: runtimeAuditCreateCheckpointContract,
    listCheckpoints: runtimeAuditListCheckpointsContract,
    exportJsonl: runtimeAuditExportContract,
    retentionStats: runtimeAuditRetentionStatsContract,
    applyRetention: runtimeAuditRetentionApplyContract,
})
