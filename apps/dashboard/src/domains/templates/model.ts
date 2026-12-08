import {
    appTemplateConfigSchema,
    databaseTemplateConfigSchema,
    type DeploymentTemplate,
    type TemplateCompatibilityValidationResult,
    type TemplateInstallation,
    type TemplateRequirements,
    type TemplateValidationResult,
    type TemplateVersionTransform,
} from '@deployer/contracts-entities'

/**
 * The real template catalogue, in the shape the create-service flow renders.
 *
 * The stored template row is the source of truth: an app carries its image, optional port,
 * command and variables; a database carries its engine, port and volume size. Nothing here
 * invents a resource limit, an exposure or a compatibility claim the row does not carry — a
 * field the row leaves out is `null`, and the form keeps its own primitive default instead.
 */

export type TemplateServiceKind = 'application' | 'database'

export interface TemplateService {
    name: string
    kind: TemplateServiceKind
    /** The image reference the stored template runs. */
    image: string
    port: number | null
    /** Not reported by the stored template: the draft keeps the primitive's default. */
    memoryMb: number | null
    /** Not reported by the stored template: the draft keeps the primitive's default. */
    cpu: number | null
    /** A database's declared volume size; an app's mounts carry no size. */
    storageGb: number | null
    /** Not reported: `null` lets the primitive decide the port's reach. */
    exposed: boolean | null
    /** The image's own command, when the template pins one. */
    command: string
}

export type VariableKind = 'text' | 'url' | 'email' | 'secret'

export interface TemplateVariable {
    key: string
    label: string
    description: string
    kind: VariableKind
    required: boolean
    /** The installer generates the value instead of asking for it. */
    generated?: boolean
    defaultValue?: string
}

export interface TemplateEntry {
    id: string
    key: string
    name: string
    description: string
    /** A longer description for the detail panel. */
    about: string
    kind: 'app' | 'database'
    /** `metadata.category`, when the row names one; otherwise the row's kind. */
    category: string
    version: string
    /** `isSystem`: shipped with the platform. */
    official: boolean
    tags: string[]
    services: TemplateService[]
    variables: TemplateVariable[]
    /** Node facts the template declares; null means it declares none. */
    requires: TemplateRequirements | null
}

function stringMetadata(
    metadata: Record<string, unknown> | null,
    key: string
): string | null {
    const value = metadata?.[key]
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function tagsOf(metadata: Record<string, unknown> | null): string[] {
    const tags = metadata?.tags
    return Array.isArray(tags)
        ? tags.filter((tag): tag is string => typeof tag === 'string')
        : []
}

function variablesOf(
    env: Record<string, string>,
    generatedSecrets: Record<string, string>
): TemplateVariable[] {
    return [
        ...Object.entries(env).map(([key, defaultValue]): TemplateVariable => ({
            key,
            label: key,
            description: '',
            kind: 'text',
            // The template supplies this value; the form does not make it required.
            required: false,
            defaultValue,
        })),
        ...Object.keys(generatedSecrets).map((key): TemplateVariable => ({
            key,
            label: key,
            description: '',
            kind: 'secret',
            required: true,
            generated: true,
        })),
    ]
}

function templateServiceOf(
    key: string,
    kind: 'app' | 'database',
    config: { image: string; port?: number },
    options: {
        storageGb: number | null
        command: string
    }
): TemplateService {
    return {
        name: key,
        kind: kind === 'database' ? 'database' : 'application',
        image: config.image,
        port: config.port ?? null,
        memoryMb: null,
        cpu: null,
        storageGb: options.storageGb,
        exposed: null,
        command: options.command,
    }
}

/**
 * One stored row as a launchable template, or `null` when it is not installable (a provider,
 * build, deploy, route, preview or dependency template configures an existing service) or its
 * config no longer matches its kind.
 */
export function toTemplateEntry(row: DeploymentTemplate): TemplateEntry | null {
    if (row.kind !== 'app' && row.kind !== 'database') return null

    const category = stringMetadata(row.metadata, 'category') ?? row.kind
    const slogan = stringMetadata(row.metadata, 'slogan')
    const description = row.description ?? ''
    const metadata = row.metadata

    if (row.kind === 'database') {
        const parsed = databaseTemplateConfigSchema.safeParse(row.config)
        if (!parsed.success) return null
        const config = parsed.data
        return {
            id: row.id,
            key: row.key,
            name: row.name,
            description: slogan ?? description,
            about: description,
            kind: 'database',
            category,
            version: row.version,
            official: row.isSystem,
            tags: tagsOf(metadata),
            services: [
                templateServiceOf(row.key, 'database', config, {
                    storageGb: config.volumeSizeGb,
                    command: '',
                }),
            ],
            variables: [],
            requires: config.requires ?? null,
        }
    }

    const parsed = appTemplateConfigSchema.safeParse(row.config)
    if (!parsed.success) return null
    const config = parsed.data
    return {
        id: row.id,
        key: row.key,
        name: row.name,
        description: slogan ?? description,
        about: description,
        kind: 'app',
        category,
        version: row.version,
        official: row.isSystem,
        tags: tagsOf(metadata),
        services: [
            templateServiceOf(row.key, 'app', config, {
                storageGb: null,
                command: config.command.join(' '),
            }),
        ],
        variables: variablesOf(config.env, config.generatedSecrets),
        requires: config.requires ?? null,
    }
}

// ── Validation, compatibility and version standing ──────────────────────────

/** The input `template.validate` takes for a stored row. */
export function toTemplateValidationInput(
    row: DeploymentTemplate
): Record<string, unknown> {
    return {
        key: row.key,
        name: row.name,
        ...(row.description === null ? {} : { description: row.description }),
        kind: row.kind,
        scope: row.scope,
        version: row.version,
        status: row.status,
        isSystem: row.isSystem,
        ...(row.metadata === null ? {} : { metadata: row.metadata }),
        config: row.config,
    }
}

export function compareVersions(left: string, right: string): number {
    const parse = (value: string) => {
        const match = /^(\d+)\.(\d+)\.(\d+)/.exec(value)
        return match === null
            ? null
            : [Number(match[1]), Number(match[2]), Number(match[3])]
    }
    const a = parse(left)
    const b = parse(right)
    if (a === null || b === null) return left.localeCompare(right)
    for (let index = 0; index < 3; index += 1) {
        const difference = (a[index] ?? 0) - (b[index] ?? 0)
        if (difference !== 0) return difference
    }
    return 0
}

/** The newest version the registered up-transforms reach for a kind. */
export function latestVersionForKind(
    transforms: readonly TemplateVersionTransform[],
    kind: string
): string | null {
    let latest: string | null = null
    for (const transform of transforms) {
        if (transform.kind !== kind || transform.direction !== 'up') continue
        if (
            latest === null ||
            compareVersions(transform.toVersion, latest) > 0
        ) {
            latest = transform.toVersion
        }
    }
    return latest
}

export type VersionStanding = 'current' | 'outdated' | 'ahead' | 'unknown'

export function templateVersionStanding(
    version: string,
    latest: string | null
): VersionStanding {
    if (latest === null) return 'unknown'
    const comparison = compareVersions(version, latest)
    if (comparison === 0) return 'current'
    return comparison < 0 ? 'outdated' : 'ahead'
}

export type InstallationStanding =
    'current' | 'outdated' | 'mismatch' | 'unknown'

/**
 * Whether an install can be upgraded from the stored template. `mismatch` means
 * the installation records a version the template row no longer carries, so the
 * console cannot reconstruct the source config and must not offer a migration.
 */
export function installationStanding(
    installation: Pick<TemplateInstallation, 'templateVersion'>,
    templateVersion: string,
    latest: string | null
): InstallationStanding {
    if (latest === null) return 'unknown'
    if (installation.templateVersion === latest) return 'current'
    if (installation.templateVersion === templateVersion) return 'outdated'
    return 'mismatch'
}

export interface TemplateCompatibilitySummary {
    tone: 'live' | 'fault' | 'idle'
    word: string
    reasons: string[]
    warnings: string[]
}

export function compatibilitySummary(
    result: TemplateCompatibilityValidationResult | undefined
): TemplateCompatibilitySummary {
    if (result === undefined)
        return {
            tone: 'idle',
            word: 'Not checked',
            reasons: [],
            warnings: [],
        }
    if (result.status === 'incompatible')
        return {
            tone: 'fault',
            word: 'Incompatible',
            reasons: result.reasons,
            warnings: result.warnings,
        }
    if (result.status === 'compatible')
        return {
            tone: 'live',
            word: 'Compatible',
            reasons: [],
            warnings: result.warnings,
        }
    return {
        tone: 'idle',
        word: 'Unknown',
        reasons: [],
        warnings: result.warnings,
    }
}

export interface TemplateValidationSummary {
    tone: 'live' | 'fault' | 'idle'
    word: string
    errors: number
    warnings: number
}

export function validationSummary(
    result: TemplateValidationResult | undefined
): TemplateValidationSummary {
    if (result === undefined)
        return {
            tone: 'idle',
            word: 'Not checked',
            errors: 0,
            warnings: 0,
        }
    const errors = result.issues.filter(
        (issue) => issue.severity === 'error'
    ).length
    const warnings = result.issues.filter(
        (issue) => issue.severity === 'warning'
    ).length
    if (!result.valid || errors > 0)
        return { tone: 'fault', word: 'Invalid', errors, warnings }
    if (warnings > 0)
        return {
            tone: 'idle',
            word: 'Valid, with warnings',
            errors,
            warnings,
        }
    return { tone: 'live', word: 'Valid', errors, warnings }
}

export interface TemplateConfigChange {
    path: (string | number)[]
    change: 'added' | 'removed' | 'changed'
    before?: unknown
    after?: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sameValue(left: unknown, right: unknown): boolean {
    return JSON.stringify(left) === JSON.stringify(right)
}

/**
 * The console's own diff, used when a preview did not carry `changes` (an older
 * server) and by the model tests. It walks objects to leaf paths; an array is one
 * value because replacing a list is what the migration does.
 */
export function diffTemplateConfig(
    before: unknown,
    after: unknown,
    path: (string | number)[] = []
): TemplateConfigChange[] {
    if (isRecord(before) && isRecord(after)) {
        const changes: TemplateConfigChange[] = []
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
    return [{ path, change: 'changed', before, after }]
}

export function changePath(path: readonly (string | number)[]): string {
    if (path.length === 0) return 'config'
    return path
        .map((part, index) =>
            typeof part === 'number'
                ? `[${String(part)}]`
                : index === 0
                  ? part
                  : `.${part}`
        )
        .join('')
}

export function formatConfigValue(value: unknown): string {
    if (value === undefined) return 'not set'
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    return text.length > 120 ? `${text.slice(0, 117)}…` : text
}
