import { Context, Effect } from 'effect'

import type {
    ServiceBuildOverview,
    ServiceBuildOverviewSource,
    ServiceBuildRun,
    ServiceBuildRuns,
    ServiceBuildSaveInput,
    ServiceBuildSaved,
    ServiceBuildTrigger,
    ServiceBuildTriggerPatchInput,
    ServiceBuildTriggerWriteInput,
} from '@deployer/bff-contracts'
import { projectContract } from '@deployer/project-contracts'
import { deploymentContract } from '@deployer/runtime-contracts'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { ProjectServiceNotFoundError } from '../../projects/projects.errors'
import { ProjectsWriteService } from '../../projects/services/projects-write.service'
import { attempt, newOutcomes } from '../../settings/read-outcome'
import { ServiceBuildClientsPort } from '../service-build.clients.port'
import {
    toServiceBuildRun,
    toServiceBuildService,
    toServiceBuildSettings,
    toServiceBuildTrigger,
} from '../service-build.mappers'

function recordOf(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? { ...(value as Record<string, unknown>) }
        : {}
}

/** The owner's `pathConditions` object, built only when the input names one of its members. */
function rulePathConditions(input: ServiceBuildTriggerWriteInput): {
    include: string[]
    exclude: string[]
    requireAll: boolean
} | null {
    if (
        input.watchPaths === undefined &&
        input.excludePaths === undefined &&
        input.requireAllPaths === undefined
    ) {
        return null
    }
    const include = input.watchPaths ?? []
    const exclude = input.excludePaths ?? []
    const requireAll = input.requireAllPaths ?? false
    // An empty object is not "no filter": `include: []` matches nothing. No
    // restriction is the owner's null/absent object.
    if (include.length === 0 && exclude.length === 0 && !requireAll) return null
    return { include, exclude, requireAll }
}

/**
 * The service build screen: the saved settings, the project's deployment rules and the
 * service's real build/release history.
 *
 * ── WHY THE HISTORY IS A SEPARATE READ ─────────────────────────────────────
 * A dead runtime must not blank the settings form, and a slow deployment page must not
 * delay the save. The screen loads them independently; each names its own failure.
 *
 * ── WHY THE TRIGGERS ARE `notChecked`/`denied` ──────────────────────────────
 * The service row is required (the screen edits it), but deployment rules are a
 * second read. A refused or unreachable project service leaves `triggers` empty and
 * records which kind of failure it was, so the screen never draws "no rules" for a
 * read that did not happen.
 *
 * ── WHY THERE IS NO CACHE PROCEDURE ────────────────────────────────────────
 * The runtime seeds a build cache from earlier images, but its contract exposes neither
 * a cache reading nor a clear operation. The screen says "Not reported" and disables the
 * action instead of pretending a store exists.
 */
class ServiceBuildServiceImpl {
    overview(serviceId: string) {
        return Effect.gen(function* () {
            const clients = yield* ServiceBuildClientsPort
            const reads = yield* ScreenReadService
            const projects = clients.effectFor('project', projectContract)

            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const outcomes = newOutcomes<ServiceBuildOverviewSource>()
            const rules = yield* attempt(
                outcomes,
                'triggers',
                projects.listDeploymentRules({
                    params: { id: service.projectId },
                })
            )

            const overview: ServiceBuildOverview = {
                service: toServiceBuildService(service),
                build: toServiceBuildSettings(service),
                triggers:
                    rules === null
                        ? []
                        : rules.rules.map(toServiceBuildTrigger),
                notChecked: [...outcomes.notChecked].sort(),
                denied: [...outcomes.denied].sort(),
            }
            return overview
        })
    }

    /**
     * The project behind a service, or the typed not-found every service screen
     * already renders. Deployment rules are project-owned, so the project id is
     * resolved from the service row rather than trusted from the client.
     */
    private projectIdOf(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }
            return service.projectId
        })
    }

    triggers(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const projectId = yield* this.projectIdOf(serviceId)
            const clients = yield* ServiceBuildClientsPort
            const projects = clients.effectFor('project', projectContract)
            const rules = yield* projects.listDeploymentRules({
                params: { id: projectId },
            })
            const triggers: ServiceBuildTrigger[] = rules.rules.map(
                toServiceBuildTrigger
            )
            return { triggers }
        })
    }

    createTrigger(serviceId: string, input: ServiceBuildTriggerWriteInput) {
        return Effect.gen({ self: this }, function* () {
            const projectId = yield* this.projectIdOf(serviceId)
            const clients = yield* ServiceBuildClientsPort
            const projects = clients.effectFor('project', projectContract)
            const pathConditions = rulePathConditions(input)
            const created = yield* projects.createDeploymentRule({
                params: { id: projectId },
                body: {
                    name: input.name,
                    description: input.description ?? null,
                    priority: input.priority ?? 0,
                    isActive: input.enabled ?? true,
                    event: input.event,
                    action: input.action,
                    branchPattern: input.branchPattern ?? null,
                    tagPattern: input.tagPattern ?? null,
                    ...(pathConditions === null ? {} : { pathConditions }),
                    customCondition: input.customCondition ?? null,
                    bypassCache: input.bypassCache ?? false,
                },
            })
            return toServiceBuildTrigger(created)
        })
    }

    updateTrigger(
        serviceId: string,
        triggerId: string,
        input: ServiceBuildTriggerPatchInput
    ) {
        return Effect.gen({ self: this }, function* () {
            const projectId = yield* this.projectIdOf(serviceId)
            const clients = yield* ServiceBuildClientsPort
            const projects = clients.effectFor('project', projectContract)
            // Path conditions are one object in the owner's contract. A PATCH that
            // touches one member must merge with the stored rule, or an unset
            // exclude list would be silently wiped.
            const touchesPaths =
                input.watchPaths !== undefined ||
                input.excludePaths !== undefined ||
                input.requireAllPaths !== undefined
            const existing = touchesPaths
                ? (yield* projects.listDeploymentRules({
                      params: { id: projectId },
                  })).rules.find((rule) => rule.id === triggerId)
                : undefined
            const mergedPaths = touchesPaths
                ? {
                      include:
                          input.watchPaths ??
                          existing?.pathConditions?.include ??
                          [],
                      exclude:
                          input.excludePaths ??
                          existing?.pathConditions?.exclude ??
                          [],
                      requireAll:
                          input.requireAllPaths ??
                          existing?.pathConditions?.requireAll ??
                          false,
                  }
                : null
            // Emptying every member means "no path restriction", which the owner
            // stores as a null object — not `{ include: [] }`, which matches nothing.
            const pathConditions =
                mergedPaths !== null &&
                mergedPaths.include.length === 0 &&
                mergedPaths.exclude.length === 0 &&
                !mergedPaths.requireAll
                    ? null
                    : mergedPaths
            const updated = yield* projects.updateDeploymentRule({
                params: { id: projectId, ruleId: triggerId },
                body: {
                    ...(input.name === undefined ? {} : { name: input.name }),
                    ...(input.description === undefined
                        ? {}
                        : { description: input.description }),
                    ...(input.priority === undefined
                        ? {}
                        : { priority: input.priority }),
                    ...(input.enabled === undefined
                        ? {}
                        : { isActive: input.enabled }),
                    ...(input.event === undefined
                        ? {}
                        : { event: input.event }),
                    ...(input.action === undefined
                        ? {}
                        : { action: input.action }),
                    ...(input.branchPattern === undefined
                        ? {}
                        : { branchPattern: input.branchPattern }),
                    ...(input.tagPattern === undefined
                        ? {}
                        : { tagPattern: input.tagPattern }),
                    ...(touchesPaths ? { pathConditions } : {}),
                    ...(input.customCondition === undefined
                        ? {}
                        : { customCondition: input.customCondition }),
                    ...(input.bypassCache === undefined
                        ? {}
                        : { bypassCache: input.bypassCache }),
                },
            })
            return toServiceBuildTrigger(updated)
        })
    }

    deleteTrigger(serviceId: string, triggerId: string) {
        return Effect.gen({ self: this }, function* () {
            const projectId = yield* this.projectIdOf(serviceId)
            const clients = yield* ServiceBuildClientsPort
            const projects = clients.effectFor('project', projectContract)
            const answer = yield* projects.deleteDeploymentRule({
                params: { id: projectId, ruleId: triggerId },
            })
            return { deleted: answer.success }
        })
    }

    runs(serviceId: string, limit: number, cursor?: string) {
        return Effect.gen(function* () {
            const clients = yield* ServiceBuildClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const page = yield* deployments.list({
                query: {
                    limit,
                    offset: 0,
                    ...(cursor === undefined ? {} : { cursor }),
                    filter: {
                        serviceId: {
                            operator: 'eq' as const,
                            value: serviceId,
                        },
                    },
                },
            })
            const runs: ServiceBuildRun[] = page.data.map(toServiceBuildRun)
            return {
                runs,
                nextCursor: page.meta.nextCursor ?? null,
            } satisfies ServiceBuildRuns
        })
    }

    save(serviceId: string, input: ServiceBuildSaveInput) {
        return Effect.gen(function* () {
            const writes = yield* ProjectsWriteService

            // Only the keys the screen actually edited are sent. The project owner
            // merges them over the stored object and validates the result against the
            // provider/builder catalog.
            const providerConfig: Record<string, unknown> = {}
            if (input.rootDirectory !== undefined) {
                const root = input.rootDirectory.trim()
                providerConfig.rootPath = root === '' ? '.' : root
            }
            if (input.dockerfilePath !== undefined) {
                providerConfig.dockerfilePath = input.dockerfilePath.trim()
            }
            if (input.watchPaths !== undefined) {
                providerConfig.watchPaths = input.watchPaths
                    .map((path) => path.trim())
                    .filter(Boolean)
            }
            if (input.autoDeploy !== undefined) {
                providerConfig.autoSyncEnabled = input.autoDeploy
            }

            const builderConfig: Record<string, unknown> = {
                ...(input.buildArgs === undefined
                    ? {}
                    : { buildArgs: input.buildArgs }),
            }
            if (
                input.timeoutMinutes !== undefined ||
                input.buildCpu !== undefined ||
                input.buildMemoryMiB !== undefined
            ) {
                const reads = yield* ScreenReadService
                const current = yield* reads.findService(serviceId)
                const existingRunner = current?.builderConfig ?? null
                const existing = recordOf(
                    recordOf(existingRunner).buildResources
                )
                const resources: Record<string, unknown> = {
                    ...existing,
                }
                if (input.timeoutMinutes !== undefined) {
                    resources.timeoutSeconds = Math.round(
                        input.timeoutMinutes * 60
                    )
                }
                if (input.buildCpu !== undefined) {
                    resources.cpuCores = input.buildCpu
                }
                if (input.buildMemoryMiB !== undefined) {
                    resources.memoryMiB = input.buildMemoryMiB
                }
                builderConfig.buildResources = resources
            }

            const ack = yield* writes.updateService(serviceId, {
                ...(Object.keys(providerConfig).length === 0
                    ? {}
                    : { providerConfig }),
                ...(Object.keys(builderConfig).length === 0
                    ? {}
                    : { builderConfig }),
            })
            const saved: ServiceBuildSaved = {
                saved: ack.ok,
                message: ack.message,
            }
            return saved
        })
    }
}

export type ServiceBuildServiceShape = ServiceBuildServiceImpl

export class ServiceBuildService extends Context.Service<
    ServiceBuildService,
    ServiceBuildServiceShape
>()('bff/ServiceBuildService') {
    static readonly live = ServiceBuildServiceImpl
}
