import {
    DEPLOYER_CONFIG_API_VERSION,
    DEPLOYER_CONFIG_KIND,
    type ConfigEnvironmentVariable,
    type ConfigHealthCheck,
    type ConfigResources,
    type ConfigService,
    type ConfigSource,
    type DeployerConfig,
} from '../schema'

import { appendVariable, importVariable } from './env'
import {
    ConfigImportError,
    type ConfigImportDraft,
    type ConfigImportIssue,
    type ConfigImportOptions,
} from './types'
import {
    asTrimmedString,
    importedName,
    isRecord,
    joinPath,
    normalizeCpu,
    normalizeInteger,
    normalizeMemory,
    importedDescription,
} from './util'
import { ImportContext } from './warnings'

const PREFIX = 'coolify'
const DATABASE_KEYS = [
    'databases',
    'postgresqls',
    'mysqls',
    'mariadbs',
    'mongodbs',
    'redis',
    'keydbs',
    'clickhouses',
    'dragonflies',
] as const

const ROOT_KNOWN = new Set<string>([
    'applications',
    ...DATABASE_KEYS,
    'projects',
    'name',
    'version',
    'exported_at',
])

const IGNORED_METADATA = new Set<string>([
    'id',
    'uuid',
    'created_at',
    'updated_at',
    'status',
    'type',
    'project_id',
    'server_id',
    'destination_id',
    'environment_id',
    'environment_name',
    'project_name',
    'last_online_at',
    'manual_webhook_secret',
    'is_auto_deploy_enabled',
    'is_preview_deployments_enabled',
])

function sourceError(issues: ConfigImportIssue[]): never {
    throw new ConfigImportError('coolify', issues)
}

function readJson(text: string): unknown {
    try {
        return JSON.parse(text) as unknown
    } catch (error: unknown) {
        sourceError([
            {
                path: '$',
                message:
                    error instanceof Error
                        ? error.message
                        : 'the file is not valid JSON',
            },
        ])
    }
}

type SourceEntry = { readonly value: unknown; readonly path: string }

function entriesAt(
    ctx: ImportContext,
    value: unknown,
    path: string
): SourceEntry[] {
    if (value === undefined) return []
    if (!Array.isArray(value)) {
        ctx.warn(
            `${PREFIX}/list-type`,
            path,
            'the value must be a list; it was ignored'
        )
        return []
    }
    const list: unknown[] = value
    return list.map((entry, index) => ({
        value: entry,
        path: joinPath(path, index),
    }))
}

function collectApplications(
    ctx: ImportContext,
    root: Record<string, unknown>
): SourceEntry[] {
    const entries = entriesAt(ctx, root.applications, '$.applications')
    const projects = root.projects
    if (projects === undefined) return entries
    if (!Array.isArray(projects)) {
        ctx.warn(
            `${PREFIX}/list-type`,
            '$.projects',
            '`projects` must be a list; it was ignored'
        )
        return entries
    }
    ctx.warn(
        `${PREFIX}/projects-flattened`,
        '$.projects',
        'nested Coolify projects were flattened into one group; TODO: preserve project names as groups'
    )
    for (const [index, project] of projects.entries()) {
        const projectPath = joinPath('$.projects', index)
        if (!isRecord(project)) {
            ctx.warn(
                `${PREFIX}/project-type`,
                projectPath,
                'the project must be a mapping; it was skipped'
            )
            continue
        }
        for (const key of Object.keys(project)) {
            if (
                key !== 'name' &&
                key !== 'applications' &&
                key !== 'databases'
            ) {
                ctx.warn(
                    `${PREFIX}/unknown-project-field`,
                    joinPath(projectPath, key),
                    `the project field "${key}" was not imported; TODO: add support or remove it`
                )
            }
        }
        entries.push(
            ...entriesAt(
                ctx,
                project.applications,
                joinPath(projectPath, 'applications')
            )
        )
    }
    return entries
}

function collectDatabases(
    ctx: ImportContext,
    root: Record<string, unknown>
): SourceEntry[] {
    const entries: SourceEntry[] = []
    for (const key of DATABASE_KEYS) {
        entries.push(...entriesAt(ctx, root[key], joinPath('$', key)))
    }
    if (Array.isArray(root.projects)) {
        for (const [index, project] of root.projects.entries()) {
            if (!isRecord(project)) continue
            entries.push(
                ...entriesAt(
                    ctx,
                    project.databases,
                    joinPath(joinPath('$.projects', index), 'databases')
                )
            )
        }
    }
    return entries
}

function mapBuildPack(
    ctx: ImportContext,
    value: unknown,
    path: string
): ConfigService['builder'] {
    const text = asTrimmedString(value)
    if (text === null) return undefined
    switch (text.toLowerCase()) {
        case 'nixpacks':
            return 'nixpacks'
        case 'dockerfile':
            return 'dockerfile'
        case 'static':
            return 'static'
        case 'dockercompose':
        case 'docker-compose':
            return 'compose'
        case 'railpack':
            return 'railpack'
        case 'buildpack':
        case 'heroku':
        case 'heroku_buildpacks':
        case 'paketo':
            return 'buildpack'
        default:
            ctx.warn(
                `${PREFIX}/build-pack`,
                path,
                `unknown build pack "${text}"; the builder was omitted`
            )
            return undefined
    }
}

function hasImageTag(image: string): boolean {
    const last = image.split('/').at(-1) ?? image
    return last.includes(':') || image.includes('@')
}

function imageWithTag(
    ctx: ImportContext,
    name: string,
    tag: string | null,
    path: string
): string {
    if (tag === null) return name
    if (hasImageTag(name)) {
        ctx.warn(
            `${PREFIX}/image-tag`,
            path,
            `the image already carries a tag/digest; the separate tag "${tag}" was ignored`
        )
        return name
    }
    return `${name}:${tag}`
}

function mapSource(
    ctx: ImportContext,
    application: Record<string, unknown>,
    path: string
): { source: ConfigSource; builder?: ConfigService['builder'] } | null {
    const imageName = asTrimmedString(application.docker_registry_image_name)
    const imageTag = asTrimmedString(application.docker_registry_image_tag)
    const image =
        imageName === null
            ? null
            : imageWithTag(
                  ctx,
                  imageName,
                  imageTag,
                  joinPath(path, 'docker_registry_image_tag')
              )
    const repository = asTrimmedString(application.git_repository)
    const branch = asTrimmedString(application.git_branch)
    const buildPack = mapBuildPack(
        ctx,
        application.build_pack,
        joinPath(path, 'build_pack')
    )
    const dockerfile = asTrimmedString(application.dockerfile_location)

    if (image !== null) {
        if (repository !== null) {
            ctx.warn(
                `${PREFIX}/source-conflict`,
                joinPath(path, 'git_repository'),
                'both a registry image and a git repository are set; deployer.yaml stores one source, so the image was imported; TODO: choose the intended source'
            )
        }
        return { source: { type: 'image', image } }
    }
    if (repository !== null) {
        return {
            source: {
                type: 'git',
                repository,
                ...(branch === null ? {} : { branch }),
                ...(dockerfile === null ? {} : { dockerfilePath: dockerfile }),
            },
            ...(buildPack === undefined ? {} : { builder: buildPack }),
        }
    }
    ctx.warn(
        `${PREFIX}/application-source`,
        path,
        'the application has neither a registry image nor a git repository; it was skipped'
    )
    return null
}

function portFromText(value: unknown): number | null {
    if (typeof value === 'number') {
        return normalizeInteger(value, 1, 65_535)
    }
    if (typeof value !== 'string') return null
    const first = value.split(',')[0]?.trim()
    if (first === undefined || first === '') return null
    const container = first.split(':').at(-1)?.split('/')[0]?.trim()
    return container === undefined
        ? null
        : normalizeInteger(container, 1, 65_535)
}

function mapPorts(
    ctx: ImportContext,
    application: Record<string, unknown>,
    path: string
): number | undefined {
    const exposes = application.ports_exposes
    if (exposes !== undefined) {
        const values = Array.isArray(exposes)
            ? exposes
            : typeof exposes === 'string'
              ? exposes.split(',')
              : [exposes]
        const ports = values
            .map((value) => portFromText(value))
            .filter((port): port is number => port !== null)
        if (ports.length === 0) {
            ctx.warn(
                `${PREFIX}/ports`,
                joinPath(path, 'ports_exposes'),
                'the exposed ports could not be parsed; no primary port was imported'
            )
        } else {
            if (ports.length > 1) {
                ctx.warnUnsupported(
                    `${PREFIX}/port-extra`,
                    joinPath(path, 'ports_exposes'),
                    `the extra exposed ports ${ports.slice(1).join(', ')}`,
                    'add explicit port mappings to the service schema'
                )
            }
            return ports[0]
        }
    }
    return portFromText(application.ports_mappings) ?? undefined
}

function mapEnvironment(
    ctx: ImportContext,
    application: Record<string, unknown>,
    serviceName: string,
    path: string
): ConfigEnvironmentVariable[] | undefined {
    const raw = application.environment_variables
    if (raw === undefined) return undefined
    const envPath = joinPath(path, 'environment_variables')
    if (!Array.isArray(raw)) {
        ctx.warn(
            `${PREFIX}/env-type`,
            envPath,
            '`environment_variables` must be a list; it was ignored'
        )
        return undefined
    }
    const variables: ConfigEnvironmentVariable[] = []
    const byKey = new Map<string, number>()
    for (const [index, entry] of raw.entries()) {
        const entryPath = joinPath(envPath, index)
        if (!isRecord(entry)) {
            ctx.warn(
                `${PREFIX}/env-type`,
                entryPath,
                'each environment variable must be a mapping; it was skipped'
            )
            continue
        }
        for (const key of Object.keys(entry)) {
            if (
                key !== 'key' &&
                key !== 'value' &&
                key !== 'is_secret' &&
                key !== 'is_preview' &&
                key !== 'is_buildtime' &&
                key !== 'is_literal'
            ) {
                ctx.warn(
                    `${PREFIX}/env-field`,
                    joinPath(entryPath, key),
                    `the environment field "${key}" was not imported; TODO: add support or remove it`
                )
            }
        }
        const key = asTrimmedString(entry.key)
        if (key === null) {
            ctx.warn(
                `${PREFIX}/env-key`,
                joinPath(entryPath, 'key'),
                'the environment variable has no key; it was skipped'
            )
            continue
        }
        if (entry.is_preview === true) {
            ctx.warnUnsupported(
                `${PREFIX}/env-preview`,
                entryPath,
                `the preview-only variable "${key}"`,
                'add per-environment variables to the config schema'
            )
            continue
        }
        if (entry.is_buildtime === true) {
            ctx.warn(
                `${PREFIX}/env-buildtime`,
                entryPath,
                `"${key}" is a build-time variable in Coolify and becomes a runtime variable here; TODO: add build-time variables to the schema`
            )
        }
        if (entry.is_literal === false) {
            ctx.warn(
                `${PREFIX}/env-literal`,
                entryPath,
                `"${key}" is marked non-literal in Coolify; its value was imported as written; TODO: resolve Coolify variable references`
            )
        }
        const variable = importVariable(ctx, {
            key,
            rawValue: entry.value,
            secret: entry.is_secret === true,
            service: serviceName,
            path: joinPath(entryPath, 'value'),
            codePrefix: PREFIX,
        })
        if (variable !== null) {
            appendVariable(
                ctx,
                variables,
                byKey,
                variable,
                joinPath(entryPath, 'value'),
                PREFIX
            )
        }
    }
    return variables
}

function mapResources(
    ctx: ImportContext,
    application: Record<string, unknown>,
    path: string
): ConfigResources | undefined {
    const resources: ConfigResources = {}
    const reservations: NonNullable<ConfigResources['reservations']> = {}

    if (application.limits_cpus !== undefined) {
        const cpu = normalizeCpu(application.limits_cpus)
        if (cpu === null) {
            ctx.warn(
                `${PREFIX}/resource-invalid`,
                joinPath(path, 'limits_cpus'),
                '`limits_cpus` must be a non-negative number; it was omitted'
            )
        } else {
            resources.cpu = cpu
        }
    }
    if (application.limits_memory !== undefined) {
        const memory = normalizeMemory(application.limits_memory)
        if (memory === null) {
            ctx.warn(
                `${PREFIX}/resource-invalid`,
                joinPath(path, 'limits_memory'),
                '`limits_memory` must look like 512m or 1g; it was omitted'
            )
        } else {
            resources.memory = memory
        }
    }
    if (application.limits_memory_reservation !== undefined) {
        const memory = normalizeMemory(application.limits_memory_reservation)
        if (memory === null) {
            ctx.warn(
                `${PREFIX}/resource-invalid`,
                joinPath(path, 'limits_memory_reservation'),
                '`limits_memory_reservation` must look like 512m or 1g; it was omitted'
            )
        } else {
            reservations.memory = memory
        }
    }
    for (const key of [
        'limits_memory_swap',
        'limits_cpuset',
        'limits_cpu_shares',
    ]) {
        if (application[key] !== undefined) {
            ctx.warnUnsupported(
                `${PREFIX}/resource-field`,
                joinPath(path, key),
                `the resource field "${key}"`,
                'add it to configResourcesSchema'
            )
        }
    }
    if (Object.keys(reservations).length > 0)
        resources.reservations = reservations
    return Object.keys(resources).length === 0 ? undefined : resources
}

function mapHealth(
    ctx: ImportContext,
    application: Record<string, unknown>,
    path: string
): ConfigHealthCheck | undefined {
    const healthFields = [
        'health_check_path',
        'health_check_port',
        'health_check_method',
        'health_check_scheme',
        'health_check_return_code',
        'health_check_interval',
        'health_check_timeout',
        'health_check_retries',
        'health_check_start_period',
        'health_check_command',
    ]
    const hasAny = healthFields.some((key) => application[key] !== undefined)
    if (application.health_check_enabled === false) {
        if (hasAny) {
            ctx.warnUnsupported(
                `${PREFIX}/health-disabled`,
                joinPath(path, 'health_check_enabled'),
                'a disabled healthcheck',
                'add an explicit enabled/disabled field; deployer.yaml omits a healthcheck instead'
            )
        }
        return undefined
    }
    if (!hasAny) return undefined

    const health: ConfigHealthCheck = {}
    const healthPath = joinPath(path, 'health_check_path')
    const command = asTrimmedString(application.health_check_command)
    const httpPath = asTrimmedString(application.health_check_path)
    if (command !== null) {
        if (command.length > 500) {
            ctx.warn(
                `${PREFIX}/health-command`,
                joinPath(path, 'health_check_command'),
                'the healthcheck command is longer than 500 characters; the healthcheck was omitted'
            )
            return undefined
        }
        health.command = command
        if (httpPath !== null) {
            ctx.warn(
                `${PREFIX}/health-conflict`,
                healthPath,
                'both an HTTP path and a command are set; deployer.yaml accepts one, so the command was imported and the path was dropped'
            )
        }
    } else if (httpPath !== null) {
        if (httpPath.length > 300) {
            ctx.warn(
                `${PREFIX}/health-path`,
                healthPath,
                'the healthcheck path is longer than 300 characters; the healthcheck was omitted'
            )
            return undefined
        }
        health.path = httpPath
    } else {
        ctx.warn(
            `${PREFIX}/health-probe`,
            path,
            'the healthcheck has no path or command; it was omitted'
        )
        return undefined
    }

    const port = normalizeInteger(application.health_check_port, 1, 65_535)
    if (application.health_check_port !== undefined) {
        if (port === null) {
            ctx.warn(
                `${PREFIX}/health-port`,
                joinPath(path, 'health_check_port'),
                'the healthcheck port is invalid; it was omitted'
            )
        } else {
            health.port = port
        }
    }
    const method = asTrimmedString(
        application.health_check_method
    )?.toUpperCase()
    if (method !== undefined) {
        if (method === 'GET' || method === 'HEAD' || method === 'POST') {
            health.method = method
        } else {
            ctx.warn(
                `${PREFIX}/health-method`,
                joinPath(path, 'health_check_method'),
                `unknown healthcheck method "${method}"; it was omitted`
            )
        }
    }
    const scheme = asTrimmedString(
        application.health_check_scheme
    )?.toLowerCase()
    if (scheme !== undefined) {
        if (scheme === 'http' || scheme === 'https') {
            health.scheme = scheme
        } else {
            ctx.warn(
                `${PREFIX}/health-scheme`,
                joinPath(path, 'health_check_scheme'),
                `unknown healthcheck scheme "${scheme}"; it was omitted`
            )
        }
    }
    const expected = normalizeInteger(
        application.health_check_return_code,
        100,
        599
    )
    if (application.health_check_return_code !== undefined) {
        if (expected === null) {
            ctx.warn(
                `${PREFIX}/health-status`,
                joinPath(path, 'health_check_return_code'),
                'the expected status code is invalid; it was omitted'
            )
        } else {
            health.expectedStatus = expected
        }
    }
    for (const [key, field, min] of [
        ['health_check_interval', 'intervalSeconds', 1],
        ['health_check_timeout', 'timeoutSeconds', 1],
        ['health_check_start_period', 'startPeriodSeconds', 0],
        ['health_check_retries', 'retries', 0],
    ] as const) {
        if (application[key] === undefined) continue
        const value = normalizeInteger(application[key], min, 86_400)
        if (value === null) {
            ctx.warn(
                `${PREFIX}/health-number`,
                joinPath(path, key),
                `${key} must be an integer >= ${String(min)}; it was omitted`
            )
        } else if (field === 'retries') {
            health.retries = value
        } else if (field === 'intervalSeconds') {
            health.intervalSeconds = value
        } else if (field === 'timeoutSeconds') {
            health.timeoutSeconds = value
        } else {
            health.startPeriodSeconds = value
        }
    }
    return health
}

function warnUnsupportedApplicationField(
    ctx: ImportContext,
    key: string,
    path: string,
    value: unknown
) {
    if (IGNORED_METADATA.has(key)) return
    switch (key) {
        case 'fqdn':
        case 'domains':
            ctx.warnUnsupported(
                `${PREFIX}/domain`,
                path,
                `the public domain value ${JSON.stringify(value)}`,
                'add domains/ingress to deployer.yaml; the import cannot apply them'
            )
            return
        case 'restart_policy':
            ctx.warnUnsupported(
                `${PREFIX}/restart`,
                path,
                `the restart policy ${JSON.stringify(value)}`,
                'add a restart-policy field to ConfigService'
            )
            return
        case 'start_command':
            ctx.warnUnsupported(
                `${PREFIX}/command`,
                path,
                'the start command',
                'add a command field to ConfigService'
            )
            return
        case 'build_command':
            ctx.warnUnsupported(
                `${PREFIX}/command`,
                path,
                'the build command',
                'add a build-command field to ConfigService'
            )
            return
        case 'base_directory':
        case 'publish_directory':
            ctx.warnUnsupported(
                `${PREFIX}/build-directory`,
                path,
                `the build field "${key}"`,
                'add build paths to the git source'
            )
            return
        case 'watch_paths':
        case 'previews':
            ctx.warnUnsupported(
                `${PREFIX}/preview`,
                path,
                `the preview field "${key}"`,
                'add preview configuration to the schema'
            )
            return
        case 'custom_labels':
            ctx.warnUnsupported(
                `${PREFIX}/labels`,
                path,
                'custom container labels',
                'add labels to the service schema'
            )
            return
        default:
            ctx.warn(
                `${PREFIX}/unknown-field`,
                path,
                `the field "${key}" was not imported; TODO: add support or remove it`
            )
    }
}

function mapApplication(
    ctx: ImportContext,
    raw: unknown,
    path: string
): ConfigService | null {
    if (!isRecord(raw)) {
        ctx.warn(
            `${PREFIX}/application-type`,
            path,
            'the application must be a mapping; it was skipped'
        )
        return null
    }
    const name = importedName(
        ctx,
        raw.name,
        '',
        joinPath(path, 'name'),
        `${PREFIX}/application-name`
    )
    if (name === '') {
        ctx.warn(
            `${PREFIX}/application-name`,
            path,
            'the application has no name; it was skipped'
        )
        return null
    }

    for (const key of Object.keys(raw)) {
        if (
            key === 'name' ||
            key === 'description' ||
            key === 'git_repository' ||
            key === 'git_branch' ||
            key === 'build_pack' ||
            key === 'dockerfile_location' ||
            key === 'docker_registry_image_name' ||
            key === 'docker_registry_image_tag' ||
            key === 'ports_exposes' ||
            key === 'ports_mappings' ||
            key === 'environment_variables' ||
            key === 'limits_cpus' ||
            key === 'limits_memory' ||
            key === 'limits_memory_reservation' ||
            key === 'limits_memory_swap' ||
            key === 'limits_cpuset' ||
            key === 'limits_cpu_shares' ||
            key.startsWith('health_check_')
        ) {
            continue
        }
        warnUnsupportedApplicationField(ctx, key, joinPath(path, key), raw[key])
    }

    const source = mapSource(ctx, raw, path)
    if (source === null) return null
    const environment = mapEnvironment(ctx, raw, name, path)
    const healthCheck = mapHealth(ctx, raw, path)
    const resources = mapResources(ctx, raw, path)
    const port = mapPorts(ctx, raw, path)
    const description = importedDescription(
        ctx,
        raw.description,
        joinPath(path, 'description'),
        `${PREFIX}/application-description`
    )
    if (raw.ports_mappings !== undefined) {
        ctx.warnUnsupported(
            `${PREFIX}/port-publish`,
            joinPath(path, 'ports_mappings'),
            'the published port mapping',
            'add port publishing/ingress to the config schema; only the container port is imported'
        )
    }

    return {
        name,
        ...(description === undefined ? {} : { description }),
        kind: 'application',
        source: source.source,
        ...(source.builder === undefined ? {} : { builder: source.builder }),
        ...(port === undefined ? {} : { port }),
        ...(environment === undefined
            ? {}
            : { environmentVariables: environment }),
        ...(resources === undefined ? {} : { resources }),
        ...(healthCheck === undefined ? {} : { healthCheck }),
    }
}

function mapDatabase(
    ctx: ImportContext,
    raw: unknown,
    path: string
): ConfigService | null {
    if (!isRecord(raw)) {
        ctx.warn(
            `${PREFIX}/database-type`,
            path,
            'the database must be a mapping; it was skipped'
        )
        return null
    }
    const name = importedName(
        ctx,
        raw.name,
        '',
        joinPath(path, 'name'),
        `${PREFIX}/database-name`
    )
    if (name === '') {
        ctx.warn(
            `${PREFIX}/database-name`,
            path,
            'the database has no name; it was skipped'
        )
        return null
    }

    const passwordFields = [
        'postgres_password',
        'mysql_password',
        'mariadb_password',
        'mongo_password',
        'redis_password',
        'root_password',
        'database_password',
    ]
    for (const key of Object.keys(raw)) {
        if (
            key === 'name' ||
            key === 'description' ||
            key === 'image' ||
            key === 'docker_registry_image_name' ||
            key === 'docker_registry_image_tag' ||
            key === 'ports_mappings' ||
            key === 'public_port' ||
            key === 'environment_variables' ||
            key === 'limits_cpus' ||
            key === 'limits_memory' ||
            key === 'limits_memory_reservation' ||
            key === 'limits_memory_swap' ||
            key === 'limits_cpuset' ||
            key === 'limits_cpu_shares' ||
            key.startsWith('health_check_') ||
            passwordFields.includes(key)
        ) {
            continue
        }
        if (IGNORED_METADATA.has(key)) continue
        ctx.warn(
            `${PREFIX}/unknown-database-field`,
            joinPath(path, key),
            `the database field "${key}" was not imported; TODO: add support or remove it`
        )
    }
    for (const key of passwordFields) {
        if (raw[key] === undefined) continue
        ctx.warn(
            `${PREFIX}/database-password`,
            joinPath(path, key),
            `the database credential "${key}" was not imported (no plaintext secrets in the generated file); TODO: provide it through the platform secret store`
        )
    }

    const imageName =
        asTrimmedString(raw.image) ??
        asTrimmedString(raw.docker_registry_image_name)
    if (imageName === null) {
        ctx.warn(
            `${PREFIX}/database-image`,
            path,
            'the database has no image; it was skipped'
        )
        return null
    }
    const tag = asTrimmedString(raw.docker_registry_image_tag)
    const image = imageWithTag(
        ctx,
        imageName,
        tag,
        joinPath(path, 'docker_registry_image_tag')
    )
    const environment = mapEnvironment(ctx, raw, name, path)
    const healthCheck = mapHealth(ctx, raw, path)
    const resources = mapResources(ctx, raw, path)
    const port = portFromText(raw.ports_mappings) ?? undefined
    const description = importedDescription(
        ctx,
        raw.description,
        joinPath(path, 'description'),
        `${PREFIX}/database-description`
    )
    if (raw.ports_mappings !== undefined) {
        ctx.warnUnsupported(
            `${PREFIX}/port-publish`,
            joinPath(path, 'ports_mappings'),
            'the published port mapping',
            'add port publishing/ingress to the config schema; only the container port is imported'
        )
    }
    if (raw.public_port !== undefined) {
        ctx.warnUnsupported(
            `${PREFIX}/port-publish`,
            joinPath(path, 'public_port'),
            'the externally published database port',
            'add port publishing/ingress to the config schema; the container port is not known from this field'
        )
    }

    return {
        name,
        ...(description === undefined ? {} : { description }),
        kind: 'database',
        source: { type: 'image', image },
        ...(port === undefined ? {} : { port }),
        ...(environment === undefined
            ? {}
            : { environmentVariables: environment }),
        ...(resources === undefined ? {} : { resources }),
        ...(healthCheck === undefined ? {} : { healthCheck }),
    }
}

/**
 * Import a Coolify JSON export (applications and databases).
 *
 * Coolify export shapes differ between versions, so only fields present in
 * both common shapes are read. Unknown fields are warnings with their path;
 * credentials marked `is_secret` become placeholders + needs-value entries.
 */
export function importCoolifyConfig(
    text: string,
    options: ConfigImportOptions = {}
): ConfigImportDraft {
    const parsed = readJson(text)
    const ctx = new ImportContext()

    let root: Record<string, unknown>
    if (Array.isArray(parsed)) {
        root = { applications: parsed }
        ctx.warn(
            `${PREFIX}/root-array`,
            '$',
            'the export is a top-level array; it was treated as `applications`'
        )
    } else if (isRecord(parsed)) {
        root = parsed
    } else {
        sourceError([
            {
                path: '$',
                message:
                    'a Coolify export must be a JSON object with `applications` and/or `databases`',
            },
        ])
    }

    for (const key of Object.keys(root)) {
        if (ROOT_KNOWN.has(key)) continue
        if (key.startsWith('x-')) {
            ctx.warnUnsupported(
                `${PREFIX}/extension`,
                joinPath('$', key),
                `the export extension "${key}"`,
                'move the value into the generated file or remove it'
            )
            continue
        }
        ctx.warn(
            `${PREFIX}/unknown-root-field`,
            joinPath('$', key),
            `the root field "${key}" was not imported; TODO: add support or remove it`
        )
    }

    const projectName = importedName(
        ctx,
        asTrimmedString(options.projectName) ??
            asTrimmedString(root.name) ??
            'Coolify import',
        'Coolify import',
        options.projectName === undefined ? '$.name' : '$.projectName',
        `${PREFIX}/project-name`
    )
    const groupName = importedName(
        ctx,
        asTrimmedString(options.groupName) ??
            asTrimmedString(root.name) ??
            'default',
        'default',
        options.groupName === undefined ? '$.name' : '$.groupName',
        `${PREFIX}/group-name`
    )

    const applications = collectApplications(ctx, root)
    const databases = collectDatabases(ctx, root)
    if (applications.length === 0 && databases.length === 0) {
        sourceError([
            {
                path: '$',
                message:
                    'the export has no `applications` or database list to import',
            },
        ])
    }

    const services: ConfigService[] = []
    const used = new Set<string>()
    for (const entry of applications) {
        const service = mapApplication(ctx, entry.value, entry.path)
        if (service === null) continue
        if (used.has(service.name)) {
            ctx.warn(
                `${PREFIX}/duplicate-service`,
                entry.path,
                `duplicate service name "${service.name}"; the entry was skipped`
            )
            continue
        }
        used.add(service.name)
        services.push(service)
    }
    for (const entry of databases) {
        const service = mapDatabase(ctx, entry.value, entry.path)
        if (service === null) continue
        if (used.has(service.name)) {
            ctx.warn(
                `${PREFIX}/duplicate-service`,
                entry.path,
                `duplicate service name "${service.name}"; the entry was skipped`
            )
            continue
        }
        used.add(service.name)
        services.push(service)
    }

    const config: DeployerConfig = {
        apiVersion: DEPLOYER_CONFIG_API_VERSION,
        kind: DEPLOYER_CONFIG_KIND,
        metadata: { name: projectName },
        projects: [
            {
                name: projectName,
                groups: [{ name: groupName, services }],
            },
        ],
    }
    return { config, warnings: ctx.warnings, needsValue: ctx.needsValue }
}
