export {
    templateKindSchema,
    templateScopeSchema,
    templateStatusSchema,
    templateVersionSchema,
    providerIdSchema,
    builderIdSchema,
} from './vocabulary.schema'

export type {
    TemplateKind,
    TemplateScope,
    TemplateStatus,
} from './vocabulary.schema'

export {
    providerTemplateConfigSchema,
    buildTemplateConfigSchema,
    deployTemplateConfigSchema,
    deployStrategySchema,
    templateEnvironmentSchema,
    routeTemplateConfigSchema,
    previewTemplateConfigSchema,
    dependencyTemplateConfigSchema,
    appTemplateConfigSchema,
    databaseTemplateConfigSchema,
    templateConfigSchema,
    templateRequirementsSchema,
} from './config.schema'

export type {
    TemplateRequirements,
    ProviderTemplateConfig,
    BuildTemplateConfig,
    DeployTemplateConfig,
    DeployStrategy,
    TemplateEnvironment,
    RouteTemplateConfig,
    PreviewTemplateConfig,
    DependencyTemplateConfig,
    AppTemplateConfig,
    DatabaseTemplateConfig,
    TemplateConfig,
} from './config.schema'

export {
    templateCompatibilityStatusSchema,
    templateNodeFactsSchema,
    templateCompatibilityCheckSchema,
    templateCompatibilityMatrixItemSchema,
    templateCompatibilityMatrixSchema,
    templateCompatibilityValidationInputSchema,
    templateCompatibilityValidationResultSchema,
} from './compatibility.schema'

export type {
    TemplateCompatibilityStatus,
    TemplateNodeFacts,
    TemplateCompatibilityCheck,
    TemplateCompatibilityMatrixItem,
    TemplateCompatibilityMatrix,
    TemplateCompatibilityValidationInput,
    TemplateCompatibilityValidationResult,
} from './compatibility.schema'

export {
    deploymentTemplateSchema,
    providerTemplateCreateSchema,
    buildTemplateCreateSchema,
    deployTemplateCreateSchema,
    routeTemplateCreateSchema,
    previewTemplateCreateSchema,
    dependencyTemplateCreateSchema,
    appTemplateCreateSchema,
    databaseTemplateCreateSchema,
    templateCreateInputSchema,
    templateUpdateInputSchema,
    templateInstallInputSchema,
    templateInstallationSchema,
    templateCatalogueEntrySchema,
} from './templates.schema'

export type {
    DeploymentTemplate,
    TemplateCreateInput,
    TemplateUpdateInput,
    TemplateInstallInput,
    TemplateInstallation,
    TemplateCatalogueEntry,
} from './templates.schema'

export {
    templateValidationIssueSeveritySchema,
    templateValidationIssueSchema,
    templateSemanticValidationContextSchema,
    templateValidationInputSchema,
    templateValidationResultSchema,
    templateSetValidationInputSchema,
    templateSetValidationResultSchema,
} from './validation.schema'

export type {
    TemplateValidationIssueSeverity,
    TemplateValidationIssue,
    TemplateSemanticValidationContext,
    TemplateValidationInput,
    TemplateValidationResult,
    TemplateSetValidationInput,
    TemplateSetValidationResult,
} from './validation.schema'

export {
    templateResolverLayerSchema,
    templateResolverContextSchema,
    templateResolverChainInputSchema,
    templateResolveInputSchema,
    templateResolvedLayerTraceSchema,
    templateResolveResultSchema,
    templateSetResolveInputSchema,
    templateSetResolveResultSchema,
} from './resolver.schema'

export type {
    TemplateResolverLayer,
    TemplateResolverContext,
    TemplateResolverChainInput,
    TemplateResolveInput,
    TemplateResolvedLayerTrace,
    TemplateResolveResult,
    TemplateSetResolveInput,
    TemplateSetResolveResult,
} from './resolver.schema'

export {
    templateMigrationDirectionSchema,
    templateMigrationOperationSchema,
    templateVersionTransformSchema,
    templateConfigFieldChangeSchema,
    templateMigrationSafetyCheckSchema,
    templateLatestVersionSchema,
    templateVersionMigrationPreviewInputSchema,
    templateVersionMigrationPreviewResultSchema,
    templateVersionMigrationApplyInputSchema,
    templateVersionMigrationApplyResultSchema,
    templateVersionMigrationListInputSchema,
    templateVersionMigrationListResultSchema,
} from './migration.schema'

export type {
    TemplateMigrationDirection,
    TemplateMigrationOperation,
    TemplateVersionTransform,
    TemplateConfigFieldChange,
    TemplateMigrationSafetyCheck,
    TemplateLatestVersion,
    TemplateVersionMigrationPreviewInput,
    TemplateVersionMigrationPreviewResult,
    TemplateVersionMigrationApplyInput,
    TemplateVersionMigrationApplyResult,
    TemplateVersionMigrationListInput,
    TemplateVersionMigrationListResult,
} from './migration.schema'
