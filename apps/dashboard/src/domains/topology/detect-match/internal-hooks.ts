'use client'

import { keepPreviousData } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'

import type { FleetPlatformServices } from '@deployer/bff-contracts'

import { useFleetContainers } from '@/domains/fleet/hooks'
import { useQuery } from '@/lib/query/tanstack'

import { topologyEndpoints } from '../endpoints'

import {
    groupInternal,
    linksFor,
    type InternalLink,
    type InternalPort,
    type InternalProcess,
    type InternalService,
} from './internal'

/**
 * The platform's own services, read live from the engine.
 *
 * Every container the platform did not deploy for a customer is grouped into a service
 * (`groupInternal`); the links come from the platform's compose definitions (`linksFor`).
 * The list is read on open and when the operator refreshes. Only the first 200 containers
 * are read: a node running more than that shows a partial list, and `truncated` says so.
 */

const LIMIT = 200

export interface InternalServices {
    services: InternalService[]
    links: InternalLink[]
    isPending: boolean
    isError: boolean
    /** The engine did not answer: the list is "not checked", not empty. */
    notChecked: boolean
    truncated: boolean
    /** When the data was last read (ms since epoch), 0 before the first read. */
    updatedAt: number
    refetch: () => void
}

/**
 * FALLBACK ONLY. Guesses the platform's services from the generic container list and name patterns
 * (`internal.ts`). The orchestrator owns this list now (`usePlatformServices`); this runs only when
 * the BFF does not serve that procedure (an older BFF), never otherwise.
 */
export function useInternalServices(enabled = true): InternalServices {
    const query = useFleetContainers({
        q: '',
        status: '',
        sort: 'name',
        direction: 'asc',
        limit: LIMIT,
        offset: 0,
        enabled,
    })
    const data = query.data
    const items = data?.items
    const services = useMemo(() => (items ? groupInternal(items) : []), [items])
    const links = useMemo(() => linksFor(services), [services])
    const truncated = data?.total != null && data.total > LIMIT

    return {
        services,
        links,
        isPending: query.isPending,
        isError: query.isError && !data,
        notChecked: data?.notChecked.includes('containers') ?? false,
        truncated,
        updatedAt: query.dataUpdatedAt,
        refetch: () => void query.refetch(),
    }
}

type PlatformAnswer = FleetPlatformServices['services'][number]

function portFor(
    port: PlatformAnswer['processes'][number]['ports'][number]
): InternalPort {
    const published =
        port.published === null ? '' : `:${String(port.published)}->`
    return {
        container: port.container,
        published: port.published,
        protocol: port.protocol,
        raw: `${published}${String(port.container)}/${port.protocol}`,
    }
}

/** The orchestrator's service, in the shape the platform screens already render. */
function toInternalService(service: PlatformAnswer): InternalService {
    const processes: InternalProcess[] = service.processes.map((process) => ({
        id: process.id,
        containerName: process.name,
        status: process.state,
        health: process.health,
        image: process.image,
        ports: process.ports.map(portFor),
        // The orchestrator does not sample CPU or memory.
        cpuPercent: null,
        memoryPercent: null,
        // Null when the platform did not inspect the container: unknown, not zero.
        restartCount: process.restartCount ?? null,
        startedAt: process.startedAt,
    }))
    const ports = new Map<string, InternalPort>()
    for (const port of processes.flatMap((process) => process.ports)) {
        ports.set(`${String(port.container)}/${port.protocol}`, port)
    }
    if (!ports.has(`${String(service.port)}/tcp`)) {
        ports.set(`${String(service.port)}/tcp`, {
            container: service.port,
            published: null,
            protocol: 'tcp',
            raw: `${String(service.port)}/tcp`,
        })
    }
    return {
        name: service.name,
        role: service.role,
        description: service.description,
        processes,
        ports: [...ports.values()].sort((a, b) => a.container - b.container),
        running: processes.filter((process) => process.status === 'running')
            .length,
        healthy: processes.filter(
            (process) =>
                process.status === 'running' && process.health !== 'unhealthy'
        ).length,
    }
}

/** The BFF has no such procedure (an older BFF): the one case where the fallback is allowed. */
function isMissingProcedure(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const { code, status } = error as { code?: unknown; status?: unknown }
    return (
        code === 'NOT_FOUND' ||
        code === 'NOT_IMPLEMENTED' ||
        status === 404 ||
        status === 501
    )
}

/**
 * The platform's own services, owned by the ORCHESTRATOR and read through the BFF
 * (`fleet.platformServices`): names, roles, descriptions, dependency edges and live processes all
 * come from the server. Same shape as `useInternalServices`; that hook is used only when the BFF
 * does not serve the procedure, and `source` says which one answered.
 */
export function usePlatformServices(): InternalServices & {
    source: 'orchestrator' | 'fallback'
} {
    const query = useQuery({
        ...topologyEndpoints.platformServices.queryOptions(),
        placeholderData: keepPreviousData,
        retry: (count, error) => !isMissingProcedure(error) && count < 2,
    })
    const missing = query.isError && isMissingProcedure(query.error)
    const fallback = useInternalServices(missing)
    const data = query.data

    const services = useMemo(
        () => (data ? data.services.map(toInternalService) : []),
        [data]
    )
    const links = useMemo<InternalLink[]>(
        () =>
            data
                ? data.services.flatMap((service) =>
                      service.dependsOn.map((dependency) => ({
                          from: service.name,
                          to: dependency.service,
                          label: dependency.label,
                          kind: dependency.kind,
                      }))
                  )
                : [],
        [data]
    )

    if (missing) return { ...fallback, source: 'fallback' }

    return {
        services,
        links,
        isPending: query.isPending,
        isError: query.isError && !data,
        notChecked: (data?.notChecked.length ?? 0) > 0,
        truncated: false,
        updatedAt: query.dataUpdatedAt,
        refetch: () => void query.refetch(),
        source: 'orchestrator',
    }
}

export interface ServiceSample {
    at: string
    cpu: number | null
    memory: number | null
}

const MAX_SAMPLES = 120

/**
 * CPU and memory of a service (summed over its processes for CPU, averaged for memory), kept in
 * component state each time a fresh read arrives. It starts empty when the page opens: the
 * engine gives the current value only, so this is a history of what THIS page has seen.
 */
export function useServiceSamples(
    service: InternalService | undefined,
    updatedAt: number
): ServiceSample[] {
    const [samples, setSamples] = useState<ServiceSample[]>([])
    const lastSeen = useRef(0)

    useEffect(() => {
        if (!service || updatedAt === 0 || updatedAt === lastSeen.current)
            return
        lastSeen.current = updatedAt
        const cpus = service.processes.flatMap((process) =>
            process.cpuPercent === null ? [] : [process.cpuPercent]
        )
        const mems = service.processes.flatMap((process) =>
            process.memoryPercent === null ? [] : [process.memoryPercent]
        )
        const sample: ServiceSample = {
            at: new Date(updatedAt).toISOString(),
            cpu:
                cpus.length === 0
                    ? null
                    : cpus.reduce((sum, value) => sum + value, 0),
            memory:
                mems.length === 0
                    ? null
                    : mems.reduce((sum, value) => sum + value, 0) / mems.length,
        }
        setSamples((previous) => [...previous, sample].slice(-MAX_SAMPLES))
    }, [service, updatedAt])

    return samples
}
