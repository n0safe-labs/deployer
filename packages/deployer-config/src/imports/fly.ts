import {
    DEPLOYER_CONFIG_API_VERSION,
    DEPLOYER_CONFIG_KIND,
    type ConfigEnvironmentVariable,
    type ConfigHealthCheck,
    type ConfigResources,
    type ConfigService,
    type DeployerConfig,
} from '../schema'

import { appendVariable, importVariable } from './env'
import { parseToml, TomlParseError, type TomlTable } from './toml/toml'
import {
    ConfigImportError,
    type ConfigImportDraft,
    type ConfigImportIssue,
    type ConfigImportOptions,
} from './types'
import {
    asTrimmedString,
    durationSeconds,
    IMPORT_VALUE_PLACEHOLDER,
    importedName,
    isRecord,
    joinPath,
    normalizeInteger,
    normalizeMemory,
} from './util'
import { ImportContext } from './warnings'

const PREFIX = 'fly'

const ROOT_KNOWN = new Set([
    'app',
    'primary_region',
    'build',
    'env',
    'services',
    'http_service',
    'mounts',
    'vm',
    'checks',
    'processes',
    'release_command',
    'statics',
    'deploy',
    'metrics',
    'files',
    'kill_signal',
    'kill_timeout',
    'swap_size_mb',
    'console_command',
    'experimental',
    'root',
    'auto_stop_machines',
    'auto_start_machines',
    'min_machines_running',
    'prefer_distance',
])

export type FlyLiveModel = {
    readonly app: string
    readonly region?: string
    /** The image the running machines use, when the file does not name one. */
    readonly image?: string
    readonly env?: Record<string, string>
    /** Fly never returns secret values; only names are available. */
    readonly secretNames?: readonly string[]
    /** Number of running machines, used as the replica count. */
    readonly replicas?: number
}

function sourceError(issues: ConfigImportIssue[]): never {
    throw new ConfigImportError('fly', issues)
}

function entries(
    ctx: ImportContext,
    value: unknown,
    path: string
): Record<string, unknown>[] {
    if (value === undefined) return []
    const list = Array.isArray(value) ? value : [value]
    return list.flatMap((entry, index) => {
        if (!isRecord(entry)) {
            ctx.warn(
                `${PREFIX}/table-type`,
                Array.isArray(value) ? joinPath(path, index) : path,
                'the entry must be a table; it was skipped'
            )
            return []
        }
        return [entry]
    })
}

function mapEnvironment(
    ctx: ImportContext,
    raw: unknown,
    serviceName: string,
    path: string
): ConfigEnvironmentVariable[] | undefined {
    if (raw === undefined) return undefined
    if (!isRecord(raw)) {
        ctx.warn(
            `${PREFIX}/env-type`,
            path,
            '`env` must be a table; it was ignored'
        )
        return undefined
    }
    const variables: ConfigEnvironmentVariable[] = []
    const byKey = new Map<string, number>()
    for (const [key, value] of Object.entries(raw)) {
        const itemPath = joinPath(path, key)
        const variable = importVariable(ctx, {
            key,
            rawValue: value,
            secret: false,
            service: serviceName,
            path: itemPath,
            codePrefix: PREFIX,
        })
        if (variable !== null) {
            appendVariable(ctx, variables, byKey, variable, itemPath, PREFIX)
        }
    }
    return variables
}

function appendSecretNames(
    ctx: ImportContext,
    variables: ConfigEnvironmentVariable[],
    byKey: Map<string, number>,
    serviceName: string,
    names: readonly string[]
): void {
    for (const name of names) {
        const path = `$.secrets.${name}`
        const existing = byKey.get(name)
        if (existing !== undefined) {
            variables[existing] = {
                key: name,
                value: IMPORT_VALUE_PLACEHOLDER,
                secret: true,
            }
            ctx.needValue({
                service: serviceName,
                key: name,
                path,
                secret: true,
                reason: 'the Fly API never returns secret values; provide it through the platform secret store',
            })
            continue
        }
        const variable = importVariable(ctx, {
            key: name,
            rawValue: null,
            secret: true,
            service: serviceName,
            path,
            codePrefix: PREFIX,
        })
        if (variable !== null) {
            appendVariable(ctx, variables, byKey, variable, path, PREFIX)
        }
    }
}

function mapResources(
    ctx: ImportContext,
    raw: unknown,
    path: string
): ConfigResources | undefined {
    if (raw === undefined) return undefined
    if (!isRecord(raw)) {
        ctx.warn(
            `${PREFIX}/vm-type`,
            path,
            '`vm` must be a table; it was ignored'
        )
        return undefined
    }
    const resources: ConfigResources = {}
    if (raw.size !== undefined) {
        ctx.warnUnsupported(
            `${PREFIX}/vm-size`,
            joinPath(path, 'size'),
            `the VM size "${asTrimmedString(raw.size) ?? 'unknown'}"`,
            'add VM size names to the service resources or use cpu/memory'
        )
    }
    const memoryMb = normalizeInteger(raw.memory_mb, 1, 1_048_576)
    if (raw.memory_mb !== undefined) {
        if (memoryMb === null) {
            ctx.warn(
                `${PREFIX}/vm-memory`,
                joinPath(path, 'memory_mb'),
                '`memory_mb` must be a positive integer; it was omitted'
            )
        } else {
            resources.memory = `${String(memoryMb)}m`
        }
    }
    if (typeof raw.memory === 'string') {
        const memory = normalizeMemory(raw.memory)
        if (memory === null) {
            ctx.warn(
                `${PREFIX}/vm-memory`,
                joinPath(path, 'memory'),
                '`memory` must look like 512m or 1g; it was omitted'
            )
        } else {
            resources.memory = memory
        }
    }
    const cpus = normalizeInteger(raw.cpus, 1, 128)
    if (raw.cpus !== undefined) {
        if (cpus === null) {
            ctx.warn(
                `${PREFIX}/vm-cpu`,
                joinPath(path, 'cpu'),
                '`cpus` must be a positive integer; it was omitted'
            )
        } else {
            resources.cpu = String(cpus)
        }
    }
    if (raw.cpu_kind !== undefined) {
        ctx.warnUnsupported(
            `${PREFIX}/vm-cpu-kind`,
            joinPath(path, 'cpu_kind'),
            `the CPU kind "${asTrimmedString(raw.cpu_kind) ?? 'unknown'}"`,
            'add CPU kind to the service resources'
        )
    }
    return Object.keys(resources).length === 0 ? undefined : resources
}

function mapCheck(
    ctx: ImportContext,
    raw: Record<string, unknown>,
    path: string
): ConfigHealthCheck | null {
    const type = asTrimmedString(raw.type)?.toLowerCase() ?? 'http'
    if (type === 'tcp') {
        ctx.warnUnsupported(
            `${PREFIX}/check-type`,
            joinPath(path, 'type'),
            'the TCP check',
            'add TCP healthchecks to deployer.yaml; only HTTP and command checks are imported'
        )
        return null
    }
    const health: ConfigHealthCheck = {}
    const command = asTrimmedString(raw.command) ?? asTrimmedString(raw.script)
    if (type === 'script' || command !== null) {
        if (command === null) {
            ctx.warn(
                `${PREFIX}/check-command`,
                path,
                'the script check has no command; it was omitted'
            )
            return null
        }
        if (command.length > 500) {
            ctx.warn(
                `${PREFIX}/check-command`,
                joinPath(path, 'command'),
                'the check command is longer than 500 characters; the check was omitted'
            )
            return null
        }
        health.command = command
    } else {
        const checkPath = asTrimmedString(raw.path) ?? '/'
        if (checkPath.length > 300) {
            ctx.warn(
                `${PREFIX}/check-path`,
                joinPath(path, 'path'),
                'the check path is longer than 300 characters; the check was omitted'
            )
            return null
        }
        health.path = checkPath
        const method = asTrimmedString(raw.method)?.toUpperCase()
        if (method === 'GET' || method === 'HEAD' || method === 'POST') {
            health.method = method
        } else if (method !== undefined) {
            ctx.warn(
                `${PREFIX}/check-method`,
                joinPath(path, 'method'),
                `unknown check method "${method}"; it was omitted`
            )
        }
    }
    for (const [key, field] of [
        ['interval', 'intervalSeconds'],
        ['timeout', 'timeoutSeconds'],
        ['grace_period', 'startPeriodSeconds'],
    ] as const) {
        if (raw[key] === undefined) continue
        const seconds = durationSeconds(raw[key])
        if (
            seconds === null ||
            (field !== 'startPeriodSeconds' && seconds <= 0)
        ) {
            ctx.warn(
                `${PREFIX}/check-duration`,
                joinPath(path, key),
                `the ${key} is not a supported duration; it was omitted`
            )
        } else {
            health[field] = seconds
        }
    }
    return Object.keys(health).length === 0 ? null : health
}

function mapChecks(
    ctx: ImportContext,
    value: unknown,
    path: string
): ConfigHealthCheck | undefined {
    const checks = entries(ctx, value, path)
    let health: ConfigHealthCheck | undefined
    for (const [index, check] of checks.entries()) {
        const checkPath = Array.isArray(value) ? joinPath(path, index) : path
        const mapped = mapCheck(ctx, check, checkPath)
        if (mapped === null) continue
        if (health === undefined) {
            health = mapped
        } else {
            ctx.warnUnsupported(
                `${PREFIX}/check-extra`,
                checkPath,
                'the extra healthcheck',
                'deployer.yaml stores one healthcheck per service'
            )
        }
    }
    return health
}

function warnRootField(ctx: ImportContext, key: string, value: unknown): void {
    switch (key) {
        case 'primary_region':
            ctx.warnUnsupported(
                `${PREFIX}/region`,
                joinPath('$', key),
                `the primary region "${String(value)}"`,
                'add regions to deployer.yaml'
            )
            return
        case 'processes':
            if (isRecord(value)) {
                for (const name of Object.keys(value)) {
                    ctx.warnUnsupported(
                        `${PREFIX}/process`,
                        joinPath('$.processes', name),
                        `the process group "${name}"`,
                        'split each process group into its own service'
                    )
                }
                return
            }
            ctx.warn(
                `${PREFIX}/process`,
                joinPath('$', key),
                '`processes` must be a table; it was ignored'
            )
            return
        case 'release_command':
            ctx.warnUnsupported(
                `${PREFIX}/release-command`,
                joinPath('$', key),
                'the release command',
                'add a release hook to deployer.yaml'
            )
            return
        case 'statics':
            ctx.warnUnsupported(
                `${PREFIX}/statics`,
                joinPath('$', key),
                'the static file mounts',
                'add static assets to the image or the service config'
            )
            return
        case 'deploy':
        case 'metrics':
        case 'files':
            ctx.warnUnsupported(
                `${PREFIX}/${key}`,
                joinPath('$', key),
                `the [${key}] section`,
                'add support to the importer or manage it outside deployer.yaml'
            )
            return
        case 'kill_signal':
        case 'kill_timeout':
        case 'swap_size_mb':
        case 'console_command':
        case 'experimental':
        case 'root':
        case 'auto_stop_machines':
        case 'auto_start_machines':
        case 'min_machines_running':
        case 'prefer_distance':
            ctx.warnUnsupported(
                `${PREFIX}/setting`,
                joinPath('$', key),
                `the Fly setting "${key}"`,
                'add it to the service schema or keep it in fly.toml'
            )
            return
        default:
            ctx.warn(
                `${PREFIX}/unknown-field`,
                joinPath('$', key),
                `the root field "${key}" was not imported; TODO: add support or remove it`
            )
    }
}

/**
 * Map a parsed `fly.toml` object. Exported so the live Fly client can reuse the
 * same mapper with an app/machine model assembled from the API.
 */
export function mapFlyModel(
    root: TomlTable,
    options: ConfigImportOptions = {},
    live: FlyLiveModel | null = null
): ConfigImportDraft {
    const ctx = new ImportContext()
    for (const key of Object.keys(root)) {
        if (
            ROOT_KNOWN.has(key) ||
            key === 'http_service' ||
            key === 'services'
        ) {
            if (
                key === 'primary_region' ||
                key === 'processes' ||
                key === 'release_command' ||
                key === 'statics' ||
                key === 'deploy' ||
                key === 'metrics' ||
                key === 'files' ||
                key === 'kill_signal' ||
                key === 'kill_timeout' ||
                key === 'swap_size_mb' ||
                key === 'console_command' ||
                key === 'experimental' ||
                key === 'root' ||
                key === 'auto_stop_machines' ||
                key === 'auto_start_machines' ||
                key === 'min_machines_running' ||
                key === 'prefer_distance'
            ) {
                warnRootField(ctx, key, root[key])
            }
            continue
        }
        warnRootField(ctx, key, root[key])
    }

    const app = asTrimmedString(live?.app) ?? asTrimmedString(root.app)
    const projectName = importedName(
        ctx,
        asTrimmedString(options.projectName) ?? app ?? 'Fly import',
        'Fly import',
        options.projectName === undefined ? '$.app' : '$.projectName',
        `${PREFIX}/project-name`
    )
    const groupName = importedName(
        ctx,
        asTrimmedString(options.groupName) ?? app ?? 'default',
        'default',
        options.groupName === undefined ? '$.app' : '$.groupName',
        `${PREFIX}/group-name`
    )
    const serviceName = importedName(
        ctx,
        app ?? 'app',
        'app',
        '$.app',
        `${PREFIX}/service-name`
    )

    const build = isRecord(root.build) ? root.build : {}
    const buildPath = '$.build'
    for (const key of Object.keys(build)) {
        if (
            key !== 'image' &&
            key !== 'dockerfile' &&
            key !== 'builder' &&
            key !== 'buildpacks'
        ) {
            ctx.warn(
                `${PREFIX}/build-field`,
                joinPath(buildPath, key),
                `the build field "${key}" was not imported; TODO: add support or remove it`
            )
        }
    }
    const image =
        asTrimmedString(build.image) ?? asTrimmedString(live?.image) ?? null
    const dockerfile = asTrimmedString(build.dockerfile)
    const builderName = asTrimmedString(build.builder)
    const repository = asTrimmedString(options.repository)
    let builder: ConfigService['builder']
    let source: ConfigService['source'] | null = null

    if (image !== null) {
        source = { type: 'image', image }
    } else if (repository !== null) {
        source = {
            type: 'git',
            repository,
            ...(dockerfile === null ? {} : { dockerfilePath: dockerfile }),
        }
        if (dockerfile !== null) {
            builder = 'dockerfile'
        } else if (builderName?.toLowerCase().includes('buildpack') === true) {
            builder = 'buildpack'
        } else {
            builder = 'auto'
        }
    }
    if (builderName !== null && builderName !== '') {
        const lower = builderName.toLowerCase()
        if (lower.includes('buildpack') || lower.includes('paketo')) {
            builder ??= 'buildpack'
        } else {
            ctx.warnUnsupported(
                `${PREFIX}/builder`,
                joinPath(buildPath, 'builder'),
                `the custom builder "${builderName}"`,
                'add a builder field to deployer.yaml; only the supported builder values are emitted'
            )
        }
    }
    if (build.buildpacks !== undefined) {
        ctx.warnUnsupported(
            `${PREFIX}/buildpacks`,
            joinPath(buildPath, 'buildpacks'),
            'the buildpack list',
            'use the buildpack builder and let the platform choose the buildpacks'
        )
    }
    if (source === null) {
        ctx.warn(
            `${PREFIX}/service-source`,
            '$.build',
            'fly.toml has no image and no repository was supplied; the service was not created because deployer.yaml needs an image or a git source'
        )
    }
    if (dockerfile !== null && repository === null && image === null) {
        ctx.warn(
            `${PREFIX}/repository`,
            joinPath(buildPath, 'dockerfile'),
            'a Dockerfile is named but fly.toml has no repository; supply one to import the git source'
        )
    }

    const environment = mapEnvironment(ctx, root.env, serviceName, '$.env')
    const variables = environment ?? []
    const byKey = new Map(
        variables.map((variable, index) => [variable.key, index])
    )

    if (root.services !== undefined) {
        const services = entries(ctx, root.services, '$.services')
        for (const [index, service] of services.entries()) {
            const servicePath = joinPath('$.services', index)
            if (service.internal_port !== undefined && index === 0) {
                const port = normalizeInteger(service.internal_port, 1, 65_535)
                if (port === null) {
                    ctx.warn(
                        `${PREFIX}/port`,
                        joinPath(servicePath, 'internal_port'),
                        'the internal port must be an integer between 1 and 65535; it was omitted'
                    )
                }
            }
            if (service.protocol !== undefined) {
                const protocol = asTrimmedString(
                    service.protocol
                )?.toLowerCase()
                if (protocol !== undefined && protocol !== 'tcp') {
                    ctx.warnUnsupported(
                        `${PREFIX}/protocol`,
                        joinPath(servicePath, 'protocol'),
                        `the ${protocol} protocol`,
                        'add a port protocol field to deployer.yaml'
                    )
                }
            }
            if (service.ports !== undefined) {
                ctx.warnUnsupported(
                    `${PREFIX}/port-publish`,
                    joinPath(servicePath, 'ports'),
                    'the published port mappings',
                    'add ingress settings to deployer.yaml; only the internal port is imported'
                )
            }
            if (service.force_https !== undefined) {
                ctx.warnUnsupported(
                    `${PREFIX}/force-https`,
                    joinPath(servicePath, 'force_https'),
                    'the force_https setting',
                    'add TLS settings to the ingress config'
                )
            }
            if (service.concurrency !== undefined) {
                ctx.warnUnsupported(
                    `${PREFIX}/concurrency`,
                    joinPath(servicePath, 'concurrency'),
                    'the connection concurrency settings',
                    'add concurrency settings to the service schema'
                )
            }
        }
    }

    let port: number | undefined
    const serviceTables = entries(ctx, root.services, '$.services')
    for (const [index, service] of serviceTables.entries()) {
        const candidate = normalizeInteger(service.internal_port, 1, 65_535)
        if (candidate === null) continue
        if (port === undefined) {
            port = candidate
        } else if (candidate !== port) {
            ctx.warnUnsupported(
                `${PREFIX}/port-extra`,
                joinPath(joinPath('$.services', index), 'internal_port'),
                `the extra internal port ${String(candidate)}`,
                'add explicit port mappings to the service schema'
            )
        }
    }

    const httpService = isRecord(root.http_service) ? root.http_service : null
    if (httpService !== null) {
        const httpPort = normalizeInteger(httpService.internal_port, 1, 65_535)
        if (httpPort !== null && port === undefined) port = httpPort
        if (httpService.force_https !== undefined) {
            ctx.warnUnsupported(
                `${PREFIX}/force-https`,
                '$.http_service.force_https',
                'the force_https setting',
                'add TLS settings to the ingress config'
            )
        }
        for (const key of [
            'auto_stop_machines',
            'auto_start_machines',
            'min_machines_running',
            'concurrency',
            'processes',
        ]) {
            if (httpService[key] === undefined) continue
            ctx.warnUnsupported(
                `${PREFIX}/http-service-setting`,
                joinPath('$.http_service', key),
                `the http_service setting "${key}"`,
                'add it to the service schema or keep it in fly.toml'
            )
        }
    }

    const rootChecks = mapChecks(ctx, root.checks, '$.checks')
    const httpChecks =
        httpService === null
            ? undefined
            : mapChecks(ctx, httpService.checks, '$.http_service.checks')

    const mountEntries = entries(ctx, root.mounts, '$.mounts')
    for (const [index, mount] of mountEntries.entries()) {
        const mountPath = joinPath('$.mounts', index)
        const destination = asTrimmedString(mount.destination)
        ctx.warnUnsupported(
            `${PREFIX}/volume`,
            mountPath,
            `the volume mount "${destination ?? ''}"`,
            'add volumes to the service schema; the import creates no volume and records no size'
        )
        if (mount.size_gb !== undefined || mount.size !== undefined) {
            ctx.warnUnsupported(
                `${PREFIX}/volume-size`,
                joinPath(mountPath, 'size_gb'),
                'the volume size',
                'add volume size to the service schema'
            )
        }
    }

    const resources = mapResources(ctx, root.vm, '$.vm')
    const replicas =
        live !== null ? normalizeInteger(live.replicas, 0, 100) : null
    if (live?.replicas !== undefined && replicas === null) {
        ctx.warn(
            `${PREFIX}/replicas`,
            '$.machines',
            'the running machine count is not between 0 and 100; it was omitted'
        )
    }

    if (live !== null && (live.secretNames?.length ?? 0) > 0) {
        appendSecretNames(
            ctx,
            variables,
            byKey,
            serviceName,
            live.secretNames ?? []
        )
    }

    const services: ConfigService[] =
        source === null
            ? []
            : [
                  {
                      name: serviceName,
                      kind: 'application',
                      source,
                      ...(builder === undefined ? {} : { builder }),
                      ...(port === undefined ? {} : { port }),
                      ...(variables.length === 0
                          ? {}
                          : { environmentVariables: variables }),
                      ...(resources === undefined ? {} : { resources }),
                      ...(rootChecks === undefined && httpChecks === undefined
                          ? {}
                          : { healthCheck: rootChecks ?? httpChecks }),
                      ...(replicas === null ? {} : { replicas }),
                  },
              ]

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

/**
 * Import a Fly `fly.toml`.
 *
 * The bounded TOML reader rejects anything it cannot represent with a
 * line/column issue. Supported settings map to ports, healthchecks, resources,
 * environment variables and the image/git source; the rest is a warning.
 */
export function importFlyConfig(
    text: string,
    options: ConfigImportOptions = {}
): ConfigImportDraft {
    let parsed: TomlTable
    try {
        parsed = parseToml(text)
    } catch (error: unknown) {
        if (error instanceof TomlParseError) {
            sourceError(
                error.issues.map((issue) => ({
                    path: '$',
                    message: issue.message,
                    line: issue.line,
                    column: issue.column,
                }))
            )
        }
        sourceError([
            {
                path: '$',
                message:
                    error instanceof Error
                        ? error.message
                        : 'the file is not valid TOML',
            },
        ])
    }
    return mapFlyModel(parsed, options)
}
