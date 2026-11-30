'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
    useFleetContainers,
    useFleetImages,
    useFleetOverview,
} from '@/domains/fleet/hooks'
import { hexId } from '@/mocks/random'
import { useStore } from '@/mocks/store'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'

import { notify } from '@deployer/ui/dashboard'

import {
    SAMPLE_NODES,
    baseAttachments,
    baseNetworks,
    buildServices,
    buildTasks,
    defaultScannedAt,
    eventAt,
    networkStore,
    patchService,
    scanFor,
    scanStore,
    serviceLogLines,
    serviceSeeds,
    serviceStore,
    type ContainerLite,
    type DockerNetwork,
    type EventContext,
    type HistoryEntry,
    type NetworkAttachment,
    type SwarmService,
} from './mock-data'
import { defaultGateway, parseCidr, type EngineEventLike, type PlacementNode } from './model'

/**
 * Hooks for Fleet's services, networks, events and image-scan screens.
 *
 * The backend contract has none of these yet (the fleet cluster controller serves
 * `/cluster/services`, `/cluster/tasks`, scale and rollback; the BFF does not forward them). Each
 * hook is shaped like the real one will be: a query with `isPending` / `isError` / `refetch`, and
 * mutations that toast. To go real, replace the body of the hook with
 * `useQuery(orpc.fleet.<procedure>.queryOptions(...))` and keep the return shape. Nodes,
 * containers and images already come from the real Fleet hooks.
 */

// ─── Real inputs ────────────────────────────────────────────────────────────

/** The nodes, from the real overview; a three-node sample when the overview has none to offer. */
export function useSwarmNodes() {
    const query = useFleetOverview()
    const nodes = useMemo<PlacementNode[]>(() => {
        const real = (query.data?.nodes ?? []).filter((node) => !node.revoked)
        if (real.length === 0) return SAMPLE_NODES
        return real.map((node) => ({
            name: node.name,
            role: node.role,
            labels: node.labels,
            schedulable:
                node.scheduling === 'schedulable' &&
                (node.presence === 'online' || node.presence === 'this-node'),
        }))
    }, [query.data])
    return { nodes, query }
}

function useContainerLites() {
    const query = useFleetContainers({
        q: '',
        status: '',
        sort: 'name',
        direction: 'asc',
        limit: 200,
        offset: 0,
    })
    const items = query.data?.items
    const lites = useMemo<ContainerLite[]>(
        () =>
            (items ?? []).map((container) => ({
                name: container.name,
                image: container.image,
                status: container.status,
                ports: container.ports,
                managedServiceId: container.managedServiceId,
            })),
        [items]
    )
    return { lites, query }
}

// ─── Services ───────────────────────────────────────────────────────────────

export function useSwarmServices() {
    const { nodes, query: overview } = useSwarmNodes()
    const { lites, query: containers } = useContainerLites()
    const state = useStore(serviceStore)
    const seeds = useMemo(() => serviceSeeds(lites), [lites])
    const seedKey = seeds.map((seed) => `${seed.name}:${seed.image}:${String(seed.replicas)}:${String(seed.stuckAt)}`).join('|')
    const nodeKey = nodes.map((node) => `${node.name}:${String(node.schedulable)}:${node.role ?? ''}`).join('|')
    const ready = !overview.isPending && !containers.isPending
    const query = useMockQuery(
        ['swarm', 'services', seedKey, nodeKey, String(state.rev)],
        () => buildServices(seeds, nodes, serviceStore.get().byName, Date.now()),
        { refetchInterval: 2_000, enabled: ready }
    )
    return {
        query,
        nodes,
        lites,
        /** Containers could not be read, so the services are samples only. */
        containersUnread: containers.isError && containers.data === undefined,
    }
}

export function useSwarmService(name: string) {
    const services = useSwarmServices()
    const service = services.query.data?.find((item) => item.name === name)
    const tasks = useMemo(
        () => (service ? buildTasks(service, services.nodes, Date.now()) : []),
        [service, services.nodes]
    )
    return { ...services, service, tasks }
}

export function useServiceLogs(service: SwarmService | undefined, paused: boolean) {
    const { nodes } = useSwarmNodes()
    const ref = useRef({ service, nodes })
    ref.current = { service, nodes }
    const name = service?.name ?? '-'
    return useMockQuery(
        ['swarm', 'logs', name],
        () => {
            const { service: current, nodes: currentNodes } = ref.current
            if (!current) return []
            const tasks = buildTasks(current, currentNodes, Date.now())
            return serviceLogLines(current, tasks, Math.floor(Date.now() / 1_500))
        },
        { refetchInterval: 1_500, enabled: service !== undefined && !paused, latency: 40 }
    )
}

function historyEntry(
    kind: HistoryEntry['kind'],
    from: string,
    to: string,
    outcome: HistoryEntry['outcome'],
    note: string
): HistoryEntry {
    return {
        id: hexId(`h:${String(Date.now())}:${kind}:${to}`, 8),
        at: new Date().toISOString(),
        kind,
        from,
        to,
        outcome,
        note,
    }
}

export function useScaleService() {
    return useMockMutation<{ service: SwarmService; replicas: number }, { name: string; replicas: number }>({
        label: 'Scale service',
        success: (data) => `${data.name} scaling to ${String(data.replicas)} ${data.replicas === 1 ? 'replica' : 'replicas'}`,
        run: ({ service, replicas }) => {
            if (service.mode === 'global') {
                throw new Error('A global service runs one task per node. Change its placement constraints instead.')
            }
            patchService(service.name, (current) => ({
                ...current,
                replicas,
                action: 'scale',
                actionAt: Date.now(),
                runningAtAction: service.running,
                history: [
                    historyEntry(
                        'scale',
                        `${String(service.desired)} replicas`,
                        `${String(replicas)} replicas`,
                        'completed',
                        'Scaled by an operator.'
                    ),
                    ...(current.history ?? []),
                ],
            }))
            return { name: service.name, replicas }
        },
    })
}

export function useRollbackService() {
    return useMockMutation<SwarmService, string>({
        label: 'Roll back',
        success: (name) => `Rolling ${name} back`,
        run: (service) => {
            if (service.previousImage === null) {
                throw new Error('This service has no earlier spec to return to. Update it first, then roll back.')
            }
            const previous = service.previousImage
            patchService(service.name, (current) => ({
                ...current,
                image: previous,
                previousImage: service.image,
                action: 'rollback',
                actionAt: Date.now(),
                fixed: true,
                history: [
                    historyEntry('rollback', service.image, previous, 'rolled back', 'Rolled back by an operator.'),
                    ...(current.history ?? []),
                ],
            }))
            return service.name
        },
    })
}

export function useForceUpdateService() {
    return useMockMutation<SwarmService, string>({
        label: 'Force update',
        success: (name) => `Updating ${name}`,
        run: (service) => {
            patchService(service.name, (current) => ({
                ...current,
                action: 'update',
                actionAt: Date.now(),
                fixed: true,
                history: [
                    historyEntry(
                        'force',
                        service.image,
                        service.image,
                        'completed',
                        'Forced a rolling update without changing the spec.'
                    ),
                    ...(current.history ?? []),
                ],
            }))
            return service.name
        },
    })
}

export function useRemoveService() {
    return useMockMutation<string, string>({
        label: 'Remove service',
        success: (name) => `Service ${name} removed`,
        run: (name) => {
            patchService(name, (current) => ({ ...current, removed: true }))
            return name
        },
    })
}

// ─── Networks ───────────────────────────────────────────────────────────────

export interface NetworkRow extends DockerNetwork {
    attached: number
}

export function useSwarmNetworks() {
    const services = useSwarmServices()
    const state = useStore(networkStore)
    const list = services.query.data
    const svcKey = (list ?? []).map((service) => `${service.name}:${service.networks.join('+')}`).join('|')
    const containerNames = useMemo(() => services.lites.map((container) => container.name), [services.lites])
    const query = useMockQuery(
        ['swarm', 'networks', svcKey, String(state.rev)],
        () => {
            const current = networkStore.get()
            const all = [...baseNetworks(list ?? []), ...current.created].filter(
                (network) => !current.removed.includes(network.id)
            )
            const attachments: NetworkAttachment[] = baseAttachments(all, list ?? [], containerNames).filter(
                (attachment) => !current.disconnected.includes(attachment.id)
            )
            const rows: NetworkRow[] = all.map((network) => ({
                ...network,
                attached: attachments.filter((attachment) => attachment.network === network.name).length,
            }))
            return { networks: rows, attachments }
        },
        { enabled: list !== undefined }
    )
    return { query, services: list ?? [] }
}

export interface NewNetwork {
    name: string
    driver: 'overlay' | 'bridge'
    subnet: string
    attachable: boolean
    encrypted: boolean
}

export function useCreateNetwork() {
    return useMockMutation<NewNetwork, NewNetwork>({
        label: 'Create network',
        success: (network) => `Network ${network.name} created`,
        run: (input) => {
            const cidr = input.subnet.trim() === '' ? null : parseCidr(input.subnet)
            networkStore.update((state) => ({
                ...state,
                rev: state.rev + 1,
                created: [
                    ...state.created,
                    {
                        id: hexId(`net:${input.name}:${String(Date.now())}`, 25),
                        name: input.name,
                        driver: input.driver,
                        scope: input.driver === 'overlay' ? 'swarm' : 'local',
                        attachable: input.attachable,
                        encrypted: input.driver === 'overlay' && input.encrypted,
                        subnet: cidr ? input.subnet.trim() : null,
                        gateway: cidr ? defaultGateway(cidr) : null,
                        builtin: false,
                        createdAt: new Date().toISOString(),
                    },
                ],
            }))
            return input
        },
    })
}

export function useDisconnectAttachment() {
    return useMockMutation<NetworkAttachment, NetworkAttachment>({
        label: 'Disconnect',
        success: (attachment) => `${attachment.name} disconnected from ${attachment.network}`,
        run: (attachment) => {
            networkStore.update((state) => ({
                ...state,
                rev: state.rev + 1,
                disconnected: [...state.disconnected, attachment.id],
            }))
            return attachment
        },
    })
}

export function useRemoveNetwork() {
    return useMockMutation<NetworkRow, NetworkRow>({
        label: 'Remove network',
        success: (network) => `Network ${network.name} removed`,
        run: (network) => {
            if (network.builtin) {
                throw new Error(`${network.name} is built into the engine and cannot be removed.`)
            }
            if (network.attached > 0) {
                throw new Error(
                    `${network.name} still has ${String(network.attached)} ${network.attached === 1 ? 'attachment' : 'attachments'}. Disconnect them first.`
                )
            }
            networkStore.update((state) => ({
                ...state,
                rev: state.rev + 1,
                removed: [...state.removed, network.id],
            }))
            return network
        },
    })
}

// ─── Events ─────────────────────────────────────────────────────────────────

const MAX_EVENTS = 1_000
const BACKFILL = 40

/** The context the sample stream draws its names from: the real nodes, containers and images. */
function useEventContext(): EventContext {
    const { nodes } = useSwarmNodes()
    const { lites } = useContainerLites()
    const images = useFleetImages({ q: '', limit: 50, offset: 0 })
    const services = useSwarmServices()
    return useMemo(
        () => ({
            nodes: nodes.map((node) => node.name),
            containers: lites.map((container) => container.name),
            images: [
                ...new Set(
                    (images.data?.items ?? []).map((image) =>
                        image.tag === null ? image.name : `${image.name}:${image.tag}`
                    )
                ),
            ],
            services: (services.query.data ?? []).map((service) => service.name),
        }),
        [nodes, lites, images.data, services.query.data]
    )
}

/**
 * The engine event stream: forty events of backlog, then one more every second until paused.
 * Newest first. Swap for the real stream by replacing the interval with a subscription; keep
 * the `{ events, paused, setPaused, clear }` shape.
 */
export function useEventStream() {
    const context = useEventContext()
    const contextRef = useRef(context)
    contextRef.current = context
    const counter = useRef(0)
    const [events, setEvents] = useState<EngineEventLike[]>([])
    const [paused, setPaused] = useState(false)

    useEffect(() => {
        if (counter.current > 0) return
        const now = Date.now()
        const backlog: EngineEventLike[] = []
        for (let index = 0; index < BACKFILL; index += 1) {
            backlog.push(eventAt(counter.current, now - (BACKFILL - index) * 1_500, contextRef.current))
            counter.current += 1
        }
        setEvents(backlog)
    }, [])

    useEffect(() => {
        if (paused) return
        const timer = window.setInterval(() => {
            const next = eventAt(counter.current, Date.now(), contextRef.current)
            counter.current += 1
            setEvents((current) => [...current, next].slice(-MAX_EVENTS))
        }, 1_000)
        return () => {
            window.clearInterval(timer)
        }
    }, [paused])

    const clear = useCallback(() => {
        setEvents([])
    }, [])

    const newestFirst = useMemo(() => [...events].reverse(), [events])
    return { events: newestFirst, paused, setPaused, clear, context }
}

// ─── Image scan ─────────────────────────────────────────────────────────────

/** The real image with this id, from the real image list (the 200 newest). */
export function useFleetImage(imageId: string) {
    const query = useFleetImages({ q: '', limit: 200, offset: 0 })
    const image = query.data?.items.find((item) => item.id === imageId)
    return { query, image }
}

export function useImageScan(imageId: string) {
    const state = useStore(scanStore)
    return useMockQuery(['swarm', 'scan', imageId, String(state.rev)], () => ({
        ...scanFor(imageId),
        scannedAt: scanStore.get().scannedAt[imageId] ?? defaultScannedAt(imageId),
    }))
}

/** Runs a scan that takes about four seconds, reporting 0..100 as it goes. */
export function useScanNow(imageId: string) {
    const [progress, setProgress] = useState<number | null>(null)
    const timer = useRef<number | null>(null)

    useEffect(
        () => () => {
            if (timer.current !== null) window.clearInterval(timer.current)
        },
        []
    )

    const start = useCallback(() => {
        if (timer.current !== null) return
        setProgress(0)
        let value = 0
        timer.current = window.setInterval(() => {
            value = Math.min(100, value + (value < 60 ? 7 : 4))
            setProgress(value)
            if (value >= 100 && timer.current !== null) {
                window.clearInterval(timer.current)
                timer.current = null
                scanStore.update((state) => ({
                    rev: state.rev + 1,
                    scannedAt: { ...state.scannedAt, [imageId]: Date.now() },
                }))
                setProgress(null)
                notify.success('Scan finished', 'The findings below are from this scan.')
            }
        }, 250)
    }, [imageId])

    return { progress, scanning: progress !== null, start }
}
