import { Context, Effect } from 'effect'

import { RuntimeReadsPort } from '@/clients/service-clients.ports'

import { ProjectServiceNotFoundError } from '../../projects/projects.errors'
import { attempt, newOutcomes } from '../../settings/read-outcome'
import { ScreenReadService } from '../../shared/services/screen-read.service'

import type {
    ServiceContainerRow,
    ServiceDeclaredProcess,
    ServicePortProcessRow,
    ServicePortRow,
} from '@deployer/bff-contracts'

/** Every container of one service, in one page. The runtime caps a page at 500. */
const CONTAINER_WINDOW = 500

type Container = {
    readonly id: string
    readonly name: string
    readonly status: string
    readonly ports: readonly {
        readonly containerPort: number
        readonly hostPort: number | null
        readonly protocol: 'tcp' | 'udp'
    }[]
}

function toContainerRow(container: Container): ServiceContainerRow {
    return {
        id: container.id,
        name: container.name,
        status: container.status,
    }
}

function toDeclaredProcesses(
    processes: DeclaredProcessList
): ServiceDeclaredProcess[] {
    return processes.map((process) => ({
        name: process.name,
        role: process.role,
        command: process.command ?? null,
        replicas: process.replicas,
    }))
}

/** The shape the project service returns for `service.processes`, as this file reads it. */
type DeclaredProcessList = readonly {
    readonly name: string
    readonly role: 'web' | 'worker'
    readonly command?: string
    readonly replicas: number
}[]

/**
 * The service Ports tab: what the service DECLARES about its ports, and what the
 * runtime OBSERVES on the service's running containers.
 *
 * ── WHY THE TWO SOURCES ARE NOT MERGED ──────────────────────────────────────
 * A declared port is a statement of intent stored on the service row; a detected
 * port is a binding reported by Docker for one container. They can disagree (a
 * deploy not yet rolled out, a declared mapping the image ignores), so each row
 * carries its provenance and the screen shows both instead of letting one
 * silently overwrite the other.
 *
 * ── WHY A DETECTED ROW IS NOT "THE PROCESS ON THAT PORT" ────────────────────
 * The engine's process snapshot has pid, user, state, command and resource use —
 * no port column. Attribution to a listener would be invented. A detected row is
 * therefore tied to its CONTAINER, and the per-port process answer says so
 * (`association: 'container'`).
 */
class ServicePortsServiceImpl {
    servicePorts(serviceId: string) {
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
            const containers = yield* attempt(
                outcomes,
                'containers',
                Effect.gen(function* () {
                    const runtime = yield* RuntimeReadsPort
                    return yield* runtime.effect.docker.containers.list({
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

            // A mapping that repeats the primary port carries MORE than the row does (a
            // name, a published node port), so it wins; the primary is added after it.
            const declared: ServicePortRow[] = []
            const seen = new Set<string>()
            for (const mapping of service.portMappings ?? []) {
                const key = `${mapping.protocol}:${String(mapping.containerPort)}`
                if (seen.has(key)) continue
                seen.add(key)
                declared.push({
                    id: `declared:${key}`,
                    containerPort: mapping.containerPort,
                    hostPort: mapping.hostPort ?? null,
                    protocol: mapping.protocol,
                    provenance: 'declared',
                    source:
                        mapping.name === undefined
                            ? 'An extra port mapping'
                            : `Port mapping "${mapping.name}"`,
                    name: mapping.name ?? null,
                    containerId: null,
                    containerName: null,
                })
            }
            if (service.port !== null) {
                const key = `tcp:${String(service.port)}`
                if (!seen.has(key)) {
                    declared.unshift({
                        id: `declared:${key}`,
                        containerPort: service.port,
                        hostPort: null,
                        protocol: 'tcp',
                        provenance: 'declared',
                        source: "The service's primary port",
                        name: null,
                        containerId: null,
                        containerName: null,
                    })
                }
            }

            const detected: ServicePortRow[] = []
            for (const container of containers?.data ?? []) {
                for (const binding of container.ports) {
                    detected.push({
                        id: `detected:${container.id}:${binding.protocol}:${String(binding.containerPort)}`,
                        containerPort: binding.containerPort,
                        hostPort: binding.hostPort,
                        protocol: binding.protocol,
                        provenance: 'detected',
                        source: `Reported by container ${container.name}`,
                        name: null,
                        containerId: container.id,
                        containerName: container.name,
                    })
                }
            }

            const declaredProcesses = toDeclaredProcesses(
                service.processes ?? []
            )

            return {
                serviceId,
                ports: [...declared, ...detected],
                declaredProcesses,
                processesDeclared: declaredProcesses.length > 0,
                containers: (containers?.data ?? []).map(toContainerRow),
                notChecked: outcomes.notChecked,
                denied: outcomes.denied,
                generatedAt: new Date().toISOString(),
            }
        })
    }

    servicePortProcesses(
        serviceId: string,
        containerPort: number,
        protocol: 'tcp' | 'udp'
    ) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const outcomes = newOutcomes<'containers' | 'processes'>()
            const containers = yield* attempt(
                outcomes,
                'containers',
                Effect.gen(function* () {
                    const runtime = yield* RuntimeReadsPort
                    return yield* runtime.effect.docker.containers.list({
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

            const matching = (containers?.data ?? []).filter((container) =>
                container.ports.some(
                    (binding) =>
                        binding.containerPort === containerPort &&
                        binding.protocol === protocol
                )
            )

            const snapshots = yield* Effect.forEach(
                matching,
                (container) =>
                    attempt(
                        outcomes,
                        'processes',
                        Effect.gen(function* () {
                            const runtime = yield* RuntimeReadsPort
                            return yield* runtime.effect.docker.containers.processes.list(
                                { query: { containerId: container.id } }
                            )
                        })
                    ),
                { concurrency: 'unbounded' }
            )

            const processes: ServicePortProcessRow[] = []
            snapshots.forEach((snapshot, index) => {
                const container = matching[index]
                if (container === undefined) return
                for (const entry of snapshot?.data ?? []) {
                    processes.push({
                        containerId: container.id,
                        containerName: container.name,
                        pid: entry.pid,
                        user: entry.user,
                        command: entry.command,
                        state: entry.state,
                        cpuPercent: entry.cpuPercent,
                        memoryPercent: entry.memoryPercent,
                        startedAt: entry.startedAt,
                    })
                }
            })

            return {
                serviceId,
                containerPort,
                protocol,
                association: 'container' as const,
                containers: matching.map(toContainerRow),
                processes,
                declaredProcesses: toDeclaredProcesses(
                    service.processes ?? []
                ),
                notChecked: outcomes.notChecked,
                denied: outcomes.denied,
                generatedAt: new Date().toISOString(),
            }
        })
    }
}

export type ServicePortsServiceShape = ServicePortsServiceImpl

export class ServicePortsService extends Context.Service<
    ServicePortsService,
    ServicePortsServiceShape
>()('bff/ServicePortsService') {
    static readonly live = ServicePortsServiceImpl
}
