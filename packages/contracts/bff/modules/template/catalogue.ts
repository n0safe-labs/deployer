import z from 'zod/v4'

import {
    deploymentTemplateSchema,
    templateLatestVersionSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import { templateListConfigSchemas } from '@deployer/project-contracts/modules/template/index'

/**
 * The template catalogue screen read.
 *
 * ── WHY NOT `template.list` ─────────────────────────────────────────────────
 * The list page shows every stored template beside the newest version the
 * registered transforms reach, so it needs two answers. This read asks the
 * project service for both in one edge call instead of mounting the owner's
 * `list` procedure as a one-to-one proxy.
 */
export const templateCatalogueSchema = z.object({
    data: z.array(deploymentTemplateSchema),
    /** The newest version the registered transforms reach, per kind. */
    latestVersions: z.array(templateLatestVersionSchema).default([]),
    /** Sources whose read failed; the catalogue still renders. */
    notChecked: z.array(z.literal('migrations')).default([]),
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
