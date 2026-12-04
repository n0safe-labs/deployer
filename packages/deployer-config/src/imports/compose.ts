import { parse as parseYaml, YAMLParseError } from 'yaml'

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
    durationSeconds,
    importedName,
    isRecord,
    joinPath,
    normalizeCpu,
    normalizeInteger,
    normalizeMemory,
} from './util'
import { ImportContext } from './warnings'

const PREFIX = 'compose'

function sourceError(issues: ConfigImportIssue[]): never {
    throw new ConfigImportError('compose', issues)
}

function isGitContext(context: string): boolean {
    return (
        /^(?:https?|git|ssh|git\+ssh):\/\//i.test(context) ||
        /^git@[^:]+:.+/.test(context) ||
        context.endsWith('.git')
    )
}

const TOP_LEVEL_UNSUPPORTED: Record<string, string> = {
    volumes: 'the top-level volume declaration',
    networks: 'the top-level network declaration',
    secrets: 'the top-level secret declaration',
    configs: 'the top-level config declaration',
    include: 'the compose include directive',
}

const SERVICE_UNSUPPORTED: Record<string, string> = {
    command: 'the container command/start command',
    entrypoint: 'the container entrypoint',
    container_name: 'the fixed container name',
    hostname: 'the hostname',
    domainname: 'the domain name',
    env_file: 'the env_file directive',
    volumes: 'container volume mounts',
    volumes_from: 'volumes_from',
    depends_on: 'service dependencies',
    restart: 'the restart policy',
    labels: 'container labels',
    networks: 'compose networks',
    network_mode: 'the network mode',
    expose: 'expose',
    extra_hosts: 'extra hosts',
    cap_add: 'cap_add',
    cap_drop: 'cap_drop',
    devices: 'device mappings',
    user: 'the container user',
    working_dir: 'the working directory',
    stdin_open: 'stdin_open',
    tty: 'tty',
    privileged: 'privileged mode',
    security_opt: 'security options',
    sysctls: 'sysctls',
    ulimits: 'ulimits',
    tmpfs: 'tmpfs mounts',
    secrets: 'compose secrets',
    configs: 'compose configs',
    logging: 'the logging configuration',
    pid: 'the pid mode',
    ipc: 'the ipc mode',
    platform: 'the platform',
    pull_policy: 'the pull policy',
    profiles: 'compose profiles',
    develop: 'the develop block',
    links: 'links',
    external_links: 'external links',
    dns: 'dns servers',
    dns_search: 'dns search domains',
    dns_opt: 'dns options',
    stop_grace_period: 'the stop grace period',
    stop_signal: 'the stop signal',
    init: 'init',
    read_only: 'the read-only root filesystem',
    shm_size: 'the shared memory size',
    isolation: 'isolation',
    group_add: 'group_add',
    cgroup_parent: 'cgroup_parent',
    credential_spec: 'credential_spec',
    mac_address: 'the MAC address',
    mem_swappiness: 'mem_swappiness',
    oom_kill_disable: 'oom_kill_disable',
    oom_score_adj: 'oom_score_adj',
    runtime: 'the container runtime',
    storage_opt: 'storage options',
}

const DEPLOY_UNSUPPORTED: Record<string, string> = {
    mode: 'the deploy mode',
    labels: 'deploy labels',
    placement: 'deploy placement constraints',
    update_config: 'the deploy update configuration',
    rollback_config: 'the deploy rollback configuration',
    restart_policy: 'the deploy restart policy',
    endpoint_mode: 'the deploy endpoint mode',
}

const BUILD_UNSUPPORTED: Record<string, string> = {
    target: 'the build target stage',
    args: 'build arguments',
    cache_from: 'build cache sources',
    cache_to: 'build cache destinations',
    labels: 'build labels',
    secrets: 'build secrets',
    ssh: 'build SSH forwarding',
    platforms: 'build platforms',
    network: 'the build network',
    shm_size: 'the build shared memory size',
    extra_hosts: 'build extra hosts',
    ulimits: 'build ulimits',
    no_cache: 'the no-cache flag',
    pull: 'the build pull flag',
}

type ComposeDocument = {
    readonly name: string | null
    readonly services: Record<string, unknown>
    readonly fields: Record<string, unknown>
}

function readComposeDocument(text: string): ComposeDocument {
    let value: unknown
    try {
        value = parseYaml(text, { prettyErrors: true, strict: true })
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

    if (!isRecord(value)) {
        sourceError([
            {
                path: '$',
                message:
                    'a compose file must be a mapping with a `services` key',
            },
        ])
    }
    const services = value.services
    if (!isRecord(services) || Object.keys(services).length === 0) {
        sourceError([
            {
                path: '$.services',
                message:
                    'a compose file must define at least one service as a mapping',
            },
        ])
    }
    return {
        name: asTrimmedString(value.name),
        services,
        fields: value,
    }
}

function warnTopLevel(ctx: ImportContext, document: Record<string, unknown>) {
    for (const key of Object.keys(document)) {
        if (key === 'version' || key === 'name' || key === 'services') continue
        if (key.startsWith('x-')) {
            ctx.warnUnsupported(
                `${PREFIX}/extension`,
                joinPath('$', key),
                `the compose extension "${key}"`,
                'move this value into the generated file or keep it in compose'
            )
            continue
        }
        const what = TOP_LEVEL_UNSUPPORTED[key]
        if (what !== undefined) {
            ctx.warnUnsupported(
                `${PREFIX}/unsupported-top-level`,
                joinPath('$', key),
                what,
                'add the entity to deployer.yaml or manage it outside the import'
            )
            continue
        }
        ctx.warnUnsupported(
            `${PREFIX}/unknown-top-level`,
            joinPath('$', key),
            `the top-level field "${key}"`,
            'add support to the importer or remove the field'
        )
    }
}

function warnServiceField(
    ctx: ImportContext,
    key: string,
    path: string,
    value: unknown
) {
    if (key === 'restart') {
        ctx.warnUnsupported(
            `${PREFIX}/restart`,
            path,
            `the restart policy ${JSON.stringify(value)}`,
            'add a restart-policy field to ConfigService; until then set it outside deployer.yaml'
        )
        return
    }
    const what = SERVICE_UNSUPPORTED[key] ?? `the compose field "${key}"`
    ctx.warnUnsupported(
        `${PREFIX}/unsupported-service-field`,
        path,
        what,
        'add the field to ConfigService or keep it in the compose file'
    )
}

function warnListField(
    ctx: ImportContext,
    value: unknown,
    path: string,
    code: string,
    what: string
) {
    const items = Array.isArray(value) ? value : [value]
    for (const [index, item] of items.entries()) {
        ctx.warnUnsupported(
            code,
            Array.isArray(value) ? joinPath(path, index) : path,
            `${what} ${JSON.stringify(item)}`,
            'add the field to deployer.yaml or keep it in the compose file'
        )
    }
}

function mapComposePort(
    ctx: ImportContext,
    raw: unknown,
    path: string
): { target: number; published: number | null; protocol: string } | null {
    if (isRecord(raw)) {
        for (const key of Object.keys(raw)) {
            if (
                key !== 'target' &&
                key !== 'published' &&
                key !== 'host_ip' &&
                key !== 'protocol' &&
                key !== 'mode' &&
                key !== 'name'
            ) {
                ctx.warnUnsupported(
                    `${PREFIX}/port-field`,
                    joinPath(path, key),
                    `the port field "${key}"`,
                    'add support to the importer'
                )
            }
        }
        if (
            raw.mode !== undefined &&
            raw.mode !== 'host' &&
            raw.mode !== 'ingress'
        ) {
            ctx.warn(
                `${PREFIX}/port-mode`,
                joinPath(path, 'mode'),
                `unknown port mode ${JSON.stringify(raw.mode)}; the container port is still imported`
            )
        }
        const target = normalizeInteger(raw.target, 1, 65_535)
        if (target === null) {
            ctx.warn(
                `${PREFIX}/port-invalid`,
                joinPath(path, 'target'),
                'the target port is not an integer between 1 and 65535; the mapping was skipped'
            )
            return null
        }
        const published =
            raw.published === undefined || raw.published === null
                ? null
                : normalizeInteger(raw.published, 1, 65_535)
        if (
            raw.published !== undefined &&
            raw.published !== null &&
            published === null
        ) {
            ctx.warn(
                `${PREFIX}/port-invalid`,
                joinPath(path, 'published'),
                'the published port is not an integer between 1 and 65535; it was omitted'
            )
        }
        const protocol =
            typeof raw.protocol === 'string'
                ? raw.protocol.toLowerCase()
                : 'tcp'
        return { target, published, protocol }
    }

    if (typeof raw !== 'string') {
        ctx.warn(
            `${PREFIX}/port-invalid`,
            path,
            'a port mapping must be a string or a mapping; it was skipped'
        )
        return null
    }

    let text = raw.trim()
    let protocol = 'tcp'
    const slash = text.lastIndexOf('/')
    if (slash !== -1) {
        const suffix = text.slice(slash + 1).toLowerCase()
        if (suffix === 'tcp' || suffix === 'udp' || suffix === 'sctp') {
            protocol = suffix
            text = text.slice(0, slash)
        }
    }
    const parts = text.split(':')
    if (parts.length > 3) {
        ctx.warn(
            `${PREFIX}/port-invalid`,
            path,
            'the port mapping has more than three segments; it was skipped'
        )
        return null
    }
    const targetText = parts.at(-1) ?? ''
    const publishedText = parts.length >= 2 ? parts.at(-2) : undefined
    if (targetText.includes('-') || publishedText?.includes('-')) {
        ctx.warnUnsupported(
            `${PREFIX}/port-range`,
            path,
            `the port range "${raw}"`,
            'declare each port explicitly or add range support'
        )
        return null
    }
    const target = normalizeInteger(targetText, 1, 65_535)
    if (target === null) {
        ctx.warn(
            `${PREFIX}/port-invalid`,
            path,
            `"${raw}" does not contain a valid container port; it was skipped`
        )
        return null
    }
    const published =
        publishedText === undefined || publishedText === ''
            ? null
            : normalizeInteger(publishedText, 1, 65_535)
    if (
        publishedText !== undefined &&
        publishedText !== '' &&
        published === null
    ) {
        ctx.warn(
            `${PREFIX}/port-invalid`,
            path,
            `"${raw}" does not contain a valid published port; only the container port was imported`
        )
    }
    return { target, published, protocol }
}

function mapComposePorts(
    ctx: ImportContext,
    service: Record<string, unknown>,
    path: string
): number | undefined {
    const portsPath = joinPath(path, 'ports')
    let primary: number | undefined
    if (service.ports !== undefined) {
        if (!Array.isArray(service.ports)) {
            ctx.warn(
                `${PREFIX}/ports-type`,
                portsPath,
                '`ports` must be a list; it was ignored'
            )
        } else {
            for (const [index, raw] of service.ports.entries()) {
                const itemPath = joinPath(portsPath, index)
                const port = mapComposePort(ctx, raw, itemPath)
                if (port === null) continue
                if (port.published !== null) {
                    ctx.warnUnsupported(
                        `${PREFIX}/port-publish`,
                        itemPath,
                        `the published port mapping ${JSON.stringify(raw)} (a host port is not part of deployer.yaml)`,
                        'add port publishing/ingress to the config schema; only the container port is imported'
                    )
                }
                if (port.protocol !== 'tcp') {
                    ctx.warnUnsupported(
                        `${PREFIX}/port-protocol`,
                        itemPath,
                        `the ${port.protocol} protocol`,
                        'add a port protocol field to deployer.yaml'
                    )
                }
                if (primary === undefined) {
                    primary = port.target
                } else if (primary !== port.target) {
                    ctx.warnUnsupported(
                        `${PREFIX}/port-extra`,
                        itemPath,
                        `the extra container port ${String(port.target)} (deployer.yaml stores one primary port)`,
                        'add explicit port mappings to the service schema'
                    )
                }
            }
        }
    }

    if (primary === undefined && service.expose !== undefined) {
        const expose: unknown[] = Array.isArray(service.expose)
            ? service.expose
            : [service.expose]
        const first: unknown = expose[0]
        const target = normalizeInteger(first, 1, 65_535)
        if (target !== null) {
            primary = target
            ctx.warn(
                `${PREFIX}/expose`,
                joinPath(path, 'expose'),
                `"expose" lists container-only ports; the first (${String(target)}) was imported as the primary port`
            )
        } else {
            ctx.warnUnsupported(
                `${PREFIX}/expose`,
                joinPath(path, 'expose'),
                'the expose list',
                'set a primary container port explicitly'
            )
        }
    }
    return primary
}

function mapComposeEnvironment(
    ctx: ImportContext,
    service: Record<string, unknown>,
    serviceName: string,
    path: string
): ConfigEnvironmentVariable[] | undefined {
    const environment = service.environment
    if (environment === undefined) return undefined
    const variables: ConfigEnvironmentVariable[] = []
    const byKey = new Map<string, number>()
    const envPath = joinPath(path, 'environment')

    const add = (
        key: string,
        rawValue: unknown,
        itemPath: string,
        secret = false
    ) => {
        const variable = importVariable(ctx, {
            key,
            rawValue,
            secret,
            service: serviceName,
            path: itemPath,
            codePrefix: PREFIX,
            composeInterpolation: true,
        })
        if (variable !== null) {
            appendVariable(ctx, variables, byKey, variable, itemPath, PREFIX)
        }
    }

    if (isRecord(environment)) {
        for (const [key, value] of Object.entries(environment)) {
            add(key, value, joinPath(envPath, key))
        }
        return variables
    }

    if (Array.isArray(environment)) {
        for (const [index, item] of environment.entries()) {
            const itemPath = joinPath(envPath, index)
            if (typeof item !== 'string') {
                ctx.warn(
                    `${PREFIX}/env-type`,
                    itemPath,
                    'each environment entry must be "KEY=value"; it was skipped'
                )
                continue
            }
            const equals = item.indexOf('=')
            if (equals === -1) {
                add(item.trim(), null, itemPath)
                continue
            }
            add(item.slice(0, equals).trim(), item.slice(equals + 1), itemPath)
        }
        return variables
    }

    ctx.warn(
        `${PREFIX}/environment-type`,
        envPath,
        '`environment` must be a mapping or a list of KEY=value strings; it was ignored'
    )
    return undefined
}

function mapComposeHealthcheck(
    ctx: ImportContext,
    service: Record<string, unknown>,
    path: string
): ConfigHealthCheck | undefined {
    const raw = service.healthcheck
    if (raw === undefined) return undefined
    const healthPath = joinPath(path, 'healthcheck')
    if (!isRecord(raw)) {
        ctx.warn(
            `${PREFIX}/healthcheck-type`,
            healthPath,
            '`healthcheck` must be a mapping; it was ignored'
        )
        return undefined
    }

    for (const key of Object.keys(raw)) {
        if (
            key !== 'test' &&
            key !== 'interval' &&
            key !== 'timeout' &&
            key !== 'retries' &&
            key !== 'start_period' &&
            key !== 'start_interval' &&
            key !== 'disable'
        ) {
            ctx.warnUnsupported(
                `${PREFIX}/healthcheck-field`,
                joinPath(healthPath, key),
                `the healthcheck field "${key}"`,
                'add it to ConfigHealthCheck'
            )
        }
    }

    if (raw.disable === true) {
        ctx.warnUnsupported(
            `${PREFIX}/healthcheck-disabled`,
            joinPath(healthPath, 'disable'),
            'a disabled healthcheck',
            'add an explicit enabled/disabled field; deployer.yaml omits a healthcheck instead'
        )
        return undefined
    }
    if (raw.start_interval !== undefined) {
        ctx.warnUnsupported(
            `${PREFIX}/healthcheck-start-interval`,
            joinPath(healthPath, 'start_interval'),
            'the healthcheck start interval',
            'add startIntervalSeconds to ConfigHealthCheck'
        )
    }

    let command: string | undefined
    const test = raw.test
    if (test === undefined) {
        ctx.warn(
            `${PREFIX}/healthcheck-test`,
            joinPath(healthPath, 'test'),
            'the healthcheck has no `test`; it was omitted'
        )
        return undefined
    }
    if (typeof test === 'string') {
        command = test.trim()
    } else if (Array.isArray(test)) {
        const parts = test.map((part) =>
            typeof part === 'string' ? part : String(part)
        )
        const first = parts[0]?.toUpperCase()
        if (first === 'NONE') {
            ctx.warnUnsupported(
                `${PREFIX}/healthcheck-disabled`,
                joinPath(healthPath, 'test'),
                'a disabled healthcheck (test: NONE)',
                'add an explicit enabled/disabled field'
            )
            return undefined
        }
        const rest =
            first === 'CMD' || first === 'CMD-SHELL' ? parts.slice(1) : parts
        command = rest.join(' ').trim()
    } else {
        ctx.warn(
            `${PREFIX}/healthcheck-test`,
            joinPath(healthPath, 'test'),
            '`test` must be a string or a list; it was ignored'
        )
        return undefined
    }

    if (command === '') {
        ctx.warn(
            `${PREFIX}/healthcheck-test`,
            joinPath(healthPath, 'test'),
            'the healthcheck command is empty; the healthcheck was omitted'
        )
        return undefined
    }
    if (command.length > 500) {
        ctx.warn(
            `${PREFIX}/healthcheck-too-long`,
            joinPath(healthPath, 'test'),
            'the healthcheck command is longer than 500 characters; the healthcheck was omitted'
        )
        return undefined
    }

    const health: ConfigHealthCheck = { command }
    const interval = durationSeconds(raw.interval)
    if (raw.interval !== undefined) {
        if (interval === null || interval <= 0) {
            ctx.warn(
                `${PREFIX}/healthcheck-duration`,
                joinPath(healthPath, 'interval'),
                'the interval is not a positive duration; it was omitted'
            )
        } else {
            health.intervalSeconds = interval
        }
    }
    const timeout = durationSeconds(raw.timeout)
    if (raw.timeout !== undefined) {
        if (timeout === null || timeout <= 0) {
            ctx.warn(
                `${PREFIX}/healthcheck-duration`,
                joinPath(healthPath, 'timeout'),
                'the timeout is not a positive duration; it was omitted'
            )
        } else {
            health.timeoutSeconds = timeout
        }
    }
    const retries = normalizeInteger(raw.retries, 0, 10_000)
    if (raw.retries !== undefined) {
        if (retries === null) {
            ctx.warn(
                `${PREFIX}/healthcheck-retries`,
                joinPath(healthPath, 'retries'),
                'the retries value is not a non-negative integer; it was omitted'
            )
        } else {
            health.retries = retries
        }
    }
    const startPeriod = durationSeconds(raw.start_period)
    if (raw.start_period !== undefined) {
        if (startPeriod === null || startPeriod < 0) {
            ctx.warn(
                `${PREFIX}/healthcheck-duration`,
                joinPath(healthPath, 'start_period'),
                'the start period is not a duration; it was omitted'
            )
        } else {
            health.startPeriodSeconds = startPeriod
        }
    }
    return health
}

function mapComposeResources(
    ctx: ImportContext,
    service: Record<string, unknown>,
    deploy: Record<string, unknown>,
    path: string
): ConfigResources | undefined {
    const resources: ConfigResources = {}
    const reservations: NonNullable<ConfigResources['reservations']> = {}

    const legacy = [
        ['mem_limit', 'memory'],
        ['mem_reservation', 'reservation'],
        ['cpus', 'cpu'],
    ] as const
    for (const [key, target] of legacy) {
        if (service[key] === undefined) continue
        const fieldPath = joinPath(path, key)
        if (target === 'memory' || target === 'reservation') {
            const memory = normalizeMemory(service[key])
            if (memory === null) {
                ctx.warn(
                    `${PREFIX}/resource-invalid`,
                    fieldPath,
                    `${key} must look like 512m or 1g; it was omitted`
                )
            } else if (target === 'memory') {
                resources.memory = memory
            } else {
                reservations.memory = memory
            }
        } else {
            const cpu = normalizeCpu(service[key])
            if (cpu === null) {
                ctx.warn(
                    `${PREFIX}/resource-invalid`,
                    fieldPath,
                    `${key} must be a non-negative number; it was omitted`
                )
            } else {
                resources.cpu = cpu
            }
        }
    }

    const deployResources = deploy.resources
    if (deployResources === undefined) {
        if (Object.keys(reservations).length > 0) {
            resources.reservations = reservations
        }
        return Object.keys(resources).length === 0 ? undefined : resources
    }
    if (!isRecord(deployResources)) {
        ctx.warn(
            `${PREFIX}/deploy-resources-type`,
            joinPath(joinPath(path, 'deploy'), 'resources'),
            '`deploy.resources` must be a mapping; it was ignored'
        )
        return Object.keys(resources).length === 0 ? undefined : resources
    }

    const deployPath = joinPath(joinPath(path, 'deploy'), 'resources')
    const limits = deployResources.limits
    if (limits !== undefined && isRecord(limits)) {
        const limitsPath = joinPath(deployPath, 'limits')
        if (limits.cpus !== undefined) {
            const cpu = normalizeCpu(limits.cpus)
            if (cpu === null) {
                ctx.warn(
                    `${PREFIX}/resource-invalid`,
                    joinPath(limitsPath, 'cpus'),
                    '`cpus` must be a non-negative number; it was omitted'
                )
            } else {
                resources.cpu = cpu
            }
        }
        if (limits.memory !== undefined) {
            const memory = normalizeMemory(limits.memory)
            if (memory === null) {
                ctx.warn(
                    `${PREFIX}/resource-invalid`,
                    joinPath(limitsPath, 'memory'),
                    '`memory` must look like 512m or 1g; it was omitted'
                )
            } else {
                resources.memory = memory
            }
        }
        for (const key of Object.keys(limits)) {
            if (key === 'cpus' || key === 'memory') continue
            ctx.warnUnsupported(
                `${PREFIX}/deploy-resource-field`,
                joinPath(limitsPath, key),
                `the resource limit "${key}"`,
                'add it to configResourcesSchema'
            )
        }
    } else if (limits !== undefined) {
        ctx.warn(
            `${PREFIX}/deploy-resources-type`,
            joinPath(deployPath, 'limits'),
            '`deploy.resources.limits` must be a mapping; it was ignored'
        )
    }

    const deployReservations = deployResources.reservations
    if (deployReservations !== undefined && isRecord(deployReservations)) {
        const reservationPath = joinPath(deployPath, 'reservations')
        if (deployReservations.cpus !== undefined) {
            const cpu = normalizeCpu(deployReservations.cpus)
            if (cpu === null) {
                ctx.warn(
                    `${PREFIX}/resource-invalid`,
                    joinPath(reservationPath, 'cpus'),
                    '`cpus` must be a non-negative number; it was omitted'
                )
            } else {
                reservations.cpu = cpu
            }
        }
        if (deployReservations.memory !== undefined) {
            const memory = normalizeMemory(deployReservations.memory)
            if (memory === null) {
                ctx.warn(
                    `${PREFIX}/resource-invalid`,
                    joinPath(reservationPath, 'memory'),
                    '`memory` must look like 512m or 1g; it was omitted'
                )
            } else {
                reservations.memory = memory
            }
        }
        for (const key of Object.keys(deployReservations)) {
            if (key === 'cpus' || key === 'memory') continue
            ctx.warnUnsupported(
                `${PREFIX}/deploy-resource-field`,
                joinPath(reservationPath, key),
                `the resource reservation "${key}"`,
                'add it to configResourcesSchema'
            )
        }
    } else if (deployReservations !== undefined) {
        ctx.warn(
            `${PREFIX}/deploy-resources-type`,
            joinPath(deployPath, 'reservations'),
            '`deploy.resources.reservations` must be a mapping; it was ignored'
        )
    }

    if (
        deployResources.limits === undefined &&
        deployResources.reservations === undefined
    ) {
        for (const key of Object.keys(deployResources)) {
            ctx.warnUnsupported(
                `${PREFIX}/deploy-resource-field`,
                joinPath(deployPath, key),
                `the deploy resources field "${key}"`,
                'add it to configResourcesSchema'
            )
        }
    }

    if (Object.keys(reservations).length > 0) {
        resources.reservations = reservations
    }
    return Object.keys(resources).length === 0 ? undefined : resources
}

function mapComposeDeploy(
    ctx: ImportContext,
    service: Record<string, unknown>,
    path: string
): { replicas?: number; resources?: ConfigResources } {
    const deploy = service.deploy
    let replicas: number | undefined

    if (deploy !== undefined && !isRecord(deploy)) {
        ctx.warn(
            `${PREFIX}/deploy-type`,
            joinPath(path, 'deploy'),
            '`deploy` must be a mapping; it was ignored'
        )
        return {}
    }
    const deployRecord = isRecord(deploy) ? deploy : {}
    const deployPath = joinPath(path, 'deploy')

    if (deployRecord.replicas !== undefined) {
        const parsed = normalizeInteger(deployRecord.replicas, 0, 100)
        if (parsed === null) {
            ctx.warn(
                `${PREFIX}/replicas-invalid`,
                joinPath(deployPath, 'replicas'),
                '`replicas` must be an integer between 0 and 100; it was omitted'
            )
        } else {
            replicas = parsed
        }
    }

    const rootReplicas = service.replicas
    if (rootReplicas !== undefined) {
        const parsed = normalizeInteger(rootReplicas, 0, 100)
        if (parsed === null) {
            ctx.warn(
                `${PREFIX}/replicas-invalid`,
                joinPath(path, 'replicas'),
                '`replicas` must be an integer between 0 and 100; it was omitted'
            )
        } else if (replicas !== undefined && replicas !== parsed) {
            ctx.warn(
                `${PREFIX}/replicas-conflict`,
                joinPath(path, 'replicas'),
                `the service-level replicas (${String(parsed)}) conflicts with deploy.replicas (${String(replicas)}); deploy.replicas wins`
            )
        } else {
            replicas ??= parsed
        }
    }

    if (service.scale !== undefined) {
        const parsed = normalizeInteger(service.scale, 0, 100)
        if (parsed === null) {
            ctx.warn(
                `${PREFIX}/replicas-invalid`,
                joinPath(path, 'scale'),
                '`scale` must be an integer between 0 and 100; it was omitted'
            )
        } else if (replicas !== undefined && replicas !== parsed) {
            ctx.warn(
                `${PREFIX}/replicas-conflict`,
                joinPath(path, 'scale'),
                `the service-level scale (${String(parsed)}) conflicts with the imported replica count (${String(replicas)}); the existing value wins`
            )
        } else {
            const fromScale = replicas === undefined
            replicas ??= parsed
            if (fromScale) {
                ctx.warn(
                    `${PREFIX}/scale`,
                    joinPath(path, 'scale'),
                    '`scale` is a runtime command in compose; it was imported as the desired replica count'
                )
            }
        }
    }

    if (deployRecord.mode !== undefined) {
        if (deployRecord.mode === 'global') {
            ctx.warnUnsupported(
                `${PREFIX}/deploy-mode`,
                joinPath(deployPath, 'mode'),
                'the global deploy mode (one task per node)',
                'add a global placement field; replicas cannot represent it'
            )
        } else if (deployRecord.mode !== 'replicated') {
            ctx.warn(
                `${PREFIX}/deploy-mode`,
                joinPath(deployPath, 'mode'),
                `unknown deploy mode ${JSON.stringify(deployRecord.mode)}; it was ignored`
            )
        }
    }

    const resources = mapComposeResources(ctx, service, deployRecord, path)

    for (const key of Object.keys(deployRecord)) {
        if (key === 'replicas' || key === 'resources' || key === 'mode') {
            continue
        }
        const what = DEPLOY_UNSUPPORTED[key] ?? `the deploy field "${key}"`
        ctx.warnUnsupported(
            `${PREFIX}/unsupported-deploy-field`,
            joinPath(deployPath, key),
            what,
            'add the field to deployer.yaml or keep it in the compose file'
        )
    }

    return {
        ...(replicas === undefined ? {} : { replicas }),
        ...(resources === undefined ? {} : { resources }),
    }
}

function mapComposeBuild(
    ctx: ImportContext,
    build: unknown,
    path: string
): { repository: string; dockerfile?: string } | null {
    const buildPath = joinPath(path, 'build')
    let context: string | null
    let dockerfile: string | null = null

    if (typeof build === 'string') {
        context = build.trim()
    } else if (isRecord(build)) {
        context = asTrimmedString(build.context)
        dockerfile = asTrimmedString(build.dockerfile)
        for (const key of Object.keys(build)) {
            if (key === 'context' || key === 'dockerfile') continue
            const what = BUILD_UNSUPPORTED[key] ?? `the build field "${key}"`
            ctx.warnUnsupported(
                `${PREFIX}/build-field`,
                joinPath(buildPath, key),
                what,
                'add it to the git source fields or keep it in the compose file'
            )
        }
    } else {
        ctx.warn(
            `${PREFIX}/build-type`,
            buildPath,
            '`build` must be a string or a mapping; it was ignored'
        )
        return null
    }

    if (context === null) {
        ctx.warn(
            `${PREFIX}/build-context`,
            joinPath(buildPath, 'context'),
            'the build has no context; it was ignored'
        )
        return null
    }
    if (!isGitContext(context)) {
        ctx.warnUnsupported(
            `${PREFIX}/build-context`,
            joinPath(buildPath, 'context'),
            `the local build context ${JSON.stringify(context)}`,
            'add a local build-context source to deployer.yaml, or publish an image and import that image'
        )
        return null
    }
    return {
        repository: context,
        ...(dockerfile === null ? {} : { dockerfile }),
    }
}

function mapComposeSource(
    ctx: ImportContext,
    service: Record<string, unknown>,
    path: string
): { source: ConfigSource; builder?: ConfigService['builder'] } | null {
    const image = asTrimmedString(service.image)
    if (service.build !== undefined) {
        const build = mapComposeBuild(ctx, service.build, path)
        if (build !== null) {
            if (image !== null) {
                ctx.warn(
                    `${PREFIX}/source-conflict`,
                    joinPath(path, 'image'),
                    'both `image` and a git `build` are set; deployer.yaml stores one source, so the image was imported and the build fields were dropped; TODO: choose the intended source'
                )
                return { source: { type: 'image', image } }
            }
            const builder =
                build.dockerfile === undefined ? undefined : 'dockerfile'
            return {
                source: {
                    type: 'git',
                    repository: build.repository,
                    ...(build.dockerfile === undefined
                        ? {}
                        : { dockerfilePath: build.dockerfile }),
                },
                ...(builder === undefined ? {} : { builder }),
            }
        }
        if (image === null) return null
    }
    if (image === null) {
        ctx.warn(
            `${PREFIX}/service-source`,
            path,
            'the service has neither an image nor a representable git build; it was skipped'
        )
        return null
    }
    return { source: { type: 'image', image } }
}

function mapComposeService(
    ctx: ImportContext,
    name: string,
    raw: unknown,
    path: string
): ConfigService | null {
    if (!isRecord(raw)) {
        ctx.warn(
            `${PREFIX}/service-type`,
            path,
            `the definition of "${name}" must be a mapping; the service was skipped`
        )
        return null
    }

    const skipped = new Set([
        'image',
        'build',
        'environment',
        'ports',
        'expose',
        'healthcheck',
        'deploy',
        'replicas',
        'scale',
        'mem_limit',
        'mem_reservation',
        'cpus',
    ])
    for (const key of Object.keys(raw)) {
        if (skipped.has(key)) continue
        if (
            key === 'volumes' ||
            key === 'depends_on' ||
            key === 'secrets' ||
            key === 'configs' ||
            key === 'env_file'
        ) {
            continue
        }
        warnServiceField(ctx, key, joinPath(path, key), raw[key])
    }

    if (raw.volumes !== undefined) {
        warnListField(
            ctx,
            raw.volumes,
            joinPath(path, 'volumes'),
            `${PREFIX}/volume`,
            'the volume mount'
        )
    }
    if (raw.depends_on !== undefined) {
        const depends = raw.depends_on
        const entries = Array.isArray(depends)
            ? depends.map(
                  (item, index) =>
                      [
                          joinPath(joinPath(path, 'depends_on'), index),
                          item,
                      ] as const
              )
            : isRecord(depends)
              ? Object.keys(depends).map(
                    (key) =>
                        [
                            joinPath(joinPath(path, 'depends_on'), key),
                            key,
                        ] as const
                )
              : [[joinPath(path, 'depends_on'), depends] as const]
        for (const [dependsPath, item] of entries) {
            ctx.warnUnsupported(
                `${PREFIX}/depends-on`,
                dependsPath,
                `the dependency on ${JSON.stringify(item)}`,
                'add dependencies to ConfigService; deployer.yaml has no depends_on field'
            )
        }
    }
    if (raw.secrets !== undefined) {
        warnListField(
            ctx,
            raw.secrets,
            joinPath(path, 'secrets'),
            `${PREFIX}/secret`,
            'the secret reference'
        )
    }
    if (raw.configs !== undefined) {
        warnListField(
            ctx,
            raw.configs,
            joinPath(path, 'configs'),
            `${PREFIX}/config`,
            'the config reference'
        )
    }
    if (raw.env_file !== undefined) {
        warnListField(
            ctx,
            raw.env_file,
            joinPath(path, 'env_file'),
            `${PREFIX}/env-file`,
            'the env_file entry'
        )
    }

    const source = mapComposeSource(ctx, raw, path)
    if (source === null) return null

    const serviceName = importedName(
        ctx,
        name,
        '',
        path,
        `${PREFIX}/service-name`
    )
    if (serviceName === '') return null

    const environment = mapComposeEnvironment(ctx, raw, serviceName, path)
    const healthCheck = mapComposeHealthcheck(ctx, raw, path)
    const port = mapComposePorts(ctx, raw, path)
    const deploy = mapComposeDeploy(ctx, raw, path)

    const service: ConfigService = {
        name: serviceName,
        kind: 'application',
        source: source.source,
        ...(source.builder === undefined ? {} : { builder: source.builder }),
        ...(port === undefined ? {} : { port }),
        ...(environment === undefined
            ? {}
            : { environmentVariables: environment }),
        ...(healthCheck === undefined ? {} : { healthCheck }),
        ...(deploy.replicas === undefined ? {} : { replicas: deploy.replicas }),
        ...(deploy.resources === undefined
            ? {}
            : { resources: deploy.resources }),
    }
    return service
}

/**
 * Import a docker-compose document.
 *
 * One compose project becomes one group. `deployer.yaml` needs a project, so
 * the group is placed in a project named after the compose project unless
 * `options.projectName` names another one. Every service this format can hold
 * is mapped; every field it cannot hold produces a warning (with a TODO) and
 * is never silently dropped.
 */
export function importComposeConfig(
    text: string,
    options: ConfigImportOptions = {}
): ConfigImportDraft {
    const document = readComposeDocument(text)
    const ctx = new ImportContext()
    warnTopLevel(ctx, document.fields)

    const projectRaw =
        asTrimmedString(options.projectName) ?? document.name ?? 'Imported'
    const groupRaw =
        asTrimmedString(options.groupName) ?? document.name ?? 'default'
    const projectName = importedName(
        ctx,
        projectRaw,
        'Imported',
        options.projectName === undefined ? '$.name' : '$.projectName',
        `${PREFIX}/project-name`
    )
    const groupName = importedName(
        ctx,
        groupRaw,
        'default',
        options.groupName === undefined ? '$.name' : '$.groupName',
        `${PREFIX}/group-name`
    )

    const services: ConfigService[] = []
    const usedNames = new Set<string>()
    for (const [name, raw] of Object.entries(document.services)) {
        const servicePath = joinPath(joinPath('$', 'services'), name)
        const service = mapComposeService(ctx, name, raw, servicePath)
        if (service === null) continue
        if (usedNames.has(service.name)) {
            ctx.warn(
                `${PREFIX}/duplicate-service`,
                servicePath,
                `duplicate service name "${service.name}" in the imported project; the service was skipped`
            )
            continue
        }
        usedNames.add(service.name)
        services.push(service)
    }

    if (services.length === 0) {
        ctx.warn(
            `${PREFIX}/no-services`,
            '$.services',
            'no compose service could be represented in deployer.yaml; review the warnings above'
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
