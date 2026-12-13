import z from 'zod/v4'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'
import { route } from '@deployer/orpc-utils/builder'

import { roleScopeSchema } from './schema'

/**
 * Role templates: the named starting points the role editor clones (`AUTHZ-040`).
 *
 * A template is data, seeded from the code catalog (`SYSTEM_ROLES_TABLE`), and is
 * never assignable itself. `source` says whether the answer came from a code row
 * (`system`) or a database-only template (`database`); `id` is null only for the
 * code fallback before the seed has run.
 */
export const roleTemplateSchema = z.object({
    id: z.string().nullable(),
    slug: z.string(),
    name: z.string(),
    label: z.string(),
    description: z.string().nullable(),
    scope: roleScopeSchema,
    /** The role this template is a subset of, when it is a clone. */
    baseRole: z.string().nullable(),
    rank: z.number().int(),
    permissions: z.array(z.string()),
    system: z.boolean(),
    source: z.enum(['system', 'database']),
})

export type RoleTemplate = z.infer<typeof roleTemplateSchema>

/** Every template, optionally narrowed to one scope (`role:read`). */
export const roleTemplatesListContract = route({
    method: 'GET',
    path: '/role-templates',
    summary: 'List role templates',
})
    .input((b) => b.query(z.object({ scope: roleScopeSchema.optional() })))
    .output(z.object({ templates: z.array(roleTemplateSchema) }))
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * What cloning a template into a role would change.
 *
 * `proposed` is the template's permissions filtered by the same rules the role
 * writer applies (scope/catalog/system-only/held-by-actor), so a permission the
 * caller could not grant is reported in `refused` with the reason instead of
 * disappearing. `added` / `removed` / `retained` compare it with the role's
 * current set; `retained` is what a clone would keep.
 */
export const roleCapabilityDiffSchema = z.object({
    templateSlug: z.string(),
    roleId: z.string().nullable(),
    current: z.array(z.string()),
    proposed: z.array(z.string()),
    added: z.array(z.string()),
    removed: z.array(z.string()),
    retained: z.array(z.string()),
    refused: z.array(
        z.object({
            permission: z.string(),
            reason: z.string(),
        })
    ),
})

export type RoleCapabilityDiff = z.infer<typeof roleCapabilityDiffSchema>

export const roleTemplateDiffContract = route({
    method: 'GET',
    path: '/role-templates/{slug}/diff',
    summary: 'Diff a role template against a role',
})
    .input((b) =>
        b
            .params(z.object({ slug: z.string().min(1).max(64) }))
            .query(z.object({ roleId: z.uuid().optional() }))
    )
    .output(roleCapabilityDiffSchema)
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
