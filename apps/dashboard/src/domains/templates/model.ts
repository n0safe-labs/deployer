import {
    appTemplateConfigSchema,
    databaseTemplateConfigSchema,
    type DeploymentTemplate,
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
    }
}
