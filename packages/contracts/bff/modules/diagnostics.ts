import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { platformHealthViewSchema } from '@deployer/bff-contracts/modules/platform/platform-health'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'


/**
 * Support diagnostic bundles — the `/diagnostics` console screen (D08).
 *
 * A bundle is a redacted, self-describing snapshot an operator collects from
 * the BFF and hands to support: versions, a fleet inventory, recent errors,
 * the platform health roll-up, redacted configuration, recent deployments and
 * recent activity, sealed in a gzip archive with a manifest.
 *
 * ── WHY A COLLECTED SNAPSHOT AND NOT A LIVE VIEW ────────────────────────────
 * Support needs the facts as they were when the operator saw the problem, and
 * the operator may need to send them after the deployment has been restarted,
 * scaled or repaired — at which point a live read would answer a different
 * question. The bundle, its manifest and its per-section summaries are
 * therefore stored as collected; the list screen reads those stored summaries
 * without opening the archive.
 *
 * ── WHY SECTIONS CAN BE ABSENT ──────────────────────────────────────────────
 * A section is `null` in {@link diagnosticBundleSchema} iff it was not
 * collected (not requested, skipped, or unavailable when collection ran);
 * its `sections` summary says which, and why. Absence is reported, never
 * silently replaced with an empty section that looks like a successful read.
 *
 * ── WHY UPLOADS ARE A SEPARATE FACT ─────────────────────────────────────────
 * Collecting a bundle and sending it somewhere are different acts by
 * potentially different people. The bundle carries the latest upload state;
 * every attempt is also ledgered by the BFF, so a refused destination or a
 * failed send remains visible after a later attempt succeeds.
 *
 * Effective routes (router prefix `/diagnostics` plus each op's path):
 * `GET /diagnostics/list`, `POST /diagnostics/collect`,
 * `GET /diagnostics/:id`, `GET /diagnostics/:id/download`,
 * `POST /diagnostics/:id/upload`.
 */

/** The bundle/manifest format version this contract writes and reads. */
export const DIAGNOSTIC_BUNDLE_SCHEMA_VERSION = 1

/** The fixed set of sections a bundle can collect, in collection order. */
export const diagnosticSectionIdSchema = z.enum([
    'versions',
    'inventory',
    'recent-errors',
    'health',
    'config',
    'deployments',
    'activity',
])
export type DiagnosticSectionId = z.output<typeof diagnosticSectionIdSchema>

/** Whether a section produced data, was not attempted, or could not be read. */
export const diagnosticSectionStatusSchema = z.enum([
    'collected',
    'skipped',
    'unavailable',
])
export type DiagnosticSectionStatus = z.output<
    typeof diagnosticSectionStatusSchema
>

/**
 * One section's outcome, as stored with the bundle and shown in the list.
 *
 * `reason` is a safe sentence (why a section was skipped or unavailable);
 * `entries`/`byteSize` describe what the section contributed to the archive.
 */
export const diagnosticSectionSummarySchema = z.object({
    id: diagnosticSectionIdSchema,
    status: diagnosticSectionStatusSchema,
    reason: z.string().nullable(),
    entries: z.number().int().nonnegative(),
    byteSize: z.number().int().nonnegative(),
})
export type DiagnosticSectionSummary = z.output<
    typeof diagnosticSectionSummarySchema
>

/** One file inside the archive, as the manifest records it. */
export const diagnosticManifestFileSchema = z.object({
    path: z.string(),
    byteSize: z.number().int().nonnegative(),
})
export type DiagnosticManifestFile = z.output<
    typeof diagnosticManifestFileSchema
>

/**
 * The archive's self-description: enough to verify and unpack a bundle
 * without the database row that produced it.
 */
export const diagnosticManifestSchema = z.object({
    schemaVersion: z.literal(1),
    supportReference: z.string(),
    createdAt: z.string(),
    createdBy: z.string(),
    files: z.array(diagnosticManifestFileSchema),
    sections: z.array(diagnosticSectionSummarySchema),
    totalBytes: z.number().int().nonnegative(),
})
export type DiagnosticManifest = z.output<typeof diagnosticManifestSchema>

/** The collecting service's own version facts. */
export const diagnosticVersionsSectionSchema = z.object({
    service: z.literal('bff'),
    contractVersion: z.string(),
    buildVersion: z.string(),
    /** The runtime protocol version, when the runtime reported one. */
    protocolVersion: z.number().nullable(),
    nodeVersion: z.string(),
    startedAt: z.string().nullable(),
    generatedAt: z.string(),
})
export type DiagnosticVersionsSection = z.output<
    typeof diagnosticVersionsSectionSchema
>

/** One fleet node in the inventory section. */
export const diagnosticInventoryNodeSchema = z.object({
    id: z.string(),
    name: z.string().nullable(),
    status: z.string().nullable(),
})
export type DiagnosticInventoryNode = z.output<
    typeof diagnosticInventoryNodeSchema
>

/** One service in the inventory section. */
export const diagnosticInventoryServiceSchema = z.object({
    id: z.string(),
    name: z.string(),
    projectId: z.string().nullable(),
    status: z.string().nullable(),
})
export type DiagnosticInventoryService = z.output<
    typeof diagnosticInventoryServiceSchema
>

/** The fleet as the BFF could see it at collection time. */
export const diagnosticInventorySectionSchema = z.object({
    nodes: z.array(diagnosticInventoryNodeSchema),
    services: z.array(diagnosticInventoryServiceSchema),
    nodeCount: z.number().int().nonnegative(),
    serviceCount: z.number().int().nonnegative(),
})
export type DiagnosticInventorySection = z.output<
    typeof diagnosticInventorySectionSchema
>

/** One recent error line, resolved to the service it belongs to. */
export const diagnosticRecentErrorSchema = z.object({
    occurredAt: z.string(),
    level: z.string(),
    serviceId: z.string().nullable(),
    serviceName: z.string().nullable(),
    containerName: z.string().nullable(),
    stream: z.string().nullable(),
    message: z.string(),
})
export type DiagnosticRecentError = z.output<typeof diagnosticRecentErrorSchema>

/** The bounded recent-error window the collector read. */
export const diagnosticRecentErrorsSectionSchema = z.object({
    windowMinutes: z.number().int().positive(),
    /** True when more errors existed than the window returned. */
    truncated: z.boolean(),
    errors: z.array(diagnosticRecentErrorSchema),
})
export type DiagnosticRecentErrorsSection = z.output<
    typeof diagnosticRecentErrorsSectionSchema
>

/**
 * The health section is the platform roll-up itself, unchanged: the bundle
 * carries the same verdict `platform.health` reports, captured at collection
 * time, rather than a second health shape support would have to learn.
 */
export const diagnosticHealthSectionSchema = platformHealthViewSchema
export type DiagnosticHealthSection = z.output<
    typeof diagnosticHealthSectionSchema
>

/** One configuration entry; a redacted entry never carries its value. */
export const diagnosticConfigEntrySchema = z.object({
    key: z.string(),
    value: z.string().nullable(),
    redacted: z.boolean(),
    source: z.string(),
})
export type DiagnosticConfigEntry = z.output<typeof diagnosticConfigEntrySchema>

/** The redacted configuration snapshot; secrets are names without values. */
export const diagnosticConfigSectionSchema = z.object({
    entries: z.array(diagnosticConfigEntrySchema),
    redactedCount: z.number().int().nonnegative(),
})
export type DiagnosticConfigSection = z.output<
    typeof diagnosticConfigSectionSchema
>

/** One deployment outcome in the deployments section. */
export const diagnosticDeploymentOutcomeSchema = z.object({
    id: z.string(),
    serviceId: z.string().nullable(),
    environment: z.string().nullable(),
    status: z.string(),
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
})
export type DiagnosticDeploymentOutcome = z.output<
    typeof diagnosticDeploymentOutcomeSchema
>

/** The most recent deployment outcomes at collection time. */
export const diagnosticDeploymentsSectionSchema = z.object({
    deployments: z.array(diagnosticDeploymentOutcomeSchema),
})
export type DiagnosticDeploymentsSection = z.output<
    typeof diagnosticDeploymentsSectionSchema
>

/** One platform activity (audit) event in the activity section. */
export const diagnosticActivityEventSchema = z.object({
    id: z.string(),
    occurredAt: z.string(),
    actorId: z.string().nullable(),
    action: z.string(),
    resourceType: z.string().nullable(),
    resourceId: z.string().nullable(),
})
export type DiagnosticActivityEvent = z.output<
    typeof diagnosticActivityEventSchema
>

/** The most recent platform activity at collection time. */
export const diagnosticActivitySectionSchema = z.object({
    events: z.array(diagnosticActivityEventSchema),
})
export type DiagnosticActivitySection = z.output<
    typeof diagnosticActivitySectionSchema
>

/** A destination an operator can ask the BFF to upload a bundle to. */
export const diagnosticUploadDestinationSchema = z.enum(['s3', 'webhook'])
export type DiagnosticUploadDestination = z.output<
    typeof diagnosticUploadDestinationSchema
>

/** The upload state as stored on (and reported for) a bundle. */
export const diagnosticUploadStateDestinationSchema = z.enum([
    'none',
    's3',
    'webhook',
])
export type DiagnosticUploadStateDestination = z.output<
    typeof diagnosticUploadStateDestinationSchema
>

export const diagnosticUploadStateSchema = z.object({
    destination: diagnosticUploadStateDestinationSchema,
    status: z.enum(['not_attempted', 'uploaded', 'not_configured', 'failed']),
    /** A safe sentence about the last attempt; never a credential or a URL secret. */
    detail: z.string().nullable(),
    attemptedAt: z.string().nullable(),
})
export type DiagnosticUploadState = z.output<typeof diagnosticUploadStateSchema>

/**
 * A collected bundle.
 *
 * A section field is `null` iff that section was not collected — see the
 * matching entry in `sections` for whether it was skipped or unavailable.
 */
export const diagnosticBundleSchema = z.object({
    schemaVersion: z.literal(1),
    supportReference: z.string(),
    createdAt: z.string(),
    createdBy: z.string(),
    createdByLabel: z.string().nullable(),
    sections: z.array(diagnosticSectionSummarySchema),
    manifest: diagnosticManifestSchema,
    versions: diagnosticVersionsSectionSchema.nullable(),
    inventory: diagnosticInventorySectionSchema.nullable(),
    recentErrors: diagnosticRecentErrorsSectionSchema.nullable(),
    health: diagnosticHealthSectionSchema.nullable(),
    config: diagnosticConfigSectionSchema.nullable(),
    deployments: diagnosticDeploymentsSectionSchema.nullable(),
    activity: diagnosticActivitySectionSchema.nullable(),
    upload: diagnosticUploadStateSchema,
})
export type DiagnosticBundle = z.output<typeof diagnosticBundleSchema>

/**
 * The list-screen row for a bundle: the stored summaries and upload state,
 * without opening the archive. `error` is the collection failure sentence
 * for a `failed` bundle; secrets never appear in it.
 */
export const diagnosticBundleSummarySchema = z.object({
    id: z.uuid(),
    supportReference: z.string(),
    schemaVersion: z.number().int().min(1),
    status: z.enum(['ready', 'failed']),
    createdBy: z.string(),
    createdByLabel: z.string().nullable(),
    createdAt: z.string(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    sha256: z.string().nullable(),
    sections: z.array(diagnosticSectionSummarySchema),
    upload: diagnosticUploadStateSchema,
    error: z.string().nullable(),
})
export type DiagnosticBundleSummary = z.output<
    typeof diagnosticBundleSummarySchema
>

/**
 * What to collect. Absent `sections` means every section; the limits bound
 * the three windowed sections so a collection cannot grow without limit.
 */
export const diagnosticCollectInputSchema = z.object({
    sections: z.array(diagnosticSectionIdSchema).min(1).max(7).optional(),
    errorLimit: z.number().int().min(1).max(500).default(100),
    deploymentLimit: z.number().int().min(1).max(100).default(20),
    activityLimit: z.number().int().min(1).max(100).default(20),
})
export type DiagnosticCollectInput = z.input<
    typeof diagnosticCollectInputSchema
>
export type DiagnosticCollect = z.output<typeof diagnosticCollectInputSchema>

/** Newest first; one screen's worth of bundles, not an export. */
export const diagnosticListQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type DiagnosticListQuery = z.output<typeof diagnosticListQuerySchema>

export const diagnosticListOutputSchema = z.object({
    bundles: z.array(diagnosticBundleSummarySchema),
    generatedAt: z.string(),
})
export type DiagnosticListOutput = z.output<typeof diagnosticListOutputSchema>

export const diagnosticBundleOutputSchema = z.object({
    bundle: diagnosticBundleSchema,
    summary: diagnosticBundleSummarySchema,
})
export type DiagnosticBundleOutput = z.output<
    typeof diagnosticBundleOutputSchema
>

/** The archive bytes, base64-encoded for the JSON transport. */
export const diagnosticDownloadOutputSchema = z.object({
    bundleId: z.uuid(),
    supportReference: z.string(),
    filename: z.string(),
    contentType: z.literal('application/gzip'),
    content: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    sha256: z.string().nullable(),
})
export type DiagnosticDownloadOutput = z.output<
    typeof diagnosticDownloadOutputSchema
>

export const diagnosticUploadInputBodySchema = z.object({
    destination: diagnosticUploadDestinationSchema,
})
export type DiagnosticUploadInputBody = z.input<
    typeof diagnosticUploadInputBodySchema
>

export const diagnosticUploadResultOutputSchema = z.object({
    bundle: diagnosticBundleSummarySchema,
    destination: diagnosticUploadDestinationSchema,
    status: z.enum(['uploaded', 'not_configured', 'failed']),
    /** A safe sentence about the attempt; never a credential or a URL secret. */
    detail: z.string().nullable(),
    attemptedAt: z.string(),
})
export type DiagnosticUploadResultOutput = z.output<
    typeof diagnosticUploadResultOutputSchema
>

const bundleId = z.uuid()
const listOps = standard.zod(diagnosticListOutputSchema, 'diagnosticsList')
const collectOps = standard.zod(
    diagnosticBundleOutputSchema,
    'diagnosticsCollect'
)
const getOps = standard.zod(diagnosticBundleOutputSchema, 'diagnosticsGet')
const downloadOps = standard.zod(
    diagnosticDownloadOutputSchema,
    'diagnosticsDownload'
)
const uploadOps = standard.zod(
    diagnosticUploadResultOutputSchema,
    'diagnosticsUpload'
)

/** Newest first, with each bundle's stored summaries and upload state. */
export const diagnosticsListContract = listOps
    .list()
    .path('/list')
    .input((b) => b.query(diagnosticListQuerySchema))
    .output(diagnosticListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Collect a new bundle from the requested sections and store it. */
export const diagnosticsCollectContract = collectOps
    .create()
    .path('/collect')
    .input((b) => b.body(diagnosticCollectInputSchema))
    .output(diagnosticBundleOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One stored bundle, with the sections that were collected. */
export const diagnosticsGetContract = getOps
    .read({ idFieldName: 'id', idSchema: bundleId })
    .input((b) => b.params((p) => p`/${p('id', bundleId)}`))
    .output(diagnosticBundleOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The stored gzip archive for one bundle. */
export const diagnosticsDownloadContract = downloadOps
    .read({ idFieldName: 'id', idSchema: bundleId })
    .input((b) => b.params((p) => p`/${p('id', bundleId)}/download`))
    .output(diagnosticDownloadOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Send one stored bundle to the requested destination and ledger the attempt. */
export const diagnosticsUploadContract = uploadOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', bundleId)}/upload`)
            .body(diagnosticUploadInputBodySchema)
    )
    .output(diagnosticUploadResultOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const diagnosticsContract = oc
    .meta(openapi({ tags: ['Diagnostics'], prefix: '/diagnostics' }))
    .router({
        list: diagnosticsListContract,
        collect: diagnosticsCollectContract,
        get: diagnosticsGetContract,
        download: diagnosticsDownloadContract,
        upload: diagnosticsUploadContract,
    })

export type DiagnosticsContract = typeof diagnosticsContract
