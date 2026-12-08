import z from 'zod/v4'

import {
    deploymentTemplateSchema,
    templateLatestVersionSchema,
    templateVersionSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    templateListConfigSchemas,
    templateVersionDescriptorSchema,
} from '@deployer/project-contracts/modules/template/index'

/**
 * The template catalogue screen read.
 *
 * ── WHY NOT `template.list` ─────────────────────────────────────────────────
 * The list page shows every stored template beside the newest version the
 * registered transforms reach, so it needs two answers. This read asks the
 * project service for both in one edge call instead of mounting the owner's
 * `list` procedure as a one-to-one proxy.
 *
 * ── ONE ROW PER KEY, VERSIONS BESIDE IT ─────────────────────────────────────
 * Every stored version is its own row, but the catalogue shows one card per key.
 * `data` is the representative row for each key (the newest by semver), so a
 * renderer that only lists templates does not page through duplicates; `entries`
 * carries the whole timeline for the card's version picker.
 */
export const templateCatalogueSchema = z.object({
    data: z.array(deploymentTemplateSchema),
    /** The newest version the registered transforms reach, per kind. */
    latestVersions: z.array(templateLatestVersionSchema).default([]),
    /** Sources whose read failed; the catalogue still renders. */
    notChecked: z.array(z.literal('migrations')).default([]),
    /** Every stored row of a key, grouped for the version picker. */
    entries: z
        .array(
            z.object({
                key: z.string().min(1),
                /** The representative row's id: the one `data` carries. */
                templateId: z.uuid(),
                latestVersion: templateVersionSchema,
                /** Newest first, each row's version descriptor, config included. */
                versions: z.array(templateVersionDescriptorSchema),
            })
        )
        .default([]),
})
export type TemplateCatalogue = z.infer<typeof templateCatalogueSchema>

const templateCatalogueOps = standard.zod(
    templateCatalogueSchema,
    'templateCatalogue'
)

export const templateCatalogueContract = templateCatalogueOps
    .list(templateListConfigSchemas)
    .path('/catalogue')
    .output(templateCatalogueSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
