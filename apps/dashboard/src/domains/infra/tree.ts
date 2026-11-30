import { pathOfGroup, pathOfNode, serviceById } from '@/domains/tree/path'
import { instancesOf } from '@/domains/tree/environments'
import { boundaryOf } from '@/domains/tree/exposure'
import { resolveSetting } from '@/domains/tree/settings'
import type { GroupNode, TreeState } from '@/domains/tree/types'
import { EVERY_SERVICE, primitiveInfo, type ComponentDecl, type ServiceTopology } from '@/domains/topology/types'
import type { ProjectTopologyState } from '@/domains/topology/seed'

import { nodeIds } from './types'

import type { EdgeKind, InfraEdge, InfraGraph, InfraKind, InfraNode, InfraStatus } from './types'

/**
 * The graph of the tree: groups as containers, services as nodes, instances and components as
 * their children, boundaries drawn on the group that declares them, and a binding's exposure
 * written on its edge. Pure: the same tree and topology always produce the same graph.
 *
 * Environments are a lens, not a container: the instance nodes carry the environment kind (and
 * so obey the filter), while the service node above them stays visible whichever lens is on.
 */

export interface TreeInfraInput {
    state: TreeState
    /** The topology of every top-level group the browser has opened; components, ports and bindings. */
    topology: readonly ProjectTopologyState[]
}

const SHARED = 'shared'

function kindOfPrimitive(primitive: string): InfraKind {
    switch (primitive) {
        case 'database':
        case 'cache':
        case 'queue':
        case 'object-storage':
        case 'search':
            return 'database'
        case 'worker':
        case 'function':
            return 'worker'
        case 'cron':
        case 'job':
            return 'job'
        case 'tool':
            return 'tool'
        default:
            return 'service'
    }
}

/** The tree says group, ancestor, public; the topology still says project and global. */
function exposureWord(exposure: ServiceTopology['ports'][number]['exposure']): string {
    switch (exposure) {
        case 'process':
            return 'process'
        case 'service':
            return 'service'
        case 'project':
            return 'group'
        case 'global':
            return 'ancestor'
        case 'public':
            return 'public'
    }
}

function statusOf(topology: ServiceTopology | undefined): InfraStatus {
    if (topology === undefined || topology.replicas === 0) return 'idle'
    if (topology.healthyReplicas === 0) return 'fault'
    if (topology.healthyReplicas < topology.replicas) return 'motion'
    return 'live'
}

function portsOf(topology: ServiceTopology, component: ComponentDecl): string {
    const processIds = new Set(topology.processes.filter((process) => process.componentId === component.id).map((process) => process.id))
    return topology.ports
        .filter((port) => processIds.has(port.processId))
        .map((port) => `${port.protocol} ${String(port.number)} (${exposureWord(port.exposure)})`)
        .join('; ')
}

export function buildTreeInfra(input: TreeInfraInput): InfraGraph {
    const { state } = input
    const nodes: InfraNode[] = []
    const edges: InfraEdge[] = []
    const meta = new Map<string, { groupPath: string; projectId: string | null; environment: string | null }>()
    const seen = new Set<string>()

    const addNode = (
        node: Omit<InfraNode, 'projectId' | 'environmentId' | 'envKind' | 'previewId' | 'meta' | 'href'> &
            Partial<Pick<InfraNode, 'projectId' | 'environmentId' | 'envKind' | 'previewId' | 'meta' | 'href'>>,
        facts: { groupPath: string; projectId?: string | null; environment?: string | null }
    ) => {
        if (seen.has(node.id)) return
        seen.add(node.id)
        nodes.push({ projectId: null, environmentId: null, envKind: null, previewId: null, meta: {}, href: null, ...node })
        meta.set(node.id, { groupPath: facts.groupPath, projectId: facts.projectId ?? null, environment: facts.environment ?? null })
    }

    let edgeSequence = 0
    const addEdge = (from: string, to: string, kind: EdgeKind, label: string, crossing = false) => {
        if (!seen.has(from) || !seen.has(to) || from === to) return
        const a = meta.get(from)
        const b = meta.get(to)
        const crossProject = crossing || (a?.groupPath !== undefined && b?.groupPath !== undefined && a.groupPath !== b.groupPath)
        const crossEnv = a?.environment != null && b?.environment != null && a.environment !== b.environment
        edgeSequence += 1
        edges.push({ id: `e${String(edgeSequence)}:${kind}:${from}>${to}`, from, to, kind, label, crossEnv, crossProject, external: false })
    }

    const topologyByService = new Map<string, ServiceTopology>()
    for (const project of input.topology) for (const service of project.services) topologyByService.set(service.serviceId, service)

    const groupPath = (group: GroupNode) => pathOfGroup(state, group.id)
    const groupNodeId = (group: GroupNode) => nodeIds.treeGroup(groupPath(group))

    // ── groups, and the boundary of the group that declares one ────────────────
    for (const group of state.groups) {
        const parent = group.parentId === null ? undefined : state.groups.find((entry) => entry.id === group.parentId)
        const path = groupPath(group)
        const services = state.services.filter((service) => service.groupId === group.id).length
        const groups = state.groups.filter((entry) => entry.parentId === group.id).length
        const platform = group.reserved
        addNode(
            {
                id: groupNodeId(group),
                kind: parent === undefined ? 'organization' : 'group',
                label: group.name,
                sublabel: group.description !== '' ? group.description : `${String(groups)} ${groups === 1 ? 'group' : 'groups'}, ${String(services)} ${services === 1 ? 'service' : 'services'}`,
                parentId: parent === undefined ? null : groupNodeId(parent),
                scope: platform ? 'platform' : 'project',
                status: 'unknown',
                href: `/groups/${path}`,
                meta: { Path: path, ...(group.description !== '' ? { Description: group.description } : {}) },
            },
            { groupPath: path, projectId: group.projectId }
        )

        const boundary = boundaryOf(state, group.id)
        if (boundary?.id !== group.id) continue
        const stance = resolveSetting(state, group.id, 'network.stance')
        const mutualTls = resolveSetting(state, group.id, 'network.mutualTls')
        const stanceWord = stance?.value === 'deny-all' ? 'deny by default' : 'open inside'
        addNode(
            {
                id: `${nodeIds.treeGroup(path)}:boundary`,
                kind: 'network',
                label: 'Boundary',
                sublabel: `${stanceWord}${mutualTls?.value === true ? ', mutual TLS' : ''}`,
                parentId: groupNodeId(group),
                scope: platform ? 'platform' : 'project',
                status: mutualTls?.value === true ? 'live' : 'idle',
                href: `/groups/${path}?view=network`,
                meta: { Stance: stanceWord, 'Mutual TLS': mutualTls?.value === true ? 'on' : 'off' },
            },
            { groupPath: path, projectId: group.projectId }
        )
    }

    // ── services, their instances and their components ─────────────────────────
    for (const service of state.services) {
        const group = state.groups.find((entry) => entry.id === service.groupId)
        if (group === undefined) continue
        const path = pathOfNode(state, service.id)
        const groupPathHere = groupPath(group)
        const topology = topologyByService.get(service.id)
        const primary = topology?.components[0]
        const kind = primary === undefined ? 'service' : kindOfPrimitive(primary.primitive)
        const instances = instancesOf(state, service.id)
        const placed = instances.filter((instance) => instance.environment !== null)
        const componentCount = topology?.components.length ?? 0
        const portCount = topology?.ports.length ?? 0
        const owner = resolveSetting(state, service.id, 'ownership.owner')
        const tier = resolveSetting(state, service.id, 'ownership.tier')
        const serviceNode = nodeIds.treeService(path)
        const href = service.projectId === null ? `/groups/${groupPathHere}` : `/services/${service.id}`

        addNode(
            {
                id: serviceNode,
                kind,
                label: service.name,
                sublabel:
                    topology === undefined
                        ? 'No components yet'
                        : `${String(componentCount)} ${componentCount === 1 ? 'component' : 'components'}, ${String(portCount)} ${portCount === 1 ? 'port' : 'ports'}`,
                parentId: groupNodeId(group),
                scope: group.reserved ? 'platform' : 'project',
                status: statusOf(topology),
                href,
                meta: {
                    Path: path,
                    ...(topology === undefined ? {} : { Replicas: `${String(topology.healthyReplicas)}/${String(topology.replicas)}` }),
                    ...(owner === null ? {} : { Owner: String(owner.value) }),
                    ...(tier === null ? {} : { Tier: String(tier.value) }),
                },
            },
            { groupPath: groupPathHere, projectId: service.projectId }
        )

        const drawComponents = (parentId: string, environment: string | null, envKind: InfraNode['envKind']) => {
            if (topology === undefined) return
            for (const component of topology.components) {
                const ports = portsOf(topology, component)
                addNode(
                    {
                        id: nodeIds.treeComponent(path, environment ?? SHARED, component.id),
                        kind: kindOfPrimitive(component.primitive),
                        label: component.name,
                        sublabel: primitiveInfo(component.primitive).label + (ports !== '' ? `, ${ports.split('; ')[0] ?? ''}` : ''),
                        parentId,
                        scope: group.reserved ? 'platform' : 'project',
                        status: statusOf(topology),
                        envKind,
                        href: service.projectId === null ? `/groups/${groupPathHere}` : `/services/${service.id}/components`,
                        meta: {
                            Primitive: primitiveInfo(component.primitive).label,
                            ...(ports !== '' ? { Ports: ports } : {}),
                        },
                    },
                    { groupPath: groupPathHere, projectId: service.projectId, environment }
                )
            }
            for (const link of topology.componentLinks ?? []) {
                addEdge(
                    nodeIds.treeComponent(path, environment ?? SHARED, link.fromComponentId),
                    nodeIds.treeComponent(path, environment ?? SHARED, link.toComponentId),
                    'binds',
                    link.alias
                )
            }
        }

        if (placed.length === 0) {
            drawComponents(serviceNode, null, null)
            continue
        }
        for (const instance of instances) {
            if (instance.environment === null) continue
            const instanceNode = nodeIds.treeInstance(path, instance.environment)
            addNode(
                {
                    id: instanceNode,
                    kind: 'instance',
                    label: instance.environment,
                    sublabel: `${instance.kind ?? 'environment'}${topology === undefined ? '' : `, ${String(topology.healthyReplicas)}/${String(topology.replicas)} replicas`}`,
                    parentId: serviceNode,
                    scope: group.reserved ? 'platform' : 'project',
                    status: statusOf(topology),
                    envKind: instance.kind,
                    href,
                    meta: { Environment: instance.environment, ...(instance.kind === null ? {} : { Kind: instance.kind }) },
                },
                { groupPath: groupPathHere, projectId: service.projectId, environment: instance.environment }
            )
            drawComponents(instanceNode, instance.environment, instance.kind)
        }
    }

    // ── bindings declared in the tree ──────────────────────────────────────────
    for (const binding of state.bindings) {
        const port = state.ports.find((entry) => entry.id === binding.providerPortId)
        if (port === undefined) continue
        const consumer = serviceById(state, binding.consumerId)
        const provider = serviceById(state, port.serviceId)
        if (consumer === undefined || provider === undefined) continue
        const from = nodeIds.treeService(pathOfNode(state, consumer.id))
        const to = nodeIds.treeService(pathOfNode(state, provider.id))
        const consumerBoundary = boundaryOf(state, consumer.id)
        const providerBoundary = boundaryOf(state, provider.id)
        const word = port.exposure.kind === 'ancestor' ? 'ancestor' : port.exposure.kind
        addEdge(from, to, 'binds', `${binding.envVar ?? binding.alias} · ${word}`, consumerBoundary?.id !== providerBoundary?.id)
    }

    // ── bindings: who reaches whom, and how far the port reaches ───────────────
    for (const project of input.topology) {
        if (state.bindings.length > 0) break
        for (const binding of project.bindings) {
            const provider = project.services.find((service) => service.serviceId === binding.providerId)
            if (provider === undefined) continue
            const providerPort = provider.ports.find((port) => port.id === binding.providerPortId)
            const exposure = providerPort?.exposure ?? 'project'
            const consumers = binding.consumerId === EVERY_SERVICE ? project.services.map((service) => service.serviceId) : [binding.consumerId]
            const name = binding.envVar ?? binding.alias
            for (const consumerId of consumers) {
                if (consumerId === binding.providerId) continue
                const consumer = project.services.find((service) => service.serviceId === consumerId)
                if (consumer === undefined) continue
                const consumerPath = pathOfNode(state, consumer.serviceId)
                const providerPath = pathOfNode(state, provider.serviceId)
                if (consumerPath === '' || providerPath === '') continue
                const from = nodeIds.treeService(consumerPath)
                const to = nodeIds.treeService(providerPath)
                const consumerGroup = serviceById(state, consumer.serviceId)?.groupId
                const providerGroup = serviceById(state, provider.serviceId)?.groupId
                const crossing = exposure === 'project' && consumerGroup !== undefined && providerGroup !== undefined && consumerGroup !== providerGroup
                addEdge(from, to, 'binds', `${name} · ${exposureWord(exposure)}`, crossing)
            }
        }
    }

    return { nodes, edges, events: [] }
}
