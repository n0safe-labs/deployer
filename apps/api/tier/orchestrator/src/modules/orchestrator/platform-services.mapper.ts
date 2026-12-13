import {
    API_SERVICES,
    apiServiceName,
    apiServicePort,
    apiServiceUrl,
    type ApiServiceName,
} from '@deployer/env'
import type {
    PlatformProcess,
    PlatformService,
} from '@deployer/orchestrator-contracts'

import { SERVICE_TIER } from '../provisioning/services-tier-provisioner/services-tier-provisioner.service'

/**
 * Pure mapping for `GET /orchestrator/services`: what the orchestrator KNOWS about the platform's own services
 * (the `API_SERVICES` catalog plus the BFF it schedules) joined with what the engine it mounts REPORTS.
 *
 * Nothing here talks to the engine, so every function is checkable by hand (see the spec).
 */

type Role = PlatformService['role']
type Dependency = PlatformService['dependsOn'][number]

/** A name the catalog schedules: every `API_SERVICES` entry plus the BFF, which is the surface and not a namespace. */
export type CatalogName = ApiServiceName | 'bff'

/**
 * The role of each service, decided HERE and nowhere else. Typed over the catalog so a service added to
 * `API_SERVICES` does not compile until it is given a role.
 */
const ROLE: Record<CatalogName, Role> = {
    orchestrator: 'control-plane',
    health: 'control-plane',
    identity: 'control-plane',
    project: 'control-plane',
    fleet: 'control-plane',
    runtime: 'control-plane',
    'node-agent': 'mesh',
    bff: 'control-plane',
}

const BFF_DESCRIPTION =
    "The dashboard's API: the tier's only public HTTP surface, composing the services behind it."

export interface CatalogEntry {
    readonly name: CatalogName
    readonly engineName: string
    readonly address: string
    readonly port: number
    readonly role: Role
    readonly description: string
    readonly dependsOn: readonly Dependency[]
}

/**
 * The services the orchestrator provisions or names, with the edges its provisioning encodes:
 *  - the BFF is scheduled LAST, "once its backends exist", and reaches each tier service at `apiServiceUrl()`;
 *  - every scheduled app is given `NODE_AGENT_SOCKET`, so each one depends on the node's agent.
 * Nothing else is stated: the database, redis, ingress and dashboard are the BFF's supervisors' business and are
 * unknown to the orchestrator.
 */
export function platformCatalog(
    prefix: string,
    bffPort: number
): CatalogEntry[] {
    const tier = SERVICE_TIER.map((service) => service.name as string)
    const scheduled = new Set<string>([...tier, 'bff'])

    const agent: Dependency = {
        service: 'node-agent',
        label: 'agent socket',
        kind: 'socket',
    }

    const fromCatalog = (Object.keys(API_SERVICES) as ApiServiceName[]).map(
        (name): CatalogEntry => ({
            name,
            engineName: apiServiceName(name, prefix),
            address: apiServiceUrl(name),
            port: apiServicePort(name),
            role: ROLE[name],
            description: API_SERVICES[name].description,
            dependsOn: scheduled.has(name) ? [agent] : [],
        })
    )

    const bff: CatalogEntry = {
        name: 'bff',
        engineName: apiServiceName('bff', prefix),
        address: `http://${apiServiceName('bff', prefix)}:${String(bffPort)}`,
        port: bffPort,
        role: ROLE.bff,
        description: BFF_DESCRIPTION,
        dependsOn: [
            ...tier.map((service): Dependency => ({
                service,
                label: 'dials',
                kind: 'http',
            })),
            agent,
        ],
    }

    return [...fromCatalog, bff]
}

// ─── Engine records (structural, so tests need no Docker types) ─────────────

export interface EngineContainer {
    Id: string
    Names: string[]
    Image: string
    State: string
    Status: string
    Labels: Record<string, string>
    Ports: { PrivatePort: number; PublicPort?: number; Type: string }[]
}

export interface EngineInspect {
    restartCount: number | null
    startedAt: string | null
    state: string | null
    health: PlatformProcess['health'] | null
}

const SWARM_SERVICE_LABEL = 'com.docker.swarm.service.name'
const COMPOSE_SERVICE_LABEL = 'com.docker.compose.service'

/** Whether a container is a replica of the service the engine calls `engineName`. */
export function belongsTo(
    container: EngineContainer,
    engineName: string
): boolean {
    const labels = container.Labels
    if (labels[SWARM_SERVICE_LABEL] === engineName) return true
    if (labels[COMPOSE_SERVICE_LABEL] === engineName) return true
    return container.Names.some((raw) => {
        const name = raw.replace(/^\//, '')
        return name === engineName || name.startsWith(`${engineName}.`)
    })
}

/** Health from the engine's list status text: `Up 2 hours (healthy)`, `(unhealthy)`, `(health: starting)`. */
export function healthFromStatus(status: string): PlatformProcess['health'] {
    if (status.includes('(unhealthy)')) return 'unhealthy'
    if (status.includes('(healthy)')) return 'healthy'
    if (status.includes('(health: starting)')) return 'starting'
    return 'none'
}

/** Reads the few fields wanted from a raw inspect answer; anything unreadable is null, never a guess. */
export function readInspect(raw: unknown): EngineInspect {
    const empty: EngineInspect = {
        restartCount: null,
        startedAt: null,
        state: null,
        health: null,
    }
    if (typeof raw !== 'object' || raw === null) return empty
    const record = raw as Record<string, unknown>
    const state =
        typeof record.State === 'object' && record.State !== null
            ? (record.State as Record<string, unknown>)
            : {}
    const health =
        typeof state.Health === 'object' && state.Health !== null
            ? (state.Health as Record<string, unknown>).Status
            : undefined
    const startedAt =
        typeof state.StartedAt === 'string' &&
        state.StartedAt !== '' &&
        !state.StartedAt.startsWith('0001-')
            ? state.StartedAt
            : null
    return {
        restartCount:
            typeof record.RestartCount === 'number'
                ? record.RestartCount
                : null,
        startedAt,
        state: typeof state.Status === 'string' ? state.Status : null,
        health:
            health === 'healthy' ||
            health === 'unhealthy' ||
            health === 'starting'
                ? health
                : null,
    }
}

export function toPorts(
    ports: EngineContainer['Ports']
): PlatformProcess['ports'] {
    const seen = new Map<string, PlatformProcess['ports'][number]>()
    for (const port of ports) {
        if (port.Type !== 'tcp' && port.Type !== 'udp') continue
        const published = port.PublicPort ?? null
        seen.set(
            `${String(port.PrivatePort)}/${port.Type}/${String(published)}`,
            {
                container: port.PrivatePort,
                published,
                protocol: port.Type,
            }
        )
    }
    return [...seen.values()].sort(
        (a, b) =>
            a.container - b.container || (a.published ?? 0) - (b.published ?? 0)
    )
}

export function toProcess(
    container: EngineContainer,
    inspect: EngineInspect | null
): PlatformProcess {
    return {
        id: container.Id,
        name: (container.Names[0] ?? container.Id).replace(/^\//, ''),
        state: inspect?.state ?? container.State,
        health: inspect?.health ?? healthFromStatus(container.Status),
        image: container.Image === '' ? null : container.Image,
        restartCount: inspect?.restartCount ?? null,
        startedAt: inspect?.startedAt ?? null,
        ports: toPorts(container.Ports),
    }
}

// ─── Replica counts (swarm) ─────────────────────────────────────────────────

export interface SwarmServiceLike {
    ID?: string | undefined
    Spec: {
        Name: string
        Mode?:
            | {
                  Replicated?:
                      { Replicas?: number | null | undefined } | undefined
              }
            | undefined
    }
}
export interface SwarmTaskLike {
    ServiceID: string
    DesiredState: string
    Status: { State: string }
}

export interface Replicas {
    desired: number | null
    running: number
}

/** Desired (from the service's mode) and running (tasks that are running and meant to) per engine service name. */
export function replicaCounts(
    services: readonly SwarmServiceLike[],
    tasks: readonly SwarmTaskLike[]
): Map<string, Replicas> {
    const result = new Map<string, Replicas>()
    for (const service of services) {
        const running = tasks.filter(
            (task) =>
                task.ServiceID === service.ID &&
                task.DesiredState === 'running' &&
                task.Status.State === 'running'
        ).length
        result.set(service.Spec.Name, {
            // A global service has no replica count to state.
            desired: service.Spec.Mode?.Replicated?.Replicas ?? null,
            running,
        })
    }
    return result
}

// ─── The answer ─────────────────────────────────────────────────────────────

/**
 * Joins the catalog with what was read.
 *
 * `containers === null` means the engine was not read: every service keeps its catalog facts and has no processes,
 * which the caller reports as `notChecked`. `replicas === null` means the swarm counts were not read (or this is not a
 * swarm): the counts are null, not zero.
 */
export function buildPlatformServices(input: {
    catalog: readonly CatalogEntry[]
    containers: readonly EngineContainer[] | null
    inspects: ReadonlyMap<string, EngineInspect>
    replicas: ReadonlyMap<string, Replicas> | null
}): PlatformService[] {
    return input.catalog.map((entry) => {
        const own =
            input.containers === null
                ? []
                : input.containers.filter((c) => belongsTo(c, entry.engineName))
        const counts = input.replicas?.get(entry.engineName) ?? null
        return {
            name: entry.name,
            engineName: entry.engineName,
            address: entry.address,
            port: entry.port,
            role: entry.role,
            description: entry.description,
            desiredReplicas: counts?.desired ?? null,
            runningReplicas: counts?.running ?? null,
            dependsOn: [...entry.dependsOn],
            processes: own
                .map((c) => toProcess(c, input.inspects.get(c.Id) ?? null))
                .sort((a, b) => a.name.localeCompare(b.name)),
        }
    })
}
