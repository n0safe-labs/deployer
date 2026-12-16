import type {
    ServiceBuildRun,
    ServiceBuildRunStatus,
    ServiceBuildService,
    ServiceBuildSettings,
    ServiceBuildTrigger,
} from '@deployer/bff-contracts'

/** The service row, as the project service returns it. */
export type ServiceBuildServiceRow = {
    id: string
    name: string
    projectId: string
    type: string
    providerId: string
    builderId: string
    port: number | null
    providerConfig: Record<string, unknown> | null
    builderConfig: Record<string, unknown> | null
}

/** The deployment fields the run list is derived from. */
export type ServiceBuildDeploymentRow = {
    id: string
    status: string
    sourceType: string | null
    sourceConfig: {
        commitSha?: string
        branch?: string
    } | null
    triggeredBy: string | null
    buildStartedAt: string | null
    buildCompletedAt: string | null
    deployStartedAt: string | null
    deployCompletedAt: string | null
    createdAt: string
}

/** One deployment rule, as the project service returns it. */
export type ServiceBuildRuleRow = {
    id: string
    name: string
    description: string | null
    event: 'push' | 'pull_request' | 'tag' | 'release' | 'schedule' | 'manual'
    action: 'deploy' | 'preview' | 'skip'
    isActive: boolean
    priority: number
    branchPattern: string | null
    tagPattern: string | null
    pathConditions: {
        include: string[]
        exclude: string[]
        requireAll: boolean
    } | null
    customCondition: string | null
    bypassCache: boolean
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null
}

function config(
    value: Record<string, unknown> | null
): Record<string, unknown> {
    return value ?? {}
}

function stringList(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : []
}

function stringRecord(value: unknown): Record<string, string> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return {}
    }
    const out: Record<string, string> = {}
    for (const [key, entry] of Object.entries(value)) {
        if (typeof entry === 'string' || typeof entry === 'number') {
            out[key] = String(entry)
        }
    }
    return out
}

function booleanOrNull(value: unknown): boolean | null {
    return typeof value === 'boolean' ? value : null
}

function numberOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function recordOrNull(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

export function toServiceBuildService(
    row: ServiceBuildServiceRow
): ServiceBuildService {
    const provider = config(row.providerConfig)
    return {
        id: row.id,
        name: row.name,
        projectId: row.projectId,
        type: row.type,
        providerId: row.providerId,
        builderId: row.builderId,
        port: row.port,
        sourceUrl: text(provider.sourceUrl),
        branch: text(provider.branch),
        image: text(provider.image),
        providerConfig: row.providerConfig,
        builderConfig: row.builderConfig,
    }
}

export function toServiceBuildSettings(
    row: ServiceBuildServiceRow
): ServiceBuildSettings {
    const provider = config(row.providerConfig)
    const runner = config(row.builderConfig)
    const resources = recordOrNull(runner.buildResources)
    const timeoutSeconds = numberOrNull(resources?.timeoutSeconds)
    return {
        rootDirectory: text(provider.rootPath),
        dockerfilePath: text(provider.dockerfilePath),
        watchPaths: stringList(provider.watchPaths),
        autoDeploy: booleanOrNull(provider.autoSyncEnabled),
        buildArgs: stringRecord(runner.buildArgs),
        startCommand: text(runner.startCommand),
        gracefulShutdownSeconds: numberOrNull(runner.gracefulShutdownSeconds),
        timeoutMinutes: timeoutSeconds === null ? null : timeoutSeconds / 60,
        buildCpu: numberOrNull(resources?.cpuCores),
        buildMemoryMiB: numberOrNull(resources?.memoryMiB),
    }
}

export function toServiceBuildTrigger(
    row: ServiceBuildRuleRow
): ServiceBuildTrigger {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        event: row.event,
        action: row.action,
        enabled: row.isActive,
        priority: row.priority,
        branchPattern: row.branchPattern,
        tagPattern: row.tagPattern,
        watchPaths: row.pathConditions?.include ?? [],
        excludePaths: row.pathConditions?.exclude ?? [],
        requireAllPaths: row.pathConditions?.requireAll ?? false,
        customCondition: row.customCondition,
        bypassCache: row.bypassCache,
    }
}

function runStatus(status: string): ServiceBuildRunStatus {
    switch (status) {
        case 'pending':
        case 'awaiting_approval':
        case 'queued':
            return 'queued'
        case 'building':
        case 'deploying':
            return 'running'
        case 'success':
            return 'succeeded'
        case 'failed':
            return 'failed'
        case 'cancelled':
            return 'canceled'
        default:
            return 'queued'
    }
}

function runSource(value: string | null): ServiceBuildRun['source'] {
    switch (value) {
        case 'github':
        case 'gitlab':
        case 'gitea':
        case 'bitbucket':
        case 'git':
        case 'upload':
        case 'custom':
            return value
        default:
            return null
    }
}

function elapsed(start: string | null, end: string | null): number | null {
    if (start === null || end === null) return null
    const from = Date.parse(start)
    const to = Date.parse(end)
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null
    const ms = to - from
    return ms >= 0 ? ms : null
}

/**
 * One deployment row as a build/release run.
 *
 * The build phase is the run when it recorded both ends; a prebuilt image or an old
 * row that only has deploy timestamps falls back to the whole deployment. A missing
 * end is `null`, never a zero that would read as an instant build.
 */
export function toServiceBuildRun(
    row: ServiceBuildDeploymentRow
): ServiceBuildRun {
    const buildMs = elapsed(row.buildStartedAt, row.buildCompletedAt)
    const deployStart = row.deployStartedAt ?? row.buildStartedAt
    return {
        id: row.id,
        status: runStatus(row.status),
        commit: text(row.sourceConfig?.commitSha),
        branch: text(row.sourceConfig?.branch),
        startedAt: row.buildStartedAt ?? row.deployStartedAt ?? row.createdAt,
        finishedAt: row.buildCompletedAt ?? row.deployCompletedAt,
        durationMs: buildMs ?? elapsed(deployStart, row.deployCompletedAt),
        source: runSource(row.sourceType),
        triggeredBy: row.triggeredBy,
    }
}
