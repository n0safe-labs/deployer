import z from 'zod/v4'

import {
    appTemplateConfigSchema,
    databaseTemplateConfigSchema,
    templateConfigSchema,
    templateKindSchema,
    templateMigrationDirectionSchema,
    templateRequirementsSchema,
    templateStatusSchema,
    templateVersionSchema,
    type AppTemplateConfig,
    type DatabaseTemplateConfig,
    type DeploymentTemplate,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const nonEmptyString = z.string().min(1)

/**
 * Versions, config manifests and the config view of a template.
 *
 * ── WHY THESE ARE VIEWS, NOT COLUMNS ─────────────────────────────────────────
 * A stored template row is the source record. The dashboard needs three derived
 * answers the row cannot carry without a join: the version timeline (one row per
 * version), the config manifest that explains a jump between two versions, and
 * the config view a form is generated from. They live here so the owner service
 * and the edge compute the same shape instead of two mappers drifting apart.
 *
 * ── METADATA IS READ DEFENSIVELY ────────────────────────────────────────────
 * `metadata` is an untyped JSON column. Publishing conventions for it
 * (`versionInfo`, `registry`, `configGroups`, `envLabels`, `envDescriptions`)
 * are read as optional here: a row that predates the convention still yields a
 * descriptor, and a malformed entry degrades to the default instead of failing
 * the whole screen.
 */
export const templateTrustSchema = z.enum(['trusted', 'untrusted'])
export type TemplateTrust = z.infer<typeof templateTrustSchema>

export const templateVersionDescriptorSchema = z.object({
    templateId: z.uuid(),
    version: templateVersionSchema,
    status: templateStatusSchema,
    releasedAt: z.iso.datetime().nullable(),
    changelog: z.string().nullable(),
    breaking: z.boolean(),
    deprecated: z.boolean(),
    installable: z.boolean(),
    /** Where the row came from: the built-in catalogue or an imported registry. */
    source: z.enum(['builtin', 'registry']),
    registry: z
        .object({
            id: nonEmptyString,
            name: nonEmptyString,
            url: z.url().nullable(),
            trust: templateTrustSchema,
        })
        .nullable(),
    requirements: templateRequirementsSchema.nullable(),
    /** The row's config, so an installation's version can be read without a call. */
    config: templateConfigSchema,
})
export type TemplateVersionDescriptor = z.infer<
    typeof templateVersionDescriptorSchema
>

export const templateConfigFieldKindSchema = z.enum([
    'text',
    'url',
    'number',
    'boolean',
    'secret',
])
export type TemplateConfigFieldKind = z.infer<
    typeof templateConfigFieldKindSchema
>

export const templateConfigFieldSchema = z.object({
    key: nonEmptyString,
    label: nonEmptyString,
    description: z.string().nullable(),
    group: nonEmptyString,
    kind: templateConfigFieldKindSchema,
    required: z.boolean(),
    generated: z.boolean(),
    secret: z.boolean(),
    editable: z.boolean(),
    defaultValue: z.string().nullable(),
})
export type TemplateConfigField = z.infer<typeof templateConfigFieldSchema>

export const templateConfigGroupSchema = z.object({
    id: nonEmptyString,
    label: nonEmptyString,
    description: z.string().nullable(),
    fields: z.array(templateConfigFieldSchema),
})
export type TemplateConfigGroup = z.infer<typeof templateConfigGroupSchema>

export const templateConfigViewSchema = z.object({
    groups: z.array(templateConfigGroupSchema),
    /** Env defaults only; typed settings carry their value on the field. */
    defaults: z.record(z.string(), z.string()),
    required: z.array(nonEmptyString),
    generated: z.array(nonEmptyString),
    editable: z.array(nonEmptyString),
})
export type TemplateConfigView = z.infer<typeof templateConfigViewSchema>

/**
 * One field a version bump changed. Paths are config paths, never labels, so the
 * console renders the same diff the server computed.
 */
export const templateVersionConfigChangeSchema = z.object({
    path: z.array(z.union([z.string(), z.number()])),
    key: z.string().nullable(),
    change: z.enum(['added', 'removed', 'renamed', 'changed']),
    fieldKind: templateConfigFieldKindSchema.nullable(),
    requiredBefore: z.boolean().nullable(),
    requiredAfter: z.boolean().nullable(),
    defaultBefore: z.string().nullable(),
    defaultAfter: z.string().nullable(),
    description: z.string().nullable(),
    migrationId: z.string().nullable(),
})
export type TemplateVersionConfigChange = z.infer<
    typeof templateVersionConfigChangeSchema
>

/**
 * The config delta between two stored versions, with the migrations that carry
 * an installation across it. A manifest is version-scoped: it never describes
 * "the template", only one step of its timeline.
 */
export const templateVersionConfigManifestSchema = z.object({
    id: nonEmptyString,
    kind: templateKindSchema,
    fromVersion: templateVersionSchema,
    toVersion: templateVersionSchema,
    title: nonEmptyString,
    changelog: z.string().nullable(),
    breaking: z.boolean(),
    changes: z.array(templateVersionConfigChangeSchema),
    migrations: z
        .array(
            z.object({
                id: nonEmptyString,
                title: nonEmptyString,
                direction: templateMigrationDirectionSchema,
            })
        )
        .default([]),
})
export type TemplateVersionConfigManifest = z.infer<
    typeof templateVersionConfigManifestSchema
>

export const templateVersionViewSchema = z.object({
    versions: z.array(templateVersionDescriptorSchema),
    manifests: z.array(templateVersionConfigManifestSchema),
    config: templateConfigViewSchema,
})
export type TemplateVersionView = z.infer<typeof templateVersionViewSchema>

const templateVersionViewOps = standard.zod(
    templateVersionViewSchema,
    'templateVersionView'
)

/** GET /templates/:id/versions — the timeline and config view of one template id. */
export const templateVersionViewContract = templateVersionViewOps
    .read({ idSchema: z.uuid() })
    .summary('Read a template version timeline and config view')
    .path('/:id/versions')
    .output(templateVersionViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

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

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringOrNull(value: unknown): string | null {
    return typeof value === 'string' ? value : null
}

function booleanOr(value: unknown, fallback: boolean): boolean {
    return typeof value === 'boolean' ? value : fallback
}

function versionInfoOf(metadata: Record<string, unknown>): {
    releasedAt: string | null
    changelog: string | null
    breaking: boolean
    deprecated: boolean
    installable: boolean | null
} {
    const raw = isRecord(metadata.versionInfo) ? metadata.versionInfo : {}
    return {
        releasedAt: stringOrNull(raw.releasedAt),
        changelog: stringOrNull(raw.changelog),
        breaking: booleanOr(raw.breaking, false),
        deprecated: booleanOr(raw.deprecated, false),
        installable:
            typeof raw.installable === 'boolean' ? raw.installable : null,
    }
}

type TemplateRegistryRef = NonNullable<TemplateVersionDescriptor['registry']>

function registryOf(
    metadata: Record<string, unknown>
): TemplateRegistryRef | null {
    const raw = isRecord(metadata.registry) ? metadata.registry : null
    if (raw === null) return null
    const id = raw.id
    const name = raw.name
    if (typeof id !== 'string' || id.length === 0) return null
    if (typeof name !== 'string' || name.length === 0) return null
    const url = raw.url
    return {
        id,
        name,
        url: typeof url === 'string' && url.length > 0 ? url : null,
        trust: raw.trust === 'untrusted' ? 'untrusted' : 'trusted',
    }
}

type ParsedTemplateConfig =
    | { kind: 'app'; config: AppTemplateConfig }
    | { kind: 'database'; config: DatabaseTemplateConfig }

/**
 * The config parsed against its kind's schema, or null when the row's config
 * does not describe an installable template. Installability is derived from
 * this parse, never from the row merely claiming `kind: 'app'`.
 */
function parsedConfigOf(
    template: DeploymentTemplate
): ParsedTemplateConfig | null {
    if (template.kind === 'app') {
        const parsed = appTemplateConfigSchema.safeParse(template.config)
        return parsed.success ? { kind: 'app', config: parsed.data } : null
    }
    if (template.kind === 'database') {
        const parsed = databaseTemplateConfigSchema.safeParse(template.config)
        return parsed.success ? { kind: 'database', config: parsed.data } : null
    }
    return null
}

export function templateVersionDescriptorOf(
    template: DeploymentTemplate
): TemplateVersionDescriptor {
    const metadata = template.metadata ?? {}
    const versionInfo = versionInfoOf(metadata)
    const registry = registryOf(metadata)
    const parsed = parsedConfigOf(template)

    return {
        templateId: template.id,
        version: template.version,
        status: template.status,
        releasedAt: versionInfo.releasedAt,
        changelog: versionInfo.changelog,
        breaking: versionInfo.breaking,
        deprecated: versionInfo.deprecated,
        installable: versionInfo.installable ?? parsed !== null,
        source: registry === null ? 'builtin' : 'registry',
        registry,
        requirements: parsed?.config.requires ?? null,
        config: template.config,
    }
}

const TEMPLATE_CONFIG_ACRONYMS = new Set([
    'API',
    'CPU',
    'DNS',
    'HTTP',
    'HTTPS',
    'ID',
    'IP',
    'JSON',
    'JWT',
    'OIDC',
    'RAM',
    'RPC',
    'SDK',
    'SQL',
    'SSH',
    'TLS',
    'URI',
    'URL',
    'UUID',
])

/** `DATABASE_URL` → "Database URL"; `API_KEY` → "API key". */
function humanizeTemplateEnvKey(key: string): string {
    const parts = key.split('_').filter((part) => part.length > 0)
    if (parts.length === 0) return key
    return parts
        .map((part, index) => {
            const upper = part.toUpperCase()
            if (TEMPLATE_CONFIG_ACRONYMS.has(upper)) return upper
            const lower = part.toLowerCase()
            return index === 0
                ? lower.charAt(0).toUpperCase() + lower.slice(1)
                : lower
        })
        .join(' ')
}

function templateConfigFieldKindOf(
    key: string,
    generated: boolean
): TemplateConfigFieldKind {
    if (generated) return 'secret'
    const upper = key.toUpperCase()
    if (upper.endsWith('_URL') || upper.endsWith('_URI')) return 'url'
    if (upper.endsWith('_PORT')) return 'number'
    if (upper.endsWith('_ENABLED') || upper.endsWith('_DISABLED')) {
        return 'boolean'
    }
    if (/SECRET|TOKEN|PASSWORD|KEY/.test(upper)) return 'secret'
    return 'text'
}

function envConfigFieldOf(input: {
    key: string
    value: string
    group: string
    labels: Record<string, string>
    descriptions: Record<string, string>
}): TemplateConfigField {
    const kind = templateConfigFieldKindOf(input.key, false)
    return {
        key: input.key,
        label: input.labels[input.key] ?? humanizeTemplateEnvKey(input.key),
        description: input.descriptions[input.key] ?? null,
        group: input.group,
        kind,
        required: input.value === '',
        generated: false,
        secret: kind === 'secret',
        editable: true,
        defaultValue: input.value,
    }
}

function generatedConfigFieldOf(input: {
    key: string
    group: string
    labels: Record<string, string>
    descriptions: Record<string, string>
}): TemplateConfigField {
    return {
        key: input.key,
        label: input.labels[input.key] ?? humanizeTemplateEnvKey(input.key),
        description: input.descriptions[input.key] ?? null,
        group: input.group,
        kind: 'secret',
        required: true,
        generated: true,
        secret: true,
        editable: false,
        defaultValue: null,
    }
}

const FIXED_TEMPLATE_SETTING_DESCRIPTION =
    'Fixed by the template version; create a new version to change it.'

function fixedConfigFieldOf(input: {
    key: string
    label: string
    group: string
    kind: TemplateConfigFieldKind
    value: string
}): TemplateConfigField {
    return {
        key: input.key,
        label: input.label,
        description: FIXED_TEMPLATE_SETTING_DESCRIPTION,
        group: input.group,
        kind: input.kind,
        required: false,
        generated: false,
        secret: false,
        editable: false,
        defaultValue: input.value,
    }
}

function appSettingFieldsOf(config: AppTemplateConfig): TemplateConfigField[] {
    const group = 'runtime'
    const fields: TemplateConfigField[] = [
        fixedConfigFieldOf({
            key: 'image',
            label: 'Image',
            group,
            kind: 'text',
            value: config.image,
        }),
    ]
    if (config.port !== undefined) {
        fields.push(
            fixedConfigFieldOf({
                key: 'port',
                label: 'Port',
                group,
                kind: 'number',
                value: String(config.port),
            })
        )
    }
    if (config.command.length > 0) {
        fields.push(
            fixedConfigFieldOf({
                key: 'command',
                label: 'Command',
                group,
                kind: 'text',
                value: config.command.join(' '),
            })
        )
    }
    if (config.args.length > 0) {
        fields.push(
            fixedConfigFieldOf({
                key: 'args',
                label: 'Arguments',
                group,
                kind: 'text',
                value: config.args.join(' '),
            })
        )
    }
    if (config.mounts.length > 0) {
        fields.push(
            fixedConfigFieldOf({
                key: 'mounts',
                label: 'Mounts',
                group,
                kind: 'text',
                value: config.mounts.map((mount) => mount.target).join('\n'),
            })
        )
    }
    return fields
}

function databaseSettingFieldsOf(
    config: DatabaseTemplateConfig
): TemplateConfigField[] {
    const group = 'database'
    const fields: TemplateConfigField[] = [
        fixedConfigFieldOf({
            key: 'engine',
            label: 'Engine',
            group,
            kind: 'text',
            value: config.engine,
        }),
        fixedConfigFieldOf({
            key: 'image',
            label: 'Image',
            group,
            kind: 'text',
            value: config.image,
        }),
        fixedConfigFieldOf({
            key: 'port',
            label: 'Port',
            group,
            kind: 'number',
            value: String(config.port),
        }),
        fixedConfigFieldOf({
            key: 'volumePath',
            label: 'Volume path',
            group,
            kind: 'text',
            value: config.volumePath,
        }),
        fixedConfigFieldOf({
            key: 'volumeSizeGb',
            label: 'Volume size (GB)',
            group,
            kind: 'number',
            value: String(config.volumeSizeGb),
        }),
        fixedConfigFieldOf({
            key: 'databaseName',
            label: 'Database name',
            group,
            kind: 'text',
            value: config.databaseName,
        }),
        fixedConfigFieldOf({
            key: 'username',
            label: 'Username',
            group,
            kind: 'text',
            value: config.username,
        }),
    ]
    if (config.healthcheckTest.length > 0) {
        fields.push(
            fixedConfigFieldOf({
                key: 'healthcheckTest',
                label: 'Healthcheck',
                group,
                kind: 'text',
                value: config.healthcheckTest.join(' '),
            })
        )
    }
    if (config.initScript !== undefined) {
        fields.push(
            fixedConfigFieldOf({
                key: 'initScript',
                label: 'Init script',
                group,
                kind: 'text',
                value:
                    config.initScript.trim().length > 0
                        ? 'declared'
                        : 'not declared',
            })
        )
    }
    return fields
}

type ConfigGroupOverride = {
    id: string
    label: string
    description: string | null
    fields: readonly string[]
}

function configGroupOverridesOf(
    metadata: Record<string, unknown>
): ConfigGroupOverride[] {
    const raw = metadata.configGroups
    if (!Array.isArray(raw)) return []
    const overrides: ConfigGroupOverride[] = []
    const seen = new Set<string>()
    for (const entry of raw) {
        if (!isRecord(entry)) continue
        const id = entry.id
        const label = entry.label
        if (typeof id !== 'string' || id.length === 0) continue
        if (typeof label !== 'string' || label.length === 0) continue
        if (seen.has(id)) continue
        seen.add(id)
        const fields = Array.isArray(entry.fields)
            ? entry.fields.filter(
                  (field): field is string => typeof field === 'string'
              )
            : []
        overrides.push({
            id,
            label,
            description: stringOrNull(entry.description),
            fields,
        })
    }
    return overrides
}

function stringRecordOf(value: unknown): Record<string, string> {
    if (!isRecord(value)) return {}
    const record: Record<string, string> = {}
    for (const [key, entry] of Object.entries(value)) {
        if (typeof entry === 'string') record[key] = entry
    }
    return record
}

function emptyConfigView(): TemplateConfigView {
    return {
        groups: [],
        defaults: {},
        required: [],
        generated: [],
        editable: [],
    }
}

function envFieldForGroupedKey(input: {
    key: string
    group: string
    env: Record<string, string>
    labels: Record<string, string>
    descriptions: Record<string, string>
}): TemplateConfigField | null {
    if (!Object.prototype.hasOwnProperty.call(input.env, input.key)) return null
    return envConfigFieldOf({
        key: input.key,
        value: input.env[input.key] ?? '',
        group: input.group,
        labels: input.labels,
        descriptions: input.descriptions,
    })
}

function groupSummaryOf(fields: readonly TemplateConfigField[]): {
    required: string[]
    generated: string[]
    editable: string[]
} {
    return {
        required: fields.filter((field) => field.required).map((f) => f.key),
        generated: fields.filter((field) => field.generated).map((f) => f.key),
        editable: fields.filter((field) => field.editable).map((f) => f.key),
    }
}

function appConfigViewOf(
    metadata: Record<string, unknown>,
    config: AppTemplateConfig
): TemplateConfigView {
    const labels = stringRecordOf(metadata.envLabels)
    const descriptions = stringRecordOf(metadata.envDescriptions)
    const runtimeGroup: TemplateConfigGroup = {
        id: 'runtime',
        label: 'Template settings',
        description: null,
        fields: appSettingFieldsOf(config),
    }
    const groups: TemplateConfigGroup[] = [runtimeGroup]
    const claimed = new Set<string>()

    for (const override of configGroupOverridesOf(metadata)) {
        if (groups.some((group) => group.id === override.id)) continue
        const fields: TemplateConfigField[] = []
        for (const key of override.fields) {
            if (claimed.has(key)) continue
            const field = envFieldForGroupedKey({
                key,
                group: override.id,
                env: config.env,
                labels,
                descriptions,
            })
            if (field === null) continue
            fields.push(field)
            claimed.add(key)
        }
        if (fields.length === 0) continue
        groups.push({
            id: override.id,
            label: override.label,
            description: override.description,
            fields,
        })
    }

    const environmentFields = Object.entries(config.env)
        .filter(([key]) => !claimed.has(key))
        .map(([key, value]) =>
            envConfigFieldOf({
                key,
                value,
                group: 'environment',
                labels,
                descriptions,
            })
        )
    if (environmentFields.length > 0) {
        groups.push({
            id: 'environment',
            label: 'Environment variables',
            description: null,
            fields: environmentFields,
        })
    }

    const secretFields = Object.keys(config.generatedSecrets).map((key) =>
        generatedConfigFieldOf({
            key,
            group: 'secrets',
            labels,
            descriptions,
        })
    )
    if (secretFields.length > 0) {
        groups.push({
            id: 'secrets',
            label: 'Generated secrets',
            description: null,
            fields: secretFields,
        })
    }

    const fields = groups.flatMap((group) => group.fields)
    return {
        groups,
        defaults: { ...config.env },
        ...groupSummaryOf(fields),
    }
}

function databaseConfigViewOf(
    config: DatabaseTemplateConfig
): TemplateConfigView {
    return {
        groups: [
            {
                id: 'database',
                label: 'Database settings',
                description: null,
                fields: databaseSettingFieldsOf(config),
            },
        ],
        defaults: {},
        required: [],
        generated: [],
        editable: [],
    }
}

/**
 * The form view of a template's install config.
 *
 * Env vars are the default surface for apps: a non-empty value is a default the
 * operator may override, an empty one is a value the install must receive, and a
 * generated secret is never editable. Typed settings (image, port, mounts, the
 * database engine…) are shown read-only because the template version owns them.
 * A non-app/database kind has no install config, so it reports no invented fields.
 */
export function templateConfigViewOf(
    template: DeploymentTemplate
): TemplateConfigView {
    if (template.kind === 'app') {
        const parsed = appTemplateConfigSchema.safeParse(template.config)
        if (!parsed.success) return emptyConfigView()
        return appConfigViewOf(template.metadata ?? {}, parsed.data)
    }
    if (template.kind === 'database') {
        const parsed = databaseTemplateConfigSchema.safeParse(template.config)
        if (!parsed.success) return emptyConfigView()
        return databaseConfigViewOf(parsed.data)
    }
    return emptyConfigView()
}
