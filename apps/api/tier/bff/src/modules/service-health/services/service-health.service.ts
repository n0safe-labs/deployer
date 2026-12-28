import { Context, Effect } from 'effect'

import type {
    ServiceComponentContainer,
    ServiceComponentsView,
    ServiceHealthCheckConfig,
    ServiceHealthContainer,
    ServiceHealthDeployment,
    ServiceHealthView,
} from '@deployer/bff-contracts'
import { dockerContract } from '@deployer/runtime-contracts'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { ProjectServiceNotFoundError } from '../../projects/projects.errors'
import { attempt, newOutcomes } from '../../settings/read-outcome'
import { ServiceHealthHistoryRepository } from '../repositories/service-health-history.repository'
import { ServiceHealthClientsPort } from '../service-health.clients.port'

/** Every container of one service, in one page. The runtime caps a page at 500. */
const CONTAINER_WINDOW = 500
/** How many recent deployments the tab shows. The runtime keeps the rest. */
const DEPLOYMENT_WINDOW = 10

type Container = {
    readonly id: string
    readonly name: string
    readonly status:
        | 'created'
        | 'running'
        | 'paused'
        | 'restarting'
        | 'exited'
        | 'dead'
        | 'unknown'
    readonly health: 'healthy' | 'unhealthy' | 'starting' | 'none'
    readonly restartCount: number
    readonly startedAt: string | null
    readonly ports: readonly {
        readonly containerPort: number
        readonly hostPort: number | null
        readonly protocol: 'tcp' | 'udp'
    }[]
}

function iso(value: string | Date): string {
    return new Date(value).toISOString()
}

function toHealthContainer(container: Container): ServiceHealthContainer {
    return {
        id: container.id,
        name: container.name,
        status: container.status,
        health: container.health,
        restartCount: container.restartCount,
        startedAt: container.startedAt,
    }
}

function toComponentContainer(container: Container): ServiceComponentContainer {
    return {
        ...toHealthContainer(container),
        ports: container.ports.map((binding) => ({
            containerPort: binding.containerPort,
            hostPort: binding.hostPort,
            protocol: binding.protocol,
        })),
    }
}

function toDeployment(run: {
    readonly id: string
    readonly status: ServiceHealthDeployment['status']
    readonly environment: ServiceHealthDeployment['environment']
    readonly createdAt: string | Date
    readonly deployCompletedAt: string | Date | null
    readonly errorMessage: string | null
    readonly healthCheckUrl: string | null
}): ServiceHealthDeployment {
    return {
        id: run.id,
        status: run.status,
        environment: run.environment,
        createdAt: iso(run.createdAt),
        completedAt:
            run.deployCompletedAt === null ? null : iso(run.deployCompletedAt),
        errorMessage: run.errorMessage,
        healthCheckUrl: run.healthCheckUrl,
    }
}

/**
 * The service Health and Components tabs.
 *
 * ── WHY BOTH METHODS READ THE SERVICE FIRST ─────────────────────────────────
 * The declared side (check, processes, ports, replicas) is the service row; the observed
 * side is the runtime. The service read also decides whether the row exists, so a stale link
 * answers 404 instead of an empty tab that looks like a healthy service with no containers.
 *
 * ── WHY A FAILED RUNTIME READ IS `notChecked`, NOT AN EMPTY LIST ────────────
 * "The runtime did not answer" and "the service has no containers" are different facts. The
 * first is retryable and named; the second is a real answer. `attempt` keeps the error channel
 * open-free while recording which of the two happened.
 *
 * ── WHY A FAILED HISTORY READ DOES NOT FAIL THE TAB ─────────────────────────
 * Probe history is one block of the page, next to the declared check and the live
 * containers. If the store is unavailable, the containers and deployments are still real
 * evidence; the payload answers `historyStored: false`, null history blocks and `history`
 * in `notChecked` instead of turning the whole tab into an error. A successful read with
 * zero samples is different: `historyStored: true`, empty points and `unknown` uptime, so
 * the screen never fabricates a probe or a percentage.
 *
 * ── WHY FLEET NODE HEALTH IS NOT ATTACHED ───────────────────────────────────
 * The fleet contract exposes node health, but a container row carries its service id and no
 * node id, and a deployment row carries no node id either. Attaching a node's verdict to this
 * service would be a guess, so the tab omits it rather than inventing the link.
 */
class ServiceHealthServiceImpl {
    health(serviceId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const outcomes = newOutcomes<
                'containers' | 'deployments' | 'history'
            >()
            const [page, deploymentsPage, history] = yield* Effect.all(
                [
                    attempt(
                        outcomes,
                        'containers',
                        Effect.gen(function* () {
                            const clients = yield* ServiceHealthClientsPort
                            const docker = clients.bindEffect(
                                'runtime',
                                dockerContract
                            )
                            return yield* docker.containers.list({
                                query: {
                                    limit: CONTAINER_WINDOW,
                                    offset: 0,
                                    filter: {
                                        serviceId: {
                                            operator: 'eq' as const,
                                            value: serviceId,
                                        },
                                    },
                                },
                            })
                        })
                    ),
                    attempt(
                        outcomes,
                        'deployments',
                        reads.listDeployments({
                            limit: DEPLOYMENT_WINDOW,
                            offset: 0,
                            sortBy: 'createdAt',
                            sortDirection: 'desc',
                            filter: {
                                serviceId: {
                                    operator: 'eq' as const,
                                    value: serviceId,
                                },
                            },
                        })
                    ),
                    attempt(
                        outcomes,
                        'history',
                        Effect.gen(function* () {
                            const repository =
                                yield* ServiceHealthHistoryRepository
                            return yield* repository.read(serviceId)
                        })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const check: ServiceHealthCheckConfig = {
                path: service.healthCheckPath,
                method: service.healthCheckMethod ?? null,
                scheme: service.healthCheckScheme ?? null,
                host: service.healthCheckHost ?? null,
                port: service.healthCheckPort ?? null,
                intervalSeconds: service.healthCheckInterval,
                timeoutSeconds: service.healthCheckTimeout,
                retries: service.healthCheckRetries,
                startPeriodSeconds: service.healthCheckStartPeriod ?? null,
                expectedStatus: service.healthCheckExpectedStatus ?? null,
                expectedText: service.healthCheckExpectedText ?? null,
                command: service.healthCheckCommand ?? null,
            }

            const view: ServiceHealthView = {
                serviceId,
                check,
                containers: (page?.data ?? []).map(toHealthContainer),
                deployments: (deploymentsPage?.data ?? []).map(toDeployment),
                // The store answered (even with zero samples) vs the read failed.
                historyStored: history !== null,
                history: history?.history ?? null,
                uptime: history?.uptime ?? null,
                environments:
                    history === null ? null : [...history.environments],
                lastProbe: history?.lastProbe ?? null,
                alerting: history?.alerting ?? null,
                notChecked: [...outcomes.notChecked].sort(),
                denied: [...outcomes.denied].sort(),
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }

    components(serviceId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const outcomes = newOutcomes<'containers'>()
            const page = yield* attempt(
                outcomes,
                'containers',
                Effect.gen(function* () {
                    const clients = yield* ServiceHealthClientsPort
                    const docker = clients.bindEffect('runtime', dockerContract)
                    return yield* docker.containers.list({
                        query: {
                            limit: CONTAINER_WINDOW,
                            offset: 0,
                            filter: {
                                serviceId: {
                                    operator: 'eq' as const,
                                    value: serviceId,
                                },
                            },
                        },
                    })
                })
            )

            const processes = (service.processes ?? []).map((process) => ({
                name: process.name,
                role: process.role,
                command: process.command ?? null,
                replicas: process.replicas,
                resourceLimits:
                    process.resourceLimits === undefined
                        ? null
                        : {
                              memory: process.resourceLimits.memory ?? null,
                              cpu: process.resourceLimits.cpu ?? null,
                          },
            }))

            const view: ServiceComponentsView = {
                serviceId,
                processes,
                processesDeclared: processes.length > 0,
                portMappings: (service.portMappings ?? []).map((mapping) => ({
                    name: mapping.name ?? null,
                    containerPort: mapping.containerPort,
                    hostPort: mapping.hostPort ?? null,
                    protocol: mapping.protocol,
                })),
                primaryPort: service.port,
                desiredReplicas: service.replicas ?? 1,
                containers: (page?.data ?? []).map(toComponentContainer),
                association: 'service',
                notChecked: outcomes.notChecked,
                denied: outcomes.denied,
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }
}

export type ServiceHealthServiceShape = ServiceHealthServiceImpl

export class ServiceHealthService extends Context.Service<
    ServiceHealthService,
    ServiceHealthServiceShape
>()('bff/ServiceHealthService') {
    static readonly live = ServiceHealthServiceImpl
}
