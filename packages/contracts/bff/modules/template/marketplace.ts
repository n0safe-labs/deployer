import z from 'zod/v4'

import { templateVersionSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    templateBrowseCatalogueInputSchema,
    templateBrowseCatalogueOutputSchema,
    templateParametersValidationInputSchema,
    templateParametersValidationResultSchema,
    templateVerificationRecordSchema,
    type TemplateBrowseCatalogueInput,
    type TemplateBrowseCatalogueOutput,
} from '@deployer/project-contracts/modules/template/index'

/**
 * Template marketplace v2 — the dashboard's browse, parameter validation and
 * verification procedures.
 *
 * ── WHY THE SHAPES ARE THE OWNER'S ──────────────────────────────────────────
 * Search, sorting and pagination (browse), parameter rules (validate) and the
 * verification record (run) are all decided by the project service. The edge
 * mounts the owner's own input/output schemas instead of re-declaring them, so
 * the screen and the service cannot drift apart; the BFF service forwards the
 * calls and, for validation, strips secret/generated values on the way out.
 */

export type TemplateMarketplaceBrowseInput = TemplateBrowseCatalogueInput
export type TemplateMarketplaceBrowseOutput = TemplateBrowseCatalogueOutput

const templateBrowseCatalogueOps = standard.zod(
    templateBrowseCatalogueOutputSchema,
    'templateBrowseCatalogue'
)

/**
 * `GET /templates/catalogue/browse` — one searched, sorted page of marketplace
 * cards plus facets. Search and pagination happen owner-side: the edge never
 * fetches a full page to filter it.
 */
export const templateMarketplaceBrowseContract = templateBrowseCatalogueOps
    .list()
    .path('/catalogue/browse')
    .input((b) => b.query(templateBrowseCatalogueInputSchema))
    .output(templateBrowseCatalogueOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const templateParametersValidationOps = standard.zod(
    templateParametersValidationResultSchema,
    'templateParametersValidation'
)

/**
 * `POST /templates/parameters/validate` — validate one install attempt's
 * parameter values against the template version's declared parameters. The
 * edge strips secret/generated values from the normalized result before it
 * reaches the browser (see the BFF template service).
 */
export const bffTemplateValidateParametersContract =
    templateParametersValidationOps
        .create()
        .path('/parameters/validate')
        .input((b) => b.body(templateParametersValidationInputSchema))
        .output(templateParametersValidationResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

/** The exact template version a verification run checks. */
export const templateRunVerificationInputSchema = z.object({
    templateId: z.uuid(),
    version: templateVersionSchema,
})
export type TemplateRunVerificationInput = z.infer<
    typeof templateRunVerificationInputSchema
>

const templateVerificationOps = standard.zod(
    templateVerificationRecordSchema,
    'templateVerification'
)

/**
 * `POST /templates/verification/run` — run the owner's verification checks for
 * one template version and return the fresh record. The owner asserts the
 * operator; the edge only authenticates and delegates.
 */
export const bffTemplateRunVerificationContract = templateVerificationOps
    .create()
    .path('/verification/run')
    .input((b) => b.body(templateRunVerificationInputSchema))
    .output(templateVerificationRecordSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
