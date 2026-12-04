import { planConfig, planEntryFor } from './plan'

import type {
    ConfigPlan,
    CurrentConfig,
    CurrentEnvironmentVariable,
    CurrentGroup,
    CurrentService,
    PlanEntry,
} from './plan'
import type {
    ConfigAutoSleep,
    ConfigAutoscaling,
    ConfigBuilder,
    ConfigSecurityScan,
    ConfigService,
    ConfigStrategy,
    DeployerConfig,
} from './schema'

export type ConfigServiceCreateInput = {
    readonly groupId: string
    readonly name: string
    readonly description?: string
    readonly source: 'git' | 'image'
    readonly repositoryUrl?: string
    readonly providerAppId?: string
    readonly branch?: string
    readonly dockerfilePath?: string
    readonly image?: string
    readonly port?: number
    readonly healthCheckPath?: string
    readonly kind: 'application' | 'worker' | 'database'
    readonly builder?: ConfigBuilder
    readonly memoryLimit?: string
    readonly cpuLimit?: string
}

export type ConfigServiceUpdateInput = {
    readonly description?: string | null
    readonly port?: number
    readonly replicas?: number
    readonly resourceLimits?: Record<string, unknown>
    readonly healthCheckPath?: string | null
    readonly healthCheckInterval?: number | null
    readonly healthCheckTimeout?: number | null
    readonly healthCheckRetries?: number | null
    readonly healthCheckMethod?: 'GET' | 'HEAD' | 'POST' | null
    readonly healthCheckScheme?: 'http' | 'https' | null
    readonly healthCheckPort?: number | null
    readonly healthCheckStartPeriod?: number | null
    readonly healthCheckExpectedStatus?: number | null
    readonly healthCheckCommand?: string | null
    readonly builder?: ConfigBuilder
    readonly deploymentStrategy?: ConfigStrategy | null
}

export type ConfigRuntimeSaveInput = {
    readonly builderConfig: {
        readonly autoSleep?: ConfigAutoSleep
        readonly autoscaling?: ConfigAutoscaling
        readonly securityScan?: ConfigSecurityScan
    }
}

/**
 * The narrow write surface apply needs. The CLI adapter maps it onto the BFF;
 * tests use an in-memory fake. There is deliberately no delete method.
 */
export type ConfigApplyBackend = {
    readonly createProject: (input: {
        readonly name: string
        readonly description?: string
    }) => Promise<{ readonly id: string }>
    /** Idempotent BFF group sync; returns the project root groups it ensured. */
    readonly syncGroups: () => Promise<readonly CurrentGroup[]>
    readonly createGroup: (input: {
        readonly parentId: string
        readonly name: string
        readonly description?: string
    }) => Promise<{ readonly id: string }>
    readonly updateGroup: (
        id: string,
        input: {
            readonly parentId?: string | null
            readonly description?: string | null
        }
    ) => Promise<void>
    readonly createService: (
        input: ConfigServiceCreateInput
    ) => Promise<{ readonly id: string }>
    readonly updateService: (
        id: string,
        input: ConfigServiceUpdateInput
    ) => Promise<void>
    readonly moveService: (serviceId: string, groupId: string) => Promise<void>
    readonly saveRuntime: (
        serviceId: string,
        input: ConfigRuntimeSaveInput
    ) => Promise<void>
    readonly resolveEnvironment: (
        projectId: string,
        name: string
    ) => Promise<{ readonly id: string } | null>
    readonly listVariables: (
        serviceId: string,
        environmentId: string
    ) => Promise<readonly CurrentEnvironmentVariable[]>
    readonly createVariable: (
        serviceId: string,
        environmentId: string,
        input: {
            readonly key: string
            readonly value: string
            readonly isSecret: boolean
        }
    ) => Promise<void>
    readonly updateVariable: (
        serviceId: string,
        environmentId: string,
        variableId: string,
        input: { readonly value: string; readonly isSecret: boolean }
    ) => Promise<void>
}

export type AppliedChange = {
    readonly entity: 'project' | 'group' | 'service' | 'environment-variable'
    readonly action: 'create' | 'update'
    readonly path: string
    readonly name: string
    readonly project: string
    readonly group?: string
}

export type SkippedChange = {
    readonly entity: 'project' | 'group' | 'service' | 'environment-variable'
    readonly path: string
    readonly name: string
    readonly project: string
    readonly reason: string
}

export type ApplyResult = {
    readonly applied: readonly AppliedChange[]
    readonly skipped: readonly SkippedChange[]
    readonly plan: ConfigPlan
}

/** A blocked plan refuses before the first write. */
export class ConfigApplyBlockedError extends Error {
    readonly entries: readonly PlanEntry[]

    constructor(entries: readonly PlanEntry[]) {
        const first = entries[0]
        super(
            first === undefined
                ? 'the plan has blocked changes'
                : `${first.path}: ${first.blocked[0] ?? 'blocked'}`
        )
        this.name = 'ConfigApplyBlockedError'
        this.entries = entries
    }
}

/** A backend failure with the precise config path that caused it. */
export class ConfigApplyError extends Error {
    readonly path: string
    readonly cause?: unknown

    constructor(path: string, message: string, cause?: unknown) {
        super(`${path}: ${message}`)
        this.name = 'ConfigApplyError'
        this.path = path
        this.cause = cause
    }
}

export type ApplyOptions = {
    /** Project environment that service variables are written to. */
    readonly environment: string
}

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message
    return String(error)
}

async function call<T>(
    path: string,
    action: string,
    run: () => Promise<T>
): Promise<T> {
    try {
        return await run()
    } catch (error: unknown) {
        if (error instanceof ConfigApplyError) throw error
        throw new ConfigApplyError(
            path,
            `failed to ${action}: ${errorMessage(error)}`,
            error
        )
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function projectPath(index: number): string {
    return `projects[${String(index)}]`
}

function groupPath(projectIndex: number, groupIndex: number): string {
    return `${projectPath(projectIndex)}.groups[${String(groupIndex)}]`
}

function servicePath(
    projectIndex: number,
    groupIndex: number,
    serviceIndex: number
): string {
    return `${groupPath(projectIndex, groupIndex)}.services[${String(serviceIndex)}]`
}

function buildCreateInput(
    service: ConfigService,
    groupId: string
): ConfigServiceCreateInput {
    const source = service.source
    const healthPath =
        service.healthCheck?.path === undefined
            ? {}
            : { healthCheckPath: service.healthCheck.path }
    const builder =
        service.builder === undefined ? {} : { builder: service.builder }
    if (source.type === 'image') {
        return {
            groupId,
            name: service.name,
            ...(service.description === undefined ||
            service.description === null
                ? {}
                : { description: service.description }),
            source: 'image',
            image: source.image,
            kind: service.kind,
            ...(service.port === undefined ? {} : { port: service.port }),
            ...builder,
            ...healthPath,
            ...(service.resources?.memory === undefined
                ? {}
                : { memoryLimit: service.resources.memory }),
            ...(service.resources?.cpu === undefined
                ? {}
                : { cpuLimit: service.resources.cpu }),
        }
    }
    return {
        groupId,
        name: service.name,
        ...(service.description === undefined || service.description === null
            ? {}
            : { description: service.description }),
        source: 'git',
        repositoryUrl: source.repository,
        kind: service.kind,
        ...(source.providerAppId === undefined
            ? {}
            : { providerAppId: source.providerAppId }),
        ...(source.branch === undefined ? {} : { branch: source.branch }),
        ...(source.dockerfilePath === undefined
            ? {}
            : { dockerfilePath: source.dockerfilePath }),
        ...(service.port === undefined ? {} : { port: service.port }),
        ...builder,
        ...healthPath,
        ...(service.resources?.memory === undefined
            ? {}
            : { memoryLimit: service.resources.memory }),
        ...(service.resources?.cpu === undefined
            ? {}
            : { cpuLimit: service.resources.cpu }),
    }
}

function mergedResources(
    current: CurrentService['resources'],
    desired: ConfigService['resources']
): Record<string, unknown> | undefined {
    if (desired === undefined) return undefined
    const base = isRecord(current) ? current : {}
    const desiredRecord = desired as Record<string, unknown>
    const reservations = {
        ...(isRecord(base.reservations) ? base.reservations : {}),
        ...(isRecord(desiredRecord.reservations)
            ? desiredRecord.reservations
            : {}),
    }
    return {
        ...base,
        ...desiredRecord,
        ...(Object.keys(reservations).length === 0 ? {} : { reservations }),
    }
}

function buildUpdateInput(
    service: ConfigService,
    current: CurrentService | undefined
): ConfigServiceUpdateInput {
    const health = service.healthCheck
    const resources = mergedResources(current?.resources, service.resources)
    return {
        ...(service.description === undefined
            ? {}
            : { description: service.description }),
        ...(service.port === undefined ? {} : { port: service.port }),
        ...(service.replicas === undefined
            ? {}
            : { replicas: service.replicas }),
        ...(resources === undefined ? {} : { resourceLimits: resources }),
        ...(health?.path === undefined ? {} : { healthCheckPath: health.path }),
        ...(health?.intervalSeconds === undefined
            ? {}
            : { healthCheckInterval: health.intervalSeconds }),
        ...(health?.timeoutSeconds === undefined
            ? {}
            : { healthCheckTimeout: health.timeoutSeconds }),
        ...(health?.retries === undefined
            ? {}
            : { healthCheckRetries: health.retries }),
        ...(health?.method === undefined
            ? {}
            : { healthCheckMethod: health.method }),
        ...(health?.scheme === undefined
            ? {}
            : { healthCheckScheme: health.scheme }),
        ...(health?.port === undefined ? {} : { healthCheckPort: health.port }),
        ...(health?.startPeriodSeconds === undefined
            ? {}
            : { healthCheckStartPeriod: health.startPeriodSeconds }),
        ...(health?.expectedStatus === undefined
            ? {}
            : { healthCheckExpectedStatus: health.expectedStatus }),
        ...(health?.command === undefined
            ? {}
            : { healthCheckCommand: health.command }),
        ...(service.builder === undefined ? {} : { builder: service.builder }),
        ...(service.strategy === undefined
            ? {}
            : { deploymentStrategy: service.strategy }),
    }
}

function needsPostCreateUpdate(service: ConfigService): boolean {
    return (
        service.replicas !== undefined ||
        service.strategy !== undefined ||
        service.resources?.storage !== undefined ||
        service.resources?.reservations !== undefined ||
        service.healthCheck?.intervalSeconds !== undefined ||
        service.healthCheck?.timeoutSeconds !== undefined ||
        service.healthCheck?.retries !== undefined ||
        service.healthCheck?.method !== undefined ||
        service.healthCheck?.scheme !== undefined ||
        service.healthCheck?.port !== undefined ||
        service.healthCheck?.startPeriodSeconds !== undefined ||
        service.healthCheck?.expectedStatus !== undefined ||
        service.healthCheck?.command !== undefined
    )
}

function needsRuntimeSave(service: ConfigService): boolean {
    return (
        service.autoSleep !== undefined ||
        service.autoscaling !== undefined ||
        service.securityScan !== undefined
    )
}

function hasWritableServiceChanges(planned: PlanEntry | undefined): boolean {
    return (
        planned?.action === 'update' &&
        planned.fields.some((field) => field.path !== 'group')
    )
}

function hasRuntimeChanges(planned: PlanEntry | undefined): boolean {
    return (
        planned?.action === 'update' &&
        planned.fields.some(
            (field) =>
                field.path.startsWith('autoSleep.') ||
                field.path.startsWith('autoscaling.') ||
                field.path.startsWith('securityScan.')
        )
    )
}

function runtimeSaveInput(service: ConfigService): ConfigRuntimeSaveInput {
    return {
        builderConfig: {
            ...(service.autoSleep === undefined
                ? {}
                : { autoSleep: service.autoSleep }),
            ...(service.autoscaling === undefined
                ? {}
                : { autoscaling: service.autoscaling }),
            ...(service.securityScan === undefined
                ? {}
                : { securityScan: service.securityScan }),
        },
    }
}

function applied(
    result: AppliedChange[],
    plan: ConfigPlan,
    path: string,
    fallback: {
        entity: AppliedChange['entity']
        action: AppliedChange['action']
        name: string
        project: string
        group?: string
    }
): void {
    const planned = planEntryFor(plan, path)
    result.push({
        entity: planned?.entity ?? fallback.entity,
        action:
            planned?.action === 'create'
                ? 'create'
                : planned?.action === 'update'
                  ? 'update'
                  : fallback.action,
        path,
        name: planned?.name ?? fallback.name,
        project: planned?.project ?? fallback.project,
        ...(planned?.group === undefined && fallback.group === undefined
            ? {}
            : { group: planned?.group ?? fallback.group }),
    })
}

async function applyVariables(options: {
    readonly backend: ConfigApplyBackend
    readonly plan: ConfigPlan
    readonly service: ConfigService
    readonly path: string
    readonly serviceId: string
    readonly projectId: string
    readonly projectName: string
    readonly environment: string
    readonly current: CurrentService | undefined
    readonly environmentId: string | undefined
    readonly applied: AppliedChange[]
}): Promise<void> {
    if (
        options.service.environmentVariables === undefined ||
        options.service.environmentVariables.length === 0
    ) {
        return
    }
    const environmentId =
        options.environmentId ??
        (
            await call(options.path, 'resolve the target environment', () =>
                options.backend.resolveEnvironment(
                    options.projectId,
                    options.environment
                )
            )
        )?.id
    if (environmentId === undefined) {
        throw new ConfigApplyError(
            options.path,
            `environment "${options.environment}" does not exist; service variables were not written`
        )
    }

    const existing = new Map(
        (
            options.current?.environmentVariables ??
            (await call(options.path, 'list service variables', () =>
                options.backend.listVariables(options.serviceId, environmentId)
            ))
        ).map((variable) => [variable.key, variable])
    )

    for (const variable of options.service.environmentVariables) {
        const path = `${options.path}.environmentVariables.${variable.key}`
        const planned = planEntryFor(options.plan, path)
        if (planned?.action === 'no-op') continue
        const current = existing.get(variable.key)
        if (current === undefined || planned?.action === 'create') {
            await call(path, 'create the service variable', () =>
                options.backend.createVariable(
                    options.serviceId,
                    environmentId,
                    {
                        key: variable.key,
                        value: variable.value,
                        isSecret: variable.secret,
                    }
                )
            )
            applied(options.applied, options.plan, path, {
                entity: 'environment-variable',
                action: 'create',
                name: variable.key,
                project: options.projectName,
            })
            continue
        }
        await call(path, 'update the service variable', () =>
            options.backend.updateVariable(
                options.serviceId,
                environmentId,
                current.id,
                {
                    value: variable.value,
                    isSecret: variable.secret,
                }
            )
        )
        applied(options.applied, options.plan, path, {
            entity: 'environment-variable',
            action: 'update',
            name: variable.key,
            project: options.projectName,
        })
    }
}

/**
 * Apply a validated, normalized file to the platform.
 *
 * Order is project → group (parent first) → service → service variable. A
 * blocked plan fails before the first write. A backend failure stops at that
 * path; later entities are untouched. Delete candidates are returned as
 * `skipped` and the backend interface has no delete method at all.
 */
export async function applyConfig(
    desired: DeployerConfig,
    current: CurrentConfig,
    backend: ConfigApplyBackend,
    options: ApplyOptions
): Promise<ApplyResult> {
    const plan = planConfig(desired, current)
    const blocked = plan.entries.filter((item) => item.blocked.length > 0)
    if (blocked.length > 0) throw new ConfigApplyBlockedError(blocked)

    const appliedChanges: AppliedChange[] = []
    const projectIds = new Map<string, string>()
    const rootGroupIds = new Map<string, string>()
    const groupIds = new Map<string, Map<string, string>>()
    const createdProjects: string[] = []
    const currentProjects = new Map(
        current.projects.map((project) => [project.name, project])
    )
    let syncProjectIndex: number | undefined

    // ── projects ────────────────────────────────────────────────────────────
    for (const [projectIndex, project] of desired.projects.entries()) {
        const path = projectPath(projectIndex)
        const existing = currentProjects.get(project.name)
        if (existing === undefined) {
            syncProjectIndex ??= projectIndex
            const created = await call(path, 'create the project', () =>
                backend.createProject({
                    name: project.name,
                    ...(project.description === undefined
                        ? {}
                        : { description: project.description }),
                })
            )
            projectIds.set(project.name, created.id)
            createdProjects.push(created.id)
            applied(appliedChanges, plan, path, {
                entity: 'project',
                action: 'create',
                name: project.name,
                project: project.name,
            })
            continue
        }
        projectIds.set(project.name, existing.id)
        if (
            existing.rootGroupId !== undefined &&
            existing.rootGroupId !== null
        ) {
            rootGroupIds.set(project.name, existing.rootGroupId)
        } else {
            syncProjectIndex ??= projectIndex
        }
    }

    // A new project has no tree group until the BFF syncs the tree. Sync is
    // idempotent and is also the recovery path for an existing project whose
    // project group is missing.
    if (
        createdProjects.length > 0 ||
        desired.projects.some((project) => {
            const existing = currentProjects.get(project.name)
            return (
                existing !== undefined &&
                (existing.rootGroupId === undefined ||
                    existing.rootGroupId === null)
            )
        })
    ) {
        const groups = await call(
            projectPath(syncProjectIndex ?? 0),
            'sync the group tree',
            () => backend.syncGroups()
        )
        for (const project of desired.projects) {
            const id = projectIds.get(project.name)
            if (id === undefined) continue
            const root = groups.find((group) => group.projectId === id)
            if (root !== undefined) rootGroupIds.set(project.name, root.id)
        }
    }

    for (const [projectIndex, project] of desired.projects.entries()) {
        const projectId = projectIds.get(project.name)
        if (projectId === undefined) {
            throw new ConfigApplyError(
                projectPath(projectIndex),
                'the project id is missing after create'
            )
        }
        const rootGroupId = rootGroupIds.get(project.name)
        if (rootGroupId === undefined) {
            throw new ConfigApplyError(
                projectPath(projectIndex),
                'the platform did not return the project root group'
            )
        }
        const existingGroups = new Map(
            (currentProjects.get(project.name)?.groups ?? [])
                .filter((group) => group.id !== rootGroupId)
                .map((group) => [group.name, group])
        )
        const ids = new Map<string, string>()

        // ── groups, parent first (normalizeConfig ordered them) ────────────
        for (const [groupIndex, group] of project.groups.entries()) {
            const path = groupPath(projectIndex, groupIndex)
            const parentId =
                group.parent === undefined || group.parent === null
                    ? rootGroupId
                    : ids.get(group.parent)
            if (parentId === undefined) {
                throw new ConfigApplyError(
                    path,
                    `parent group "${group.parent ?? ''}" was not created first`
                )
            }
            const existing = existingGroups.get(group.name)
            if (existing === undefined) {
                const created = await call(path, 'create the group', () =>
                    backend.createGroup({
                        parentId,
                        name: group.name,
                        ...(group.description === undefined ||
                        group.description === null
                            ? {}
                            : { description: group.description }),
                    })
                )
                ids.set(group.name, created.id)
                applied(appliedChanges, plan, path, {
                    entity: 'group',
                    action: 'create',
                    name: group.name,
                    project: project.name,
                    group: group.name,
                })
                continue
            }
            ids.set(group.name, existing.id)
            const planned = planEntryFor(plan, path)
            if (planned?.action !== 'update') continue
            await call(path, 'update the group', () =>
                backend.updateGroup(existing.id, {
                    parentId,
                    ...(group.description === undefined
                        ? {}
                        : { description: group.description }),
                })
            )
            applied(appliedChanges, plan, path, {
                entity: 'group',
                action: 'update',
                name: group.name,
                project: project.name,
                group: group.name,
            })
        }
        groupIds.set(project.name, ids)

        const existingServices = new Map(
            (currentProjects.get(project.name)?.services ?? []).map(
                (service) => [service.name, service]
            )
        )

        // ── services ───────────────────────────────────────────────────────
        for (const [groupIndex, group] of project.groups.entries()) {
            const groupId = ids.get(group.name)
            if (groupId === undefined) {
                throw new ConfigApplyError(
                    groupPath(projectIndex, groupIndex),
                    'the group id is missing after create'
                )
            }
            for (const [serviceIndex, service] of group.services.entries()) {
                const path = servicePath(projectIndex, groupIndex, serviceIndex)
                const existing = existingServices.get(service.name)
                if (existing === undefined) {
                    const created = await call(path, 'create the service', () =>
                        backend.createService(
                            buildCreateInput(service, groupId)
                        )
                    )
                    if (needsPostCreateUpdate(service)) {
                        await call(path, 'update the new service', () =>
                            backend.updateService(
                                created.id,
                                buildUpdateInput(service, undefined)
                            )
                        )
                    }
                    if (needsRuntimeSave(service)) {
                        await call(
                            path,
                            'save the service runtime policy',
                            () =>
                                backend.saveRuntime(
                                    created.id,
                                    runtimeSaveInput(service)
                                )
                        )
                    }
                    applied(appliedChanges, plan, path, {
                        entity: 'service',
                        action: 'create',
                        name: service.name,
                        project: project.name,
                        group: group.name,
                    })
                    await applyVariables({
                        backend,
                        plan,
                        service,
                        path,
                        serviceId: created.id,
                        projectId,
                        projectName: project.name,
                        environment: options.environment,
                        current: undefined,
                        environmentId: undefined,
                        applied: appliedChanges,
                    })
                    continue
                }

                const planned = planEntryFor(plan, path)
                if (hasWritableServiceChanges(planned)) {
                    await call(path, 'update the service', () =>
                        backend.updateService(
                            existing.id,
                            buildUpdateInput(service, existing)
                        )
                    )
                    applied(appliedChanges, plan, path, {
                        entity: 'service',
                        action: 'update',
                        name: service.name,
                        project: project.name,
                        group: group.name,
                    })
                }
                if (existing.groupId !== groupId) {
                    await call(path, 'move the service to its group', () =>
                        backend.moveService(existing.id, groupId)
                    )
                }
                if (hasRuntimeChanges(planned)) {
                    await call(path, 'save the service runtime policy', () =>
                        backend.saveRuntime(
                            existing.id,
                            runtimeSaveInput(service)
                        )
                    )
                }
                await applyVariables({
                    backend,
                    plan,
                    service,
                    path,
                    serviceId: existing.id,
                    projectId,
                    projectName: project.name,
                    environment: options.environment,
                    current: existing,
                    environmentId: undefined,
                    applied: appliedChanges,
                })
            }
        }
    }

    const skipped: SkippedChange[] = plan.entries
        .filter((item) => item.action === 'delete-candidate')
        .map((item) => ({
            entity: item.entity,
            path: item.path,
            name: item.name,
            project: item.project,
            reason: 'delete candidates are reported only; apply never deletes',
        }))

    return { applied: appliedChanges, skipped, plan }
}

export function renderApplyResult(result: ApplyResult): string {
    const lines: string[] = []
    const creates = result.applied.filter(
        (change) => change.action === 'create'
    ).length
    const updates = result.applied.length - creates
    if (result.applied.length === 0) {
        lines.push('No changes applied.')
    } else {
        lines.push(
            `Applied ${String(result.applied.length)} change(s): ${String(creates)} create, ${String(updates)} update.`
        )
        for (const change of result.applied) {
            lines.push(`  ${change.action.toUpperCase()} ${change.path}`)
        }
    }
    if (result.skipped.length > 0) {
        lines.push(
            `Skipped ${String(result.skipped.length)} delete candidate(s); apply never deletes.`
        )
        for (const change of result.skipped) {
            lines.push(`  DELETE-CANDIDATE ${change.path}`)
        }
    }
    return lines.join('\n')
}
