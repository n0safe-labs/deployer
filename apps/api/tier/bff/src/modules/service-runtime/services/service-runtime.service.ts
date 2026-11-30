import { Context, Effect } from 'effect'

import { clusterContract } from '@deployer/fleet-contracts'
import { deploymentContract } from '@deployer/runtime-contracts'

import type {
    ServiceRuntimeOverview,
    ServiceRuntimePlacement,
    ServiceRuntimePlacementNode,
    ServiceRuntimeResources,
    ServiceRuntimeSaveBody,
    ServiceRuntimeScaleResult,
} from '@deployer/bff-contracts'

import { ProjectServiceNotFoundError } from '../../projects/projects.errors'
import {
    ProjectsWriteService,
    type ProjectsWriteServiceShape,
} from '../../projects/services/projects-write.service'
import { attempt, newOutcomes } from '../../settings/read-outcome'
import { ScreenReadService } from '../../shared/services/screen-read.service'
import { ServiceRuntimeClientsPort } from '../service-runtime.ports'

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** A number when the stored CPU quantity parses, else null (no limit / unreadable). */
function cpuValue(value: string | undefined): number | null {
    if (value === undefined || value.trim() === '') return null
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
}

/**
 * `512m` / `1g` / a bare byte count → MiB, the unit the screen edits.
 *
 * Same parse the dashboard used before the read moved here, so a stored value the
 * screen already showed keeps reading the same way.
 */
function memoryMiB(value: string | undefined): number | null {
    if (value === undefined || value.trim() === '') return null
    const match = /^(\d+(?:\.\d+)?)\s*([kmgt])?$/i.exec(value.trim())
    if (match === null) return null
    const amount = Number(match[1])
    const unit = (match[2] ?? 'b').toLowerCase()
    const multiplier =
        unit === 'k'
            ? 1024
            : unit === 't'
              ? 1024 ** 4
              : unit === 'g'
                ? 1024 ** 3
                : unit === 'm'
                  ? 1024 ** 2
                  : 1
    return Math.max(1, Math.round((amount * multiplier) / 1024 ** 2))
}

/** MiB → the service row's `m` suffix. Null clears the limit/reservation. */
function memoryQuantity(value: number | null | undefined): string | undefined {
    return value === null || value === undefined ? undefined : `${String(value)}m`
}

function cpuQuantity(value: number | null | undefined): string | undefined {
    return value === null || value === undefined ? undefined : String(value)
}

function resourcesOf(
    limits: {
        readonly cpu?: string
        readonly memory?: string
        readonly reservations?: {
            readonly cpu?: string
            readonly memory?: string
        }
    } | null
): ServiceRuntimeResources {
    return {
        cpuLimit: cpuValue(limits?.cpu),
        memoryLimitMiB: memoryMiB(limits?.memory),
        cpuReservation: cpuValue(limits?.reservations?.cpu),
        memoryReservationMiB: memoryMiB(limits?.reservations?.memory),
    }
}

function toPlacementNode(node: {
    readonly nodeId: string
    readonly hostname: string
    readonly swarmRole: 'manager' | 'worker' | 'none'
    readonly availability: 'active' | 'pause' | 'drain'
    readonly state: 'active' | 'down'
    readonly labels: Record<string, string>
}): ServiceRuntimePlacementNode {
    return {
        id: node.nodeId,
        name: node.hostname.trim() === '' ? node.nodeId : node.hostname,
        role: node.swarmRole,
        labels: node.labels,
        schedulable:
            node.state === 'active' && node.availability === 'active',
        // Null by contract: placement constraints are not stored by the owner.
        eligible: null,
    }
}

/** The patch the owner merges: only the keys the operator changed. */
function toServicePatch(
    body: ServiceRuntimeSaveBody
): Parameters<ProjectsWriteServiceShape['updateService']>[1] {
    const patch: {
        replicas?: number
        port?: number | null
        resourceLimits?: Record<string, unknown> | null
        restartPolicy?: {
            condition?: 'none' | 'on-failure' | 'any'
            maxAttempts?: number
            delaySeconds?: number
        }
        builderConfig?: Record<string, unknown>
    } = {}
    if (body.replicas !== undefined) patch.replicas = body.replicas
    if (body.port !== undefined) patch.port = body.port
    if (body.resources !== undefined) {
        const reservations = {
            cpu: cpuQuantity(body.resources.cpuReservation),
            memory: memoryQuantity(body.resources.memoryReservationMiB),
        }
        const hasReservations =
            reservations.cpu !== undefined || reservations.memory !== undefined
        patch.resourceLimits = {
            cpu: cpuQuantity(body.resources.cpuLimit),
            memory: memoryQuantity(body.resources.memoryLimitMiB),
            ...(hasReservations
                ? {
                      reservations: {
                          ...(reservations.cpu === undefined
                              ? {}
                              : { cpu: reservations.cpu }),
                          ...(reservations.memory === undefined
                              ? {}
                              : { memory: reservations.memory }),
                      },
                  }
                : {}),
        }
    }
    if (body.restartPolicy !== undefined) {
        patch.restartPolicy = {
            ...(body.restartPolicy.condition === null ||
            body.restartPolicy.condition === undefined
                ? {}
                : { condition: body.restartPolicy.condition }),
            ...(body.restartPolicy.maxAttempts === null ||
            body.restartPolicy.maxAttempts === undefined
                ? {}
                : { maxAttempts: body.restartPolicy.maxAttempts }),
            ...(body.restartPolicy.delaySeconds === null ||
            body.restartPolicy.delaySeconds === undefined
                ? {}
                : { delaySeconds: body.restartPolicy.delaySeconds }),
        }
    }
    if (body.builderConfig !== undefined) {
        patch.builderConfig = {
            ...(body.builderConfig.startCommand === undefined
                ? {}
                : { startCommand: body.builderConfig.startCommand }),
            ...(body.builderConfig.gracefulShutdownSeconds === undefined
                ? {}
                : {
                      gracefulShutdownSeconds:
                          body.builderConfig.gracefulShutdownSeconds,
                  }),
        }
    }
    return patch
}

/**
 * The service Runtime tab: desired runtime config read from the service row, live
 * placement read from the fleet, and the two writes the contracts actually serve.
 *
 * ── WHY THERE IS NO VOLUMES READ ────────────────────────────────────────────
 * Neither the project nor the runtime contract has a per-service volume
 * procedure. Listing the fleet's engine volumes would answer a different
 * question (which Docker volumes exist on this node), so the screen says
 * "not served" instead.
 */
class ServiceRuntimeServiceImpl {
    overview(serviceId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const runner: Record<string, unknown> = isRecord(service.builderConfig)
                ? service.builderConfig
                : {}
            const retention = service.deploymentRetention
            const restart = service.restartPolicy

            return {
                service: {
                    id: service.id,
                    name: service.name,
                    type: service.type,
                    port: service.port,
                },
                replicas: service.replicas ?? 0,
                resources: resourcesOf(service.resourceLimits ?? null),
                restartPolicy: {
                    condition: restart?.condition ?? null,
                    maxAttempts: restart?.maxAttempts ?? null,
                    delaySeconds: restart?.delaySeconds ?? null,
                },
                process: {
                    startCommand:
                        typeof runner.startCommand === 'string' &&
                        runner.startCommand.trim() !== ''
                            ? runner.startCommand
                            : null,
                    gracefulShutdownSeconds:
                        typeof runner.gracefulShutdownSeconds === 'number'
                            ? runner.gracefulShutdownSeconds
                            : null,
                },
                healthCheck: {
                    path: service.healthCheckPath,
                    intervalSeconds: service.healthCheckInterval,
                    timeoutSeconds: service.healthCheckTimeout,
                    retries: service.healthCheckRetries,
                    method: service.healthCheckMethod ?? null,
                    scheme: service.healthCheckScheme ?? null,
                    host: service.healthCheckHost ?? null,
                    port: service.healthCheckPort ?? null,
                    startPeriodSeconds: service.healthCheckStartPeriod ?? null,
                    expectedStatus: service.healthCheckExpectedStatus ?? null,
                    expectedText: service.healthCheckExpectedText ?? null,
                    command: service.healthCheckCommand ?? null,
                },
                retention:
                    retention === null || retention === undefined
                        ? null
                        : {
                              maxSuccessfulDeployments:
                                  retention.maxSuccessfulDeployments ?? null,
                              maxImages: retention.maxImages ?? null,
                              keepArtifacts: retention.keepArtifacts ?? null,
                              autoCleanup: retention.autoCleanup ?? null,
                              cleanupSchedule: retention.cleanupSchedule ?? null,
                          },
                processes: (service.processes ?? []).map((process) => ({
                    name: process.name,
                    role: process.role,
                    command: process.command ?? null,
                    replicas: process.replicas,
                })),
                portMappings: (service.portMappings ?? []).map((mapping) => ({
                    name: mapping.name ?? null,
                    containerPort: mapping.containerPort,
                    hostPort: mapping.hostPort ?? null,
                    protocol: mapping.protocol,
                })),
                notChecked: [],
                denied: [],
                generatedAt: new Date().toISOString(),
            } satisfies ServiceRuntimeOverview
        })
    }

    placement(serviceId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const outcomes = newOutcomes<'nodes'>()
            const nodes = yield* attempt(
                outcomes,
                'nodes',
                Effect.gen(function* () {
                    const clients = yield* ServiceRuntimeClientsPort
                    const cluster = clients.effectFor('fleet', clusterContract)
                    return yield* cluster.listNodes({ includeDown: true })
                })
            )

            return {
                serviceId,
                nodes: (nodes ?? []).map(toPlacementNode),
                constraints: [] as string[],
                constraintsServed: false,
                notChecked: outcomes.notChecked,
                denied: outcomes.denied,
                generatedAt: new Date().toISOString(),
            } satisfies ServiceRuntimePlacement
        })
    }

    save(serviceId: string, body: ServiceRuntimeSaveBody) {
        return Effect.gen(function* () {
            const writes = yield* ProjectsWriteService
            return yield* writes.updateService(serviceId, toServicePatch(body))
        })
    }

    scale(serviceId: string, replicas: number) {
        return Effect.gen(function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const deployments = clients.effectFor(
                'runtime',
                deploymentContract
            )
            const result = yield* deployments.scale({
                params: { serviceId },
                body: { replicas },
            })
            return result satisfies ServiceRuntimeScaleResult
        })
    }
}

export type ServiceRuntimeServiceShape = ServiceRuntimeServiceImpl

export class ServiceRuntimeService extends Context.Service<
    ServiceRuntimeService,
    ServiceRuntimeServiceShape
>()('bff/ServiceRuntimeService') {
    static readonly live = ServiceRuntimeServiceImpl
}
