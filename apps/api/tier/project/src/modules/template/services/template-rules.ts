import {
    appTemplateConfigSchema,
    builderIdSchema,
    databaseTemplateConfigSchema,
    deployStrategySchema,
    providerIdSchema,
    templateCreateInputSchema,
    templateEnvironmentSchema,
    type DeploymentTemplate,
    type TemplateCompatibilityMatrix,
    type TemplateCompatibilityValidationInput,
    type TemplateCompatibilityValidationResult,
    type TemplateCreateInput,
    type TemplateKind,
    type TemplateResolveInput,
    type TemplateResolveResult,
    type TemplateValidationIssue,
    type TemplateValidationResult,
    type TemplateVersionTransform,
} from '@deployer/contracts-entities'

/**
 * Pure template decisions (AGENTS.md rule 0 allows functions with no
 * collaborators). The service loads rows; these functions decide.
 */

const issue = (
    code: string,
    message: string,
    severity: 'error' | 'warning' | 'info' = 'error',
    path: (string | number)[] = []
): TemplateValidationIssue => ({ code, message, severity, path })

function semanticIssues(template: TemplateCreateInput): TemplateValidationIssue[] {
    const issues: TemplateValidationIssue[] = []

    if (template.kind === 'app') {
        const config = appTemplateConfigSchema.parse(template.config)
        if (/\s/.test(config.image)) {
            issues.push(
                issue(
                    'template.image.invalid',
                    'The image reference must not contain whitespace',
                    'error',
                    ['config', 'image']
                )
            )
        }
        const collision = Object.keys(config.generatedSecrets).find(
            (key) => config.env[key] !== undefined && config.env[key] !== ''
        )
        if (collision !== undefined) {
            issues.push(
                issue(
                    'template.secret.collision',
                    `"${collision}" is both a literal env value and a generated secret`,
                    'error',
                    ['config', 'generatedSecrets', collision]
                )
            )
        }
        for (const mount of config.mounts) {
            if (!mount.target.startsWith('/')) {
                issues.push(
                    issue(
                        'template.mount.relative',
                        `Mount target "${mount.target}" must be an absolute path`,
                        'error',
                        ['config', 'mounts', mount.target]
                    )
                )
            }
        }
    }

    if (template.kind === 'database') {
        const config = databaseTemplateConfigSchema.parse(template.config)
        if (!config.volumePath.startsWith('/')) {
            issues.push(
                issue(
                    'template.database.volume',
                    'The data volume path must be absolute',
                    'error',
                    ['config', 'volumePath']
                )
            )
        }
        if (config.healthcheckTest.length === 0) {
            issues.push(
                issue(
                    'template.database.healthcheck',
                    'A database template needs a healthcheck so provisioning can prove it runs',
                    'warning',
                    ['config', 'healthcheckTest']
                )
            )
        }
    }

    return issues
}

/** What `template.validate*` returns: structural (schema) + semantic (catalogue rules). */
export function validateTemplate(input: unknown): TemplateValidationResult {
    const parsed = templateCreateInputSchema.safeParse(input)
    if (!parsed.success) {
        return {
            valid: false,
            structuralValid: false,
            semanticValid: true,
            issues: parsed.error.issues.map((entry) =>
                issue(
                    'template.structural',
                    entry.message,
                    'error',
                    entry.path.map((part) =>
                        typeof part === 'number' ? part : String(part)
                    )
                )
            ),
            normalizedTemplate: undefined,
        }
    }

    const issues = semanticIssues(parsed.data)
    const semanticValid = issues.every((entry) => entry.severity !== 'error')
    return {
        valid: semanticValid,
        structuralValid: true,
        semanticValid,
        issues,
        normalizedTemplate: parsed.data,
    }
}

/** Structural-only validation: the schema, nothing else. */
export function validateTemplateStructural(input: unknown): TemplateValidationResult {
    const parsed = templateCreateInputSchema.safeParse(input)
    if (parsed.success) {
        return {
            valid: true,
            structuralValid: true,
            semanticValid: true,
            issues: [],
            normalizedTemplate: parsed.data,
        }
    }
    return {
        valid: false,
        structuralValid: false,
        semanticValid: true,
        issues: parsed.error.issues.map((entry) =>
            issue(
                'template.structural',
                entry.message,
                'error',
                entry.path.map((part) =>
                    typeof part === 'number' ? part : String(part)
                )
            )
        ),
        normalizedTemplate: undefined,
    }
}

/** Semantic-only validation: schema first (a schema failure is reported, not thrown). */
export function validateTemplateSemantic(input: unknown): TemplateValidationResult {
    const structural = validateTemplateStructural(input)
    if (!structural.structuralValid || structural.normalizedTemplate === undefined)
        return structural
    const issues = semanticIssues(structural.normalizedTemplate)
    return {
        valid: issues.every((entry) => entry.severity !== 'error'),
        structuralValid: true,
        semanticValid: issues.every((entry) => entry.severity !== 'error'),
        issues,
        normalizedTemplate: structural.normalizedTemplate,
    }
}

const SET_KINDS = [
    'provider',
    'build',
    'deploy',
    'route',
    'preview',
    'dependency',
    'app',
    'database',
] as const satisfies readonly TemplateKind[]

/** Validate a template set (one fragment per kind). */
export function validateTemplateSet(
    byKind: Partial<Record<TemplateKind, unknown>>,
    strict = true
): {
    valid: boolean
    issues: TemplateValidationIssue[]
    byKind: Partial<Record<TemplateKind, TemplateValidationResult>>
} {
    const results: Partial<Record<TemplateKind, TemplateValidationResult>> = {}
    const issues: TemplateValidationIssue[] = []

    for (const kind of SET_KINDS) {
        const candidate = byKind[kind]
        if (candidate === undefined) continue
        const result = validateTemplate(candidate)
        results[kind] = result
        issues.push(...result.issues)
        if (strict && candidate && typeof candidate === 'object' && 'kind' in candidate) {
            const declared = (candidate as { kind?: unknown }).kind
            if (declared !== kind) {
                issues.push(
                    issue(
                        'template.set.kindMismatch',
                        `The ${kind} slot contains a ${String(declared)} template`,
                        'error',
                        [kind]
                    )
                )
            }
        }
    }

    return {
        valid: issues.every((entry) => entry.severity !== 'error'),
        issues,
        byKind: results,
    }
}

function pickLayer(
    templates: ReadonlyMap<string, DeploymentTemplate>,
    id: string | undefined
): DeploymentTemplate | undefined {
    if (id === undefined) return undefined
    return templates.get(id)
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Deep merge where objects merge, arrays and scalars replace. */
export function mergeConfig(
    base: Record<string, unknown>,
    overlay: Record<string, unknown>
): Record<string, unknown> {
    const result: Record<string, unknown> = { ...base }
    for (const [key, value] of Object.entries(overlay)) {
        const current = result[key]
        result[key] =
            isPlainRecord(current) && isPlainRecord(value)
                ? mergeConfig(current, value)
                : value
    }
    return result
}

/**
 * Resolve a layered template chain: global → provider → project → environment → run.
 * A layer with no template id is recorded as not applied, so the trace explains
 * where every value came from.
 */
export function resolveTemplateChain(
    input: TemplateResolveInput,
    templates: ReadonlyMap<string, DeploymentTemplate>
): TemplateResolveResult {
    const layers: { layer: string; id?: string; override?: unknown }[] = [
        { layer: 'global', id: input.chain.globalTemplateId },
        { layer: 'provider', id: input.chain.providerTemplateId },
        { layer: 'project', id: input.chain.projectTemplateId },
        { layer: 'environment', id: input.chain.environmentTemplateId },
        { layer: 'run', id: input.chain.runTemplateId },
    ]

    const issues: TemplateValidationIssue[] = []
    const trace: TemplateResolveResult['chainTrace'] = []
    let merged: Record<string, unknown> | undefined

    for (const layer of layers) {
        const template =
            layer.id === undefined ? undefined : pickLayer(templates, layer.id)
        const inline = input.chain.inlineOverrides?.[
            layer.layer as keyof NonNullable<
                TemplateResolveInput['chain']['inlineOverrides']
            >
        ]

        if (layer.id !== undefined && template === undefined) {
            issues.push(
                issue(
                    'template.resolve.missing',
                    `The ${layer.layer} template ${layer.id} does not exist`,
                    'error',
                    [layer.layer]
                )
            )
        }
        if (template !== undefined && template.kind !== input.kind) {
            issues.push(
                issue(
                    'template.resolve.kindMismatch',
                    `The ${layer.layer} template is a ${template.kind}, not a ${input.kind}`,
                    'error',
                    [layer.layer]
                )
            )
        }

        if (template !== undefined) {
            merged = mergeConfig(
                merged ?? {},
                template.config
            )
        }
        if (inline !== undefined) {
            merged = mergeConfig(merged ?? {}, inline)
        }

        trace.push({
            layer: layer.layer as TemplateResolveResult['chainTrace'][number]['layer'],
            applied: template !== undefined || inline !== undefined,
            source:
                template !== undefined
                    ? 'template'
                    : inline !== undefined
                      ? 'inlineOverride'
                      : 'none',
            templateId: template?.id,
            templateVersion: template?.version,
            notes:
                template !== undefined && template.kind !== input.kind
                    ? ['kind mismatch: the layer was merged anyway']
                    : [],
        })
    }

    const resolved = merged !== undefined && issues.every((entry) => entry.severity !== 'error')
    return {
        resolved,
        kind: input.kind,
        resolvedConfig: resolved
            ? (merged as unknown as TemplateResolveResult['resolvedConfig'])
            : undefined,
        chainTrace: trace,
        issues,
    }
}

// ─── Compatibility (FEAT-004's data, used by FEAT-001's validate) ────────────

const ALL_STRATEGIES = deployStrategySchema.options
const ALL_ENVIRONMENTS = templateEnvironmentSchema.options

/** Strategies each builder can honour. `static` cannot do a canary: there is no second task. */
const SUPPORTED_STRATEGIES: Record<string, readonly string[]> = {
    dockerfile: ALL_STRATEGIES,
    nixpacks: ALL_STRATEGIES,
    buildpack: ALL_STRATEGIES,
    railpack: ['recreate', 'rolling', 'blue_green'],
    docker_compose: ['recreate', 'rolling'],
    external: ['recreate', 'rolling'],
    static: ['recreate'],
}

export function buildCompatibilityMatrix(): TemplateCompatibilityMatrix {
    const matrix: TemplateCompatibilityMatrix['matrix'] = []
    for (const provider of providerIdSchema.options) {
        for (const buildStrategy of builderIdSchema.options) {
            for (const deployStrategy of ALL_STRATEGIES) {
                const reasons: string[] = []
                if (provider === 'static' && buildStrategy !== 'static')
                    reasons.push('A static provider only runs the static builder')
                if (provider !== 'static' && buildStrategy === 'static')
                    reasons.push('The static builder requires the static provider')
                if (
                    !(SUPPORTED_STRATEGIES[buildStrategy] ?? []).includes(
                        deployStrategy
                    )
                )
                    reasons.push(
                        `"${buildStrategy}" cannot honour the "${deployStrategy}" strategy`
                    )
                matrix.push({
                    provider,
                    buildStrategy,
                    deployStrategy,
                    environments: [...ALL_ENVIRONMENTS],
                    supported: reasons.length === 0,
                    reasons,
                })
            }
        }
    }
    return { generatedAt: new Date(), matrix }
}

export function validateCompatibility(
    input: TemplateCompatibilityValidationInput
): TemplateCompatibilityValidationResult {
    const reasons: string[] = []
    if (input.provider === 'static' && input.buildStrategy !== 'static')
        reasons.push('A static provider only runs the static builder')
    if (input.provider !== 'static' && input.buildStrategy === 'static')
        reasons.push('The static builder requires the static provider')
    if (
        !(SUPPORTED_STRATEGIES[input.buildStrategy] ?? []).includes(
            input.deployStrategy
        )
    )
        reasons.push(
            `"${input.buildStrategy}" cannot honour the "${input.deployStrategy}" strategy`
        )
    return {
        compatible: reasons.length === 0,
        reasons,
        evaluated: {
            provider: input.provider,
            buildStrategy: input.buildStrategy,
            deployStrategy: input.deployStrategy,
            environment: input.environment,
        },
    }
}

// ─── Version migrations (FEAT-004) ──────────────────────────────────────────

/** The registered transforms. Empty until a catalogue version needs one. */
export const TEMPLATE_VERSION_TRANSFORMS: readonly TemplateVersionTransform[] =
    []

export function listVersionTransforms(filter: {
    kind?: TemplateKind
    direction?: 'up' | 'down'
    fromVersion?: string
    toVersion?: string
}): TemplateVersionTransform[] {
    return TEMPLATE_VERSION_TRANSFORMS.filter(
        (transform) =>
            (filter.kind === undefined || transform.kind === filter.kind) &&
            (filter.direction === undefined ||
                transform.direction === filter.direction) &&
            (filter.fromVersion === undefined ||
                transform.fromVersion === filter.fromVersion) &&
            (filter.toVersion === undefined ||
                transform.toVersion === filter.toVersion)
    )
}

export function findVersionTransform(
    fromVersion: string,
    toVersion: string,
    direction: 'up' | 'down'
): TemplateVersionTransform | undefined {
    return TEMPLATE_VERSION_TRANSFORMS.find(
        (transform) =>
            transform.fromVersion === fromVersion &&
            transform.toVersion === toVersion &&
            transform.direction === direction
    )
}

/** A version bump that needs no config change still migrates; only a gap needs a transform. */
export function previewVersionMigration(input: {
    fromVersion: string
    toVersion: string
    direction: 'up' | 'down'
    config: unknown
}): {
    canMigrate: boolean
    selectedTransform?: TemplateVersionTransform
    migratedConfig?: unknown
    issues: TemplateValidationIssue[]
} {
    const selected = findVersionTransform(
        input.fromVersion,
        input.toVersion,
        input.direction
    )
    const issues: TemplateValidationIssue[] = []
    if (selected === undefined && input.fromVersion !== input.toVersion) {
        issues.push(
            issue(
                'template.migration.missing',
                `No ${input.direction} transform from ${input.fromVersion} to ${input.toVersion}`,
                'error'
            )
        )
        return { canMigrate: false, issues }
    }
    return {
        canMigrate: true,
        selectedTransform: selected,
        migratedConfig: input.config,
        issues,
    }
}
