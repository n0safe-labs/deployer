import z from 'zod/v4'

import {
    appTemplateConfigSchema,
    databaseTemplateConfigSchema,
    templateVersionSchema,
    type DeploymentTemplate,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    templateConfigViewOf,
    templateVersionDescriptorSchema,
    type TemplateConfigField,
} from './versioning'

/**
 * Template marketplace v2 (D03): parameter forms, catalogue browsing and
 * verification badges.
 *
 * ── WHY PURE HELPERS LIVE HERE ─────────────────────────────────────────────
 * The owner service and the edge must derive the same parameters, the same
 * "what will install create" list and the same browse ordering from a stored
 * row. They live beside the schemas (like `versioning.ts`) so the two mappers
 * cannot drift apart: the service persists provenance, these functions only
 * read a row.
 *
 * ── SECRETS ARE VALIDATED, NEVER RETURNED ──────────────────────────────────
 * `normalizedValues` (and every other derived shape here) excludes secret and
 * generated values always. A secret parameter is still type/length checked
 * when the caller supplies one, and a generated key supplied by the caller is
 * a refusal (`secret_not_allowed`) — but its value never flows into a
 * normalized map, an installation record or verification evidence.
 */

export const templateParameterTypeSchema = z.enum([
    'string',
    'number',
    'boolean',
    'select',
    'secret',
])
export type TemplateParameterType = z.infer<typeof templateParameterTypeSchema>

export const templateParameterOptionSchema = z.object({
    value: z.string(),
    label: z.string(),
})
export type TemplateParameterOption = z.infer<
    typeof templateParameterOptionSchema
>

export const templateParameterSchema = z.object({
    key: z.string().min(1),
    label: z.string().min(1),
    type: templateParameterTypeSchema,
    required: z.boolean(),
    secret: z.boolean(),
    generated: z.boolean(),
    defaultValue: z.string().nullable(),
    helpText: z.string().nullable(),
    placeholder: z.string().nullable(),
    options: z.array(templateParameterOptionSchema).default([]),
    pattern: z.string().nullable(),
    minLength: z.number().int().nonnegative().nullable(),
    maxLength: z.number().int().nonnegative().nullable(),
    minimum: z.number().nullable(),
    maximum: z.number().nullable(),
    group: z.string(),
})
export type TemplateParameter = z.infer<typeof templateParameterSchema>

export const templateParameterFieldErrorSchema = z.object({
    field: z.string(),
    code: z.enum([
        'required',
        'invalid_type',
        'pattern_mismatch',
        'too_short',
        'too_long',
        'out_of_range',
        'invalid_option',
        'unknown_field',
        'secret_not_allowed',
    ]),
    message: z.string(),
})
export type TemplateParameterFieldError = z.infer<
    typeof templateParameterFieldErrorSchema
>

export const templateParametersValidationInputSchema = z.object({
    templateId: z.uuid(),
    version: templateVersionSchema.optional(),
    values: z.record(z.string(), z.string()),
})
export type TemplateParametersValidationInput = z.infer<
    typeof templateParametersValidationInputSchema
>

export const templateParametersValidationResultSchema = z.object({
    valid: z.boolean(),
    parameters: z.array(templateParameterSchema),
    fieldErrors: z.array(templateParameterFieldErrorSchema),
    /**
     * Defaults applied, supplied values kept; secrets and generated values
     * are NEVER included, and a field with an error is omitted.
     */
    normalizedValues: z.record(z.string(), z.string()),
})
export type TemplateParametersValidationResult = z.infer<
    typeof templateParametersValidationResultSchema
>

export const templateCreatesResourceSchema = z.object({
    type: z.enum([
        'service',
        'database',
        'volume',
        'generated_secret',
        'environment',
    ]),
    name: z.string(),
    detail: z.string(),
})
export type TemplateCreatesResource = z.infer<
    typeof templateCreatesResourceSchema
>

export const templateCreatesSchema = z.object({
    resources: z.array(templateCreatesResourceSchema),
})
export type TemplateCreates = z.infer<typeof templateCreatesSchema>

export const templateVerifiedStateSchema = z.enum([
    'verified',
    'unverified',
    'failed',
    'refused',
])
export type TemplateVerifiedState = z.infer<typeof templateVerifiedStateSchema>

export const templateVerificationSummarySchema = z.object({
    state: templateVerifiedStateSchema,
    version: z.string().nullable(),
    checkedAt: z.string().nullable(),
    evidence: z.record(z.string(), z.unknown()).nullable(),
})
export type TemplateVerificationSummary = z.infer<
    typeof templateVerificationSummarySchema
>

export const templateVerificationAssertionSchema = z.object({
    id: z.string(),
    label: z.string(),
    passed: z.boolean(),
    detail: z.string(),
})
export type TemplateVerificationAssertion = z.infer<
    typeof templateVerificationAssertionSchema
>

export const templateInstallShapeEvidenceSchema = z.object({
    mode: z.literal('install-shape'),
    resources: z.array(templateCreatesResourceSchema),
    assertions: z.array(templateVerificationAssertionSchema),
    failures: z.array(z.string()),
})
export type TemplateInstallShapeEvidence = z.infer<
    typeof templateInstallShapeEvidenceSchema
>

/**
 * Deploy-smoke evidence: the preflight assertions plus the real service and
 * deployment that were exercised. A refused run names the missing dependency
 * (`deployment-runner`, `service-target`) and is never a pass.
 */
export const templateDeploySmokeEvidenceSchema = z.object({
    mode: z.literal('deploy-smoke'),
    serviceId: z.uuid().nullable().default(null),
    deploymentId: z.uuid().nullable().default(null),
    dependency: z.string().nullable().default(null),
    deploymentStatus: z.string().nullable().default(null),
    resources: z.array(templateCreatesResourceSchema),
    assertions: z.array(templateVerificationAssertionSchema),
    failures: z.array(z.string()),
})
export type TemplateDeploySmokeEvidence = z.infer<
    typeof templateDeploySmokeEvidenceSchema
>

export const templateVerificationEvidenceSchema = z.discriminatedUnion('mode', [
    templateInstallShapeEvidenceSchema,
    templateDeploySmokeEvidenceSchema,
])
export type TemplateVerificationEvidence = z.infer<
    typeof templateVerificationEvidenceSchema
>

export const templateVerificationModeSchema = z.enum([
    'install-shape',
    'deploy-smoke',
])
export type TemplateVerificationMode = z.infer<
    typeof templateVerificationModeSchema
>

export const templateVerificationRecordSchema = z.object({
    templateId: z.uuid(),
    key: z.string(),
    version: z.string(),
    status: z.enum(['passed', 'failed', 'refused']),
    mode: templateVerificationModeSchema.default('install-shape'),
    deploymentId: z.uuid().nullable().optional(),
    smokeServiceId: z.uuid().nullable().optional(),
    dependency: z.string().nullable().optional(),
    checkedAt: z.string(),
    checkedBy: z.string().nullable(),
    evidence: templateVerificationEvidenceSchema,
})
export type TemplateVerificationRecord = z.infer<
    typeof templateVerificationRecordSchema
>

export const templateMarketplaceProviderSchema = z.object({
    kind: z.enum(['platform', 'custom', 'registry']),
    label: z.string(),
    registryId: z.string().nullable(),
})
export type TemplateMarketplaceProvider = z.infer<
    typeof templateMarketplaceProviderSchema
>

export const templateMarketplaceCardSchema = z.object({
    templateId: z.uuid(),
    key: z.string(),
    name: z.string(),
    /** `metadata.slogan ?? row.description`. */
    description: z.string().nullable(),
    /** The row's full description (`about`), kept separate from the slogan. */
    about: z.string().nullable(),
    /** `metadata.category ?? kind`. */
    category: z.string(),
    /** Deduped `[metadata.category?, ...metadata.tags]`, non-empty only. */
    categories: z.array(z.string()),
    tags: z.array(z.string()),
    provider: templateMarketplaceProviderSchema,
    kind: z.enum(['app', 'database']),
    latestVersion: templateVersionSchema,
    versions: z.array(templateVersionDescriptorSchema),
    creates: templateCreatesSchema,
    installCount: z.number().int().nonnegative(),
    verified: templateVerificationSummarySchema,
    parameters: z.object({
        total: z.number().int().nonnegative(),
        required: z.number().int().nonnegative(),
        hasSecrets: z.boolean(),
    }),
    releasedAt: z.string().nullable(),
    updatedAt: z.date(),
})
export type TemplateMarketplaceCard = z.infer<
    typeof templateMarketplaceCardSchema
>

export const templateBrowseCatalogueInputSchema = z.object({
    q: z.string().max(120).optional(),
    category: z.string().optional(),
    kind: z.enum(['app', 'database']).optional(),
    provider: z.enum(['platform', 'custom', 'registry']).optional(),
    runtime: z.string().optional(),
    verifiedOnly: z
        .union([z.boolean(), z.enum(['true', 'false'])])
        .transform((value) => value === true || value === 'true')
        .optional(),
    sort: z.enum(['popular', 'newest', 'name']).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(60).optional(),
})
export type TemplateBrowseCatalogueInput = z.infer<
    typeof templateBrowseCatalogueInputSchema
>

export const templateFacetSchema = z.object({
    value: z.string(),
    label: z.string(),
    count: z.number().int().nonnegative(),
})
export type TemplateFacet = z.infer<typeof templateFacetSchema>

export const templateBrowseCatalogueOutputSchema = z.object({
    items: z.array(templateMarketplaceCardSchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    totalPages: z.number().int().nonnegative(),
    facets: z.object({
        categories: z.array(templateFacetSchema),
        providers: z.array(templateFacetSchema),
        runtimes: z.array(templateFacetSchema),
        kinds: z.array(templateFacetSchema),
    }),
})
export type TemplateBrowseCatalogueOutput = z.infer<
    typeof templateBrowseCatalogueOutputSchema
>

export const templateRunVerificationInputSchema = z.object({
    templateId: z.uuid(),
    version: templateVersionSchema,
    /** install-shape is a preflight only; deploy-smoke exercises a real service. */
    mode: templateVerificationModeSchema.default('install-shape'),
    /** Target service for deploy-smoke. Absent -> typed deployment-runner refusal. */
    serviceId: z.uuid().optional(),
    environment: z.string().min(1).max(128).optional(),
})
export type TemplateRunVerificationInput = z.infer<
    typeof templateRunVerificationInputSchema
>

export const templateGetVerificationInputSchema = z.object({
    templateId: z.uuid(),
    version: templateVersionSchema,
})
export type TemplateGetVerificationInput = z.infer<
    typeof templateGetVerificationInputSchema
>

const templateBrowseCatalogueOps = standard.zod(
    templateBrowseCatalogueOutputSchema,
    'templateBrowseCatalogue'
)
const templateParametersValidationOps = standard.zod(
    templateParametersValidationResultSchema,
    'templateParametersValidation'
)
const templateVerificationRecordOps = standard.zod(
    templateVerificationRecordSchema,
    'templateVerificationRecord'
)
const templateVerificationSummaryOps = standard.zod(
    templateVerificationSummarySchema,
    'templateVerificationSummary'
)

/** GET /templates/catalogue/browse — search/filter/sort the marketplace cards. */
export const templateBrowseCatalogueContract = templateBrowseCatalogueOps
    .list()
    .path('/catalogue/browse')
    .input((b) => b.query(templateBrowseCatalogueInputSchema))
    .output(templateBrowseCatalogueOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /templates/parameters/validate — validate values against a version's parameters. */
export const templateValidateParametersContract =
    templateParametersValidationOps
        .create()
        .path('/parameters/validate')
        .input((b) => b.body(templateParametersValidationInputSchema))
        .output(templateParametersValidationResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

/** POST /templates/verification/run — record an install-shape verification for one exact version. */
export const templateRunVerificationContract = templateVerificationRecordOps
    .create()
    .path('/verification/run')
    .input((b) => b.body(templateRunVerificationInputSchema))
    .output(templateVerificationRecordSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /templates/verification/get — the latest verification summary for one exact version. */
export const templateGetVerificationContract = templateVerificationSummaryOps
    .create()
    .path('/verification/get')
    .input((b) => b.body(templateGetVerificationInputSchema))
    .output(templateVerificationSummarySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Pure helpers ─────────────────────────────────────────────────────────────

/**
 * Declared parameters from `metadata.parameters`, defensively parsed.
 *
 * Malformed entries are skipped, never guessed at. A secret or generated
 * declaration never carries a default (`defaultValue` forced null — a default
 * secret in metadata would be a stored credential), and a generated
 * declaration is forced `secret: true` and `required: false` because the
 * installer generates the value; the caller can only be refused for supplying
 * one (`secret_not_allowed` in the validator).
 */
function declaredParametersOf(
    template: DeploymentTemplate
): TemplateParameter[] {
    const raw = template.metadata?.parameters
    if (!Array.isArray(raw)) return []
    const parameters: TemplateParameter[] = []
    const seen = new Set<string>()
    for (const entry of raw) {
        const parsed = templateParameterSchema.safeParse(entry)
        if (!parsed.success) continue
        if (seen.has(parsed.data.key)) continue
        seen.add(parsed.data.key)
        const parameter = parsed.data
        parameters.push({
            ...parameter,
            defaultValue:
                parameter.secret || parameter.generated
                    ? null
                    : parameter.defaultValue,
            secret: parameter.generated ? true : parameter.secret,
            required: parameter.generated ? false : parameter.required,
        })
    }
    return parameters
}

function parameterTypeOfField(
    field: TemplateConfigField
): TemplateParameterType {
    switch (field.kind) {
        case 'number':
            return 'number'
        case 'boolean':
            return 'boolean'
        case 'secret':
            return 'secret'
        default:
            return 'string'
    }
}

function derivedParameterOf(field: TemplateConfigField): TemplateParameter {
    if (field.generated) {
        return {
            key: field.key,
            label: field.label,
            type: 'secret',
            required: false,
            secret: true,
            generated: true,
            defaultValue: null,
            helpText: field.description,
            placeholder: null,
            options: [],
            pattern: null,
            minLength: null,
            maxLength: null,
            minimum: null,
            maximum: null,
            group: field.group,
        }
    }
    const secret = field.secret || field.kind === 'secret'
    return {
        key: field.key,
        label: field.label,
        type: parameterTypeOfField(field),
        required: field.required,
        secret,
        generated: false,
        defaultValue: secret ? null : field.defaultValue,
        helpText: field.description,
        placeholder: null,
        options: [],
        pattern: null,
        minLength: null,
        maxLength: null,
        minimum: null,
        maximum: null,
        group: field.group,
    }
}

/**
 * The install-time parameters of one template row.
 *
 * Derived from the config view (editable fields become parameters, generated
 * fields become generated secrets, fixed fields stay out), then overlaid with
 * the declared `metadata.parameters`: a declared entry wins per key, and a
 * declared key the config view does not produce is appended in declared order.
 * A non-app/database kind has no install parameters.
 */
export function templateParametersOf(
    template: DeploymentTemplate
): TemplateParameter[] {
    if (template.kind !== 'app' && template.kind !== 'database') return []

    const view = templateConfigViewOf(template)
    const derived: TemplateParameter[] = []
    for (const group of view.groups) {
        for (const field of group.fields) {
            if (field.generated) {
                derived.push(derivedParameterOf(field))
            } else if (field.editable) {
                derived.push(derivedParameterOf(field))
            }
            // Fixed (non-editable) settings are owned by the version; they are
            // not caller-supplied parameters.
        }
    }

    const declared = declaredParametersOf(template)
    if (declared.length === 0) return derived
    const declaredByKey = new Map(declared.map((entry) => [entry.key, entry]))
    const merged = derived.map((entry) => declaredByKey.get(entry.key) ?? entry)
    const derivedKeys = new Set(derived.map((entry) => entry.key))
    for (const entry of declared) {
        if (!derivedKeys.has(entry.key)) merged.push(entry)
    }
    return merged
}

function fieldError(
    parameter: TemplateParameter,
    code: TemplateParameterFieldError['code'],
    message: string
): TemplateParameterFieldError {
    return { field: parameter.key, code, message }
}

/**
 * Validate caller-supplied values against a template's parameters.
 *
 * Per parameter the resolved value is the supplied value, or (for a
 * non-secret parameter only) its default. A generated key supplied with a
 * non-empty value is `secret_not_allowed` and is never normalized. Unknown
 * keys are `unknown_field`. An uncompilable declared pattern is surfaced as
 * `pattern_mismatch` on that field (the declaration is wrong; naming it as a
 * pattern failure keeps the form honest without inventing a new code).
 * `normalizedValues` contains only non-secret, error-free parameters with a
 * resolved value — secrets are omitted always.
 */
export function validateTemplateParameterValues(
    parameters: readonly TemplateParameter[],
    values: Record<string, string>
): {
    fieldErrors: TemplateParameterFieldError[]
    normalizedValues: Record<string, string>
} {
    const fieldErrors: TemplateParameterFieldError[] = []
    const normalizedValues: Record<string, string> = {}
    const knownKeys = new Set<string>()

    for (const parameter of parameters) {
        knownKeys.add(parameter.key)
        const supplied = Object.prototype.hasOwnProperty.call(
            values,
            parameter.key
        )
            ? values[parameter.key]
            : undefined

        if (parameter.generated) {
            if (supplied !== undefined && supplied !== '') {
                fieldErrors.push(
                    fieldError(
                        parameter,
                        'secret_not_allowed',
                        `${parameter.key} is generated at install and cannot be supplied`
                    )
                )
            }
            continue
        }

        const value =
            supplied ??
            (parameter.secret
                ? undefined
                : (parameter.defaultValue ?? undefined))

        if (value === undefined || value === '') {
            if (parameter.required) {
                fieldErrors.push(
                    fieldError(
                        parameter,
                        'required',
                        `${parameter.key} is required`
                    )
                )
            } else if (supplied === '') {
                // An explicitly supplied empty optional value is validated by
                // the type checks below for number/boolean/select types via
                // the supplied-value path; for string/secret it is simply an
                // absent optional value and is not normalized.
                if (
                    parameter.type === 'number' ||
                    parameter.type === 'boolean' ||
                    parameter.type === 'select'
                ) {
                    fieldErrors.push(
                        fieldError(
                            parameter,
                            'invalid_type',
                            `${parameter.key} must be a valid ${parameter.type}`
                        )
                    )
                }
            }
            continue
        }

        const errorsBefore = fieldErrors.length
        let canonical = value

        switch (parameter.type) {
            case 'number': {
                const numeric = Number(value)
                if (!Number.isFinite(numeric) || value.trim() === '') {
                    fieldErrors.push(
                        fieldError(
                            parameter,
                            'invalid_type',
                            `${parameter.key} must be a number`
                        )
                    )
                    break
                }
                canonical = String(numeric)
                if (
                    (parameter.minimum !== null &&
                        numeric < parameter.minimum) ||
                    (parameter.maximum !== null && numeric > parameter.maximum)
                ) {
                    fieldErrors.push(
                        fieldError(
                            parameter,
                            'out_of_range',
                            `${parameter.key} is out of range`
                        )
                    )
                }
                break
            }
            case 'boolean': {
                if (value !== 'true' && value !== 'false') {
                    fieldErrors.push(
                        fieldError(
                            parameter,
                            'invalid_type',
                            `${parameter.key} must be true or false`
                        )
                    )
                }
                break
            }
            case 'select': {
                if (
                    !parameter.options.some((option) => option.value === value)
                ) {
                    fieldErrors.push(
                        fieldError(
                            parameter,
                            'invalid_option',
                            `${parameter.key} is not one of the allowed options`
                        )
                    )
                }
                break
            }
            case 'string':
            case 'secret': {
                if (
                    parameter.minLength !== null &&
                    value.length < parameter.minLength
                ) {
                    fieldErrors.push(
                        fieldError(
                            parameter,
                            'too_short',
                            `${parameter.key} is too short`
                        )
                    )
                }
                if (
                    parameter.maxLength !== null &&
                    value.length > parameter.maxLength
                ) {
                    fieldErrors.push(
                        fieldError(
                            parameter,
                            'too_long',
                            `${parameter.key} is too long`
                        )
                    )
                }
                if (parameter.pattern !== null) {
                    let regex: RegExp | null
                    try {
                        regex = new RegExp(parameter.pattern)
                    } catch {
                        regex = null
                    }
                    if (regex === null) {
                        fieldErrors.push(
                            fieldError(
                                parameter,
                                'pattern_mismatch',
                                `${parameter.key} has an invalid declared pattern`
                            )
                        )
                    } else if (!regex.test(value)) {
                        fieldErrors.push(
                            fieldError(
                                parameter,
                                'pattern_mismatch',
                                `${parameter.key} does not match the required pattern`
                            )
                        )
                    }
                }
                break
            }
        }

        if (!parameter.secret && fieldErrors.length === errorsBefore) {
            normalizedValues[parameter.key] = canonical
        }
    }

    for (const key of Object.keys(values)) {
        if (knownKeys.has(key)) continue
        fieldErrors.push({
            field: key,
            code: 'unknown_field',
            message: `${key} is not a parameter of this template`,
        })
    }

    return { fieldErrors, normalizedValues }
}

/**
 * What installing this exact row creates, derived from its parsed config.
 * An unparseable config creates nothing the helper can truthfully name.
 */
export function templateCreatesOf(
    template: DeploymentTemplate
): TemplateCreates {
    if (template.kind === 'database') {
        const parsed = databaseTemplateConfigSchema.safeParse(template.config)
        if (!parsed.success) return { resources: [] }
        const config = parsed.data
        return {
            resources: [
                {
                    type: 'database',
                    name: template.key,
                    detail: `${config.engine} · ${config.image} · port ${String(config.port)} · ${String(config.volumeSizeGb)} GB volume at ${config.volumePath}`,
                },
                {
                    type: 'volume',
                    name: `${template.key}-data`,
                    detail: config.volumePath,
                },
            ],
        }
    }
    if (template.kind !== 'app') return { resources: [] }

    const parsed = appTemplateConfigSchema.safeParse(template.config)
    if (!parsed.success) return { resources: [] }
    const config = parsed.data
    const resources: TemplateCreatesResource[] = [
        {
            type: 'service',
            name: template.key,
            detail:
                config.port === undefined
                    ? `${config.image} · port —`
                    : `${config.image} · port ${String(config.port)}`,
        },
    ]
    for (const mount of config.mounts) {
        resources.push({
            type: 'volume',
            name: mount.volume,
            detail: mount.readOnly
                ? `${mount.target} (read-only)`
                : mount.target,
        })
    }
    for (const key of Object.keys(config.generatedSecrets)) {
        resources.push({
            type: 'generated_secret',
            name: key,
            detail: 'generated at install',
        })
    }
    for (const [key, value] of Object.entries(config.env)) {
        if (value === '') continue
        resources.push({
            type: 'environment',
            name: key,
            detail: 'template default',
        })
    }
    return { resources }
}

/** The runtime a card runs on: a database's engine, or `container` for an app. */
export function templateMarketplaceRuntimeOf(
    card: TemplateMarketplaceCard
): string {
    if (card.kind === 'app') return 'container'
    const resource = card.creates.resources.find(
        (entry) => entry.type === 'database'
    )
    if (resource !== undefined) {
        const engine = resource.detail.split(' · ')[0]?.trim()
        if (engine !== undefined && engine.length > 0) return engine
    }
    return 'database'
}

function facetCounts(
    entries: readonly { readonly value: string; readonly label: string }[]
): TemplateFacet[] {
    const counts = new Map<string, TemplateFacet>()
    for (const entry of entries) {
        const existing = counts.get(entry.value)
        if (existing !== undefined) {
            existing.count += 1
        } else {
            counts.set(entry.value, { ...entry, count: 1 })
        }
    }
    return [...counts.values()].sort(
        (left, right) =>
            right.count - left.count || left.label.localeCompare(right.label)
    )
}

/**
 * Search, filter, sort, paginate and facet marketplace cards. Pure: the
 * service loads the cards, this helper owns only the ordering rules so the
 * edge and tests share them.
 *
 * ── FACETS ARE OVER THE QUERY, NOT THE FILTERS ─────────────────────────────
 * Facet counts are computed over the cards matching `q` only (every key),
 * before category/kind/provider/runtime/verified filters are applied. That
 * is why a screen can show "12 analytics (3 verified)" while a category
 * filter is active without the counts collapsing to the filtered page.
 * Each card counts once per facet value.
 */
export function browseMarketplaceCards(
    cards: readonly TemplateMarketplaceCard[],
    input: TemplateBrowseCatalogueInput = {}
): TemplateBrowseCatalogueOutput {
    const page = input.page ?? 1
    const pageSize = input.pageSize ?? 24
    const sort = input.sort ?? 'popular'
    const query = input.q?.trim().toLowerCase() ?? ''

    const matchesQuery = (card: TemplateMarketplaceCard): boolean => {
        if (query.length === 0) return true
        const haystacks: string[] = [
            card.name,
            card.description ?? '',
            card.about ?? '',
            card.key,
            ...card.tags,
            ...card.categories,
            ...card.creates.resources.flatMap((resource) => [
                resource.name,
                resource.detail,
            ]),
        ]
        return haystacks.some((entry) => entry.toLowerCase().includes(query))
    }

    const queryMatched = cards.filter(matchesQuery)

    const facetEntries = {
        categories: queryMatched.flatMap((card) =>
            [...new Set(card.categories)]
                .filter((value) => value.length > 0)
                .map((value) => ({ value, label: value }))
        ),
        providers: queryMatched.map((card) => ({
            value: card.provider.kind,
            label: card.provider.label,
        })),
        runtimes: queryMatched.map((card) => {
            const runtime = templateMarketplaceRuntimeOf(card)
            return { value: runtime, label: runtime }
        }),
        kinds: queryMatched.map((card) => ({
            value: card.kind,
            label: card.kind,
        })),
    }
    const facets = {
        categories: facetCounts(facetEntries.categories),
        providers: facetCounts(facetEntries.providers),
        runtimes: facetCounts(facetEntries.runtimes),
        kinds: facetCounts(facetEntries.kinds),
    }

    const runtimeQuery = input.runtime?.trim().toLowerCase()
    const filtered = queryMatched.filter((card) => {
        if (
            input.category !== undefined &&
            !card.categories.includes(input.category)
        )
            return false
        if (input.kind !== undefined && card.kind !== input.kind) return false
        if (
            input.provider !== undefined &&
            card.provider.kind !== input.provider
        )
            return false
        if (
            runtimeQuery !== undefined &&
            runtimeQuery.length > 0 &&
            templateMarketplaceRuntimeOf(card).toLowerCase() !== runtimeQuery
        )
            return false
        if (input.verifiedOnly === true && card.verified.state !== 'verified')
            return false
        return true
    })

    const sorted = [...filtered].sort((left, right) => {
        if (sort === 'name') return left.name.localeCompare(right.name)
        if (sort === 'newest') {
            const leftTime =
                left.releasedAt === null
                    ? left.updatedAt.getTime()
                    : Date.parse(left.releasedAt)
            const rightTime =
                right.releasedAt === null
                    ? right.updatedAt.getTime()
                    : Date.parse(right.releasedAt)
            return rightTime - leftTime
        }
        return (
            right.installCount - left.installCount ||
            left.name.localeCompare(right.name)
        )
    })

    const total = sorted.length
    const totalPages = Math.ceil(total / pageSize)
    const start = (page - 1) * pageSize
    return {
        items: sorted.slice(start, start + pageSize),
        total,
        page,
        pageSize,
        totalPages,
        facets,
    }
}

/** Read a string field of a record-shaped metadata value defensively. */
export function templateMetadataString(
    metadata: Record<string, unknown> | null | undefined,
    key: string
): string | null {
    if (metadata === null || metadata === undefined) return null
    const value = metadata[key]
    return typeof value === 'string' && value.length > 0 ? value : null
}

/** Read a string-array field of metadata defensively (non-strings dropped). */
export function templateMetadataStrings(
    metadata: Record<string, unknown> | null | undefined,
    key: string
): string[] {
    if (metadata === null || metadata === undefined) return []
    const value = metadata[key]
    if (!Array.isArray(value)) return []
    return value.filter(
        (entry): entry is string =>
            typeof entry === 'string' && entry.length > 0
    )
}
