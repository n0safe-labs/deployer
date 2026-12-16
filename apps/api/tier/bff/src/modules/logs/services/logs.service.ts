import { Context, Effect } from 'effect'

import type {
    LogsExplorer,
    LogsExplorerDeployment,
    LogsExplorerQuery,
    LogsExplorerService,
} from '@deployer/bff-contracts/modules/logs'
import { clusterContract } from '@deployer/fleet-contracts'
import {
    logsContract,
    type LogsExplorerPage,
} from '@deployer/runtime-contracts/modules/logs'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { LogsClientsPort } from '../logs.clients.port'

const SERVICE_PAGE = 200
const DEPLOYMENT_PAGE = 100

/** The epoch the runtime uses for "no retention window"; the screen reads it as "off". */
const NO_RETENTION = new Date(0).toISOString()

function now(): string {
    return new Date().toISOString()
}

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function fleetNodeNames(clients: {
    effectFor: (
        service: 'fleet',
        contract: typeof clusterContract
    ) => {
        listNodes: (input: { includeDown: boolean }) => Effect.Effect<
            readonly {
                nodeId: string
                hostname?: string | null
            }[],
            unknown
        >
    }
}): Effect.Effect<ReadonlyMap<string, string>> {
    return Effect.suspend(() => {
        try {
            const client = clients.effectFor('fleet', clusterContract)
            return client.listNodes({ includeDown: true }).pipe(
                Effect.map(
                    (nodes) =>
                        new Map(
                            nodes.map((node) => [
                                node.nodeId,
                                node.hostname != null && node.hostname !== ''
                                    ? node.hostname
                                    : node.nodeId.slice(0, 8),
                            ])
                        )
                ),
                Effect.catch(() => Effect.succeed(new Map<string, string>()))
            )
        } catch {
            return Effect.succeed(new Map<string, string>())
        }
    })
}

/**
 * A runtime read that failed is reported as a missing source, never an empty
 * healthy page. The caller still receives the facets it already resolved.
 */
function readLogs(
    notChecked: string[],
    effect: Effect.Effect<LogsExplorerPage, unknown>
): Effect.Effect<LogsExplorerPage | null> {
    return Effect.matchEffect(effect, {
        onFailure: (error) =>
            Effect.gen(function* () {
                yield* Effect.logWarning(
                    `Log explorer read not completed: ${reasonOf(error)}`
                )
                notChecked.push('logs')
                return null
            }),
        onSuccess: (value) => Effect.succeed(value),
    })
}

/**
 * The cross-service log explorer.
 *
 * The BFF resolves the visible services FIRST (the project tier owns membership),
 * then asks the runtime for the lines of exactly those services. A service id the
 * caller names but cannot see is dropped before the runtime is called, so the
 * answer cannot be used to probe for a service's existence.
 */
class LogsServiceImpl {
    explore(input: LogsExplorerQuery) {
        return Effect.gen(function* () {
            const clients = yield* LogsClientsPort
            const reads = yield* ScreenReadService

            const allServices =
                input.projectId === undefined
                    ? yield* reads.listServices({
                          limit: SERVICE_PAGE,
                          offset: 0,
                      })
                    : yield* reads.listProjectServices(input.projectId)

            const visible: LogsExplorerService[] = allServices.data.map(
                (service) => ({
                    id: service.id,
                    name: service.name,
                    projectId: service.projectId,
                })
            )

            const requestedIds = new Set(input.serviceIds ?? [])
            // A deep link names one service, which may be beyond the first page
            // of the visible list. Resolve it through the same project-tier read
            // (which enforces visibility); an id that still does not resolve is
            // the only kind marked denied.
            const resolved: LogsExplorerService[] = []
            const unresolved: string[] = []
            if (requestedIds.size > 0) {
                for (const id of requestedIds) {
                    if (visible.some((service) => service.id === id)) continue
                    const found = yield* Effect.match(reads.findService(id), {
                        onFailure: () => null,
                        onSuccess: (service) => service,
                    })
                    // A project-filtered explorer only accepts a deep-linked
                    // service that belongs to that project; a visible service
                    // from another project is the same refusal as a missing id.
                    if (
                        found === null ||
                        (input.projectId !== undefined &&
                            found.projectId !== input.projectId)
                    ) {
                        unresolved.push(id)
                        continue
                    }
                    resolved.push({
                        id: found.id,
                        name: found.name,
                        projectId: found.projectId,
                    })
                }
            }
            const services =
                requestedIds.size === 0
                    ? visible
                    : [
                          ...visible.filter((service) =>
                              requestedIds.has(service.id)
                          ),
                          ...resolved,
                      ]
            const deniedServices = unresolved.length > 0 ? ['services'] : []
            // The facets stay the visible page plus any explicitly named service
            // that resolved; a filter must be able to show the deep-linked value.
            const facetServices = [
                ...visible,
                ...resolved.filter(
                    (service) =>
                        !visible.some(
                            (candidate) => candidate.id === service.id
                        )
                ),
            ]
            const serviceIds = services.map((service) => service.id)

            const deploymentPage =
                serviceIds.length === 0
                    ? null
                    : yield* reads.listDeployments({
                          limit: DEPLOYMENT_PAGE,
                          offset: 0,
                          filter: {
                              serviceId: {
                                  operator: 'in' as const,
                                  value: serviceIds,
                              },
                          },
                      })

            const deploymentOptions: LogsExplorerDeployment[] =
                deploymentPage?.data.map((deployment) => ({
                    id: deployment.id,
                    serviceId: deployment.serviceId,
                    environment: deployment.environment,
                    status: deployment.status,
                    createdAt: new Date(deployment.createdAt).toISOString(),
                })) ?? []

            if (serviceIds.length === 0) {
                return {
                    lines: [],
                    nextCursor: null,
                    truncated: false,
                    retentionFrom: NO_RETENTION,
                    services: facetServices,
                    deployments: deploymentOptions,
                    notChecked: [],
                    denied: deniedServices,
                    generatedAt: now(),
                } satisfies LogsExplorer
            }

            const runtime = clients.effectFor('runtime', logsContract)
            const notChecked: string[] = []
            const page = yield* readLogs(
                notChecked,
                runtime.explore({
                    query: {
                        serviceIds,
                        ...(input.projectId === undefined
                            ? {}
                            : { projectId: input.projectId }),
                        ...(input.nodeId === undefined
                            ? {}
                            : { nodeId: input.nodeId }),
                        ...(input.deploymentId === undefined
                            ? {}
                            : { deploymentId: input.deploymentId }),
                        ...(input.environment === undefined
                            ? {}
                            : { environment: input.environment }),
                        ...(input.levels === undefined
                            ? {}
                            : { levels: [...input.levels] }),
                        ...(input.streams === undefined
                            ? {}
                            : { streams: [...input.streams] }),
                        ...(input.search === undefined
                            ? {}
                            : { search: input.search }),
                        ...(input.since === undefined
                            ? {}
                            : { since: input.since }),
                        ...(input.until === undefined
                            ? {}
                            : { until: input.until }),
                        ...(input.before === undefined
                            ? {}
                            : { before: input.before }),
                        limit: input.limit,
                    },
                })
            )

            const names = new Map(
                facetServices.map((service) => [service.id, service.name])
            )
            const nodeNames = yield* fleetNodeNames(clients)
            return {
                lines: (page?.lines ?? []).map((line) => ({
                    ...line,
                    nodeId: line.nodeId ?? null,
                    serviceName:
                        line.serviceId === null
                            ? null
                            : (names.get(line.serviceId) ?? null),
                    nodeName:
                        line.nodeId === null
                            ? null
                            : (nodeNames.get(line.nodeId) ?? null),
                })),
                nextCursor: page?.nextCursor ?? null,
                truncated: page?.truncated ?? false,
                retentionFrom: page?.retentionFrom ?? NO_RETENTION,
                services: facetServices,
                deployments: deploymentOptions,
                notChecked,
                denied: deniedServices,
                generatedAt: page?.generatedAt ?? now(),
            } satisfies LogsExplorer
        })
    }
}

export type LogsServiceShape = LogsServiceImpl

export class LogsService extends Context.Service<
    LogsService,
    LogsServiceShape
>()('bff/LogsService') {
    static readonly live = LogsServiceImpl
}
