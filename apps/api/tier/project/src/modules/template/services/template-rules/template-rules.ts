import {
    appTemplateConfigSchema,
    builderIdSchema,
    databaseTemplateConfigSchema,
    deployStrategySchema,
    providerIdSchema,
    templateConfigSchema,
    templateCreateInputSchema,
    templateEnvironmentSchema,
    type DeploymentTemplate,
    type TemplateCompatibilityCheck,
    type TemplateCompatibilityMatrix,
    type TemplateCompatibilityStatus,
    type TemplateCompatibilityValidationInput,
    type TemplateCompatibilityValidationResult,
    type TemplateConfigFieldChange,
    type TemplateCreateInput,
    type TemplateKind,
    type TemplateLatestVersion,
    type TemplateNodeFacts,
    type TemplateRequirements,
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

function semanticIssues(
    template: TemplateCreateInput
): TemplateValidationIssue[] {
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
export function validateTemplateStructural(
    input: unknown
): TemplateValidationResult {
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
export function validateTemplateSemantic(
    input: unknown
): TemplateValidationResult {
    const structural = validateTemplateStructural(input)
    if (
        !structural.structuralValid ||
        structural.normalizedTemplate === undefined
    )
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
        if (
            strict &&
            candidate &&
            typeof candidate === 'object' &&
            'kind' in candidate
        ) {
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

    const finalIssues =
        Object.keys(results).length === 0
            ? [
                  ...issues,
                  issue(
                      'template.set.empty',
                      'The set names no template to validate',
                      'error',
                      ['templates']
                  ),
              ]
            : issues
    return {
        valid: finalIssues.every((entry) => entry.severity !== 'error'),
        issues: finalIssues,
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
        const inline =
            input.chain.inlineOverrides?.[
                layer.layer as keyof NonNullable<
                    TemplateResolveInput['chain']['inlineOverrides']
                >
            ]

        if (layer.id !== undefined && template === undefined) {
            issues.push(
                issue(
                    'template.resolve.missing',
                    `The ${layer.layer} template ${layer.id} does not exist; remove it from the chain or install it first`,
                    input.strict ? 'error' : 'warning',
                    [layer.layer]
                )
            )
        }
        if (template !== undefined && template.kind !== input.kind) {
            issues.push(
                issue(
                    'template.resolve.kindMismatch',
                    `The ${layer.layer} template is a ${template.kind}, not a ${input.kind}; replace it with a ${input.kind} template`,
                    input.strict ? 'error' : 'warning',
                    [layer.layer]
                )
            )
        }

        if (template !== undefined) {
            merged = mergeConfig(merged ?? {}, template.config)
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

    if (merged === undefined) {
        issues.push(
            issue(
                'template.resolve.empty',
                'The chain names no template and no inline override, so there is nothing to resolve',
                input.strict ? 'error' : 'warning',
                ['chain']
            )
        )
    }

    const resolved =
        merged !== undefined &&
        issues.every((entry) => entry.severity !== 'error')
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
                    reasons.push(
                        'A static provider only runs the static builder'
                    )
                if (provider !== 'static' && buildStrategy === 'static')
                    reasons.push(
                        'The static builder requires the static provider'
                    )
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

function compatibilityCheck(
    id: string,
    dimension: TemplateCompatibilityCheck['dimension'],
    status: TemplateCompatibilityCheck['status'],
    title: string,
    detail: string
): TemplateCompatibilityCheck {
    return { id, dimension, status, title, detail }
}

function compatibilityStatus(
    checks: readonly TemplateCompatibilityCheck[]
): TemplateCompatibilityStatus {
    if (checks.some((check) => check.status === 'fail')) return 'incompatible'
    if (checks.some((check) => check.status === 'unknown')) return 'unknown'
    return checks.length > 0 ? 'compatible' : 'unknown'
}

function normalizeArchitecture(value: string): string {
    const normalized = value.trim().toLowerCase()
    switch (normalized) {
        case 'x86_64':
        case 'x64':
        case 'x86-64':
            return 'amd64'
        case 'aarch64':
        case 'arm64v8':
            return 'arm64'
        case 'armv7':
        case 'armhf':
            return 'arm/v7'
        default:
            return normalized
    }
}

/** `1.2.3-alpha` → `[1, 2, 3]` + `['alpha']`; build metadata is deliberately ignored. */
function parseVersion(
    value: string
): { core: readonly number[]; prerelease: readonly string[] } | null {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(value)
    if (match === null) return null
    return {
        core: [Number(match[1]), Number(match[2]), Number(match[3])],
        prerelease: match[4] === undefined ? [] : match[4].split('.'),
    }
}

/** Semver precedence, including the rule that a prerelease sorts before its release. */
export function compareTemplateVersions(left: string, right: string): number {
    const a = parseVersion(left)
    const b = parseVersion(right)
    if (a === null || b === null) return left.localeCompare(right)

    for (let index = 0; index < 3; index += 1) {
        const difference = (a.core[index] ?? 0) - (b.core[index] ?? 0)
        if (difference !== 0) return difference
    }
    if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
    if (a.prerelease.length === 0) return 1
    if (b.prerelease.length === 0) return -1

    const length = Math.max(a.prerelease.length, b.prerelease.length)
    for (let index = 0; index < length; index += 1) {
        const leftPart = a.prerelease[index]
        const rightPart = b.prerelease[index]
        if (leftPart === undefined) return -1
        if (rightPart === undefined) return 1
        const leftNumber = /^\d+$/.test(leftPart) ? Number(leftPart) : null
        const rightNumber = /^\d+$/.test(rightPart) ? Number(rightPart) : null
        if (leftNumber !== null && rightNumber !== null) {
            const difference = leftNumber - rightNumber
            if (difference !== 0) return difference
            continue
        }
        if (leftNumber !== null) return -1
        if (rightNumber !== null) return 1
        const difference = leftPart.localeCompare(rightPart)
        if (difference !== 0) return difference
    }
    return 0
}

/**
 * Whether `version` satisfies one engine range. A range this evaluator does not
 * understand returns `null` (unknown); it is never treated as satisfied.
 */
export function satisfiesEngineVersion(
    version: string,
    requirement: string
): boolean | null {
    const target = parseVersion(version)
    const match =
        /^(>=|<=|>|<|=|\^|~)?\s*(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(
            requirement.trim()
        )
    if (target === null || match === null) return null
    const operator = match[1] ?? '='
    const boundary = match[2] ?? ''
    const comparison = compareTemplateVersions(version, boundary)

    switch (operator) {
        case '>=':
            return comparison >= 0
        case '>':
            return comparison > 0
        case '<=':
            return comparison <= 0
        case '<':
            return comparison < 0
        case '=':
            return comparison === 0
        case '^': {
            const parsed = parseVersion(boundary)
            if (parsed === null) return null
            const [major = 0, minor = 0] = parsed.core
            if (major > 0)
                return comparison >= 0 && (target.core[0] ?? 0) === major
            return (
                comparison >= 0 &&
                (target.core[0] ?? 0) === 0 &&
                (target.core[1] ?? 0) === minor
            )
        }
        case '~': {
            const parsed = parseVersion(boundary)
            if (parsed === null) return null
            return (
                comparison >= 0 &&
                (target.core[0] ?? 0) === (parsed.core[0] ?? 0) &&
                (target.core[1] ?? 0) === (parsed.core[1] ?? 0)
            )
        }
        default:
            return null
    }
}

function normalizeImageReference(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/^docker\.io\//, '')
        .replace(/^library\//, '')
}

/** Evaluate only the requirements a template DECLARED. Absent facts stay unknown. */
export function evaluateTemplateRequirements(
    requirements: TemplateRequirements | undefined,
    target: TemplateNodeFacts | undefined
): {
    status: TemplateCompatibilityStatus
    checks: TemplateCompatibilityCheck[]
    reasons: string[]
    warnings: string[]
} {
    const checks: TemplateCompatibilityCheck[] = []
    if (requirements === undefined)
        return { status: 'compatible', checks, reasons: [], warnings: [] }

    const { architectures, engineVersions, images, operatingSystems } =
        requirements

    if (architectures.length > 0) {
        if (
            target?.architecture === undefined ||
            target.architecture === null
        ) {
            checks.push(
                compatibilityCheck(
                    'architecture',
                    'architecture',
                    'unknown',
                    'CPU architecture',
                    `The template requires ${architectures.join(', ')}; the target node did not report its architecture`
                )
            )
        } else {
            const actual = normalizeArchitecture(target.architecture)
            const accepted = architectures.map(normalizeArchitecture)
            checks.push(
                compatibilityCheck(
                    'architecture',
                    'architecture',
                    accepted.includes(actual) ? 'pass' : 'fail',
                    'CPU architecture',
                    accepted.includes(actual)
                        ? `The node reports ${actual}, which the template declares`
                        : `The template requires ${accepted.join(', ')}; the node reports ${actual}`
                )
            )
        }
    }

    if (engineVersions.length > 0) {
        if (
            target?.engineVersion === undefined ||
            target.engineVersion === null
        ) {
            checks.push(
                compatibilityCheck(
                    'engine',
                    'engine',
                    'unknown',
                    'Container engine',
                    `The template requires engine ${engineVersions.join(', ')}; the target node did not report its engine version`
                )
            )
        } else {
            const unsupported = engineVersions.find(
                (range) =>
                    satisfiesEngineVersion(
                        target.engineVersion ?? '',
                        range
                    ) === null
            )
            const failed = engineVersions.find(
                (range) =>
                    satisfiesEngineVersion(
                        target.engineVersion ?? '',
                        range
                    ) === false
            )
            checks.push(
                compatibilityCheck(
                    'engine',
                    'engine',
                    unsupported !== undefined
                        ? 'unknown'
                        : failed !== undefined
                          ? 'fail'
                          : 'pass',
                    'Container engine',
                    unsupported !== undefined
                        ? `The requirement "${unsupported}" is not a range this evaluator understands; the engine version was not checked`
                        : failed !== undefined
                          ? `The template requires engine ${failed}; the node reports ${target.engineVersion}`
                          : `The node reports engine ${target.engineVersion}`
                )
            )
        }
    }

    if (images.length > 0) {
        if (
            target?.availableImages === undefined ||
            target.availableImages === null
        ) {
            checks.push(
                compatibilityCheck(
                    'images',
                    'image',
                    'unknown',
                    'Image availability',
                    `The template requires ${images.join(', ')}; the target node did not report its available images`
                )
            )
        } else {
            const available = new Set(
                target.availableImages.map(normalizeImageReference)
            )
            const missing = images.filter(
                (image) => !available.has(normalizeImageReference(image))
            )
            checks.push(
                compatibilityCheck(
                    'images',
                    'image',
                    missing.length === 0 ? 'pass' : 'fail',
                    'Image availability',
                    missing.length === 0
                        ? 'Every image the template requires is available on the node'
                        : `The node is missing ${missing.join(', ')}`
                )
            )
        }
    }

    if (operatingSystems.length > 0) {
        if (target?.os === undefined || target.os === null) {
            checks.push(
                compatibilityCheck(
                    'os',
                    'os',
                    'unknown',
                    'Operating system',
                    `The template requires ${operatingSystems.join(', ')}; the target node did not report its operating system`
                )
            )
        } else {
            const actual = target.os.trim().toLowerCase()
            const accepted = operatingSystems.map((entry) =>
                entry.trim().toLowerCase()
            )
            checks.push(
                compatibilityCheck(
                    'os',
                    'os',
                    accepted.includes(actual) ? 'pass' : 'fail',
                    'Operating system',
                    accepted.includes(actual)
                        ? `The node reports ${actual}, which the template declares`
                        : `The template requires ${accepted.join(', ')}; the node reports ${actual}`
                )
            )
        }
    }

    return {
        status: compatibilityStatus(checks),
        checks,
        reasons: checks
            .filter((check) => check.status === 'fail')
            .map((check) => check.detail),
        warnings: checks
            .filter((check) => check.status === 'unknown')
            .map((check) => check.detail),
    }
}

/**
 * Compatibility for a provider/build/deploy pairing and the requirements the
 * template itself declares. A fact the node did not report yields `unknown`;
 * only a fully evaluated, fully satisfied answer is `compatible`.
 */
export function validateCompatibility(
    input: TemplateCompatibilityValidationInput,
    requirements?: TemplateRequirements
): TemplateCompatibilityValidationResult {
    const checks: TemplateCompatibilityCheck[] = []

    const hasPair =
        input.provider !== undefined &&
        input.buildStrategy !== undefined &&
        input.deployStrategy !== undefined

    if (hasPair) {
        const provider = input.provider ?? 'docker'
        const buildStrategy = input.buildStrategy ?? 'dockerfile'
        const deployStrategy = input.deployStrategy ?? 'recreate'
        if (provider === 'static' && buildStrategy !== 'static') {
            checks.push(
                compatibilityCheck(
                    'provider-static',
                    'provider',
                    'fail',
                    'Provider and builder',
                    'A static provider only runs the static builder'
                )
            )
        }
        if (provider !== 'static' && buildStrategy === 'static') {
            checks.push(
                compatibilityCheck(
                    'builder-static',
                    'build',
                    'fail',
                    'Provider and builder',
                    'The static builder requires the static provider'
                )
            )
        }
        if (
            !(SUPPORTED_STRATEGIES[buildStrategy] ?? []).includes(
                deployStrategy
            )
        ) {
            checks.push(
                compatibilityCheck(
                    'deploy-strategy',
                    'deploy',
                    'fail',
                    'Deploy strategy',
                    `"${buildStrategy}" cannot honour the "${deployStrategy}" strategy`
                )
            )
        }
        if (!checks.some((check) => check.status === 'fail')) {
            checks.push(
                compatibilityCheck(
                    'pairing',
                    'deploy',
                    'pass',
                    'Provider, builder and deploy strategy',
                    `"${buildStrategy}" can honour the "${deployStrategy}" strategy on "${provider}"`
                )
            )
        }
    } else if (
        input.provider !== undefined ||
        input.buildStrategy !== undefined ||
        input.deployStrategy !== undefined
    ) {
        checks.push(
            compatibilityCheck(
                'pairing-incomplete',
                'provider',
                'unknown',
                'Provider, builder and deploy strategy',
                'The pairing was not evaluated because provider, build strategy and deploy strategy must be supplied together'
            )
        )
    }

    const requirementEvaluation = evaluateTemplateRequirements(
        requirements,
        input.target
    )
    checks.push(...requirementEvaluation.checks)

    if (checks.length === 0) {
        checks.push(
            compatibilityCheck(
                'no-facts',
                'environment',
                'unknown',
                'Compatibility',
                'No compatibility facts or declared template requirements were supplied, so nothing was evaluated'
            )
        )
    }

    const status = compatibilityStatus(checks)
    const reasons = checks
        .filter((check) => check.status === 'fail')
        .map((check) => check.detail)
    const warnings = checks
        .filter((check) => check.status === 'unknown')
        .map((check) => check.detail)

    return {
        compatible: status === 'compatible',
        status,
        reasons,
        warnings,
        checks,
        evaluated: {
            ...(input.provider === undefined
                ? {}
                : { provider: input.provider }),
            ...(input.buildStrategy === undefined
                ? {}
                : { buildStrategy: input.buildStrategy }),
            ...(input.deployStrategy === undefined
                ? {}
                : { deployStrategy: input.deployStrategy }),
            ...(input.environment === undefined
                ? {}
                : { environment: input.environment }),
            ...(input.target?.nodeId === undefined
                ? {}
                : { nodeId: input.target.nodeId }),
        },
    }
}

// ─── Version migrations (FEAT-004) ──────────────────────────────────────────

export type TemplateTransformApplyResult = {
    readonly config: Record<string, unknown>
    readonly issues: TemplateValidationIssue[]
}

/**
 * A registered transform is BOTH the serialisable metadata the contract exposes
 * and the pure function that performs the step. The function takes a config and
 * returns a config + issues; it reads no clock, row or service, so every step is
 * unit-testable in both directions.
 */
export type RegisteredTemplateVersionTransform = TemplateVersionTransform & {
    readonly apply: (
        config: Record<string, unknown>
    ) => TemplateTransformApplyResult
}

function migrationIssue(
    code: string,
    message: string,
    path: (string | number)[] = []
): TemplateValidationIssue {
    return issue(code, message, 'error', path)
}

function transformMetadata(
    transform: RegisteredTemplateVersionTransform
): TemplateVersionTransform {
    const { apply: _apply, ...metadata } = transform
    return metadata
}

function isStringArray(value: unknown): value is string[] {
    return (
        Array.isArray(value) &&
        value.every((entry) => typeof entry === 'string')
    )
}

/** `Array.isArray` narrows to `any[]`; this keeps the elements unknown. */
function recordArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : []
}

function cloneConfig(config: Record<string, unknown>): Record<string, unknown> {
    return structuredClone(config)
}

function envOf(config: Record<string, unknown>): Record<string, unknown> {
    return isPlainRecord(config.env) ? config.env : {}
}

/** 1.0.0 → 1.1.0: an env-declared port becomes the typed `port` field. */
function appPortUp(
    config: Record<string, unknown>
): TemplateTransformApplyResult {
    const next = cloneConfig(config)
    const env = envOf(next)
    const key = ['PORT', 'APP_PORT'].find(
        (candidate) => env[candidate] !== undefined
    )
    if (key === undefined) return { config: next, issues: [] }

    const raw = env[key]
    const value = Number(raw)
    if (
        typeof raw !== 'string' ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 65_535
    ) {
        return {
            config: next,
            issues: [
                migrationIssue(
                    'template.migration.port',
                    `env.${key} must be a whole port between 1 and 65535 to become the typed port`,
                    ['env', key]
                ),
            ],
        }
    }
    if (typeof next.port === 'number' && next.port !== value) {
        return {
            config: next,
            issues: [
                migrationIssue(
                    'template.migration.conflict',
                    `env.${key} says ${String(value)} but config.port already says ${String(next.port)}; resolve the conflict before migrating`,
                    ['config', 'port']
                ),
            ],
        }
    }
    next.port = value
    Reflect.deleteProperty(env, key)
    next.env = env
    return { config: next, issues: [] }
}

/** 1.1.0 → 1.0.0: the typed port becomes the env value the older shape used. */
function appPortDown(
    config: Record<string, unknown>
): TemplateTransformApplyResult {
    const next = cloneConfig(config)
    if (typeof next.port !== 'number') return { config: next, issues: [] }
    const env = envOf(next)
    env.PORT = String(next.port)
    next.env = env
    Reflect.deleteProperty(next, 'port')
    return { config: next, issues: [] }
}

/** 1.1.0 → 2.0.0: a data-directory env value becomes a typed mount. */
function appDataMountUp(
    config: Record<string, unknown>
): TemplateTransformApplyResult {
    const next = cloneConfig(config)
    const env = envOf(next)
    const key = ['DATA_DIR', 'APP_DATA_DIR'].find(
        (candidate) => env[candidate] !== undefined
    )
    const issues: TemplateValidationIssue[] = []
    if (key !== undefined) {
        const target = env[key]
        if (typeof target !== 'string' || !target.startsWith('/')) {
            issues.push(
                migrationIssue(
                    'template.migration.mount',
                    `env.${key} must be an absolute path to become a mount target`,
                    ['env', key]
                )
            )
        } else {
            const mounts = [...recordArray(next.mounts)]
            const exists = mounts.some(
                (mount) => isPlainRecord(mount) && mount.target === target
            )
            if (!exists) {
                mounts.push({
                    volume: 'data',
                    target,
                    readOnly: false,
                })
            }
            next.mounts = mounts
            Reflect.deleteProperty(env, key)
            next.env = env
        }
    }
    return { config: next, issues }
}

/** 2.0.0 → 1.1.0: the single mount becomes the data-directory env value. */
function appDataMountDown(
    config: Record<string, unknown>
): TemplateTransformApplyResult {
    const next = cloneConfig(config)
    const issues: TemplateValidationIssue[] = []
    const mounts = recordArray(next.mounts)
    if (mounts.length > 1) {
        issues.push(
            migrationIssue(
                'template.migration.ambiguous',
                `The 2.0.0 shape has ${String(mounts.length)} mounts; the 1.1.0 shape can only describe one data directory, so a downgrade would lose a mount`,
                ['mounts']
            )
        )
    } else if (mounts.length === 1) {
        const mount = mounts[0]
        if (!isPlainRecord(mount) || typeof mount.target !== 'string') {
            issues.push(
                migrationIssue(
                    'template.migration.mount',
                    'The single mount has no target path to move back into env.DATA_DIR',
                    ['mounts']
                )
            )
        } else {
            const env = envOf(next)
            env.DATA_DIR = mount.target
            next.env = env
            Reflect.deleteProperty(next, 'mounts')
        }
    }
    return { config: next, issues }
}

function defaultDatabaseHealthcheck(
    config: Record<string, unknown>
): string[] | undefined {
    const engine = config.engine
    const username =
        typeof config.username === 'string' && config.username.length > 0
            ? config.username
            : 'app'
    const databaseName =
        typeof config.databaseName === 'string' &&
        config.databaseName.length > 0
            ? config.databaseName
            : 'app'
    switch (engine) {
        case 'postgres':
            return ['CMD-SHELL', `pg_isready -U ${username} -d ${databaseName}`]
        case 'mysql':
            return [
                'CMD-SHELL',
                'mysqladmin ping -h 127.0.0.1 -u root -p$$MYSQL_ROOT_PASSWORD',
            ]
        case 'mariadb':
            return [
                'CMD-SHELL',
                'healthcheck.sh --connect --innodb_initialized',
            ]
        case 'mongodb':
            return [
                'CMD-SHELL',
                'mongosh --quiet --eval "db.adminCommand(\'ping\')"',
            ]
        case 'redis':
            return ['CMD-SHELL', 'redis-cli ping']
        default:
            return undefined
    }
}

/** 1.0.0 → 1.1.0: a database without a healthcheck gets its engine's check. */
function databaseHealthcheckUp(
    config: Record<string, unknown>
): TemplateTransformApplyResult {
    const next = cloneConfig(config)
    const current = next.healthcheckTest
    if (Array.isArray(current) && current.length > 0)
        return { config: next, issues: [] }
    const healthcheck = defaultDatabaseHealthcheck(next)
    if (healthcheck === undefined) {
        return {
            config: next,
            issues: [
                migrationIssue(
                    'template.migration.engine',
                    `No default healthcheck is known for engine "${String(next.engine)}"; the transform left the config unchanged`,
                    ['engine']
                ),
            ],
        }
    }
    next.healthcheckTest = healthcheck
    return { config: next, issues: [] }
}

/** 1.1.0 → 1.0.0: remove only the default check the up transform added. */
function databaseHealthcheckDown(
    config: Record<string, unknown>
): TemplateTransformApplyResult {
    const next = cloneConfig(config)
    const expected = defaultDatabaseHealthcheck(next)
    if (
        expected !== undefined &&
        isStringArray(next.healthcheckTest) &&
        JSON.stringify(next.healthcheckTest) === JSON.stringify(expected)
    ) {
        next.healthcheckTest = []
    }
    return { config: next, issues: [] }
}

/** 1.1.0 → 2.0.0: reserve a production-sized volume. */
function databaseVolumeUp(
    config: Record<string, unknown>
): TemplateTransformApplyResult {
    const next = cloneConfig(config)
    if (next.volumeSizeGb === undefined || next.volumeSizeGb === 1)
        next.volumeSizeGb = 5
    return { config: next, issues: [] }
}

/** 2.0.0 → 1.1.0: return the baseline 5 GB volume to 1 GB. */
function databaseVolumeDown(
    config: Record<string, unknown>
): TemplateTransformApplyResult {
    const next = cloneConfig(config)
    if (next.volumeSizeGb === 5) next.volumeSizeGb = 1
    return { config: next, issues: [] }
}

/**
 * The registered version history. Every entry has a pure `apply`; there are no
 * metadata-only steps. The two app steps reshape env/port/volume, the two
 * database steps add the healthcheck and reshape volume/storage requirements.
 */
export const TEMPLATE_VERSION_TRANSFORMS: readonly RegisteredTemplateVersionTransform[] =
    [
        {
            id: 'app-port-env-1.0.0-to-1.1.0',
            kind: 'app',
            fromVersion: '1.0.0',
            toVersion: '1.1.0',
            direction: 'up',
            title: 'Move an env-declared port into the typed port field',
            operations: [],
            introducesBreakingChange: false,
            apply: appPortUp,
        },
        {
            id: 'app-port-env-1.1.0-to-1.0.0',
            kind: 'app',
            fromVersion: '1.1.0',
            toVersion: '1.0.0',
            direction: 'down',
            title: 'Move the typed port back into env.PORT',
            operations: [],
            introducesBreakingChange: false,
            apply: appPortDown,
        },
        {
            id: 'app-data-mount-1.1.0-to-2.0.0',
            kind: 'app',
            fromVersion: '1.1.0',
            toVersion: '2.0.0',
            direction: 'up',
            title: 'Turn a data-directory env value into a typed mount',
            operations: [],
            introducesBreakingChange: false,
            apply: appDataMountUp,
        },
        {
            id: 'app-data-mount-2.0.0-to-1.1.0',
            kind: 'app',
            fromVersion: '2.0.0',
            toVersion: '1.1.0',
            direction: 'down',
            title: 'Move the single data mount back into env.DATA_DIR',
            operations: [],
            introducesBreakingChange: true,
            apply: appDataMountDown,
        },
        {
            id: 'database-healthcheck-1.0.0-to-1.1.0',
            kind: 'database',
            fromVersion: '1.0.0',
            toVersion: '1.1.0',
            direction: 'up',
            title: 'Add the engine healthcheck a database template needs',
            operations: [],
            introducesBreakingChange: false,
            apply: databaseHealthcheckUp,
        },
        {
            id: 'database-healthcheck-1.1.0-to-1.0.0',
            kind: 'database',
            fromVersion: '1.1.0',
            toVersion: '1.0.0',
            direction: 'down',
            title: 'Remove the default engine healthcheck',
            operations: [],
            introducesBreakingChange: false,
            apply: databaseHealthcheckDown,
        },
        {
            id: 'database-volume-1.1.0-to-2.0.0',
            kind: 'database',
            fromVersion: '1.1.0',
            toVersion: '2.0.0',
            direction: 'up',
            title: 'Reserve a 5 GB production volume',
            operations: [],
            introducesBreakingChange: false,
            apply: databaseVolumeUp,
        },
        {
            id: 'database-volume-2.0.0-to-1.1.0',
            kind: 'database',
            fromVersion: '2.0.0',
            toVersion: '1.1.0',
            direction: 'down',
            title: 'Return the baseline volume to 1 GB',
            operations: [],
            introducesBreakingChange: false,
            apply: databaseVolumeDown,
        },
    ]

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
    ).map(transformMetadata)
}

export function findVersionTransform(
    fromVersion: string,
    toVersion: string,
    direction: 'up' | 'down'
): RegisteredTemplateVersionTransform | undefined {
    return TEMPLATE_VERSION_TRANSFORMS.find(
        (transform) =>
            transform.fromVersion === fromVersion &&
            transform.toVersion === toVersion &&
            transform.direction === direction
    )
}

/** The newest version the registered up-transforms reach for each kind. */
export function latestTemplateVersions(): TemplateLatestVersion[] {
    const latest = new Map<TemplateKind, string>()
    for (const transform of TEMPLATE_VERSION_TRANSFORMS) {
        if (transform.direction !== 'up' || transform.kind === undefined)
            continue
        const current = latest.get(transform.kind)
        if (
            current === undefined ||
            compareTemplateVersions(transform.toVersion, current) > 0
        ) {
            latest.set(transform.kind, transform.toVersion)
        }
    }
    return [...latest.entries()].map(([kind, version]) => ({ kind, version }))
}

export function latestTemplateVersion(kind: TemplateKind): string | undefined {
    return latestTemplateVersions().find((entry) => entry.kind === kind)
        ?.version
}

function transformPath(input: {
    fromVersion: string
    toVersion: string
    direction: 'up' | 'down'
    kind?: TemplateKind
}): {
    transforms: RegisteredTemplateVersionTransform[]
    issues: TemplateValidationIssue[]
} {
    if (input.fromVersion === input.toVersion)
        return { transforms: [], issues: [] }

    const comparison = compareTemplateVersions(
        input.fromVersion,
        input.toVersion
    )
    if (input.direction === 'up' && comparison > 0) {
        return {
            transforms: [],
            issues: [
                migrationIssue(
                    'template.migration.downgrade',
                    `${input.toVersion} is older than ${input.fromVersion}; an up migration cannot downgrade a template`,
                    ['targetVersion']
                ),
            ],
        }
    }
    if (input.direction === 'down' && comparison < 0) {
        return {
            transforms: [],
            issues: [
                migrationIssue(
                    'template.migration.direction',
                    `${input.toVersion} is newer than ${input.fromVersion}; a down migration cannot upgrade a template`,
                    ['targetVersion']
                ),
            ],
        }
    }

    const candidates = TEMPLATE_VERSION_TRANSFORMS.filter(
        (transform) =>
            transform.direction === input.direction &&
            (input.kind === undefined || transform.kind === input.kind) &&
            compareTemplateVersions(
                transform.fromVersion,
                transform.toVersion
            ) === (input.direction === 'up' ? -1 : 1)
    )
    if (candidates.length === 0) {
        const kindExists = TEMPLATE_VERSION_TRANSFORMS.some(
            (transform) =>
                transform.fromVersion === input.fromVersion ||
                transform.toVersion === input.fromVersion
        )
        return {
            transforms: [],
            issues: [
                migrationIssue(
                    'template.migration.kind',
                    kindExists
                        ? `No ${input.direction} transform is registered for kind "${String(input.kind)}" from ${input.fromVersion}; the transform belongs to another kind`
                        : `No ${input.direction} transform is registered from ${input.fromVersion}; register the missing step in TEMPLATE_VERSION_TRANSFORMS`,
                    ['kind']
                ),
            ],
        }
    }

    const byFrom = new Map<string, RegisteredTemplateVersionTransform[]>()
    for (const transform of candidates) {
        const list = byFrom.get(transform.fromVersion) ?? []
        list.push(transform)
        byFrom.set(transform.fromVersion, list)
    }
    for (const list of byFrom.values()) {
        list.sort((left, right) =>
            compareTemplateVersions(left.toVersion, right.toVersion)
        )
    }

    const queue = [input.fromVersion]
    const previous = new Map<
        string,
        {
            version: string
            transform: RegisteredTemplateVersionTransform
        }
    >()
    const visited = new Set<string>([input.fromVersion])

    while (queue.length > 0) {
        const version = queue.shift()
        if (version === undefined) break
        if (version === input.toVersion) break
        for (const transform of byFrom.get(version) ?? []) {
            if (visited.has(transform.toVersion)) continue
            visited.add(transform.toVersion)
            previous.set(transform.toVersion, { version, transform })
            queue.push(transform.toVersion)
        }
    }

    if (!previous.has(input.toVersion)) {
        return {
            transforms: [],
            issues: [
                migrationIssue(
                    'template.migration.gap',
                    `No registered ${input.direction} transform path from ${input.fromVersion} to ${input.toVersion}; register the missing step in TEMPLATE_VERSION_TRANSFORMS`,
                    ['targetVersion']
                ),
            ],
        }
    }

    const path: RegisteredTemplateVersionTransform[] = []
    let cursor = input.toVersion
    while (cursor !== input.fromVersion) {
        const step = previous.get(cursor)
        if (step === undefined) break
        path.unshift(step.transform)
        cursor = step.version
    }
    return { transforms: path, issues: [] }
}

function sameValue(left: unknown, right: unknown): boolean {
    try {
        return JSON.stringify(left) === JSON.stringify(right)
    } catch {
        return Object.is(left, right)
    }
}

/**
 * The exact config fields a migration changes. Objects are walked so a path
 * points at the leaf; arrays compare as one value, because replacing a list is
 * what the transform actually does.
 */
export function diffTemplateConfig(
    before: unknown,
    after: unknown,
    path: (string | number)[] = []
): TemplateConfigFieldChange[] {
    if (isPlainRecord(before) && isPlainRecord(after)) {
        const changes: TemplateConfigFieldChange[] = []
        const keys = new Set([...Object.keys(before), ...Object.keys(after)])
        for (const key of [...keys].sort()) {
            const hasBefore = Object.hasOwn(before, key)
            const hasAfter = Object.hasOwn(after, key)
            if (hasBefore && !hasAfter) {
                changes.push({
                    path: [...path, key],
                    change: 'removed',
                    before: before[key],
                })
            } else if (!hasBefore && hasAfter) {
                changes.push({
                    path: [...path, key],
                    change: 'added',
                    after: after[key],
                })
            } else {
                changes.push(
                    ...diffTemplateConfig(before[key], after[key], [
                        ...path,
                        key,
                    ])
                )
            }
        }
        return changes
    }
    if (sameValue(before, after)) return []
    return [
        {
            path,
            change: 'changed',
            before,
            after,
        },
    ]
}

function pathParts(path: string): string[] {
    return path.split('.').filter((part) => part.length > 0)
}

function readAtPath(
    root: Record<string, unknown>,
    parts: readonly string[]
): unknown {
    let current: unknown = root
    for (const part of parts) {
        if (!isPlainRecord(current)) return undefined
        current = current[part]
    }
    return current
}

function writeAtPath(
    root: Record<string, unknown>,
    parts: readonly string[],
    value: unknown
): void {
    const leaf = parts.at(-1)
    if (leaf === undefined) return
    let current = root
    for (const part of parts.slice(0, -1)) {
        const child = current[part]
        if (isPlainRecord(child)) {
            current = child
        } else {
            const created: Record<string, unknown> = {}
            current[part] = created
            current = created
        }
    }
    current[leaf] = value
}

function deleteAtPath(
    root: Record<string, unknown>,
    parts: readonly string[]
): void {
    const leaf = parts.at(-1)
    if (leaf === undefined) return
    let current = root
    for (const part of parts.slice(0, -1)) {
        const next = current[part]
        if (!isPlainRecord(next)) return
        current = next
    }
    Reflect.deleteProperty(current, leaf)
}

/**
 * Apply the declared operations of a simple data-only transform. The registered
 * transforms above use their `apply` function; this stays for transforms that
 * are exactly a list of path operations.
 */
export function applyTransformOperations(
    config: unknown,
    transform: TemplateVersionTransform
): {
    config: Record<string, unknown> | undefined
    issues: TemplateValidationIssue[]
} {
    const issues: TemplateValidationIssue[] = []
    if (!isPlainRecord(config)) {
        return {
            config: undefined,
            issues: [
                issue(
                    'template.migration.config',
                    `The ${transform.id} transform needs an object config`,
                    'error'
                ),
            ],
        }
    }
    const next = structuredClone(config)

    for (const operation of transform.operations) {
        const from =
            operation.fromPath === undefined
                ? undefined
                : pathParts(operation.fromPath)
        const to =
            operation.toPath === undefined
                ? undefined
                : pathParts(operation.toPath)
        const pathIssue = (message: string) =>
            issues.push(
                issue(
                    'template.migration.path',
                    `The ${transform.id} transform: ${message}`,
                    'error'
                )
            )

        switch (operation.op) {
            case 'set':
                if (to === undefined) {
                    pathIssue('set needs a toPath')
                    break
                }
                writeAtPath(next, to, operation.value)
                break
            case 'unset':
                if (from === undefined) {
                    pathIssue('unset needs a fromPath')
                    break
                }
                deleteAtPath(next, from)
                break
            case 'rename':
            case 'move':
                if (from === undefined || to === undefined) {
                    pathIssue(`${operation.op} needs a fromPath and a toPath`)
                    break
                }
                writeAtPath(next, to, readAtPath(next, from))
                deleteAtPath(next, from)
                break
            case 'merge': {
                if (to === undefined) {
                    pathIssue('merge needs a toPath')
                    break
                }
                if (!isPlainRecord(operation.value)) {
                    pathIssue('merge needs an object value')
                    break
                }
                const current = readAtPath(next, to)
                writeAtPath(
                    next,
                    to,
                    mergeConfig(
                        isPlainRecord(current) ? current : {},
                        operation.value
                    )
                )
                break
            }
            case 'split': {
                if (from === undefined) {
                    pathIssue('split needs a fromPath')
                    break
                }
                const source = readAtPath(next, from)
                if (!isPlainRecord(source)) {
                    pathIssue(
                        `split needs an object at ${operation.fromPath ?? ''}`
                    )
                    break
                }
                deleteAtPath(next, from)
                for (const [key, value] of Object.entries(source)) {
                    writeAtPath(
                        next,
                        to === undefined ? [key] : [...to, key],
                        value
                    )
                }
                break
            }
        }
    }

    return { config: next, issues }
}

/**
 * Parse with the schema of the kind being migrated, not the generic union.
 * An app config and a database config both carry `image`; the generic union
 * would accept a database as an app and drop its engine/volume fields.
 */
function configSchemaFor(kind: TemplateKind | undefined) {
    if (kind === 'app') return appTemplateConfigSchema
    if (kind === 'database') return databaseTemplateConfigSchema
    return templateConfigSchema
}

export type VersionMigrationPreview = {
    canMigrate: boolean
    selectedTransform?: TemplateVersionTransform
    transforms: TemplateVersionTransform[]
    migratedConfig?: unknown
    changes: TemplateConfigFieldChange[]
    issues: TemplateValidationIssue[]
}

/**
 * Preview a migration through the registered version history. A multi-step move
 * is a path, not a gap; a missing step, a wrong direction, a wrong kind and an
 * invalid result are all reported instead of producing a plausible config.
 */
export function previewVersionMigration(input: {
    fromVersion: string
    toVersion: string
    direction: 'up' | 'down'
    config: unknown
    kind?: TemplateKind
}): VersionMigrationPreview {
    if (input.fromVersion === input.toVersion) {
        return {
            canMigrate: true,
            transforms: [],
            migratedConfig: input.config,
            changes: [],
            issues: [],
        }
    }
    if (!isPlainRecord(input.config)) {
        return {
            canMigrate: false,
            transforms: [],
            changes: [],
            issues: [
                migrationIssue(
                    'template.migration.config',
                    'The migration needs an object config',
                    ['sourceConfig']
                ),
            ],
        }
    }

    const path = transformPath(input)
    if (path.transforms.length === 0)
        return {
            canMigrate: false,
            transforms: [],
            changes: [],
            issues: path.issues,
        }

    const issues = [...path.issues]
    let current: Record<string, unknown> = cloneConfig(input.config)
    for (const transform of path.transforms) {
        const result = transform.apply(current)
        issues.push(...result.issues)
        if (result.issues.some((entry) => entry.severity === 'error')) {
            return {
                canMigrate: false,
                transforms: path.transforms.map(transformMetadata),
                migratedConfig: result.config,
                changes: diffTemplateConfig(input.config, result.config),
                issues,
            }
        }
        current = result.config
    }

    const parsed = configSchemaFor(input.kind).safeParse(current)
    if (!parsed.success) {
        issues.push(
            migrationIssue(
                'template.migration.invalid',
                `The migration produced a config that does not match the template contract: ${parsed.error.issues
                    .map((entry) => {
                        const path = entry.path.map(String).join('.')
                        return path.length > 0
                            ? `${path}: ${entry.message}`
                            : entry.message
                    })
                    .join('; ')}`,
                ['config']
            )
        )
        return {
            canMigrate: false,
            transforms: path.transforms.map(transformMetadata),
            migratedConfig: current,
            changes: diffTemplateConfig(input.config, current),
            issues,
        }
    }

    const onlyTransform =
        path.transforms.length === 1 ? path.transforms[0] : undefined
    return {
        canMigrate: issues.every((entry) => entry.severity !== 'error'),
        ...(onlyTransform === undefined
            ? {}
            : { selectedTransform: transformMetadata(onlyTransform) }),
        transforms: path.transforms.map(transformMetadata),
        migratedConfig: parsed.data,
        changes: diffTemplateConfig(input.config, parsed.data),
        issues,
    }
}
