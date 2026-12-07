import z from 'zod/v4'

import {
    dockerImageSecurityScanSummarySchema,
    dockerVulnerabilityEntrySchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * One stored scan of an image, as the runtime wrote it into
 * `docker_image_security_scan_history`.
 *
 * ── WHY `cached` IS ABSENT ──────────────────────────────────────────────────
 * The stored summary has no cache flag: a history row is the scan that ran, not a replay of
 * a current one. The live stream adds `cached` when it answers from that row; the history
 * read reports the record itself.
 */
export const dockerImageSecurityScanHistorySummarySchema =
    dockerImageSecurityScanSummarySchema.omit({ cached: true })

export const dockerImageSecurityScanHistoryStatusSchema = z.enum([
    'completed',
    'error',
])

export const dockerImageSecurityScanHistoryEntrySchema = z.object({
    id: z.string().min(1),
    /** The engine image id the scan was run for. */
    imageId: z.string().min(1),
    /** The content hash that de-duplicates history rows. */
    scanHash: z.string().min(1),
    scanStatus: dockerImageSecurityScanHistoryStatusSchema,
    /** When the runtime stored the row (the history table's `created_at`). */
    scannedAt: z.string().min(1),
    /** The stored summary, or null when the row carries none we can read. */
    summary: dockerImageSecurityScanHistorySummarySchema.nullable(),
    /** The stored findings; an empty list when the row stored none. */
    findings: z.array(dockerVulnerabilityEntrySchema),
})

export const dockerImageSecurityScanHistoryQuerySchema = z.object({
    imageId: z.string().min(1),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    /** Opaque keyset cursor from the previous page's `nextCursor`. */
    cursor: z.string().min(1).optional(),
})

export const dockerImageSecurityScanHistorySchema = z.object({
    items: z.array(dockerImageSecurityScanHistoryEntrySchema),
    /** The cursor for the next page, or null when this page is the last. */
    nextCursor: z.string().nullable(),
})

const dockerImageSecurityScanHistoryOps = standard.zod(
    dockerImageSecurityScanHistorySchema,
    'dockerImageSecurityScanHistory'
)

export const dockerImageSecurityScanHistoryContract =
    dockerImageSecurityScanHistoryOps
        .list()
        .path('/history')
        .input((b) => b.query(dockerImageSecurityScanHistoryQuerySchema))
        .output(dockerImageSecurityScanHistorySchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export type DockerImageSecurityScanHistoryQueryInput = z.infer<
    typeof dockerImageSecurityScanHistoryQuerySchema
>
export type DockerImageSecurityScanHistoryEntry = z.infer<
    typeof dockerImageSecurityScanHistoryEntrySchema
>
export type DockerImageSecurityScanHistory = z.infer<
    typeof dockerImageSecurityScanHistorySchema
>
export type DockerImageSecurityScanHistorySummary = z.infer<
    typeof dockerImageSecurityScanHistorySummarySchema
>
