import z from 'zod/v4'

import {
    templateConfigSchema,
    templateKindSchema,
    templateNodeFactsSchema,
    templateVersionSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const templateRolloutModeSchema = z.enum([
    'record-only',
    'apply-service',
])
export type TemplateRolloutMode = z.infer<typeof templateRolloutModeSchema>

export const templateRolloutStateSchema = z.enum([
    'config-pending',
    'applied',
    'failed',
    'refused',
])
export type TemplateRolloutState = z.infer<typeof templateRolloutStateSchema>

export const templateRolloutSchema = z.object({
    id: z.uuid(),
    installationId: z.uuid(),
    templateId: z.uuid(),
    projectId: z.uuid(),
    serviceId: z.uuid().nullable(),
    fromVersion: templateVersionSchema,
    toVersion: templateVersionSchema,
    transformIds: z.array(z.string()).default([]),
    mode: templateRolloutModeSchema,
    state: templateRolloutStateSchema,
    deploymentId: z.uuid().nullable(),
    /** Digests/ids only; never config values or secrets. */
    provenance: z.record(z.string(), z.unknown()),
    error: z.string().nullable(),
    requestedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    appliedAt: z.iso.datetime().nullable(),
})
export type TemplateRollout = z.infer<typeof templateRolloutSchema>

export const templateRolloutInputSchema = z.object({
    templateId: z.uuid(),
    installationId: z.uuid(),
    kind: templateKindSchema,
    direction: z.enum(['up', 'down']).default('up'),
    sourceVersion: templateVersionSchema,
    targetVersion: templateVersionSchema,
    sourceConfig: templateConfigSchema,
    expectedCurrentVersion: templateVersionSchema.optional(),
    target: templateNodeFactsSchema.optional(),
    mode: templateRolloutModeSchema.default('apply-service'),
    environment: z.string().min(1).max(128).optional(),
    confirm: z.boolean().default(false),
})
export type TemplateRolloutInput = z.input<typeof templateRolloutInputSchema>

export const templateRolloutResultSchema = z.object({
    templateId: z.uuid(),
    installationId: z.uuid(),
    previousVersion: templateVersionSchema,
    nextVersion: templateVersionSchema,
    installationsUpdated: z.number().int().nonnegative(),
    rollout: templateRolloutSchema,
    applied: z.boolean(),
})
export type TemplateRolloutResult = z.infer<typeof templateRolloutResultSchema>

export const templateListRolloutsInputSchema = z.object({
    installationId: z.uuid().optional(),
    projectId: z.uuid().optional(),
})
export type TemplateListRolloutsInput = z.input<
    typeof templateListRolloutsInputSchema
>

export const templateListRolloutsResultSchema = z.object({
    rollouts: z.array(templateRolloutSchema),
})
export type TemplateListRolloutsResult = z.infer<
    typeof templateListRolloutsResultSchema
>

const templateRolloutOps = standard.zod(
    templateRolloutResultSchema,
    'templateRollout'
)
const templateRolloutListOps = standard.zod(
    templateListRolloutsResultSchema,
    'templateRolloutList'
)

export const templateRolloutVersionContract = templateRolloutOps
    .create()
    .path('/version-migrations/rollout')
    .input((b) => b.body(templateRolloutInputSchema))
    .output(templateRolloutResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const templateListRolloutsContract = templateRolloutListOps
    .list()
    .path('/rollouts')
    .input((b) => b.query(templateListRolloutsInputSchema))
    .output(templateListRolloutsResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
