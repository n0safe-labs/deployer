import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    templateApplyVersionMigrationContract,
    templateCreateContract,
    templateDeleteContract,
    templateImportRegistryManifestContract,
    templateInstallContract,
    templatePreviewVersionMigrationContract,
    templateUpdateContract,
} from '@deployer/project-contracts/modules/template/index'

import { templateCatalogueContract } from './catalogue'
import { templateDetailContract } from './detail'
import {
    templateMarketplaceBrowseContract,
    bffTemplateRunVerificationContract,
    bffTemplateValidateParametersContract,
} from './marketplace'

/**
 * Templates — the dashboard's screen contract.
 *
 * ── WHAT THE EDGE OWNS ──────────────────────────────────────────────────────
 * Two composed reads (`catalogue`, `detail`) answer what the list and detail
 * pages render, including validation and compatibility. They are not the
 * project service's procedures: the owner keeps `list`/`findById`/`validate`/
 * `validateCompatibility`/`listInstallations`/`listVersionMigrations` for its own
 * surface, and the edge calls them concurrently.
 *
 * ── WHAT THE EDGE FORWARDS ──────────────────────────────────────────────────
 * The catalogue writes (`create`/`update`/`delete`), the migration preview/apply
 * pair, `install`, and the registry manifest import. Those are ACTIONS with rules
 * the owner must enforce and an edge gate the BFF must apply; re-declaring their
 * shape here would drift. The input/output schemas are the project contract's own.
 * Marketplace v2 adds `browseCatalogue` (owner-side search/pagination),
 * `validateParameters` (owner validation, secret-stripped at the edge) and
 * `runVerification`, mounted in `./marketplace` on the owner's schemas.
 *
 * The registry list read is deliberately NOT mounted: the owner still serves it,
 * but the catalogue screen gets its registry state from the project service's
 * composed reads, so a pass-through list would be a second, unused surface.
 */
export const bffTemplateContract = oc
    .meta(openapi({ tags: ['Template'], prefix: '/templates' }))
    .router({
        catalogue: templateCatalogueContract,
        detail: templateDetailContract,
        create: templateCreateContract,
        update: templateUpdateContract,
        delete: templateDeleteContract,
        previewVersionMigration: templatePreviewVersionMigrationContract,
        applyVersionMigration: templateApplyVersionMigrationContract,
        install: templateInstallContract,
        importRegistryManifest: templateImportRegistryManifestContract,
        browseCatalogue: templateMarketplaceBrowseContract,
        validateParameters: bffTemplateValidateParametersContract,
        runVerification: bffTemplateRunVerificationContract,
    })

export type BffTemplateContract = typeof bffTemplateContract

export * from './catalogue'
export * from './detail'
export * from './marketplace'

export type {
    TemplateBrowseCatalogueInput,
    TemplateBrowseCatalogueOutput,
    TemplateConfigField,
    TemplateConfigFieldKind,
    TemplateConfigGroup,
    TemplateConfigView,
    TemplateCreates,
    TemplateCreatesResource,
    TemplateFacet,
    TemplateInstallInput,
    TemplateListInput,
    TemplateMarketplaceCard,
    TemplateParameter,
    TemplateParameterFieldError,
    TemplateParameterOption,
    TemplateParameterType,
    TemplateParametersValidationInput,
    TemplateParametersValidationResult,
    TemplateRegistryManifest,
    TemplateRegistryManifestImportInput,
    TemplateRegistryManifestImportResult,
    TemplateRegistryManifestListResult,
    TemplateRegistryManifestSummary,
    TemplateRegistrySource,
    TemplateRegistryTemplate,
    TemplateRegistryTrustPolicy,
    TemplateRegistryVersion,
    TemplateTrust,
    TemplateVerifiedState,
    TemplateVerificationRecord,
    TemplateVerificationSummary,
    TemplateVersionConfigChange,
    TemplateVersionConfigManifest,
    TemplateVersionDescriptor,
    TemplateVersionView,
} from '@deployer/project-contracts/modules/template/index'

export {
    templateBrowseCatalogueInputSchema,
    templateBrowseCatalogueOutputSchema,
    templateConfigFieldKindSchema,
    templateConfigFieldSchema,
    templateConfigGroupSchema,
    templateConfigViewSchema,
    templateCreatesResourceSchema,
    templateCreatesSchema,
    templateFacetSchema,
    templateMarketplaceCardSchema,
    templateMarketplaceProviderSchema,
    templateParameterFieldErrorSchema,
    templateParameterOptionSchema,
    templateParameterSchema,
    templateParameterTypeSchema,
    templateParametersValidationInputSchema,
    templateParametersValidationResultSchema,
    templateRegistryManifestImportInputSchema,
    templateRegistryManifestImportResultSchema,
    templateRegistryManifestListResultSchema,
    templateRegistryManifestSchema,
    templateRegistryManifestSummarySchema,
    templateRegistrySourceSchema,
    templateRegistryTemplateSchema,
    templateRegistryTrustPolicySchema,
    templateRegistryVersionSchema,
    templateTrustSchema,
    templateVerifiedStateSchema,
    templateVerificationEvidenceSchema,
    templateVerificationRecordSchema,
    templateVerificationSummarySchema,
    templateVersionConfigChangeSchema,
    templateVersionConfigManifestSchema,
    templateVersionDescriptorSchema,
    templateVersionViewSchema,
} from '@deployer/project-contracts/modules/template/index'
