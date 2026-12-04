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

import { appendVariable, importVariable, parseDotenv } from './env'
import {
    ConfigImportError,
    type ConfigImportDraft,
    type ConfigImportIssue,
    type ConfigImportOptions,
} from './types'
import {
    asTrimmedString,
    durationSeconds,
    importedDescription,
    importedName,
    isRecord,
    joinPath,
    normalizeCpu,
    normalizeInteger,
    normalizeMemory,
} from './util'
import { ImportContext } from './warnings'

const PREFIX = 'dokploy'
const DATABASE_KEYS = [
    'databases',
    'postgres',
    'mysql',
    'mariadb',
    'mongo',
    'redis',
] as const

const ROOT_KNOWN = new Set<string>([
    'applications',
    ...DATABASE_KEYS,
    'compose',
    'projects',
    'name',
    'version',
    'exportedAt',
    'exported_at',
])

const IGNORED_METADATA = new Set<string>([
    'applicationId',
    'appName',
    'createdAt',
    'updatedAt',
    'projectId',
    'serverId',
    'owner',
    'applicationStatus',
    'composeId',
    'databaseId',
    'bitbucket',
    'gitea',
    'github',
    'gitlab',
])

function sourceError(issues: ConfigImportIssue[]): never {
    throw new ConfigImportError('dokploy', issues)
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

function collectProjects(
    ctx: ImportContext,
    root: Record<string, unknown>
): Record<string, unknown>[] {
    if (root.projects === undefined) return []
    if (!Array.isArray(root.projects)) {
        ctx.warn(
            `${PREFIX}/list-type`,
            '$.projects',
            '`projects` must be a list; it was ignored'
        )
        return []
    }
    ctx.warn(
        `${PREFIX}/projects-flattened`,
        '$.projects',
        'nested Dokploy projects were flattened into one group; TODO: preserve project names as groups'
    )
    return root.projects.filter(
        (project): project is Record<string, unknown> => {
            if (isRecord(project)) return true
            return false
        }
    )
}

function collectList(
    ctx: ImportContext,
    root: Record<string, unknown>,
    key: string,
    projects: readonly Record<string, unknown>[]
): SourceEntry[] {
    const entries = entriesAt(ctx, root[key], joinPath('$', key))
    for (const [index, project] of projects.entries()) {
        entries.push(
            ...entriesAt(
                ctx,
                project[key],
                joinPath(joinPath('$.projects', index), key)
            )
        )
    }
    return entries
}

function mapBuildType(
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
        case 'railpack':
            return 'railpack'
        case 'heroku_buildpacks':
        case 'heroku':
        case 'buildpack':
        case 'buildpacks':
        case 'paketo':
            return 'buildpack'
        default:
            ctx.warn(
                `${PREFIX}/build-type`,
                path,
                `unknown build type "${text}"; the builder was omitted`
            )
            return undefined
    }
}

function mapSource(
    ctx: ImportContext,
    application: Record<string, unknown>,
    path: string
): { source: ConfigSource; builder?: ConfigService['builder'] } | null {
    const sourceType = asTrimmedString(application.sourceType)?.toLowerCase()
    const image = asTrimmedString(application.dockerImage)
    const repository = asTrimmedString(application.repository)
    const branch = asTrimmedString(application.branch)
    const buildType = mapBuildType(
        ctx,
        application.buildType,
        joinPath(path, 'buildType')
    )
    const dockerfile = asTrimmedString(application.dockerfile)

    const knownSource =
        sourceType === undefined ||
        sourceType === 'docker' ||
        sourceType === 'git' ||
        sourceType === 'github' ||
        sourceType === 'gitlab' ||
        sourceType === 'bitbucket' ||
        sourceType === 'gitea'
    if (!knownSource) {
        if (sourceType === 'raw') {
            ctx.warnUnsupported(
                `${PREFIX}/source-type`,
                joinPath(path, 'sourceType'),
                'a raw source definition',
                'map it to a git repository or image before importing'
            )
        } else {
            ctx.warn(
                `${PREFIX}/source-type`,
                joinPath(path, 'sourceType'),
                `unknown source type "${sourceType}"; the importer will use the repository/image fields that are present`
            )
        }
    }

    if (sourceType === 'docker') {
        if (image === null) {
            ctx.warn(
                `${PREFIX}/application-source`,
                path,
                'the application source type is docker but `dockerImage` is empty; it was skipped'
            )
            return null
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
            ...(buildType === undefined ? {} : { builder: buildType }),
        }
    }
    if (image !== null) {
        return { source: { type: 'image', image } }
    }
    ctx.warn(
        `${PREFIX}/application-source`,
        path,
        'the application has neither a git repository nor a docker image; it was skipped'
    )
    return null
}

function mapPorts(
    ctx: ImportContext,
    application: Record<string, unknown>,
    path: string
): number | undefined {
    const raw = application.ports
    if (raw === undefined) return undefined
    if (!Array.isArray(raw)) {
        ctx.warn(
            `${PREFIX}/ports-type`,
            joinPath(path, 'ports'),
            '`ports` must be a list; it was ignored'
        )
        return undefined
    }
    let primary: number | undefined
    for (const [index, entry] of raw.entries()) {
        const entryPath = joinPath(joinPath(path, 'ports'), index)
        if (!isRecord(entry)) {
            ctx.warn(
                `${PREFIX}/port-invalid`,
                entryPath,
                'the port entry must be a mapping; it was skipped'
            )
            continue
        }
        const target = normalizeInteger(entry.targetPort, 1, 65_535)
        if (target === null) {
            ctx.warn(
                `${PREFIX}/port-invalid`,
                joinPath(entryPath, 'targetPort'),
                'the target port is not an integer between 1 and 65535; the entry was skipped'
            )
            continue
        }
        if (entry.publishedPort !== undefined) {
            ctx.warnUnsupported(
                `${PREFIX}/port-publish`,
                joinPath(entryPath, 'publishedPort'),
                'the published port mapping',
                'add port publishing/ingress to the config schema; only the container port is imported'
            )
        }
        const protocol =
            typeof entry.protocol === 'string'
                ? entry.protocol.toLowerCase()
                : 'tcp'
        if (protocol !== 'tcp') {
            ctx.warnUnsupported(
                `${PREFIX}/port-protocol`,
                joinPath(entryPath, 'protocol'),
                `the ${protocol} protocol`,
                'add a port protocol field to deployer.yaml'
            )
        }
        if (
            entry.publishMode !== undefined &&
            entry.publishMode !== 'ingress'
        ) {
            ctx.warnUnsupported(
                `${PREFIX}/port-mode`,
                joinPath(entryPath, 'publishMode'),
                `the publish mode ${JSON.stringify(entry.publishMode)}`,
                'add port publishing modes to the schema'
            )
        }
        if (primary === undefined) {
            primary = target
        } else if (primary !== target) {
            ctx.warnUnsupported(
                `${PREFIX}/port-extra`,
                entryPath,
                `the extra container port ${String(target)}`,
                'add explicit port mappings to the service schema'
            )
        }
    }
    return primary
}

function mapEnvironment(
    ctx: ImportContext,
    application: Record<string, unknown>,
    serviceName: string,
    path: string
): ConfigEnvironmentVariable[] | undefined {
    const raw = application.env
    if (raw === undefined) return undefined
    const envPath = joinPath(path, 'env')
    if (typeof raw === 'string') {
        return parseDotenv(ctx, raw, serviceName, envPath, PREFIX)
    }
    if (!isRecord(raw)) {
        ctx.warn(
            `${PREFIX}/env-type`,
            envPath,
            '`env` must be a dotenv string or a mapping; it was ignored'
        )
        return undefined
    }
    const variables: ConfigEnvironmentVariable[] = []
    const byKey = new Map<string, number>()
    for (const [key, value] of Object.entries(raw)) {
        const variable = importVariable(ctx, {
            key,
            rawValue: value,
            secret: false,
            service: serviceName,
            path: joinPath(envPath, key),
            codePrefix: PREFIX,
        })
        if (variable !== null) {
            appendVariable(
                ctx,
                variables,
                byKey,
                variable,
                joinPath(envPath, key),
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
    const limits = [
        ['memoryLimit', 'memory'],
        ['cpuLimit', 'cpu'],
        ['memoryReservation', 'reservationMemory'],
        ['cpuReservation', 'reservationCpu'],
    ] as const
    for (const [key, target] of limits) {
        if (application[key] === undefined) continue
        const fieldPath = joinPath(path, key)
        if (target === 'memory' || target === 'reservationMemory') {
            const memory = normalizeMemory(application[key])
            if (memory === null) {
                ctx.warn(
                    `${PREFIX}/resource-invalid`,
                    fieldPath,
                    `${key} must look like 512m or 1g; it was omitted (a raw byte count is ambiguous)`
                )
            } else if (target === 'memory') {
                resources.memory = memory
            } else {
                reservations.memory = memory
            }
        } else {
            const cpu = normalizeCpu(application[key])
            if (cpu === null) {
                ctx.warn(
                    `${PREFIX}/resource-invalid`,
                    fieldPath,
                    `${key} must be a non-negative number; it was omitted`
                )
            } else if (target === 'cpu') {
                resources.cpu = cpu
            } else {
                reservations.cpu = cpu
            }
        }
    }
    if (Object.keys(reservations).length > 0)
        resources.reservations = reservations
    return Object.keys(resources).length === 0 ? undefined : resources
}

/**
 * Docker Swarm health durations are nanoseconds. Dokploy stores the Swarm
 * object verbatim, so a number is read as ns; a string may be `30s`.
 */
function swarmDurationSeconds(value: unknown): number | null {
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || value < 0) return null
        return Math.ceil(value / 1_000_000_000)
    }
    return durationSeconds(value)
}

function mapHealth(
    ctx: ImportContext,
    application: Record<string, unknown>,
    path: string
): ConfigHealthCheck | undefined {
    const raw = application.healthCheckSwarm
    if (raw === undefined) return undefined
    const healthPath = joinPath(path, 'healthCheckSwarm')
    if (!isRecord(raw)) {
        ctx.warn(
            `${PREFIX}/health-type`,
            healthPath,
            '`healthCheckSwarm` must be a mapping; it was ignored'
        )
        return undefined
    }
    if (raw.Disable === true || raw.disable === true) {
        ctx.warnUnsupported(
            `${PREFIX}/health-disabled`,
            healthPath,
            'a disabled healthcheck',
            'add an explicit enabled/disabled field; deployer.yaml omits a healthcheck instead'
        )
        return undefined
    }
    const test = raw.Test ?? raw.test
    if (test === undefined) {
        ctx.warn(
            `${PREFIX}/health-test`,
            joinPath(healthPath, 'Test'),
            'the healthcheck has no `Test`; it was omitted'
        )
        return undefined
    }
    let command: string
    if (typeof test === 'string') {
        command = test.trim()
    } else if (Array.isArray(test)) {
        const parts = test.map((part) =>
            typeof part === 'string' ? part : String(part)
        )
        const first = parts[0]?.toUpperCase()
        if (first === 'NONE') {
            ctx.warnUnsupported(
                `${PREFIX}/health-disabled`,
                joinPath(healthPath, 'Test'),
                'a disabled healthcheck (Test: NONE)',
                'add an explicit enabled/disabled field'
            )
            return undefined
        }
        const rest =
            first === 'CMD' || first === 'CMD-SHELL' ? parts.slice(1) : parts
        command = rest.join(' ').trim()
    } else {
        ctx.warn(
            `${PREFIX}/health-test`,
            joinPath(healthPath, 'Test'),
            '`Test` must be a string or a list; the healthcheck was omitted'
        )
        return undefined
    }
    if (command === '') {
        ctx.warn(
            `${PREFIX}/health-test`,
            joinPath(healthPath, 'Test'),
            'the healthcheck command is empty; the healthcheck was omitted'
        )
        return undefined
    }
    if (command.length > 500) {
        ctx.warn(
            `${PREFIX}/health-too-long`,
            joinPath(healthPath, 'Test'),
            'the healthcheck command is longer than 500 characters; the healthcheck was omitted'
        )
        return undefined
    }
    const health: ConfigHealthCheck = { command }
    for (const [key, field, min] of [
        ['Interval', 'intervalSeconds', 1],
        ['Timeout', 'timeoutSeconds', 1],
        ['StartPeriod', 'startPeriodSeconds', 0],
    ] as const) {
        const value = swarmDurationSeconds(raw[key])
        if (raw[key] === undefined) continue
        if (value === null || value < min) {
            ctx.warn(
                `${PREFIX}/health-duration`,
                joinPath(healthPath, key),
                `${key} is not a positive duration in nanoseconds; it was omitted`
            )
        } else if (field === 'intervalSeconds') {
            health.intervalSeconds = value
        } else if (field === 'timeoutSeconds') {
            health.timeoutSeconds = value
        } else {
            health.startPeriodSeconds = value
        }
    }
    const retries = normalizeInteger(raw.Retries ?? raw.retries, 0, 10_000)
    if (raw.Retries !== undefined || raw.retries !== undefined) {
        if (retries === null) {
            ctx.warn(
                `${PREFIX}/health-retries`,
                joinPath(healthPath, 'Retries'),
                '`Retries` is not a non-negative integer; it was omitted'
            )
        } else {
            health.retries = retries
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
        case 'command':
        case 'args':
            ctx.warnUnsupported(
                `${PREFIX}/command`,
                path,
                `the container ${key}`,
                'add command/args fields to ConfigService'
            )
            return
        case 'volumes':
        case 'mounts':
            ctx.warnUnsupported(
                `${PREFIX}/volume`,
                path,
                'the volume mounts',
                'add volumes to the service schema'
            )
            return
        case 'domains':
            ctx.warnUnsupported(
                `${PREFIX}/domain`,
                path,
                'the public domains',
                'add domains/ingress to deployer.yaml; the import cannot apply them'
            )
            return
        case 'restartPolicySwarm':
            ctx.warnUnsupported(
                `${PREFIX}/restart`,
                path,
                'the Swarm restart policy',
                'add a restart-policy field to ConfigService'
            )
            return
        case 'updateConfigSwarm':
        case 'rollbackConfigSwarm':
        case 'placementSwarm':
            ctx.warnUnsupported(
                `${PREFIX}/swarm-field`,
                path,
                `the Swarm field "${key}"`,
                'add it to the service strategy/placement fields'
            )
            return
        case 'dockerContextPath':
        case 'buildPath':
            ctx.warnUnsupported(
                `${PREFIX}/build-path`,
                path,
                `the build path ${JSON.stringify(value)}`,
                'add a build context path to the git source'
            )
            return
        case 'dockerBuildStage':
            ctx.warnUnsupported(
                `${PREFIX}/build-stage`,
                path,
                'the Docker build stage',
                'add a build stage to the git source'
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

    const handled = new Set([
        'name',
        'description',
        'sourceType',
        'dockerImage',
        'repository',
        'branch',
        'buildType',
        'dockerfile',
        'env',
        'ports',
        'replicas',
        'memoryLimit',
        'cpuLimit',
        'memoryReservation',
        'cpuReservation',
        'healthCheckSwarm',
    ])
    for (const key of Object.keys(raw)) {
        if (handled.has(key)) continue
        warnUnsupportedApplicationField(ctx, key, joinPath(path, key), raw[key])
    }

    const source = mapSource(ctx, raw, path)
    if (source === null) return null
    const environment = mapEnvironment(ctx, raw, name, path)
    const healthCheck = mapHealth(ctx, raw, path)
    const resources = mapResources(ctx, raw, path)
    const port = mapPorts(ctx, raw, path)
    let replicas: number | undefined
    if (raw.replicas !== undefined) {
        const parsed = normalizeInteger(raw.replicas, 0, 100)
        if (parsed === null) {
            ctx.warn(
                `${PREFIX}/replicas`,
                joinPath(path, 'replicas'),
                '`replicas` must be an integer between 0 and 100; it was omitted'
            )
        } else {
            replicas = parsed
        }
    }
    const description = importedDescription(
        ctx,
        raw.description,
        joinPath(path, 'description'),
        `${PREFIX}/application-description`
    )

    return {
        name,
        ...(description === undefined ? {} : { description }),
        kind: 'application',
        source: source.source,
        ...(source.builder === undefined ? {} : { builder: source.builder }),
        ...(port === undefined ? {} : { port }),
        ...(replicas === undefined ? {} : { replicas }),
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
        'databasePassword',
        'rootPassword',
        'redisPassword',
        'password',
    ]
    const handled = new Set([
        'name',
        'description',
        'dockerImage',
        'image',
        'env',
        'ports',
        'externalPort',
        'replicas',
        'memoryLimit',
        'cpuLimit',
        'memoryReservation',
        'cpuReservation',
        'healthCheckSwarm',
    ])
    for (const key of Object.keys(raw)) {
        if (handled.has(key) || passwordFields.includes(key)) continue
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

    const image = asTrimmedString(raw.dockerImage) ?? asTrimmedString(raw.image)
    if (image === null) {
        ctx.warn(
            `${PREFIX}/database-image`,
            path,
            'the database has no image; it was skipped'
        )
        return null
    }
    const environment = mapEnvironment(ctx, raw, name, path)
    const healthCheck = mapHealth(ctx, raw, path)
    const resources = mapResources(ctx, raw, path)
    const port = mapPorts(ctx, raw, path)
    if (raw.externalPort !== undefined) {
        ctx.warnUnsupported(
            `${PREFIX}/port-publish`,
            joinPath(path, 'externalPort'),
            'the externally published port',
            'add port publishing/ingress to the config schema; only the container port is imported'
        )
    }
    const replicas = normalizeInteger(raw.replicas, 0, 100)
    if (raw.replicas !== undefined && replicas === null) {
        ctx.warn(
            `${PREFIX}/replicas`,
            joinPath(path, 'replicas'),
            '`replicas` must be an integer between 0 and 100; it was omitted'
        )
    }
    const description = importedDescription(
        ctx,
        raw.description,
        joinPath(path, 'description'),
        `${PREFIX}/database-description`
    )

    return {
        name,
        ...(description === undefined ? {} : { description }),
        kind: 'database',
        source: { type: 'image', image },
        ...(port === undefined ? {} : { port }),
        ...(replicas === null ? {} : { replicas }),
        ...(environment === undefined
            ? {}
            : { environmentVariables: environment }),
        ...(resources === undefined ? {} : { resources }),
        ...(healthCheck === undefined ? {} : { healthCheck }),
    }
}

/**
 * Import a Dokploy JSON export (applications and databases).
 *
 * Dokploy has no per-variable secret flag in the application `env` blob, so
 * credential-looking keys are redacted defensively (see `importVariable`).
 * Compose-stack entries are reported, not converted: import their compose file
 * with the compose importer instead.
 */
export function importDokployConfig(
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
                    'a Dokploy export must be a JSON object with `applications` and/or `databases`',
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
            'Dokploy import',
        'Dokploy import',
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

    const projects = collectProjects(ctx, root)
    const applications = collectList(ctx, root, 'applications', projects)
    const databases: SourceEntry[] = []
    for (const key of DATABASE_KEYS) {
        databases.push(...collectList(ctx, root, key, projects))
    }
    const compose = entriesAt(ctx, root.compose, '$.compose')
    for (const entry of compose) {
        ctx.warnUnsupported(
            `${PREFIX}/compose-stack`,
            entry.path,
            `the compose stack ${JSON.stringify(
                isRecord(entry.value)
                    ? (entry.value.name ?? entry.value.composeId)
                    : entry.value
            )}`,
            'import its docker-compose file with `deployer import --source compose`; stack files cannot be merged by this bounded importer'
        )
    }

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
