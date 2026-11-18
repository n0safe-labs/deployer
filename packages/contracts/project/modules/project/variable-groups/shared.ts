import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { envVariableKeySchema } from '../environment-variables/shared'

/**
 * SHARED VARIABLE GROUPS (PROJ-026).
 *
 * A group is a named variable set owned by a project (or platform-global when
 * `projectId` is null) and attached to services and/or environments. It
 * resolves as the `group` layer of the environment precedence:
 *
 *   project default → dependency link → environment → GROUP → service → preview
 *
 * So a group beats the environment's own rows and is beaten by a value set on
 * the service itself. Attachments are per target; `priority` breaks ties
 * between two groups attached to the same service/environment (higher wins).
 */

/** A stored group variable, masked exactly like an environment-layer row. */
export const variableGroupVariableSchema = z.object({
    key: z.string(),
    isSecret: z.boolean(),
    value: z.string().nullable(),
    ref: z.string(),
    masked: z.string(),
    description: z.string().nullable(),
})
export type VariableGroupVariable = z.infer<typeof variableGroupVariableSchema>

/** One attachment: exactly one target is set. */
export const variableGroupAttachmentSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid().nullable(),
    environmentId: z.uuid().nullable(),
    priority: z.number().int(),
})
export type VariableGroupAttachment = z.infer<
    typeof variableGroupAttachmentSchema
>

export const variableGroupSchema = z.object({
    id: z.uuid(),
    /** Owning project; null marks a platform group readable by every project. */
    projectId: z.uuid().nullable(),
    name: z.string(),
    description: z.string().nullable(),
    isGlobal: z.boolean(),
    variables: z.array(variableGroupVariableSchema),
    attachments: z.array(variableGroupAttachmentSchema),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type VariableGroup = z.infer<typeof variableGroupSchema>

/** A group variable as written by the client (secrets are write-only). */
export const variableGroupVariableInputSchema = z
    .object({
        key: envVariableKeySchema,
        value: z.string().nullable(),
        isSecret: z.boolean().default(false),
        description: z.string().max(2000).nullable().optional(),
    })
    .strict()
    .superRefine((variable, ctx) => {
        if (!variable.isSecret || variable.value === null) return
        if (variable.value === '***') {
            ctx.addIssue({
                code: 'custom',
                path: ['value'],
                message:
                    'a secret cannot be the mask sentinel; send null to keep the stored value',
            })
        }
        if (variable.value === '') {
            ctx.addIssue({
                code: 'custom',
                path: ['value'],
                message:
                    'a secret cannot be empty; send a value, or null to keep the stored one',
            })
        }
    })

export const updateVariableGroupInputSchema = z
    .object({
        name: z.string().min(1).max(100).optional(),
        description: z.string().max(2000).nullable().optional(),
        /**
         * The complete variable list for this group; omitted keeps the stored
         * rows, an empty list clears them. A secret with `value: null` keeps the
         * stored value (the read side never returned it).
         */
        variables: z.array(variableGroupVariableInputSchema).optional(),
    })
    .strict()
export type UpdateVariableGroupInput = z.infer<
    typeof updateVariableGroupInputSchema
>

export const attachVariableGroupInputSchema = z
    .object({
        serviceId: z.uuid().optional(),
        environmentId: z.uuid().optional(),
        priority: z.number().int().min(0).max(1000).default(0),
    })
    .strict()
    .superRefine((input, ctx) => {
        const targets =
            (input.serviceId === undefined ? 0 : 1) +
            (input.environmentId === undefined ? 0 : 1)
        if (targets !== 1) {
            ctx.addIssue({
                code: 'custom',
                message: 'attach to exactly one of serviceId or environmentId',
            })
        }
    })
export type AttachVariableGroupInput = z.infer<
    typeof attachVariableGroupInputSchema
>

const variableGroupOps = standard.zod(variableGroupSchema, 'variableGroup')
const variableGroupAttachmentOps = standard.zod(
    variableGroupAttachmentSchema,
    'variableGroupAttachment'
)

/** GET /projects/{id}/variable-groups */
export const projectListVariableGroupsContract = variableGroupOps
    .list()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/variable-groups`))
    .output(z.object({ groups: z.array(variableGroupSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /projects/{id}/variable-groups */
export const projectCreateVariableGroupContract = variableGroupOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/variable-groups`)
            .body(
                z
                    .object({
                        name: z.string().min(1).max(100),
                        description: z.string().max(2000).nullable().optional(),
                        variables: z
                            .array(variableGroupVariableInputSchema)
                            .default([]),
                    })
                    .strict()
            )
    )
    .output(variableGroupSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * PATCH /projects/{id}/variable-groups/{groupId}
 *
 * Omitted `variables` keeps the stored list; provided replaces it. A key
 * omitted from a provided list is removed.
 */
export const projectUpdateVariableGroupContract = variableGroupOps
    .update({ idFieldName: 'groupId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/variable-groups/${p(
                        'groupId',
                        z.uuid()
                    )}`
            )
            .body(updateVariableGroupInputSchema)
    )
    .output(variableGroupSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * DELETE /projects/{id}/variable-groups/{groupId}?detach=true
 *
 * Refuses while the group is attached unless `detach=true`; then it removes
 * the attachments in the same transaction and reports what it detached.
 */
export const projectDeleteVariableGroupContract = variableGroupOps
    .delete({ idFieldName: 'groupId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/variable-groups/${p(
                        'groupId',
                        z.uuid()
                    )}`
            )
            .query(
                z.object({
                    detach: z.enum(['true', 'false']).optional(),
                })
            )
    )
    .output(
        z.object({
            success: z.boolean(),
            message: z.string(),
            /** Targets that lost the group when `detach=true` was used. */
            detachedServiceIds: z.array(z.uuid()),
            detachedEnvironmentIds: z.array(z.uuid()),
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /projects/{id}/variable-groups/{groupId}/attachments */
export const projectAttachVariableGroupContract = variableGroupAttachmentOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/variable-groups/${p(
                        'groupId',
                        z.uuid()
                    )}/attachments`
            )
            .body(attachVariableGroupInputSchema)
    )
    .output(variableGroupAttachmentSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** DELETE /projects/{id}/variable-groups/{groupId}/attachments/{attachmentId} */
export const projectDetachVariableGroupContract = variableGroupAttachmentOps
    .delete({ idFieldName: 'attachmentId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('id', z.uuid())}/variable-groups/${p(
                    'groupId',
                    z.uuid()
                )}/attachments/${p('attachmentId', z.uuid())}`
        )
    )
    .output(z.object({ success: z.boolean(), message: z.string() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
