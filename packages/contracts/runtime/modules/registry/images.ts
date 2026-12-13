import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { buildArtifactSchema } from '../builds'

/**
 * C05 / FEAT-041 — the project's registry images, tags, digests and scans.
 *
 * ── WHAT IS REAL HERE ───────────────────────────────────────────────────────
 * The repository list starts from the build ledger (`docker_image_sboms` joined
 * to `services`), then the runtime asks the REGISTRY for each repository's tags
 * and manifests. A registry that cannot list (unreachable, forbidden, no
 * credential) is `registryError` with the ledger rows marked `resolved: false`;
 * a repository list is never invented and a missing tag is never a Claude
 * success.
 *
 * ── WHY NO `_catalog` CALL ──────────────────────────────────────────────────
 * The OCI `_catalog` endpoint is optional and Docker Hub does not implement it.
 * Listing tags for the repositories this project actually built works on every
 * registry, so the project surface never depends on `_catalog`.
 *
 * The vulnerability summary is the EXISTING scanner's stored verdict
 * (`docker_image_security_scans`), never a fresh scan and never a guessed
 * severity. An unscanned digest is `status: 'unavailable'` with the exact
 * `trivy` command an operator can run.
 *
 * Every exported symbol is prefixed `projectRegistry…`.
 */

// ─── Scans ───────────────────────────────────────────────────────────────────

export const projectVulnerabilitySummarySchema = z.object({
    status: z.enum(['scanned', 'unavailable']),
    scanner: z.string().nullable(),
    scannedAt: z.string().nullable(),
    counts: z.object({
        critical: z.number().int().nonnegative(),
        high: z.number().int().nonnegative(),
        medium: z.number().int().nonnegative(),
        low: z.number().int().nonnegative(),
        unknown: z.number().int().nonnegative(),
    }),
    /** The scanner's findings, bounded by the runtime read. */
    findings: z.array(
        z.object({
            id: z.string().nullable(),
            package: z.string().nullable(),
            version: z.string().nullable(),
            severity: z.string().nullable(),
            title: z.string().nullable(),
            fixedIn: z.string().nullable(),
        })
    ),
    reason: z.string().nullable(),
    manualCommand: z.string().nullable(),
})
export type ProjectVulnerabilitySummary = z.output<
    typeof projectVulnerabilitySummarySchema
>

export const projectVulnerabilitiesQuerySchema = z.object({
    projectId: z.uuid(),
    repository: z.string().min(1).max(500),
    digest: z.string().min(1).max(500),
    limit: z.coerce.number().int().min(1).max(500).default(100),
})
export type ProjectVulnerabilitiesQuery = z.output<
    typeof projectVulnerabilitiesQuerySchema
>

// ─── Images ──────────────────────────────────────────────────────────────────

export const projectRegistryImageSchema = z.object({
    /** The runnable reference (`registry.example/app:tag` or `@sha256:…`). */
    reference: z.string(),
    repository: z.string(),
    tag: z.string().nullable(),
    digest: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    updatedAt: z.string().nullable(),
    /** The deployment that produced this digest, when the ledger knows it. */
    deploymentId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    /** False when the registry could not answer for this row. */
    resolved: z.boolean(),
})
export type ProjectRegistryImage = z.output<typeof projectRegistryImageSchema>

export const projectRegistryImageListQuerySchema = z.object({
    projectId: z.uuid(),
    /** Restrict to one repository the project built; omit to list them all. */
    repository: z.string().min(1).max(500).optional(),
    cursor: z.string().min(1).max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type ProjectRegistryImageListQuery = z.output<
    typeof projectRegistryImageListQuerySchema
>

export const projectRegistryImageListSchema = z.object({
    images: z.array(projectRegistryImageSchema),
    repositories: z.array(z.string()),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    /**
     * The registry could not be listed (no credential, unreachable, forbidden).
     * `images` then carries what the build ledger knows, and this sentence says
     * the list is not the registry's.
     */
    registryError: z.string().nullable(),
    generatedAt: z.string(),
})
export type ProjectRegistryImageList = z.output<
    typeof projectRegistryImageListSchema
>

export const projectRegistryImageInspectQuerySchema = z.object({
    projectId: z.uuid(),
    repository: z.string().min(1).max(500),
    /** A tag or a digest. */
    reference: z.string().min(1).max(500),
})
export type ProjectRegistryImageInspectQuery = z.output<
    typeof projectRegistryImageInspectQuerySchema
>

export const projectRegistryImageInspectSchema = z.object({
    image: projectRegistryImageSchema,
    /** Every tag of the repository that could be resolved. */
    tags: z.array(
        z.object({
            name: z.string(),
            digest: z.string().nullable(),
            sizeBytes: z.number().int().nonnegative().nullable(),
            updatedAt: z.string().nullable(),
        })
    ),
    manifestDigest: z.string().nullable(),
    mediaType: z.string().nullable(),
    vulnerabilities: projectVulnerabilitySummarySchema,
    /**
     * The build-artifact record for this digest, when the builds module's ledger
     * has one. Null is honest: this platform did not record an attempt here.
     */
    artifact: buildArtifactSchema.nullable(),
    registryError: z.string().nullable(),
    generatedAt: z.string(),
})
export type ProjectRegistryImageInspect = z.output<
    typeof projectRegistryImageInspectSchema
>

export const projectRegistryDeleteTagQuerySchema = z.object({
    projectId: z.uuid(),
    repository: z.string().min(1).max(500),
    tag: z.string().min(1).max(255),
})
export type ProjectRegistryDeleteTagQuery = z.input<
    typeof projectRegistryDeleteTagQuerySchema
>

export const projectRegistryDeleteTagResultSchema = z.object({
    repository: z.string(),
    tag: z.string(),
    /** True only when the registry answered the manifest delete with success. */
    deleted: z.boolean(),
    reason: z.string().nullable(),
})
export type ProjectRegistryDeleteTagResult = z.output<
    typeof projectRegistryDeleteTagResultSchema
>

export const projectRegistryGcBodySchema = z.object({
    projectId: z.uuid(),
    /** Plan only; the default so a mistaken click cannot delete a tag. */
    dryRun: z.boolean().default(true),
    /** Keep at least this many newest tags per repository. */
    keepLast: z.number().int().min(1).max(50).default(5),
    /** Also drop tags older than this; null keeps the age rule off. */
    olderThanDays: z.number().int().min(1).max(3650).nullable().default(null),
})
export type ProjectRegistryGcBody = z.input<typeof projectRegistryGcBodySchema>

export const projectRegistryGcResultSchema = z.object({
    dryRun: z.boolean(),
    candidates: z.array(
        z.object({
            repository: z.string(),
            tag: z.string(),
            digest: z.string().nullable(),
            reason: z.string(),
        })
    ),
    deleted: z.array(z.object({ repository: z.string(), tag: z.string() })),
    refused: z.array(
        z.object({
            repository: z.string(),
            tag: z.string(),
            reason: z.string(),
        })
    ),
    /** Bytes reclaimed; null when the registry cannot report it. */
    reclaimedBytes: z.number().int().nonnegative().nullable(),
    registryError: z.string().nullable(),
    completedAt: z.string(),
})
export type ProjectRegistryGcResult = z.output<
    typeof projectRegistryGcResultSchema
>

const imageListOps = standard.zod(
    projectRegistryImageListSchema,
    'projectRegistryImageList'
)
const imageInspectOps = standard.zod(
    projectRegistryImageInspectSchema,
    'projectRegistryImageInspect'
)
const deleteTagOps = standard.zod(
    projectRegistryDeleteTagResultSchema,
    'projectRegistryDeleteTag'
)
const gcOps = standard.zod(projectRegistryGcResultSchema, 'projectRegistryGc')
const vulnerabilitiesOps = standard.zod(
    projectVulnerabilitySummarySchema,
    'projectRegistryVulnerabilities'
)

/** GET /builds/registry/images?projectId=… */
export const projectRegistryImageListContract = imageListOps
    .list()
    .path('/builds/registry/images')
    .input((b) => b.query(projectRegistryImageListQuerySchema))
    .output(projectRegistryImageListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /builds/registry/image?projectId=…&repository=…&reference=… */
export const projectRegistryImageInspectContract = imageInspectOps
    .list()
    .path('/builds/registry/image')
    .input((b) => b.query(projectRegistryImageInspectQuerySchema))
    .output(projectRegistryImageInspectSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** DELETE /builds/registry/tags?projectId=…&repository=…&tag=… */
export const projectRegistryDeleteTagContract = deleteTagOps
    .delete()
    .path('/builds/registry/tags')
    .input((b) =>
        b.params(z.object({})).query(projectRegistryDeleteTagQuerySchema)
    )
    .output(projectRegistryDeleteTagResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /builds/registry/gc — retention/GC; dry-run unless the caller opts in. */
export const projectRegistryGcContract = gcOps
    .create()
    .path('/builds/registry/gc')
    .input((b) => b.body(projectRegistryGcBodySchema))
    .output(projectRegistryGcResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /builds/registry/vulnerabilities?projectId=…&repository=…&digest=… */
export const projectVulnerabilitiesContract = vulnerabilitiesOps
    .list()
    .path('/builds/registry/vulnerabilities')
    .input((b) => b.query(projectVulnerabilitiesQuerySchema))
    .output(projectVulnerabilitySummarySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectRegistryImagesContract = oc.router({
    list: projectRegistryImageListContract,
    inspect: projectRegistryImageInspectContract,
    deleteTag: projectRegistryDeleteTagContract,
    gc: projectRegistryGcContract,
    vulnerabilities: projectVulnerabilitiesContract,
})

export type ProjectRegistryImagesContract = typeof projectRegistryImagesContract
