/**
 * Preview environments (WEB-048 / PROJ-073 / DEPLOY-108).
 *
 * The preview lifecycle is owned by fleet (the provider webhook provisions and
 * expires a preview), so the preview list and its operator actions live here
 * too. The rows are the real `preview_environments` read model joined to the
 * deployment that backs each preview — the resource chip shows the runtime
 * state of that deployment, never a guessed one.
 */
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const projectPreviewSchema = z.object({
    id: z.string(),
    subdomain: z.string(),
    fullDomain: z.string(),
    serviceId: z.string(),
    serviceName: z.string(),
    isActive: z.boolean(),
    webhookTriggered: z.boolean(),
    expiresAt: z.string().nullable(),
    deploymentId: z.string(),
    deploymentStatus: z.string(),
    /** Provisioning state of the preview itself (DNS + route + row). */
    provisioningStatus: z.enum(['provisioning', 'ready', 'failed']),
    /** Why provisioning failed, when it did. */
    provisioningError: z.string().nullable(),
    /** Resource chip: the runner resource behind the preview. */
    containerName: z.string().nullable(),
    containerImage: z.string().nullable(),
    /** PR link and branch, when the preview came from a pull request. */
    pullRequestUrl: z.string().nullable(),
    branchName: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const listProjectPreviewsOutputSchema = z.object({
    previews: z.array(projectPreviewSchema),
})

const listOps = standard.zod(listProjectPreviewsOutputSchema, 'projectPreviews')

export const listProjectPreviewsContract = listOps
    .list()
    .input((b) =>
        b.params((p) => p`/previews/project/${p('projectId', z.uuid())}`)
    )
    .output(listProjectPreviewsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Extend/destroy answer. `alreadyGone` makes both actions idempotent. */
export const previewMutationOutputSchema = z.object({
    previewId: z.string(),
    expiresAt: z.string().nullable(),
    destroyed: z.boolean(),
    resourceRemoved: z.boolean(),
    alreadyGone: z.boolean(),
})

const extendOps = standard.zod(previewMutationOutputSchema, 'previewExtend')

/** Push the TTL out. Defaults to 24 h; rejected beyond the platform max TTL. */
export const extendPreviewContract = extendOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/previews/${p('previewId', z.uuid())}/extend`)
            .body(
                z.object({
                    hours: z
                        .int()
                        .min(1)
                        .max(24 * 90)
                        .default(24),
                })
            )
    )
    .output(previewMutationOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const destroyOps = standard.zod(previewMutationOutputSchema, 'previewDestroy')

/**
 * Destroy a preview now: route + DNS + runner resource + row. Destructive, so
 * the client must confirm explicitly — the server rejects `confirm: false`
 * instead of trusting the UI to have asked.
 */
export const destroyPreviewContract = destroyOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/previews/${p('previewId', z.uuid())}/destroy`)
            .body(
                z.object({
                    confirm: z.literal(true),
                    reason: z.string().min(1).max(200).optional(),
                })
            )
    )
    .output(previewMutationOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewsContract = {
    listProjectPreviews: listProjectPreviewsContract,
    extendPreview: extendPreviewContract,
    destroyPreview: destroyPreviewContract,
}

export type PreviewsContract = typeof previewsContract

export {
    listPreviewProtectionBindingsContract,
    previewProtectionBindingModeSchema,
    previewProtectionBindingSchema,
    previewProtectionBindingsContract,
    previewProtectionBindingsOutputSchema,
    previewProtectionTokenStatusSchema,
    removePreviewProtectionBindingContract,
    removePreviewProtectionBindingInputSchema,
    upsertPreviewProtectionBindingContract,
    upsertPreviewProtectionBindingInputSchema,
} from './protection'
export type {
    PreviewProtectionBinding,
    UpsertPreviewProtectionBindingInput,
} from './protection'
