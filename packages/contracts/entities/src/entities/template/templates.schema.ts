import z from 'zod/v4'

import { templateNodeFactsSchema } from './compatibility.schema'
import {
    buildTemplateConfigSchema,
    databaseTemplateConfigSchema,
    dependencyTemplateConfigSchema,
    deployTemplateConfigSchema,
    previewTemplateConfigSchema,
    providerTemplateConfigSchema,
    routeTemplateConfigSchema,
    templateConfigSchema,
    appTemplateConfigSchema,
} from './config.schema'
import {
    nonEmptyString,
    templateKindSchema,
    templateScopeSchema,
    templateStatusSchema,
    templateVersionSchema,
} from './vocabulary.schema'

export const deploymentTemplateSchema = z.object({
    id: z.uuid(),
    key: nonEmptyString,
    name: nonEmptyString,
    description: z.string().nullable(),
    kind: templateKindSchema,
    scope: templateScopeSchema,
    version: templateVersionSchema,
    status: templateStatusSchema,
    isSystem: z.boolean(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    config: templateConfigSchema,
    createdBy: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type DeploymentTemplate = z.infer<typeof deploymentTemplateSchema>

const templateCreateBaseSchema = z.object({
    key: nonEmptyString,
    name: nonEmptyString,
    description: z.string().optional(),
    scope: templateScopeSchema.default('project'),
    version: templateVersionSchema.default('1.0.0'),
    status: templateStatusSchema.default('draft'),
    isSystem: z.boolean().default(false),
    metadata: z.record(z.string(), z.unknown()).optional(),
})

export const providerTemplateCreateSchema = templateCreateBaseSchema.extend({
    kind: z.literal('provider'),
    config: providerTemplateConfigSchema,
})

export const buildTemplateCreateSchema = templateCreateBaseSchema.extend({
    kind: z.literal('build'),
    config: buildTemplateConfigSchema,
})

export const deployTemplateCreateSchema = templateCreateBaseSchema.extend({
    kind: z.literal('deploy'),
    config: deployTemplateConfigSchema,
})

export const routeTemplateCreateSchema = templateCreateBaseSchema.extend({
    kind: z.literal('route'),
    config: routeTemplateConfigSchema,
})

export const previewTemplateCreateSchema = templateCreateBaseSchema.extend({
    kind: z.literal('preview'),
    config: previewTemplateConfigSchema,
})

export const dependencyTemplateCreateSchema = templateCreateBaseSchema.extend({
    kind: z.literal('dependency'),
    config: dependencyTemplateConfigSchema,
})

export const appTemplateCreateSchema = templateCreateBaseSchema.extend({
    kind: z.literal('app'),
    config: appTemplateConfigSchema,
})

export const databaseTemplateCreateSchema = templateCreateBaseSchema.extend({
    kind: z.literal('database'),
    config: databaseTemplateConfigSchema,
})

export const templateCreateInputSchema = z.discriminatedUnion('kind', [
    providerTemplateCreateSchema,
    buildTemplateCreateSchema,
    deployTemplateCreateSchema,
    routeTemplateCreateSchema,
    previewTemplateCreateSchema,
    dependencyTemplateCreateSchema,
    appTemplateCreateSchema,
    databaseTemplateCreateSchema,
])

export const templateUpdateInputSchema = z.object({
    id: z.uuid(),
    key: nonEmptyString.optional(),
    name: nonEmptyString.optional(),
    description: z.string().nullable().optional(),
    scope: templateScopeSchema.optional(),
    version: templateVersionSchema.optional(),
    status: templateStatusSchema.optional(),
    metadata: z.record(z.string(), z.unknown()).nullable().optional(),
    config: templateConfigSchema.optional(),
})

export type TemplateCreateInput = z.infer<typeof templateCreateInputSchema>
export type TemplateUpdateInput = z.infer<typeof templateUpdateInputSchema>

/**
 * Installing a template (FEAT-001): the request names the template and where it
 * goes. The result names the REAL rows the install produced — a project, an
 * environment and a service — never a placeholder.
 */
export const templateInstallInputSchema = z.object({
    templateId: z.uuid(),
    /** Install name; defaults to the template key. */
    name: nonEmptyString.optional(),
    /** Reuse an existing project; otherwise a project is created. */
    projectId: z.uuid().optional(),
    projectName: nonEmptyString.optional(),
    /**
     * The environment the install targets. Required: an install creates a real
     * environment and deployment, so it must be told which one — it never
     * assumes production.
     */
    environment: z.enum(['development', 'preview', 'staging', 'production']),
    /** Trigger a deployment through the existing runner after creating the rows. */
    deploy: z.boolean().default(false),
    /** Caller-supplied env values (override the template's defaults). */
    env: z.record(z.string(), z.string()).default({}),
    /** Publish the service port while the install is verified. */
    publicPortTimeoutSeconds: z.number().int().min(60).max(86_400).optional(),
    /** Facts about the node that would run the template; absent facts stay unknown. */
    target: templateNodeFactsSchema.optional(),
})
export type TemplateInstallInput = z.infer<typeof templateInstallInputSchema>

export const templateInstallationSchema = z.object({
    id: z.uuid(),
    templateId: z.uuid(),
    templateKey: nonEmptyString,
    templateVersion: templateVersionSchema,
    projectId: z.uuid(),
    environmentId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    deploymentId: z.uuid().nullable(),
    name: nonEmptyString,
    status: z.enum(['installed', 'deploying', 'failed']),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type TemplateInstallation = z.infer<typeof templateInstallationSchema>

/** The catalogue entry the UI renders for `app`/`database` templates. */
export const templateCatalogueEntrySchema = deploymentTemplateSchema.extend({
    metadata: z
        .object({
            category: z.string().optional(),
            tags: z.array(z.string()).default([]),
            logo: z.string().optional(),
            slogan: z.string().optional(),
            port: z.number().int().optional(),
        })
        .catchall(z.unknown())
        .nullable(),
})
export type TemplateCatalogueEntry = z.infer<
    typeof templateCatalogueEntrySchema
>
