import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Peer-only service metadata merge.
 *
 * Project owns `services`. Runtime image auto-update merges `metadata` through
 * this peer contract instead of writing project's table (the postgres_fdw
 * writable allowlist entry is removed); requires a signed system actor with
 * audience `project`.
 */
export const projectServiceMetadataMergeInputSchema = z.object({
    serviceId: z.uuid(),
    patch: z.record(z.string(), z.unknown()),
})

export const projectServiceMetadataMergeOutputSchema = z.object({
    updated: z.boolean(),
})

export type ProjectServiceMetadataMergeInput = z.infer<
    typeof projectServiceMetadataMergeInputSchema
>
export type ProjectServiceMetadataMergeOutput = z.infer<
    typeof projectServiceMetadataMergeOutputSchema
>

export const projectPlatformInventoryCountsOutputSchema = z.object({
    services: z.number().int().nonnegative(),
    projects: z.number().int().nonnegative(),
    groups: z.number().int().nonnegative(),
})

export type ProjectPlatformInventoryCountsOutput = z.infer<
    typeof projectPlatformInventoryCountsOutputSchema
>

export const projectServiceLabelsInputSchema = z.object({
    ids: z.array(z.uuid()).max(500).optional(),
    limit: z.number().int().min(1).max(500).optional(),
})

export type ProjectServiceLabelsInput = z.infer<
    typeof projectServiceLabelsInputSchema
>

export const projectServiceLabelSchema = z.object({
    id: z.uuid(),
    name: z.string(),
})

export type ProjectServiceLabel = z.infer<typeof projectServiceLabelSchema>

export const projectServiceLabelsOutputSchema = z.object({
    services: z.array(projectServiceLabelSchema),
})

export type ProjectServiceLabelsOutput = z.infer<
    typeof projectServiceLabelsOutputSchema
>

export const projectStatusPageSettingsSchema = z.object({
    slug: z.string(),
    title: z.string(),
    message: z.string(),
})

export type ProjectStatusPageSettings = z.infer<
    typeof projectStatusPageSettingsSchema
>

export const projectStatusPageServiceSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    active: z.boolean(),
})

export type ProjectStatusPageService = z.infer<
    typeof projectStatusPageServiceSchema
>

export const projectStatusPageViewSchema = z.object({
    rootGroupId: z.string(),
    settings: projectStatusPageSettingsSchema,
    settingsUpdatedAt: z.date().nullable(),
    services: z.array(projectStatusPageServiceSchema),
})

export type ProjectStatusPageView = z.infer<typeof projectStatusPageViewSchema>

export const projectStatusPageResolveInputSchema = z.object({
    slug: z.string().min(1).max(200),
})

export type ProjectStatusPageResolveInput = z.infer<
    typeof projectStatusPageResolveInputSchema
>

export const projectStatusPageResolveOutputSchema = z.object({
    page: projectStatusPageViewSchema.nullable(),
})

export type ProjectStatusPageResolveOutput = z.infer<
    typeof projectStatusPageResolveOutputSchema
>

export const projectStatusPageSlugTakenInputSchema = z.object({
    slug: z.string().min(1).max(200),
    excludeRootId: z.uuid().nullable(),
})

export type ProjectStatusPageSlugTakenInput = z.infer<
    typeof projectStatusPageSlugTakenInputSchema
>

export const projectStatusPageSlugTakenOutputSchema = z.object({
    taken: z.boolean(),
})

export type ProjectStatusPageSlugTakenOutput = z.infer<
    typeof projectStatusPageSlugTakenOutputSchema
>

export const domainCertificateStatusSchema = z.enum([
    'valid',
    'expiring',
    'expired',
    'missing',
])

export const domainCertificateRowSchema = z.object({
    id: z.uuid(),
    projectDomainId: z.uuid(),
    host: z.string(),
    status: domainCertificateStatusSchema,
    issuer: z.string().nullable(),
    subject: z.string().nullable(),
    notBefore: z.coerce.date().nullable(),
    notAfter: z.coerce.date().nullable(),
    lastError: z.string().nullable(),
    lastCheckedAt: z.coerce.date(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type DomainCertificateRow = z.infer<typeof domainCertificateRowSchema>

export const projectListDomainCertificatesOutputSchema = z.object({
    certificates: z.array(domainCertificateRowSchema),
})

export type ProjectListDomainCertificatesOutput = z.infer<
    typeof projectListDomainCertificatesOutputSchema
>

export const projectFindDomainCertificateInputSchema = z.object({
    projectDomainId: z.uuid(),
    host: z.string(),
})

export type ProjectFindDomainCertificateInput = z.infer<
    typeof projectFindDomainCertificateInputSchema
>

export const projectFindDomainCertificateOutputSchema = z.object({
    certificate: domainCertificateRowSchema.nullable(),
})

export type ProjectFindDomainCertificateOutput = z.infer<
    typeof projectFindDomainCertificateOutputSchema
>

export const projectUpsertDomainCertificateInputSchema = z.object({
    projectDomainId: z.uuid(),
    host: z.string(),
    status: domainCertificateStatusSchema,
    issuer: z.string().nullable(),
    subject: z.string().nullable(),
    notBefore: z.coerce.date().nullable(),
    notAfter: z.coerce.date().nullable(),
    lastError: z.string().nullable(),
    lastCheckedAt: z.coerce.date(),
})

export type ProjectUpsertDomainCertificateInput = z.infer<
    typeof projectUpsertDomainCertificateInputSchema
>

export const projectUpsertDomainCertificateOutputSchema = z.object({
    certificate: domainCertificateRowSchema,
})

export type ProjectUpsertDomainCertificateOutput = z.infer<
    typeof projectUpsertDomainCertificateOutputSchema
>

export const projectDomainCertificatesByDomainIdInputSchema = z.object({
    projectDomainId: z.uuid(),
})

export type ProjectDomainCertificatesByDomainIdInput = z.infer<
    typeof projectDomainCertificatesByDomainIdInputSchema
>

export const projectDomainCertificatesByDomainIdOutputSchema = z.object({
    certificates: z.array(domainCertificateRowSchema),
})

export type ProjectDomainCertificatesByDomainIdOutput = z.infer<
    typeof projectDomainCertificatesByDomainIdOutputSchema
>

export const projectPromotePreviewMappingInputSchema = z.object({
    serviceId: z.uuid(),
    previewName: z.string(),
})

export type ProjectPromotePreviewMappingInput = z.infer<
    typeof projectPromotePreviewMappingInputSchema
>

export const projectPromotePreviewMappingOutputSchema = z.object({
    promoted: z.boolean(),
    host: z.string().nullable(),
    reason: z.string().optional(),
    mappingId: z.uuid().optional(),
})

export type ProjectPromotePreviewMappingOutput = z.infer<
    typeof projectPromotePreviewMappingOutputSchema
>

const listDomainCertificatesOps = standard.zod(
    projectListDomainCertificatesOutputSchema,
    'projectListDomainCertificates'
)
const findDomainCertificateOps = standard.zod(
    projectFindDomainCertificateOutputSchema,
    'projectFindDomainCertificate'
)
const upsertDomainCertificateOps = standard.zod(
    projectUpsertDomainCertificateOutputSchema,
    'projectUpsertDomainCertificate'
)
const domainCertificatesByDomainIdOps = standard.zod(
    projectDomainCertificatesByDomainIdOutputSchema,
    'projectDomainCertificatesByDomainId'
)
const promotePreviewMappingOps = standard.zod(
    projectPromotePreviewMappingOutputSchema,
    'projectPromotePreviewMapping'
)

const mergeServiceMetadataOps = standard.zod(
    projectServiceMetadataMergeOutputSchema,
    'projectServiceMetadataMerge'
)
const platformInventoryCountsOps = standard.zod(
    projectPlatformInventoryCountsOutputSchema,
    'projectPlatformInventoryCounts'
)
const serviceLabelsOps = standard.zod(
    projectServiceLabelsOutputSchema,
    'projectServiceLabels'
)
const statusPageResolveOps = standard.zod(
    projectStatusPageResolveOutputSchema,
    'projectStatusPageResolve'
)
const statusPageSlugTakenOps = standard.zod(
    projectStatusPageSlugTakenOutputSchema,
    'projectStatusPageSlugTaken'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const projectInternalContract = oc
    .meta(openapi({ tags: ['Project (internal)'], prefix: '/internal/project' }))
    .router({
        mergeServiceMetadata: mergeServiceMetadataOps
            .create()
            .path('/services/metadata/merge')
            .input((b) => b.body(projectServiceMetadataMergeInputSchema))
            .output(projectServiceMetadataMergeOutputSchema)
            .errors(errors)
            .build(),
        platformInventoryCounts: platformInventoryCountsOps
            .create()
            .path('/inventory/counts')
            .input((b) => b.body(z.object({})))
            .output(projectPlatformInventoryCountsOutputSchema)
            .errors(errors)
            .build(),
        serviceLabels: serviceLabelsOps
            .create()
            .path('/services/labels')
            .input((b) => b.body(projectServiceLabelsInputSchema))
            .output(projectServiceLabelsOutputSchema)
            .errors(errors)
            .build(),
        statusPageResolve: statusPageResolveOps
            .create()
            .path('/status-pages/resolve')
            .input((b) => b.body(projectStatusPageResolveInputSchema))
            .output(projectStatusPageResolveOutputSchema)
            .errors(errors)
            .build(),
        statusPageSlugTaken: statusPageSlugTakenOps
            .create()
            .path('/status-pages/slug-taken')
            .input((b) => b.body(projectStatusPageSlugTakenInputSchema))
            .output(projectStatusPageSlugTakenOutputSchema)
            .errors(errors)
            .build(),
        listDomainCertificates: listDomainCertificatesOps
            .create()
            .path('/domain-certificates/list')
            .input((b) => b.body(z.object({})))
            .output(projectListDomainCertificatesOutputSchema)
            .errors(errors)
            .build(),
        findDomainCertificate: findDomainCertificateOps
            .create()
            .path('/domain-certificates/find')
            .input((b) => b.body(projectFindDomainCertificateInputSchema))
            .output(projectFindDomainCertificateOutputSchema)
            .errors(errors)
            .build(),
        upsertDomainCertificate: upsertDomainCertificateOps
            .create()
            .path('/domain-certificates/upsert')
            .input((b) => b.body(projectUpsertDomainCertificateInputSchema))
            .output(projectUpsertDomainCertificateOutputSchema)
            .errors(errors)
            .build(),
        domainCertificatesByDomainId: domainCertificatesByDomainIdOps
            .create()
            .path('/domain-certificates/by-domain-id')
            .input((b) =>
                b.body(projectDomainCertificatesByDomainIdInputSchema)
            )
            .output(projectDomainCertificatesByDomainIdOutputSchema)
            .errors(errors)
            .build(),
        promotePreviewMapping: promotePreviewMappingOps
            .create()
            .path('/previews/promote-mapping')
            .input((b) => b.body(projectPromotePreviewMappingInputSchema))
            .output(projectPromotePreviewMappingOutputSchema)
            .errors(errors)
            .build(),
    })

export type ProjectInternalContract = typeof projectInternalContract
