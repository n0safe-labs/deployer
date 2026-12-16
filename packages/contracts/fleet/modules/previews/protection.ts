/**
 * G09 — persisted preview protection bindings (auth provider + Traefik middleware).
 *
 * Feature-local contract file: the existing git-providers preview contract is
 * G07-owned, so the controller imports this module directly until the barrel
 * router exposes it. Views never carry a token or token hash.
 */
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const previewProtectionBindingModeSchema = z.enum(['sign-in', 'token'])
export const previewProtectionTokenStatusSchema = z.enum(['active', 'revoked'])

export const previewProtectionBindingSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    projectId: z.string(),
    mode: previewProtectionBindingModeSchema,
    authProviderRef: z.string().nullable(),
    middlewareDefinitionId: z.string().nullable(),
    middlewareName: z.string(),
    routerName: z.string(),
    tokenConfigured: z.boolean(),
    tokenStatus: previewProtectionTokenStatusSchema,
    enabled: z.boolean(),
    createdBy: z.string(),
    updatedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type PreviewProtectionBinding = z.output<
    typeof previewProtectionBindingSchema
>

export const previewProtectionBindingsOutputSchema = z.object({
    bindings: z.array(previewProtectionBindingSchema),
})

export const upsertPreviewProtectionBindingInputSchema = z.object({
    serviceId: z.uuid(),
    mode: previewProtectionBindingModeSchema,
    authProviderRef: z.string().min(1).max(200).optional(),
    middlewareDefinitionId: z.uuid(),
    routerName: z.string().min(1).max(200).optional(),
    token: z.string().min(1).max(4096).optional(),
    tokenStatus: previewProtectionTokenStatusSchema.optional(),
    enabled: z.boolean().optional(),
})
export type UpsertPreviewProtectionBindingInput = z.output<
    typeof upsertPreviewProtectionBindingInputSchema
>

export const removePreviewProtectionBindingInputSchema = z.object({
    confirm: z.literal(true),
})

const bindingsOps = standard.zod(
    previewProtectionBindingsOutputSchema,
    'previewProtectionBindings'
)
const bindingOps = standard.zod(
    previewProtectionBindingSchema,
    'previewProtectionBinding'
)
const removeOps = standard.zod(
    z.object({
        id: z.string(),
        removed: z.boolean(),
        alreadyGone: z.boolean(),
    }),
    'previewProtectionBindingRemove'
)

export const listPreviewProtectionBindingsContract = bindingsOps
    .list()
    .path('/git-providers/previews/bindings/protection')
    .input((b) => b.query(z.object({ serviceId: z.uuid() })))
    .output(previewProtectionBindingsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const upsertPreviewProtectionBindingContract = bindingOps
    .create()
    .path('/git-providers/previews/bindings/protection')
    .input((b) => b.body(upsertPreviewProtectionBindingInputSchema))
    .output(previewProtectionBindingSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const removePreviewProtectionBindingContract = removeOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/git-providers/previews/bindings/protection/${p('id', z.uuid())}/remove`
            )
            .body(removePreviewProtectionBindingInputSchema)
    )
    .output(
        z.object({
            id: z.string(),
            removed: z.boolean(),
            alreadyGone: z.boolean(),
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewProtectionBindingsContract = {
    list: listPreviewProtectionBindingsContract,
    upsert: upsertPreviewProtectionBindingContract,
    remove: removePreviewProtectionBindingContract,
}
