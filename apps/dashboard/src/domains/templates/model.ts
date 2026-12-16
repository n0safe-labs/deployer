import type {
    TemplateConfigView,
    TemplateCreates,
    TemplateParameter,
    TemplateParameterFieldError,
    TemplateRollout,
    TemplateRolloutState,
    TemplateVerificationSummary,
    TemplateVersionConfigManifest,
    TemplateVersionDescriptor,
} from '@deployer/bff-contracts'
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
    /** The representative row's version. `latestVersion` is the key-local newest. */
    version: string
    /** The key's stored version rows, newest first; empty until the read attaches them. */
    versions: TemplateVersionDescriptor[]
    /** The newest stored version of this key, never a per-kind transform target. */
    latestVersion: string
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
            versions: [],
            latestVersion: row.version,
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
        versions: [],
        latestVersion: row.version,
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

// ── Compatibility and version standing ──────────────────────────────────────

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

/**
 * Attach the key's stored version rows to an entry.
 *
 * The catalogue read groups a key's rows in `entries`; the representative row alone
 * does not carry its timeline. Versions are sorted newest first so `versions[0]` is
 * the one latest this key really has, and `latestVersion` follows it.
 */
export function withTemplateVersions(
    entry: TemplateEntry,
    versions: readonly TemplateVersionDescriptor[]
): TemplateEntry {
    const sorted = [...versions].sort((left, right) =>
        compareVersions(right.version, left.version)
    )
    return {
        ...entry,
        versions: sorted,
        latestVersion: sorted[0]?.version ?? entry.version,
    }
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

export interface VersionStandingView {
    tone: 'live' | 'fault' | 'idle' | 'motion'
    word: string
}

/**
 * The one presentation of a version standing. A card or header never invents its
 * own words: current is the live tone, every other standing is idle (a warning or
 * a gap in the read, not a failure).
 */
export function versionStandingView(
    standing: VersionStanding,
    version: string,
    latest: string | null
): VersionStandingView {
    switch (standing) {
        case 'current':
            return {
                tone: 'live',
                word: latest === null ? 'Current' : `Latest ${latest}`,
            }
        case 'outdated':
            return {
                tone: 'idle',
                word:
                    latest === null
                        ? 'Update available'
                        : `Update available: ${latest}`,
            }
        case 'ahead':
            return {
                tone: 'idle',
                word: `Newer than the catalogue: ${version}`,
            }
        case 'unknown':
            return { tone: 'idle', word: 'Version not checked' }
    }
}

/**
 * The stored row an installation was created from. Its id is the exact row; the
 * version is the fallback for provenance written before ids were recorded.
 */
export function sourceVersionForInstallation(
    versions: readonly TemplateVersionDescriptor[],
    installation: Pick<TemplateInstallation, 'templateId' | 'templateVersion'>
): TemplateVersionDescriptor | null {
    return (
        versions.find(
            (version) => version.templateId === installation.templateId
        ) ??
        versions.find(
            (version) => version.version === installation.templateVersion
        ) ??
        null
    )
}

export interface UpgradeTarget {
    source: TemplateVersionDescriptor
    target: TemplateVersionDescriptor
}

/**
 * Whether a registered up-transform path connects two versions. A transform with
 * no `kind` applies to every kind, which is how the owner resolves it too.
 */
function hasUpPath(
    transforms: readonly TemplateVersionTransform[],
    kind: string,
    fromVersion: string,
    toVersion: string
): boolean {
    if (fromVersion === toVersion) return true

    const byFrom = new Map<string, string[]>()
    for (const transform of transforms) {
        if (transform.direction !== 'up') continue
        if (transform.kind !== undefined && transform.kind !== kind) continue
        if (compareVersions(transform.toVersion, transform.fromVersion) <= 0) {
            continue
        }
        const next = byFrom.get(transform.fromVersion) ?? []
        next.push(transform.toVersion)
        byFrom.set(transform.fromVersion, next)
    }

    const queue = [fromVersion]
    const visited = new Set([fromVersion])
    let cursor = 0
    while (cursor < queue.length) {
        const version = queue[cursor]
        cursor += 1
        if (version === undefined) break
        if (version === toVersion) return true
        for (const next of byFrom.get(version) ?? []) {
            if (visited.has(next)) continue
            visited.add(next)
            queue.push(next)
        }
    }
    return false
}

/**
 * The one gate for "Preview upgrade": the installation's own source row, the
 * highest installable higher row this key really stores, and a registered
 * up-transform path between them. No row, no path or no higher target means no
 * upgrade is offered — never a per-kind transform ceiling.
 */
export function upgradeTargetFor(
    versions: readonly TemplateVersionDescriptor[],
    transforms: readonly TemplateVersionTransform[],
    kind: string,
    installation: Pick<TemplateInstallation, 'templateId' | 'templateVersion'>
): UpgradeTarget | null {
    const source = sourceVersionForInstallation(versions, installation)
    if (source === null) return null

    const candidates = versions
        .filter(
            (version) =>
                version.installable &&
                compareVersions(version.version, source.version) > 0
        )
        .sort((left, right) => compareVersions(right.version, left.version))

    for (const target of candidates) {
        if (hasUpPath(transforms, kind, source.version, target.version)) {
            return { source, target }
        }
    }
    return null
}

export interface VersionPickerOption {
    value: string
    label: string
    description?: string
}

/**
 * The rows of one key, ready for a `Select`. Viewing a legacy row is allowed, so
 * its option is labelled rather than disabled.
 */
export function versionPickerOptions(
    versions: readonly TemplateVersionDescriptor[]
): VersionPickerOption[] {
    return versions.map((version, index) => ({
        value: version.version,
        label: !version.installable
            ? `${version.version} (legacy)`
            : index === 0
              ? `${version.version} (current)`
              : version.version,
        ...(version.changelog === null
            ? {}
            : { description: version.changelog }),
    }))
}

/**
 * Only values the operator really changed: non-empty, not the template default
 * and never a generated secret. The install then records a clean override map.
 */
export function configOverrideEnv(
    view: TemplateConfigView,
    overrides: Readonly<Record<string, string>>
): Record<string, string> {
    const generated = new Set(view.generated)
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(overrides)) {
        if (generated.has(key)) continue
        if (value.trim() === '') continue
        if (view.defaults[key] === value) continue
        env[key] = value
    }
    return env
}

/**
 * Required env keys the install cannot supply: no template default and no
 * operator override. Generated secrets are never missing — the installer makes
 * them — so they are excluded.
 */
export function missingRequiredConfig(
    view: TemplateConfigView,
    overrides: Readonly<Record<string, string>>
): string[] {
    const generated = new Set(view.generated)
    return view.required.filter(
        (key) =>
            !generated.has(key) &&
            (view.defaults[key] ?? '') === '' &&
            (overrides[key] ?? '').trim() === ''
    )
}

/** How many env values the installation records as operator overrides. */
export function installationOverrideCount(
    installation: Pick<TemplateInstallation, 'metadata'>
): number {
    const raw = installation.metadata?.envOverrideKeys
    return Array.isArray(raw)
        ? raw.filter((key): key is string => typeof key === 'string').length
        : 0
}

/**
 * The manifests whose step sits inside the jump from `fromVersion` up to
 * `toVersion`, in ascending order. Used by the version-changes and diff views.
 */
export function versionChangesBetween(
    manifests: readonly TemplateVersionConfigManifest[],
    fromVersion: string,
    toVersion: string
): TemplateVersionConfigManifest[] {
    if (compareVersions(fromVersion, toVersion) >= 0) return []
    return manifests
        .filter(
            (manifest) =>
                compareVersions(manifest.fromVersion, fromVersion) >= 0 &&
                compareVersions(manifest.toVersion, toVersion) <= 0
        )
        .sort((left, right) =>
            compareVersions(left.fromVersion, right.fromVersion)
        )
}

export type InstallationStanding =
    'current' | 'config-pending' | 'outdated' | 'mismatch' | 'unknown'

export interface TemplateMigration {
    fromVersion: string
    toVersion: string
}

/**
 * The migration an installation records, when it has one. Only a complete
 * `{ fromVersion, toVersion }` pair counts: a partial or malformed metadata blob
 * proves nothing about what was written.
 */
export function templateMigrationOf(
    metadata: TemplateInstallation['metadata'] | undefined
): TemplateMigration | null {
    if (!isRecord(metadata)) return null
    const migration = metadata.migration
    if (!isRecord(migration)) return null
    const fromVersion = migration.fromVersion
    const toVersion = migration.toVersion
    if (typeof fromVersion !== 'string' || fromVersion.trim() === '')
        return null
    if (typeof toVersion !== 'string' || toVersion.trim() === '') return null
    return { fromVersion, toVersion }
}

/**
 * Whether an install can be upgraded from the stored template. `mismatch` means
 * the installation records a version the template row no longer carries, so the
 * console cannot reconstruct the source config and must not offer a migration.
 *
 * `config-pending` is the installation a migration moved to the latest version
 * without touching the running service: the records say latest, the service
 * still runs the pre-migration environment, mounts and config.
 */
export function installationStanding(
    installation: Pick<TemplateInstallation, 'templateVersion'> & {
        metadata?: TemplateInstallation['metadata']
    },
    templateVersion: string,
    latest: string | null
): InstallationStanding {
    if (latest === null) return 'unknown'
    if (installation.templateVersion === latest) {
        return templateMigrationOf(installation.metadata) === null
            ? 'current'
            : 'config-pending'
    }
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

const CONFIG_PATH_LABELS: Record<string, string> = {
    args: 'Arguments',
    command: 'Command',
    databaseName: 'Database name',
    engine: 'Engine',
    env: 'Environment variables',
    generatedSecrets: 'Generated secrets',
    healthcheck: 'Healthcheck',
    healthcheckTest: 'Healthcheck',
    image: 'Image',
    initScript: 'Init script',
    mounts: 'Volumes',
    port: 'Container port',
    requires: 'Node requirements',
    username: 'Username',
    volumePath: 'Volume path',
    volumeSizeGb: 'Volume size (GB)',
}

/**
 * A config path as a person reads it. Display only: the raw `changePath` stays
 * available for tests and for matching manifests to preview changes.
 */
export function humanizeConfigPath(path: readonly (string | number)[]): string {
    const head = path[0]
    const child = path[1]
    if (typeof head !== 'string') return changePath(path)
    if (head === 'env') {
        return typeof child === 'string'
            ? `Environment variable ${child}`
            : 'Environment variables'
    }
    if (head === 'generatedSecrets') {
        return typeof child === 'string'
            ? `Generated secret ${child}`
            : 'Generated secrets'
    }
    return CONFIG_PATH_LABELS[head] ?? changePath(path)
}

export function formatConfigValue(value: unknown): string {
    if (value === undefined) return 'not set'
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    return text.length > 120 ? `${text.slice(0, 117)}…` : text
}

// ── Marketplace parameters (D03) ────────────────────────────────────────────

/**
 * Client mirror of the server parameter validation. It only checks the
 * parameters it is given: unknown keys in `values` are ignored here and
 * remain the server's authority (`unknown_field` is a server-only code).
 * A generated parameter accepts no supplied value (`secret_not_allowed`).
 */
export function validateParameterValuesClient(
    parameters: readonly TemplateParameter[],
    values: Record<string, string>
): TemplateParameterFieldError[] {
    const errors: TemplateParameterFieldError[] = []
    for (const parameter of parameters) {
        const field = parameter.key
        const label = parameter.label
        const raw = values[field]
        const value = raw ?? ''
        const supplied = value.trim() !== ''

        if (parameter.generated) {
            if (supplied) {
                errors.push({
                    field,
                    code: 'secret_not_allowed',
                    message: `${label} is generated at install and cannot be set.`,
                })
            }
            continue
        }

        if (!supplied) {
            if (parameter.required) {
                errors.push({
                    field,
                    code: 'required',
                    message: `${label} is required.`,
                })
            }
            continue
        }

        if (parameter.type === 'number') {
            const numeric = Number(value)
            if (!Number.isFinite(numeric)) {
                errors.push({
                    field,
                    code: 'invalid_type',
                    message: `${label} must be a number.`,
                })
                continue
            }
            if (
                (parameter.minimum !== null && numeric < parameter.minimum) ||
                (parameter.maximum !== null && numeric > parameter.maximum)
            ) {
                errors.push({
                    field,
                    code: 'out_of_range',
                    message: `${label} is out of range.`,
                })
            }
            continue
        }

        if (parameter.type === 'boolean') {
            if (value !== 'true' && value !== 'false') {
                errors.push({
                    field,
                    code: 'invalid_type',
                    message: `${label} must be true or false.`,
                })
            }
            continue
        }

        if (parameter.type === 'select') {
            const options = parameter.options
            if (!options.some((option) => option.value === value)) {
                errors.push({
                    field,
                    code: 'invalid_option',
                    message: `${label} must be one of the available options.`,
                })
            }
            continue
        }

        // string and secret parameters
        if (
            parameter.minLength !== null &&
            value.length < parameter.minLength
        ) {
            errors.push({
                field,
                code: 'too_short',
                message: `${label} is too short.`,
            })
            continue
        }
        if (
            parameter.maxLength !== null &&
            value.length > parameter.maxLength
        ) {
            errors.push({
                field,
                code: 'too_long',
                message: `${label} is too long.`,
            })
            continue
        }
        const pattern = parameter.pattern
        if (pattern !== null && pattern !== '') {
            let matched: boolean
            try {
                matched = new RegExp(pattern).test(value)
            } catch {
                // Mirrors the server: an uncompilable declared pattern is a
                // pattern mismatch on this field.
                matched = false
            }
            if (!matched) {
                errors.push({
                    field,
                    code: 'pattern_mismatch',
                    message: `${label} does not match the required format.`,
                })
            }
        }
    }
    return errors
}

/**
 * Starting values for the parameter form: non-secret defaults only. Secret
 * and generated parameters start empty — a secret is never prefilled from a
 * detail read. A boolean default is stored as `'true'`/`'false'`; with no
 * stored default it starts `'false'` so the checkbox has a definite value.
 */
export function parameterInitialValues(
    parameters: readonly TemplateParameter[]
): Record<string, string> {
    const values: Record<string, string> = {}
    for (const parameter of parameters) {
        if (
            parameter.generated ||
            parameter.secret ||
            parameter.type === 'secret'
        ) {
            values[parameter.key] = ''
            continue
        }
        if (parameter.type === 'boolean') {
            values[parameter.key] =
                parameter.defaultValue === 'true' ? 'true' : 'false'
            continue
        }
        values[parameter.key] = parameter.defaultValue ?? ''
    }
    return values
}

/**
 * The values sent to validation/install: generated keys are omitted, empty
 * optional values are omitted, secrets are included exactly as typed, and a
 * boolean `'false'` is a real value (never treated as empty).
 */
export function parameterValuesForSubmit(
    parameters: readonly TemplateParameter[],
    values: Record<string, string>
): Record<string, string> {
    const submitted: Record<string, string> = {}
    for (const parameter of parameters) {
        if (parameter.generated) continue
        const raw = values[parameter.key]
        if (raw === undefined) continue
        if (!parameter.required && raw.trim() === '') continue
        submitted[parameter.key] = raw
    }
    return submitted
}

/** Field errors keyed by parameter key; the first error per field wins. */
export function fieldErrorByField(
    errors: readonly TemplateParameterFieldError[]
): Record<string, TemplateParameterFieldError> {
    const byField: Record<string, TemplateParameterFieldError> = {}
    for (const error of errors) {
        byField[error.field] ??= error
    }
    return byField
}

export interface VerifiedBadgeView {
    tone: 'live' | 'fault' | 'idle'
    word: string
}

/**
 * The one presentation of a verification state. Only a `verified` state is
 * live; `failed` is a fault, and unverified (or an unread summary) stays
 * plain idle — never green.
 */
export function verifiedBadgeView(
    summary:
        | Pick<TemplateVerificationSummary, 'state'>
        | { state?: string }
        | string
        | undefined
        | null
): VerifiedBadgeView {
    const state = typeof summary === 'string' ? summary : summary?.state
    if (state === 'verified') return { tone: 'live', word: 'Verified' }
    if (state === 'failed')
        return { tone: 'fault', word: 'Verification failed' }
    if (state === 'refused')
        return { tone: 'fault', word: 'Verification refused' }
    return { tone: 'idle', word: 'Not verified' }
}

/** What installing a template creates, one line per resource, deduped. */
export function createsLines(
    creates: TemplateCreates | undefined | null
): string[] {
    const resources = creates?.resources ?? []
    const seen = new Set<string>()
    const lines: string[] = []
    for (const resource of resources) {
        const name = resource.name
        if (name.trim() === '') continue
        const detail = resource.detail
        const line = detail.trim() === '' ? name : `${name} — ${detail}`
        if (seen.has(line)) continue
        seen.add(line)
        lines.push(line)
    }
    return lines
}

// ── G07-F5: verification modes, registry trust and rollout states ───────────

export interface VerificationModeView {
    mode: 'install-shape' | 'deploy-smoke' | 'unknown'
    label: string
    dependency: string | null
    deploymentId: string | null
    deploymentStatus: string | null
    refusal: string | null
}

/**
 * What a verification summary really proves. install-shape is a preflight,
 * deploy-smoke names the deployment evidence, and a refused row carries the
 * missing dependency instead of a pass.
 */
export function verificationModeView(
    summary: TemplateVerificationSummary | undefined | null
): VerificationModeView {
    const evidence = summary?.evidence
    if (!isRecord(evidence)) {
        return {
            mode: 'unknown',
            label: 'No verification evidence',
            dependency: null,
            deploymentId: null,
            deploymentStatus: null,
            refusal: null,
        }
    }
    const mode =
        evidence.mode === 'deploy-smoke'
            ? 'deploy-smoke'
            : evidence.mode === 'install-shape'
              ? 'install-shape'
              : 'unknown'
    const dependency =
        typeof evidence.dependency === 'string' && evidence.dependency !== ''
            ? evidence.dependency
            : null
    const deploymentId =
        typeof evidence.deploymentId === 'string' &&
        evidence.deploymentId !== ''
            ? evidence.deploymentId
            : null
    const deploymentStatus =
        typeof evidence.deploymentStatus === 'string' &&
        evidence.deploymentStatus !== ''
            ? evidence.deploymentStatus
            : null
    const refusal =
        summary?.state === 'refused' && dependency !== null
            ? `Refused: dependency ${dependency} is unavailable`
            : null
    return {
        mode,
        label:
            mode === 'deploy-smoke'
                ? 'Deploy smoke (real deployment)'
                : mode === 'install-shape'
                  ? 'Install shape preflight (no deployment)'
                  : 'Unknown evidence mode',
        dependency,
        deploymentId,
        deploymentStatus,
        refusal,
    }
}

export interface RolloutStateView {
    tone: 'live' | 'fault' | 'idle' | 'motion'
    word: string
}

export function rolloutStateView(
    state: TemplateRolloutState
): RolloutStateView {
    switch (state) {
        case 'applied':
            return { tone: 'live', word: 'Rollout applied' }
        case 'config-pending':
            return { tone: 'motion', word: 'Rollout config-pending' }
        case 'refused':
            return { tone: 'fault', word: 'Rollout refused' }
        case 'failed':
            return { tone: 'fault', word: 'Rollout failed' }
    }
}

export function latestRolloutFor(
    rollouts: readonly TemplateRollout[] | undefined,
    installationId: string
): TemplateRollout | null {
    return (
        rollouts?.find(
            (rollout) => rollout.installationId === installationId
        ) ?? null
    )
}

export interface RolloutProvenanceView {
    fromVersion: string
    toVersion: string
    mode: TemplateRollout['mode']
    state: TemplateRollout['state']
    deploymentId: string | null
    transformIds: string[]
    fromConfigSha256: string | null
    toConfigSha256: string | null
    actor: string | null
    error: string | null
}

function shortDigest(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0
        ? value.slice(0, 12)
        : null
}

/**
 * Safe provenance lines for a rollout: ids/digests/versions only. Raw config
 * values are never read here, even if an older row stored them by mistake.
 */
export function rolloutProvenanceView(
    rollout: TemplateRollout
): RolloutProvenanceView {
    const provenance = isRecord(rollout.provenance) ? rollout.provenance : {}
    return {
        fromVersion: rollout.fromVersion,
        toVersion: rollout.toVersion,
        mode: rollout.mode,
        state: rollout.state,
        deploymentId: rollout.deploymentId,
        transformIds: rollout.transformIds,
        fromConfigSha256: shortDigest(provenance.fromConfigSha256),
        toConfigSha256: shortDigest(provenance.toConfigSha256),
        actor: rollout.requestedBy,
        error: rollout.error,
    }
}

/** Registry management and template authoring are platform-operator actions. */
export function canManageTemplateCatalogue(
    platformRole: string | null | undefined
): boolean {
    return platformRole === 'superAdmin' || platformRole === 'admin'
}

/** One row per registry event for the management panel; error text is kept. */
export function registryEventStateWord(
    status: 'succeeded' | 'failed' | 'refused'
): string {
    return status === 'succeeded'
        ? 'Succeeded'
        : status === 'refused'
          ? 'Refused'
          : 'Failed'
}
