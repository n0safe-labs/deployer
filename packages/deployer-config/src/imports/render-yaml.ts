import { parse as parseYaml, YAMLParseError } from 'yaml'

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
import {
    ConfigImportError,
    type ConfigImportDraft,
    type ConfigImportIssue,
    type ConfigImportOptions,
} from './types'
import {
    asTrimmedString,
    importedDescription,
    importedName,
    isRecord,
    joinPath,
    normalizeInteger,
} from './util'
import { ImportContext } from './warnings'

const PREFIX = 'render'

type RenderEnvValue = {
    readonly key: string
    readonly value: unknown
    readonly path: string
    readonly secret: boolean
    readonly reason?: string
}

type EnvGroups = Map<string, Map<string, RenderEnvValue>>

function sourceError(issues: ConfigImportIssue[]): never {
    throw new ConfigImportError('render', issues)
}

function readYaml(text: string): unknown {
    try {
        return parseYaml(text, { prettyErrors: true, strict: true })
    } catch (error: unknown) {
        if (error instanceof YAMLParseError) {
            const start = error.linePos?.[0]
            sourceError([
                {
                    path: '$',
                    message: error.message,
                    ...(start === undefined
                        ? {}
                        : { line: start.line, column: start.col }),
                },
            ])
        }
        sourceError([
            {
                path: '$',
                message:
                    error instanceof Error
                        ? error.message
                        : 'the file is not valid YAML',
            },
        ])
    }
}

function readEnvValue(
    ctx: ImportContext,
    raw: unknown,
    path: string
): RenderEnvValue | null {
    if (typeof raw === 'string') {
        return { key: '', value: raw, path, secret: false }
    }
    if (typeof raw === 'number' || typeof raw === 'boolean') {
        return { key: '', value: raw, path, secret: false }
    }
    if (!isRecord(raw)) return null
    for (const key of Object.keys(raw)) {
        if (
            key !== 'key' &&
            key !== 'value' &&
            key !== 'sync' &&
            key !== 'fromGroup' &&
            key !== 'fromDatabase' &&
            key !== 'fromService' &&
            key !== 'generateValue'
        ) {
            ctx.warn(
                `${PREFIX}/env-field`,
                joinPath(path, key),
                `the environment field "${key}" was not imported; TODO: add support or remove it`
            )
        }
    }
    const key = asTrimmedString(raw.key)
    if (key === null) return null
    const generate = raw.generateValue === true
    const sync = raw.sync !== false && !generate
    const value = raw.value
    if (!sync || value === undefined) {
        const reference =
            asTrimmedString(raw.fromGroup) ??
            asTrimmedString(raw.fromDatabase) ??
            asTrimmedString(raw.fromService)
        return {
            key,
            value: null,
            path,
            secret: generate,
            ...(reference === null
                ? {}
                : {
                      reason: `the value references "${reference}" and is resolved by Render at deploy time`,
                  }),
        }
    }
    return { key, value, path, secret: false }
}

function collectEnvGroups(ctx: ImportContext, raw: unknown): EnvGroups {
    const groups: EnvGroups = new Map()
    if (raw === undefined) return groups
    const path = '$.envVarGroups'
    if (!Array.isArray(raw)) {
        ctx.warn(
            `${PREFIX}/env-groups`,
            path,
            '`envVarGroups` must be a list; it was ignored'
        )
        return groups
    }
    for (const [index, group] of raw.entries()) {
        const groupPath = joinPath(path, index)
        if (!isRecord(group)) {
            ctx.warn(
                `${PREFIX}/env-group`,
                groupPath,
                'the environment group must be a mapping; it was skipped'
            )
            continue
        }
        const name = asTrimmedString(group.name)
        if (name === null) {
            ctx.warn(
                `${PREFIX}/env-group`,
                joinPath(groupPath, 'name'),
                'the environment group has no name; it was skipped'
            )
            continue
        }
        const values = new Map<string, RenderEnvValue>()
        const envVars = group.envVars
        if (envVars !== undefined) {
            if (!Array.isArray(envVars)) {
                ctx.warn(
                    `${PREFIX}/env-group-vars`,
                    joinPath(groupPath, 'envVars'),
                    '`envVars` must be a list; it was ignored'
                )
            } else {
                for (const [varIndex, entry] of envVars.entries()) {
                    const varPath = joinPath(
                        joinPath(groupPath, 'envVars'),
                        varIndex
                    )
                    const parsed = readEnvValue(ctx, entry, varPath)
                    if (parsed === null) {
                        ctx.warn(
                            `${PREFIX}/env-type`,
                            varPath,
                            'the environment variable must be a mapping with a key; it was skipped'
                        )
                        continue
                    }
                    if (parsed.key === '') {
                        ctx.warn(
                            `${PREFIX}/env-key`,
                            varPath,
                            'the environment variable has no key; it was skipped'
                        )
                        continue
                    }
                    values.set(parsed.key, parsed)
                }
            }
        }
        groups.set(name, values)
    }
    return groups
}

function mapEnvironment(
    ctx: ImportContext,
    envVars: unknown,
    serviceName: string,
    path: string,
    groups: EnvGroups
): ConfigEnvironmentVariable[] | undefined {
    if (envVars === undefined) return undefined
    if (!Array.isArray(envVars)) {
        ctx.warn(
            `${PREFIX}/env-type`,
            path,
            '`envVars` must be a list; it was ignored'
        )
        return undefined
    }
    const variables: ConfigEnvironmentVariable[] = []
    const byKey = new Map<string, number>()
    for (const [index, entry] of envVars.entries()) {
        const entryPath = joinPath(path, index)
        let parsed = readEnvValue(ctx, entry, entryPath)
        if (parsed === null) {
            ctx.warn(
                `${PREFIX}/env-type`,
                entryPath,
                'the environment variable must be a mapping with a key; it was skipped'
            )
            continue
        }
        if (parsed.key === '') {
            ctx.warn(
                `${PREFIX}/env-key`,
                entryPath,
                'the environment variable has no key; it was skipped'
            )
            continue
        }
        const groupName = isRecord(entry)
            ? asTrimmedString(entry.fromGroup)
            : null
        if (groupName !== null) {
            const group = groups.get(groupName)
            const fromGroup = group?.get(parsed.key)
            if (fromGroup === undefined) {
                ctx.warn(
                    `${PREFIX}/env-group-ref`,
                    joinPath(entryPath, 'fromGroup'),
                    `the environment group "${groupName}" does not define "${parsed.key}"; the value must be supplied`
                )
                parsed = {
                    ...parsed,
                    value: null,
                    reason: `the value references the environment group "${groupName}", which has no usable "${parsed.key}"`,
                }
            } else {
                parsed = {
                    ...parsed,
                    value: fromGroup.value,
                    secret: fromGroup.secret,
                    ...(fromGroup.reason === undefined
                        ? {}
                        : { reason: fromGroup.reason }),
                }
            }
        }
        const variable = importVariable(ctx, {
            key: parsed.key,
            rawValue: parsed.value,
            secret: parsed.secret,
            service: serviceName,
            path: parsed.path,
            codePrefix: PREFIX,
        })
        if (variable !== null) {
            appendVariable(ctx, variables, byKey, variable, parsed.path, PREFIX)
        }
        if (parsed.reason !== undefined && parsed.value === null) {
            ctx.warn(
                `${PREFIX}/env-reference`,
                entryPath,
                `${parsed.key}: ${parsed.reason}; a placeholder was emitted`
            )
        }
    }
    return variables
}

function mapDisks(
    ctx: ImportContext,
    raw: unknown,
    path: string
): ConfigResources | undefined {
    if (raw === undefined) return undefined
    const list: unknown[] = Array.isArray(raw) ? raw : [raw]
    let totalGb = 0
    let count = 0
    for (const [index, disk] of list.entries()) {
        const diskPath = Array.isArray(raw) ? joinPath(path, index) : path
        if (!isRecord(disk)) {
            ctx.warn(
                `${PREFIX}/disk-type`,
                diskPath,
                'the disk must be a mapping; it was skipped'
            )
            continue
        }
        const mountPath = asTrimmedString(disk.mountPath)
        if (mountPath !== null) {
            ctx.warnUnsupported(
                `${PREFIX}/volume-mount`,
                joinPath(diskPath, 'mountPath'),
                `the disk mount path "${mountPath}"`,
                'add volume mounts to the service schema; resources.storage records the size only'
            )
        }
        const size = normalizeInteger(disk.sizeGB, 1, 1_024)
        if (disk.sizeGB !== undefined && size === null) {
            ctx.warn(
                `${PREFIX}/disk-size`,
                joinPath(diskPath, 'sizeGB'),
                'the disk size must be an integer between 1 and 1024 GB; it was omitted'
            )
            continue
        }
        if (size !== null) {
            totalGb += size
            count += 1
        }
    }
    if (count === 0) return undefined
    return { storage: `${String(totalGb)}g` }
}

function mapRenderService(
    ctx: ImportContext,
    raw: unknown,
    path: string,
    options: ConfigImportOptions,
    groups: EnvGroups,
    serviceNames: Set<string>
): ConfigService | null {
    if (!isRecord(raw)) {
        ctx.warn(
            `${PREFIX}/service-type`,
            path,
            'the service must be a mapping; it was skipped'
        )
        return null
    }
    const type = asTrimmedString(raw.type)?.toLowerCase() ?? 'web'
    if (type === 'cron' || type === 'cron_job') {
        ctx.warnUnsupported(
            `${PREFIX}/cron`,
            joinPath(path, 'type'),
            `the cron job "${asTrimmedString(raw.name) ?? ''}"`,
            'add schedules to deployer.yaml; cron services are not created by this import'
        )
        return null
    }
    if (
        type === 'redis' ||
        type === 'keyvalue' ||
        type === 'database' ||
        type === 'postgres'
    ) {
        ctx.warnUnsupported(
            `${PREFIX}/database-service`,
            joinPath(path, 'type'),
            `the managed ${type} service "${asTrimmedString(raw.name) ?? ''}"`,
            'provision the database outside the import; deployer.yaml has no managed-database resource'
        )
        return null
    }
    const knownTypes = new Set([
        'web',
        'web_service',
        'pserv',
        'private',
        'private_service',
        'worker',
        'background_worker',
        'static',
        'static_site',
    ])
    if (!knownTypes.has(type)) {
        ctx.warn(
            `${PREFIX}/service-kind`,
            joinPath(path, 'type'),
            `unknown service type "${type}"; it was treated as a web service`
        )
    }

    const name = importedName(
        ctx,
        raw.name,
        '',
        joinPath(path, 'name'),
        `${PREFIX}/service-name`
    )
    if (name === '') {
        ctx.warn(
            `${PREFIX}/service-name`,
            joinPath(path, 'name'),
            'the service has no name; it was skipped'
        )
        return null
    }
    if (serviceNames.has(name)) {
        ctx.warn(
            `${PREFIX}/duplicate-service`,
            joinPath(path, 'name'),
            `duplicate service name "${name}"; the entry was skipped`
        )
        return null
    }

    const repository =
        asTrimmedString(raw.repo) ??
        asTrimmedString(raw.repository) ??
        asTrimmedString(options.repository)
    const imageRaw = raw.image
    const image =
        typeof imageRaw === 'string'
            ? asTrimmedString(imageRaw)
            : isRecord(imageRaw)
              ? asTrimmedString(imageRaw.url)
              : null
    if (isRecord(imageRaw) && imageRaw.creds !== undefined) {
        ctx.warn(
            `${PREFIX}/image-credentials`,
            joinPath(path, 'image'),
            'the private registry credentials were not imported; the image reference was kept'
        )
    }

    const runtime = asTrimmedString(raw.runtime)?.toLowerCase()
    let builder: ConfigService['builder']
    let source: ConfigService['source'] | null = null
    if (image !== null) {
        source = { type: 'image', image }
    } else if (repository !== null) {
        const dockerfilePath = asTrimmedString(raw.dockerfilePath)
        const branch = asTrimmedString(raw.branch)
        source = {
            type: 'git',
            repository,
            ...(branch === null ? {} : { branch }),
            ...(dockerfilePath === null ? {} : { dockerfilePath }),
        }
        if (runtime === 'docker') {
            builder = 'dockerfile'
        } else if (type === 'static' || type === 'static_site') {
            builder = 'static'
        } else {
            builder = 'auto'
        }
    }
    if (source === null) {
        ctx.warn(
            `${PREFIX}/service-source`,
            path,
            'the service has no repository or image; it was skipped because deployer.yaml needs a git or image source'
        )
        return null
    }
    if (runtime !== undefined && runtime !== 'docker') {
        ctx.warnUnsupported(
            `${PREFIX}/runtime`,
            joinPath(path, 'runtime'),
            `the Render runtime "${runtime}"`,
            'choose a builder in deployer.yaml; the import uses the bounded builder values'
        )
    }

    const handled = new Set([
        'name',
        'description',
        'type',
        'runtime',
        'repo',
        'repository',
        'branch',
        'image',
        'dockerfilePath',
        'envVars',
        'disk',
        'disks',
        'healthCheckPath',
        'numInstances',
    ])
    for (const key of Object.keys(raw)) {
        if (handled.has(key)) continue
        warnUnsupportedServiceField(ctx, key, joinPath(path, key), raw[key])
    }

    const environment = mapEnvironment(
        ctx,
        raw.envVars,
        name,
        joinPath(path, 'envVars'),
        groups
    )
    const resources = mapDisks(
        ctx,
        raw.disk ?? raw.disks,
        joinPath(path, 'disk')
    )
    const healthCheck: ConfigHealthCheck | undefined = (() => {
        const healthPath = asTrimmedString(raw.healthCheckPath)
        if (healthPath === null) return undefined
        if (healthPath.length > 300) {
            ctx.warn(
                `${PREFIX}/health-path`,
                joinPath(path, 'healthCheckPath'),
                'the healthcheck path is longer than 300 characters; the healthcheck was omitted'
            )
            return undefined
        }
        return { path: healthPath }
    })()
    const replicas = normalizeInteger(raw.numInstances, 0, 100)
    if (raw.numInstances !== undefined && replicas === null) {
        ctx.warn(
            `${PREFIX}/replicas`,
            joinPath(path, 'numInstances'),
            '`numInstances` must be an integer between 0 and 100; it was omitted'
        )
    }

    const kind: ConfigService['kind'] =
        type === 'worker' || type === 'background_worker'
            ? 'worker'
            : 'application'
    const description = importedDescription(
        ctx,
        raw.description,
        joinPath(path, 'description'),
        `${PREFIX}/service-description`
    )

    serviceNames.add(name)
    return {
        name,
        ...(description === undefined ? {} : { description }),
        kind,
        source,
        ...(builder === undefined ? {} : { builder }),
        ...(replicas === null ? {} : { replicas }),
        ...(environment === undefined
            ? {}
            : { environmentVariables: environment }),
        ...(resources === undefined ? {} : { resources }),
        ...(healthCheck === undefined ? {} : { healthCheck }),
    }
}

function warnUnsupportedServiceField(
    ctx: ImportContext,
    key: string,
    path: string,
    value: unknown
): void {
    switch (key) {
        case 'buildCommand':
        case 'startCommand':
            ctx.warnUnsupported(
                `${PREFIX}/command`,
                path,
                `the ${key === 'buildCommand' ? 'build' : 'start'} command ${JSON.stringify(value)}`,
                'add build/start commands to the service schema'
            )
            return
        case 'dockerContext':
            ctx.warnUnsupported(
                `${PREFIX}/build-context`,
                path,
                `the Docker build context ${JSON.stringify(value)}`,
                'add a build context path to the git source'
            )
            return
        case 'autoDeploy':
            ctx.warnUnsupported(
                `${PREFIX}/auto-deploy`,
                path,
                'the autoDeploy setting',
                'configure automatic deploys in deployer.yaml'
            )
            return
        case 'region':
        case 'plan':
            ctx.warn(
                `${PREFIX}/placement`,
                path,
                `the Render ${key} ${JSON.stringify(value)} is not represented in deployer.yaml`
            )
            return
        case 'routes':
            ctx.warnUnsupported(
                `${PREFIX}/route`,
                path,
                'the static site routes/rewrites',
                'add routes to deployer.yaml; static routes cannot be applied by this import'
            )
            return
        case 'domains':
            ctx.warnUnsupported(
                `${PREFIX}/domain`,
                path,
                'the custom domains',
                'add domains/ingress to deployer.yaml'
            )
            return
        case 'previews':
            ctx.warnUnsupported(
                `${PREFIX}/preview`,
                path,
                'the preview configuration',
                'add preview settings to deployer.yaml'
            )
            return
        case 'ipAllowList':
            ctx.warnUnsupported(
                `${PREFIX}/ip-allow-list`,
                path,
                'the IP allow list',
                'add network access rules to deployer.yaml'
            )
            return
        default:
            ctx.warn(
                `${PREFIX}/unknown-field`,
                path,
                `the service field "${key}" was not imported; TODO: add support or remove it`
            )
    }
}

function warnRootField(ctx: ImportContext, key: string): void {
    switch (key) {
        case 'previews':
            ctx.warnUnsupported(
                `${PREFIX}/preview`,
                joinPath('$', key),
                'the preview configuration',
                'add preview settings to deployer.yaml'
            )
            return
        case 'projects':
            ctx.warnUnsupported(
                `${PREFIX}/project`,
                joinPath('$', key),
                'the Render project grouping',
                'model the grouping as deployer.yaml groups'
            )
            return
        default:
            ctx.warn(
                `${PREFIX}/unknown-root-field`,
                joinPath('$', key),
                `the root field "${key}" was not imported; TODO: add support or remove it`
            )
    }
}

/**
 * Map a parsed `render.yaml` blueprint object. Exported so the live Render
 * client can build the same shape from the API and reuse one mapping.
 */
export function mapRenderBlueprint(
    root: Record<string, unknown>,
    options: ConfigImportOptions = {}
): ConfigImportDraft {
    const ctx = new ImportContext()
    if (
        root.services === undefined &&
        root.databases === undefined &&
        root.envVarGroups === undefined
    ) {
        sourceError([
            {
                path: '$',
                message:
                    'a render.yaml must define `services`, `databases` or `envVarGroups`',
            },
        ])
    }
    for (const key of Object.keys(root)) {
        if (
            key === 'services' ||
            key === 'databases' ||
            key === 'envVarGroups'
        ) {
            continue
        }
        warnRootField(ctx, key)
    }

    const groups = collectEnvGroups(ctx, root.envVarGroups)
    const projectName = importedName(
        ctx,
        asTrimmedString(options.projectName) ?? 'Render import',
        'Render import',
        options.projectName === undefined ? '$' : '$.projectName',
        `${PREFIX}/project-name`
    )
    const groupName = importedName(
        ctx,
        asTrimmedString(options.groupName) ?? 'default',
        'default',
        options.groupName === undefined ? '$' : '$.groupName',
        `${PREFIX}/group-name`
    )

    const services: ConfigService[] = []
    const serviceNames = new Set<string>()
    if (root.services !== undefined) {
        if (!Array.isArray(root.services)) {
            ctx.warn(
                `${PREFIX}/services-type`,
                '$.services',
                '`services` must be a list; it was ignored'
            )
        } else {
            for (const [index, raw] of root.services.entries()) {
                const service = mapRenderService(
                    ctx,
                    raw,
                    joinPath('$.services', index),
                    options,
                    groups,
                    serviceNames
                )
                if (service !== null) services.push(service)
            }
        }
    }

    if (root.databases !== undefined) {
        if (!Array.isArray(root.databases)) {
            ctx.warn(
                `${PREFIX}/databases-type`,
                '$.databases',
                '`databases` must be a list; it was ignored'
            )
        } else {
            for (const [index, database] of root.databases.entries()) {
                const name = isRecord(database)
                    ? (asTrimmedString(database.name) ?? `#${String(index)}`)
                    : `#${String(index)}`
                ctx.warnUnsupported(
                    `${PREFIX}/database`,
                    joinPath('$.databases', index),
                    `the managed database "${name}"`,
                    'provision it outside this import; deployer.yaml has no managed-database resource and inventing an image would be wrong'
                )
            }
        }
    }

    if (services.length === 0) {
        ctx.warn(
            `${PREFIX}/no-services`,
            '$.services',
            'no Render service could be represented in deployer.yaml; review the warnings above'
        )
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

/**
 * Import a Render `render.yaml` blueprint.
 *
 * Services are mapped where the target schema has a field. Managed databases,
 * cron jobs, static routes and previews are reported and skipped: the schema
 * cannot represent them and inventing a service would make the plan lie.
 */
export function importRenderYaml(
    text: string,
    options: ConfigImportOptions = {}
): ConfigImportDraft {
    const parsed = readYaml(text)
    if (!isRecord(parsed)) {
        sourceError([
            {
                path: '$',
                message: 'a render.yaml must be a mapping',
            },
        ])
    }
    return mapRenderBlueprint(parsed, options)
}
