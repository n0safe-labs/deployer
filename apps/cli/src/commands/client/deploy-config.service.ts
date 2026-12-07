import { readFile } from 'node:fs/promises'

import { Context, Effect } from 'effect'

import {
    applyConfig,
    ConfigApplyBlockedError,
    ConfigApplyError,
    ConfigValidationError,
    formatConfigIssues,
    normalizeConfig,
    parseDeployerConfig,
    planConfig,
    renderApplyResult,
    renderPlan,
} from '@deployer/deployer-config'
import type {
    ApplyResult,
    ConfigApplyBackend,
    ConfigPlan,
    ConfigService,
    CurrentConfig,
    CurrentEnvironmentVariable,
    CurrentGroup,
    CurrentProject,
    CurrentService,
} from '@deployer/deployer-config'

import { BffClient } from '../../client/bff-client'
import { CliError } from '../../runtime/errors'

import type { BffEffectClient } from '../../client/bff-client'
import type { CredentialStore } from '../../client/credential-store'
import type { CommandResult } from '../../runtime/cli-output'
import type { CommandError } from '../../runtime/effect-command'

export type DeployConfigPlanOptions = {
    readonly file: string
    readonly environment: string
}

export type DeployConfigApplyOptions = DeployConfigPlanOptions & {
    readonly yes: boolean
    readonly confirm: (plan: ConfigPlan) => Promise<boolean>
}

export type DeployConfigCommandServiceShape = {
    readonly plan: (
        options: DeployConfigPlanOptions
    ) => Effect.Effect<
        CommandResult<ConfigPlan>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly apply: (
        options: DeployConfigApplyOptions
    ) => Effect.Effect<
        CommandResult<ApplyResult>,
        CommandError,
        BffClient | CredentialStore
    >
}

function invalidConfig(error: ConfigValidationError): CliError {
    return new CliError({
        code: 'INVALID_CONFIG',
        exitCode: 2,
        reason: error.message,
        details: { issues: error.issues },
        hint: formatConfigIssues(error.issues),
    })
}

function readDesiredConfig(
    file: string
): Effect.Effect<ReturnType<typeof normalizeConfig>, CliError> {
    return Effect.tryPromise({
        try: async () => {
            const text = await readFile(file, 'utf8')
            return normalizeConfig(parseDeployerConfig(text))
        },
        catch: (error: unknown) => {
            if (error instanceof ConfigValidationError)
                return invalidConfig(error)
            return new CliError({
                code: 'CONFIG_FILE',
                exitCode: 1,
                reason:
                    error instanceof Error
                        ? `could not read ${file}: ${error.message}`
                        : `could not read ${file}`,
                cause: error,
            })
        },
    })
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function groupsForProject(
    groups: readonly {
        id: string
        parentId: string | null
        name: string
        slug: string
        description: string | null
        projectId: string | null
        reserved: boolean
    }[],
    projectId: string
): CurrentGroup[] {
    const root = groups.find((group) => group.projectId === projectId)
    if (root === undefined) return []
    const children = new Map<string, (typeof groups)[number][]>()
    for (const group of groups) {
        if (group.parentId === null) continue
        const list = children.get(group.parentId) ?? []
        list.push(group)
        children.set(group.parentId, list)
    }
    const selected: CurrentGroup[] = []
    const queue = [root]
    while (queue.length > 0) {
        const group = queue.shift()
        if (group === undefined) continue
        selected.push({
            id: group.id,
            name: group.name,
            parentId: group.parentId,
            description: group.description,
            projectId: group.projectId,
            reserved: group.reserved,
        })
        queue.push(...(children.get(group.id) ?? []))
    }
    return selected
}

function currentSource(service: {
    providerId: string
    image: string | null
    sourceUrl: string | null
    branch: string | null
    providerConfig: Record<string, unknown> | null
}): CurrentService['source'] {
    const config = service.providerConfig ?? {}
    const image =
        typeof config.image === 'string' && config.image !== ''
            ? config.image
            : service.image
    if (service.providerId === 'container-registry' || image !== null) {
        return image === null || image === ''
            ? undefined
            : { type: 'image', image }
    }
    const repository =
        typeof config.sourceUrl === 'string' && config.sourceUrl !== ''
            ? config.sourceUrl
            : (service.sourceUrl ?? '')
    if (repository === '') return undefined
    return {
        type: 'git',
        repository,
        ...(typeof config.providerAppId === 'string' &&
        config.providerAppId !== ''
            ? { providerAppId: config.providerAppId }
            : {}),
        ...(typeof config.branch === 'string' && config.branch !== ''
            ? { branch: config.branch }
            : service.branch === null || service.branch === ''
              ? {}
              : { branch: service.branch }),
        ...(typeof config.dockerfilePath === 'string' &&
        config.dockerfilePath !== ''
            ? { dockerfilePath: config.dockerfilePath }
            : {}),
    }
}

const builderValues = new Set([
    'auto',
    'dockerfile',
    'static',
    'compose',
    'nixpacks',
    'railpack',
    'buildpack',
])

function currentBuilder(service: {
    builderId: string
    providerConfig: Record<string, unknown> | null
    builderConfig: Record<string, unknown> | null
}): ConfigService['builder'] | undefined {
    const builderConfig = service.builderConfig ?? {}
    const explicit = builderConfig.builder
    if (typeof explicit === 'string' && builderValues.has(explicit)) {
        return explicit as ConfigService['builder']
    }
    if (service.builderId === 'static') return 'static'
    if (service.builderId === 'compose') return 'compose'
    if (
        typeof service.providerConfig?.dockerfilePath === 'string' &&
        service.providerConfig.dockerfilePath !== ''
    ) {
        return 'dockerfile'
    }
    return 'auto'
}

function currentStrategy(
    builderConfig: Record<string, unknown> | null
): CurrentService['strategy'] {
    const config = builderConfig ?? {}
    const mode = config.strategy
    if (
        mode !== 'rolling' &&
        mode !== 'recreate' &&
        mode !== 'blue-green' &&
        mode !== 'canary'
    ) {
        return undefined
    }
    const options = isRecord(config.strategyOptions)
        ? config.strategyOptions
        : {}
    const perEnvironment = isRecord(config.environmentStrategies)
        ? config.environmentStrategies
        : undefined
    return {
        mode,
        ...(typeof options.progressDeadlineSeconds === 'number'
            ? { progressDeadlineSeconds: options.progressDeadlineSeconds }
            : {}),
        ...(typeof options.drainSeconds === 'number'
            ? { drainSeconds: options.drainSeconds }
            : {}),
        ...(typeof options.canaryPauseSeconds === 'number'
            ? { canaryPauseSeconds: options.canaryPauseSeconds }
            : {}),
        ...(typeof options.canaryWeight === 'number'
            ? { canaryWeight: options.canaryWeight }
            : {}),
        ...(typeof options.maxUnavailable === 'number'
            ? { maxUnavailable: options.maxUnavailable }
            : {}),
        ...(typeof options.maxSurge === 'number'
            ? { maxSurge: options.maxSurge }
            : {}),
        ...(perEnvironment === undefined
            ? {}
            : {
                  perEnvironment: Object.fromEntries(
                      Object.entries(perEnvironment).filter(
                          (
                              entry
                          ): entry is [
                              string,
                              NonNullable<ConfigService['strategy']>['mode'],
                          ] =>
                              entry[1] === 'rolling' ||
                              entry[1] === 'recreate' ||
                              entry[1] === 'blue-green' ||
                              entry[1] === 'canary'
                      )
                  ),
              }),
    }
}

function currentRuntimeObject(
    builderConfig: Record<string, unknown> | null,
    key: 'autoSleep' | 'autoscaling' | 'securityScan'
): Record<string, unknown> | undefined {
    const value = builderConfig?.[key]
    return isRecord(value) ? value : undefined
}

function currentService(
    view: {
        service: {
            id: string
            name: string
            description: string | null
            type: string
            providerId: string
            builderId: string
            port: number | null
            image: string | null
            sourceUrl: string | null
            branch: string | null
            providerConfig: Record<string, unknown> | null
            builderConfig: Record<string, unknown> | null
            replicas: number
            resourceLimits: Record<string, unknown> | null
            healthCheckPath: string | null
            healthCheckInterval: number | null
            healthCheckTimeout: number | null
            healthCheckRetries: number | null
            healthCheckMethod: 'GET' | 'HEAD' | 'POST' | null
            healthCheckScheme: 'http' | 'https' | null
            healthCheckPort: number | null
            healthCheckStartPeriod: number | null
            healthCheckExpectedStatus: number | null
            healthCheckCommand: string | null
        }
    },
    extras: {
        readonly groupId?: string
        readonly groupName?: string
        readonly environmentVariables?: readonly CurrentEnvironmentVariable[]
    }
): CurrentService {
    const service = view.service
    const builderConfig = service.builderConfig
    const resources = service.resourceLimits
    const health =
        service.healthCheckPath === null &&
        service.healthCheckInterval === null &&
        service.healthCheckTimeout === null &&
        service.healthCheckRetries === null &&
        service.healthCheckMethod === null &&
        service.healthCheckScheme === null &&
        service.healthCheckPort === null &&
        service.healthCheckStartPeriod === null &&
        service.healthCheckExpectedStatus === null &&
        service.healthCheckCommand === null
            ? undefined
            : {
                  ...(service.healthCheckPath === null
                      ? {}
                      : { path: service.healthCheckPath }),
                  ...(service.healthCheckInterval === null
                      ? {}
                      : { intervalSeconds: service.healthCheckInterval }),
                  ...(service.healthCheckTimeout === null
                      ? {}
                      : { timeoutSeconds: service.healthCheckTimeout }),
                  ...(service.healthCheckRetries === null
                      ? {}
                      : { retries: service.healthCheckRetries }),
                  ...(service.healthCheckMethod === null
                      ? {}
                      : { method: service.healthCheckMethod }),
                  ...(service.healthCheckScheme === null
                      ? {}
                      : { scheme: service.healthCheckScheme }),
                  ...(service.healthCheckPort === null
                      ? {}
                      : { port: service.healthCheckPort }),
                  ...(service.healthCheckStartPeriod === null
                      ? {}
                      : {
                            startPeriodSeconds: service.healthCheckStartPeriod,
                        }),
                  ...(service.healthCheckExpectedStatus === null
                      ? {}
                      : {
                            expectedStatus: service.healthCheckExpectedStatus,
                        }),
                  ...(service.healthCheckCommand === null
                      ? {}
                      : { command: service.healthCheckCommand }),
              }
    const autoSleep = currentRuntimeObject(builderConfig, 'autoSleep')
    const autoscaling = currentRuntimeObject(builderConfig, 'autoscaling')
    const securityScan = currentRuntimeObject(builderConfig, 'securityScan')
    return {
        id: service.id,
        name: service.name,
        ...(extras.groupId === undefined ? {} : { groupId: extras.groupId }),
        ...(extras.groupName === undefined
            ? {}
            : { groupName: extras.groupName }),
        description: service.description,
        kind: service.type,
        ...(currentSource(service) === undefined
            ? {}
            : { source: currentSource(service) }),
        ...(currentBuilder(service) === undefined
            ? {}
            : { builder: currentBuilder(service) }),
        ...(service.port === null ? {} : { port: service.port }),
        replicas: service.replicas,
        ...(resources === null ? {} : { resources: resources }),
        ...(health === undefined ? {} : { healthCheck: health }),
        ...(currentStrategy(builderConfig) === undefined
            ? {}
            : { strategy: currentStrategy(builderConfig) }),
        ...(autoSleep === undefined
            ? {}
            : { autoSleep: autoSleep as CurrentService['autoSleep'] }),
        ...(autoscaling === undefined
            ? {}
            : { autoscaling: autoscaling as CurrentService['autoscaling'] }),
        ...(securityScan === undefined
            ? {}
            : { securityScan: securityScan as CurrentService['securityScan'] }),
        ...(extras.environmentVariables === undefined
            ? {}
            : { environmentVariables: extras.environmentVariables }),
    }
}

function listAllProjects(
    client: BffEffectClient
): Effect.Effect<readonly { id: string; name: string }[], CommandError> {
    return Effect.gen(function* () {
        const projects: { id: string; name: string }[] = []
        let offset = 0
        for (;;) {
            const page = yield* client.projects.list({
                query: { limit: 100, offset },
            })
            projects.push(
                ...page.items.map((project) => ({
                    id: project.id,
                    name: project.name,
                }))
            )
            offset += page.items.length
            if (offset >= page.total || page.items.length === 0) break
        }
        return projects
    })
}

function loadCurrentConfig(
    client: BffEffectClient,
    environmentName: string
): Effect.Effect<CurrentConfig, CommandError> {
    return Effect.gen(function* () {
        const projects = yield* listAllProjects(client)
        const tree = yield* client.groups.tree({})
        const current: CurrentProject[] = []

        for (const project of projects) {
            const detail = yield* client.projects.get({
                params: { projectId: project.id },
            })
            const groups = groupsForProject(tree.groups, project.id)
            const root = groups.find((group) => group.projectId === project.id)
            const groupById = new Map(groups.map((group) => [group.id, group]))
            const serviceGroup = new Map(
                tree.services.map((service) => [service.id, service.groupId])
            )
            const services: CurrentService[] = []
            for (const row of detail.services) {
                const view = yield* client.services.get({
                    params: { serviceId: row.id },
                })
                const groupId = serviceGroup.get(row.id) ?? undefined
                const groupName =
                    groupId === undefined
                        ? undefined
                        : groupById.get(groupId)?.name
                const environment = detail.environments.find(
                    (candidate) =>
                        candidate.name === environmentName ||
                        candidate.slug === environmentName ||
                        candidate.id === environmentName
                )
                let variables: CurrentEnvironmentVariable[] | undefined
                if (environment !== undefined) {
                    const viewVariables = yield* client.services.variables({
                        params: {
                            serviceId: row.id,
                            environmentId: environment.id,
                        },
                    })
                    variables = viewVariables.variables
                        .filter((variable) => variable.serviceId === row.id)
                        .map((variable) => ({
                            id: variable.id,
                            key: variable.key,
                            value: variable.value,
                            isSecret: variable.isSecret,
                            hasValue: variable.hasValue,
                        }))
                }
                services.push(
                    currentService(view, {
                        ...(groupId === undefined ? {} : { groupId }),
                        ...(groupName === undefined ? {} : { groupName }),
                        ...(variables === undefined
                            ? {}
                            : { environmentVariables: variables }),
                    })
                )
            }
            current.push({
                id: project.id,
                name: project.name,
                description: detail.project.description,
                rootGroupId: root?.id ?? null,
                groups,
                services,
            })
        }
        return { projects: current, environment: environmentName }
    })
}

function toBackend(client: BffEffectClient): ConfigApplyBackend {
    const run = <A>(effect: Effect.Effect<A, unknown>): Promise<A> =>
        Effect.runPromise(effect)
    return {
        createProject: (input) =>
            run(client.projects.create(input)).then((created) => ({
                id: created.id,
            })),
        syncGroups: () =>
            run(client.groups.sync({})).then((tree) =>
                tree.groups.map((group) => ({
                    id: group.id,
                    name: group.name,
                    parentId: group.parentId,
                    description: group.description,
                    projectId: group.projectId,
                    reserved: group.reserved,
                }))
            ),
        createGroup: (input) =>
            run(client.groups.create(input)).then((group) => ({
                id: group.id,
            })),
        updateGroup: (id, input) =>
            run(
                client.groups.update({
                    params: { groupId: id },
                    body: input,
                })
            ).then(() => undefined),
        createService: (input) =>
            run(client.services.create(input)).then((created) => ({
                id: created.id,
            })),
        updateService: (id, input) =>
            run(
                client.services.update({
                    params: { serviceId: id },
                    body: input,
                })
            ).then(() => undefined),
        moveService: (serviceId, groupId) =>
            run(client.groups.moveService({ serviceId, groupId })).then(
                () => undefined
            ),
        saveRuntime: (serviceId, input) => {
            const { autoscaling, ...builderConfig } = input.builderConfig
            return run(
                client.serviceRuntime.save({
                    params: { serviceId },
                    body: {
                        builderConfig: {
                            ...builderConfig,
                            ...(autoscaling === undefined
                                ? {}
                                : {
                                      autoscaling: {
                                          ...autoscaling,
                                          targetCpuPercent:
                                              autoscaling.targetCpuPercent ??
                                              null,
                                          targetMemoryPercent:
                                              autoscaling.targetMemoryPercent ??
                                              null,
                                      },
                                  }),
                        },
                    },
                })
            ).then(() => undefined)
        },
        resolveEnvironment: (projectId, name) =>
            run(client.projects.get({ params: { projectId } })).then(
                (detail) => {
                    const environment = detail.environments.find(
                        (candidate) =>
                            candidate.name === name ||
                            candidate.slug === name ||
                            candidate.id === name
                    )
                    return environment === undefined
                        ? null
                        : { id: environment.id }
                }
            ),
        listVariables: (serviceId, environmentId) =>
            run(
                client.services.variables({
                    params: { serviceId, environmentId },
                })
            ).then((view) =>
                view.variables
                    .filter((variable) => variable.serviceId === serviceId)
                    .map((variable) => ({
                        id: variable.id,
                        key: variable.key,
                        value: variable.value,
                        isSecret: variable.isSecret,
                        hasValue: variable.hasValue,
                    }))
            ),
        createVariable: (serviceId, environmentId, input) =>
            run(
                client.services.createVariable({
                    params: { serviceId, environmentId },
                    body: input,
                })
            ).then(() => undefined),
        updateVariable: (serviceId, environmentId, variableId, input) =>
            run(
                client.services.updateVariable({
                    params: { serviceId, environmentId, variableId },
                    body: input,
                })
            ).then(() => undefined),
    }
}

function configApplyFailure(error: unknown): CliError {
    if (error instanceof ConfigApplyBlockedError) {
        return new CliError({
            code: 'CONFIG_BLOCKED',
            exitCode: 1,
            reason: error.message,
            details: { entries: error.entries },
            hint: 'Fix the blocked fields before applying; apply writes nothing when the plan is blocked.',
        })
    }
    if (error instanceof ConfigApplyError) {
        return new CliError({
            code: 'APPLY_FAILED',
            exitCode: 1,
            reason: error.message,
            details: { path: error.path },
            hint: 'Nothing after this path was applied. Re-run `deployer plan` to see the remaining diff.',
            cause: error.cause,
        })
    }
    return new CliError({
        code: 'APPLY_FAILED',
        exitCode: 1,
        reason: error instanceof Error ? error.message : String(error),
        cause: error,
    })
}

class DeployConfigCommandServiceImpl implements DeployConfigCommandServiceShape {
    plan(
        options: DeployConfigPlanOptions
    ): ReturnType<DeployConfigCommandServiceShape['plan']> {
        return Effect.gen(function* () {
            const desired = yield* readDesiredConfig(options.file)
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const current = yield* loadCurrentConfig(
                client,
                options.environment
            )
            const plan = planConfig(desired, current)
            return { data: plan, human: renderPlan(plan) }
        }).pipe(Effect.withSpan('cli.plan'))
    }

    apply(
        options: DeployConfigApplyOptions
    ): ReturnType<DeployConfigCommandServiceShape['apply']> {
        return Effect.gen(function* () {
            const desired = yield* readDesiredConfig(options.file)
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const current = yield* loadCurrentConfig(
                client,
                options.environment
            )
            const plan = planConfig(desired, current)
            if (plan.summary.blocked > 0) {
                const blocked = plan.entries.filter(
                    (entry) => entry.blocked.length > 0
                )
                return yield* new CliError({
                    code: 'CONFIG_BLOCKED',
                    exitCode: 1,
                    reason:
                        blocked[0] === undefined
                            ? 'the plan has blocked changes'
                            : `${blocked[0].path}: ${blocked[0].blocked[0] ?? 'blocked'}`,
                    details: { entries: blocked },
                    hint: 'Fix the blocked fields before applying; apply writes nothing when the plan is blocked.',
                })
            }
            if (!options.yes) {
                const accepted = yield* Effect.promise(() =>
                    options.confirm(plan)
                )
                if (!accepted) {
                    return yield* new CliError({
                        code: 'APPLY_CANCELLED',
                        exitCode: 1,
                        reason: 'apply cancelled',
                        hint: 'Run `deployer plan` to review, then apply with --yes.',
                    })
                }
            }
            if (plan.summary.create === 0 && plan.summary.update === 0) {
                const result: ApplyResult = {
                    applied: [],
                    skipped: plan.entries
                        .filter((entry) => entry.action === 'delete-candidate')
                        .map((entry) => ({
                            entity: entry.entity,
                            path: entry.path,
                            name: entry.name,
                            project: entry.project,
                            reason: 'delete candidates are reported only; apply never deletes',
                        })),
                    plan,
                }
                return {
                    data: result,
                    human: renderApplyResult(result),
                }
            }
            const result = yield* Effect.tryPromise({
                try: () =>
                    applyConfig(desired, current, toBackend(client), {
                        environment: options.environment,
                    }),
                catch: configApplyFailure,
            })
            return { data: result, human: renderApplyResult(result) }
        }).pipe(Effect.withSpan('cli.apply'))
    }
}

export class DeployConfigCommandService extends Context.Service<
    DeployConfigCommandService,
    DeployConfigCommandServiceShape
>()('cli/commands/DeployConfigCommandService') {
    static readonly live = DeployConfigCommandServiceImpl
}
