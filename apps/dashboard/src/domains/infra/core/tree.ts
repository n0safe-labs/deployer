import type { ProjectTopologyState } from '@/domains/topology/core/seed'
import {
    primitiveInfo,
    type ServiceTopology,
} from '@/domains/topology/core/types'
import { instancesOf } from '@/domains/tree/environments/environments'
import { boundaryOf } from '@/domains/tree/network/exposure'
import { pathOfGroup, pathOfNode, serviceById } from '@/domains/tree/core/path'
import { resolveSetting } from '@/domains/tree/settings-previews/settings'
import type {
    Exposure as TreeExposure,
    GroupNode,
    ServicePort,
    TreeState,
} from '@/domains/tree/core/types'
import { textValue } from '@/lib/format/text-humanize/text'
import {
    GroupsPath,
    ServicesServiceId,
    ServicesServiceIdComponents,
} from '@/routes'

import { nodeIds } from '../types'

import type {
    EdgeKind,
    InfraEdge,
    InfraGraph,
    InfraKind,
    InfraNode,
    InfraStatus,
} from '../types'

/**
 * The graph of the tree: groups as containers, services as nodes, instances and components as
 * their children, boundaries drawn on the group that declares them, and a binding's exposure
 * written on its edge. Pure: the same tree and topology always produce the same graph.
 *
 * Ports, bindings and exposure are read from the tree. The browser topology only supplies what the
 * tree does not store yet: components, processes and their health.
 *
 * Environments are a lens, not a container: the instance nodes carry the environment kind (and
 * so obey the filter), while the service node above them stays visible whichever lens is on.
 */

export interface TreeInfraInput {
    state: TreeState
    /** The topology of every top-level group the browser has opened; used only for components and processes. */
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

/** The graph's exposure model: the topology's five distances, named the way the graph writes them. */
type GraphExposure = ServiceTopology['ports'][number]['exposure']

/** The tree's `group` is the topology's `project`; its `ancestor` is the topology's `global`. */
function graphExposureOf(exposure: TreeExposure): GraphExposure {
    switch (exposure.kind) {
        case 'process':
            return 'process'
        case 'service':
            return 'service'
        case 'group':
            return 'project'
        case 'ancestor':
            return 'global'
        case 'public':
            return 'public'
    }
}

/** The tree says group, ancestor, public; the topology still says project and global. */
function exposureWord(exposure: GraphExposure): string {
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

function portLabel(port: ServicePort): string {
    return `${port.protocol} ${String(port.number)} (${exposureWord(graphExposureOf(port.exposure))})`
}

/** An environment is its name, not the declaration id: the same name at two levels is one environment. */
function environmentNameOf(
    state: TreeState,
    environmentId: string | null
): string | null {
    if (environmentId === null) return null
    return (
        state.environments.find((entry) => entry.id === environmentId)?.name ??
        environmentId
    )
}

function statusOf(topology: ServiceTopology | undefined): InfraStatus {
    if (topology === undefined || topology.replicas === 0) return 'idle'
    if (topology.healthyReplicas === 0) return 'fault'
    if (topology.healthyReplicas < topology.replicas) return 'motion'
    return 'live'
}

export function buildTreeInfra(input: TreeInfraInput): InfraGraph {
    const { state } = input
    const nodes: InfraNode[] = []
    const edges: InfraEdge[] = []
    const meta = new Map<
        string,
        {
            groupPath: string
            projectId: string | null
            environment: string | null
        }
    >()
    const seen = new Set<string>()

    const addNode = (
        node: Omit<
            InfraNode,
            | 'projectId'
            | 'environmentId'
            | 'envKind'
            | 'previewId'
            | 'meta'
            | 'href'
        > &
            Partial<
                Pick<
                    InfraNode,
                    | 'projectId'
                    | 'environmentId'
                    | 'envKind'
                    | 'previewId'
                    | 'meta'
                    | 'href'
                >
            >,
        facts: {
            groupPath: string
            projectId?: string | null
            environment?: string | null
        }
    ) => {
        if (seen.has(node.id)) return
        seen.add(node.id)
        nodes.push({
            projectId: null,
            environmentId: null,
            envKind: null,
            previewId: null,
            meta: {},
            href: null,
            ...node,
        })
        meta.set(node.id, {
            groupPath: facts.groupPath,
            projectId: facts.projectId ?? null,
            environment: facts.environment ?? null,
        })
    }

    let edgeSequence = 0
    const addEdge = (
        from: string,
        to: string,
        kind: EdgeKind,
        label: string,
        crossing = false,
        crossingEnvironments = false
    ) => {
        if (!seen.has(from) || !seen.has(to) || from === to) return
        const a = meta.get(from)
        const b = meta.get(to)
        const crossProject =
            crossing ||
            (a?.groupPath !== undefined &&
                b?.groupPath !== undefined &&
                a.groupPath !== b.groupPath)
        const crossEnv =
            crossingEnvironments ||
            (a?.environment != null &&
                b?.environment != null &&
                a.environment !== b.environment)
        edgeSequence += 1
        edges.push({
            id: `e${String(edgeSequence)}:${kind}:${from}>${to}`,
            from,
            to,
            kind,
            label,
            crossEnv,
            crossProject,
            external: false,
        })
    }

    const topologyByService = new Map<string, ServiceTopology>()
    for (const project of input.topology)
        for (const service of project.services)
            topologyByService.set(service.serviceId, service)

    const portsByService = new Map<string, ServicePort[]>()
    for (const port of state.ports) {
        const ports = portsByService.get(port.serviceId)
        if (ports === undefined) portsByService.set(port.serviceId, [port])
        else ports.push(port)
    }
    const portById = new Map(state.ports.map((port) => [port.id, port]))

    const groupPath = (group: GroupNode) => pathOfGroup(state, group.id)
    const groupNodeId = (group: GroupNode) =>
        nodeIds.treeGroup(groupPath(group))

    // ── groups, and the boundary of the group that declares one ────────────────
    for (const group of state.groups) {
        const parent =
            group.parentId === null
                ? undefined
                : state.groups.find((entry) => entry.id === group.parentId)
        const path = groupPath(group)
        const services = state.services.filter(
            (service) => service.groupId === group.id
        ).length
        const groups = state.groups.filter(
            (entry) => entry.parentId === group.id
        ).length
        const platform = group.reserved
        addNode(
            {
                id: groupNodeId(group),
                kind: parent === undefined ? 'organization' : 'group',
                label: group.name,
                sublabel:
                    group.description !== ''
                        ? group.description
                        : `${String(groups)} ${groups === 1 ? 'group' : 'groups'}, ${String(services)} ${services === 1 ? 'service' : 'services'}`,
                parentId: parent === undefined ? null : groupNodeId(parent),
                scope: platform ? 'platform' : 'project',
                status: 'unknown',
                href: GroupsPath({ path: path.split('/') }),
                meta: {
                    Path: path,
                    ...(group.description !== ''
                        ? { Description: group.description }
                        : {}),
                },
            },
            { groupPath: path, projectId: group.projectId }
        )

        const boundary = boundaryOf(state, group.id)
        if (boundary?.id !== group.id) continue
        const stance = resolveSetting(state, group.id, 'network.stance')
        const mutualTls = resolveSetting(state, group.id, 'network.mutualTls')
        const stanceWord =
            stance?.value === 'deny-all' ? 'deny by default' : 'open inside'
        addNode(
            {
                id: `${nodeIds.treeGroup(path)}:boundary`,
                kind: 'network',
                label: 'Boundary',
                sublabel: `${stanceWord}${mutualTls?.value === true ? ', mutual TLS' : ''}`,
                parentId: groupNodeId(group),
                scope: platform ? 'platform' : 'project',
                status: mutualTls?.value === true ? 'live' : 'idle',
                href: GroupsPath(
                    { path: path.split('/') },
                    { view: 'network' }
                ),
                meta: {
                    Stance: stanceWord,
                    'Mutual TLS': mutualTls?.value === true ? 'on' : 'off',
                },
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
        const kind =
            primary === undefined
                ? 'service'
                : kindOfPrimitive(primary.primitive)
        const instances = instancesOf(state, service.id)
        const placed = instances.filter(
            (instance) => instance.environment !== null
        )
        const componentCount = topology?.components.length ?? 0
        const servicePorts = portsByService.get(service.id) ?? []
        const portWords = servicePorts.map(portLabel)
        const portCount = servicePorts.length
        const owner = resolveSetting(state, service.id, 'ownership.owner')
        const tier = resolveSetting(state, service.id, 'ownership.tier')
        const serviceNode = nodeIds.treeService(path)
        const href =
            service.projectId === null
                ? GroupsPath({ path: groupPathHere.split('/') })
                : ServicesServiceId({ serviceId: service.id })

        addNode(
            {
                id: serviceNode,
                kind,
                label: service.name,
                sublabel:
                    topology === undefined
                        ? portCount === 0
                            ? 'No components yet'
                            : `${String(portCount)} ${portCount === 1 ? 'port' : 'ports'}`
                        : `${String(componentCount)} ${componentCount === 1 ? 'component' : 'components'}, ${String(portCount)} ${portCount === 1 ? 'port' : 'ports'}`,
                parentId: groupNodeId(group),
                scope: group.reserved ? 'platform' : 'project',
                status: statusOf(topology),
                href,
                meta: {
                    Path: path,
                    ...(portWords.length === 0
                        ? {}
                        : { Ports: portWords.join('; ') }),
                    ...(topology === undefined
                        ? {}
                        : {
                              Replicas: `${String(topology.healthyReplicas)}/${String(topology.replicas)}`,
                          }),
                    ...(owner === null
                        ? {}
                        : { Owner: textValue(owner.value) }),
                    ...(tier === null ? {} : { Tier: textValue(tier.value) }),
                },
            },
            { groupPath: groupPathHere, projectId: service.projectId }
        )

        const drawComponents = (
            parentId: string,
            environment: string | null,
            envKind: InfraNode['envKind']
        ) => {
            if (topology === undefined) return
            for (const component of topology.components) {
                addNode(
                    {
                        id: nodeIds.treeComponent(
                            path,
                            environment ?? SHARED,
                            component.id
                        ),
                        kind: kindOfPrimitive(component.primitive),
                        label: component.name,
                        // A tree port belongs to the service, not to one component, so it is written on
                        // the service; a component shows the primitive the browser topology holds.
                        sublabel: primitiveInfo(component.primitive).label,
                        parentId,
                        scope: group.reserved ? 'platform' : 'project',
                        status: statusOf(topology),
                        envKind,
                        href:
                            service.projectId === null
                                ? GroupsPath({
                                      path: groupPathHere.split('/'),
                                  })
                                : ServicesServiceIdComponents({
                                      serviceId: service.id,
                                  }),
                        meta: {
                            Primitive: primitiveInfo(component.primitive).label,
                        },
                    },
                    {
                        groupPath: groupPathHere,
                        projectId: service.projectId,
                        environment,
                    }
                )
            }
            for (const link of topology.componentLinks ?? []) {
                addEdge(
                    nodeIds.treeComponent(
                        path,
                        environment ?? SHARED,
                        link.fromComponentId
                    ),
                    nodeIds.treeComponent(
                        path,
                        environment ?? SHARED,
                        link.toComponentId
                    ),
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
            const instanceNode = nodeIds.treeInstance(
                path,
                instance.environment
            )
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
                    meta: {
                        Environment: instance.environment,
                        ...(instance.kind === null
                            ? {}
                            : { Kind: instance.kind }),
                    },
                },
                {
                    groupPath: groupPathHere,
                    projectId: service.projectId,
                    environment: instance.environment,
                }
            )
            drawComponents(instanceNode, instance.environment, instance.kind)
        }
    }

    // ── bindings declared in the tree: who reaches whom, and how far the port reaches ─────────
    for (const binding of state.bindings) {
        const port = portById.get(binding.providerPortId)
        if (port === undefined) continue
        const consumer = serviceById(state, binding.consumerId)
        const provider = serviceById(state, port.serviceId)
        if (consumer === undefined || provider === undefined) continue
        const from = nodeIds.treeService(pathOfNode(state, consumer.id))
        const to = nodeIds.treeService(pathOfNode(state, provider.id))
        const consumerBoundary = boundaryOf(state, consumer.id)
        const providerBoundary = boundaryOf(state, provider.id)
        const consumerEnvironment = environmentNameOf(
            state,
            binding.consumerEnvId
        )
        const providerEnvironment = environmentNameOf(
            state,
            binding.providerEnvId
        )
        const crossingEnvironment =
            consumerEnvironment !== null &&
            providerEnvironment !== null &&
            consumerEnvironment !== providerEnvironment
        addEdge(
            from,
            to,
            'binds',
            `${binding.envVar ?? binding.alias} · ${exposureWord(graphExposureOf(port.exposure))}`,
            consumerBoundary?.id !== providerBoundary?.id,
            crossingEnvironment
        )
    }

    return { nodes, edges, events: [] }
}
