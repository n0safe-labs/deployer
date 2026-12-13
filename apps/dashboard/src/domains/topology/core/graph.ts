import { canReach, exposureRank } from '../detect-match/match'
import { EVERY_SERVICE } from './types'

import type {
    Binding,
    Entrypoint,
    LoadBalancerDecl,
    NetworkPolicy,
    PortDecl,
    ProjectNetwork,
    RouterDecl,
    ServiceKind,
    ServiceTopology,
    ToolInstall,
} from './types'

/**
 * The whole network of a project as a graph the screen can draw and a human can audit.
 *
 * Nodes are the internet, entrypoints, routers, load balancers and services. Edges are the ways
 * a request or a connection can travel: internet to entrypoint, entrypoint to router, router to
 * target, balancer to replicas' service, consumer to provider through a binding, tool to the
 * service it is attached to. The same structure answers "what can reach my database?" and "which
 * ports are open to the world?", which is what a review needs.
 */

export type NodeKind = 'internet' | 'entrypoint' | 'router' | 'lb' | ServiceKind

export interface GraphNode {
    id: string
    kind: NodeKind
    label: string
    /** Extra line under the label ("3 replicas", "app.example.com"). */
    detail: string
    /** Column in a left-to-right layout; filled by `layoutLayers`. */
    layer: number
}

export type EdgeKind = 'entry' | 'route' | 'balance' | 'binding' | 'tool'

export interface GraphEdge {
    id: string
    from: string
    to: string
    kind: EdgeKind
    label: string
}

export interface NetworkGraph {
    nodes: GraphNode[]
    edges: GraphEdge[]
}

export const INTERNET = 'internet'

export interface GraphInput {
    services: readonly ServiceTopology[]
    bindings: readonly Binding[]
    routers: readonly RouterDecl[]
    loadBalancers: readonly LoadBalancerDecl[]
    entrypoints: readonly Entrypoint[]
    toolInstalls: readonly ToolInstall[]
}

export function buildGraph(input: GraphInput): NetworkGraph {
    const nodes: GraphNode[] = [
        {
            id: INTERNET,
            kind: 'internet',
            label: 'Internet',
            detail: 'Clients',
            layer: 0,
        },
    ]
    const edges: GraphEdge[] = []
    const nodeIds = new Set<string>([INTERNET])
    const addNode = (node: GraphNode) => {
        if (nodeIds.has(node.id)) return
        nodeIds.add(node.id)
        nodes.push(node)
    }

    for (const entry of input.entrypoints) {
        addNode({
            id: `ep:${entry.id}`,
            kind: 'entrypoint',
            label: entry.name,
            detail: `${entry.protocol} :${String(entry.port)}${entry.tls ? ' TLS' : ''}`,
            layer: 1,
        })
        edges.push({
            id: `e:${INTERNET}>${entry.id}`,
            from: INTERNET,
            to: `ep:${entry.id}`,
            kind: 'entry',
            label: `:${String(entry.port)}`,
        })
    }
    for (const lb of input.loadBalancers) {
        addNode({
            id: `lb:${lb.id}`,
            kind: 'lb',
            label: lb.name,
            detail: lb.algorithm.replace('_', ' '),
            layer: 3,
        })
        for (const target of lb.targets) {
            edges.push({
                id: `e:lb:${lb.id}>${target.serviceId}:${target.portId}`,
                from: `lb:${lb.id}`,
                to: `svc:${target.serviceId}`,
                kind: 'balance',
                label:
                    target.weight === 1
                        ? ''
                        : `weight ${String(target.weight)}`,
            })
        }
    }
    for (const router of input.routers) {
        addNode({
            id: `rt:${router.id}`,
            kind: 'router',
            label: router.name,
            detail: `${router.hosts[0] ?? 'any host'}${router.pathPrefix ?? ''}`,
            layer: 2,
        })
        for (const entrypointId of router.entrypoints) {
            if (nodeIds.has(`ep:${entrypointId}`)) {
                edges.push({
                    id: `e:${entrypointId}>${router.id}`,
                    from: `ep:${entrypointId}`,
                    to: `rt:${router.id}`,
                    kind: 'route',
                    label: '',
                })
            }
        }
        edges.push(
            router.target.type === 'lb'
                ? {
                      id: `e:rt:${router.id}>lb`,
                      from: `rt:${router.id}`,
                      to: `lb:${router.target.lbId}`,
                      kind: 'route',
                      label: '',
                  }
                : {
                      id: `e:rt:${router.id}>svc`,
                      from: `rt:${router.id}`,
                      to: `svc:${router.target.serviceId}`,
                      kind: 'route',
                      label: '',
                  }
        )
    }
    for (const service of input.services) {
        addNode({
            id: `svc:${service.serviceId}`,
            kind: service.kind,
            label: service.name,
            detail: `${String(service.healthyReplicas)}/${String(service.replicas)} replicas`,
            layer: 4,
        })
    }
    for (const binding of input.bindings) {
        const providers = nodeIds.has(`svc:${binding.providerId}`)
            ? [binding.providerId]
            : []
        const consumers =
            binding.consumerId === EVERY_SERVICE
                ? input.services.map((service) => service.serviceId)
                : [binding.consumerId]
        for (const provider of providers) {
            for (const consumer of consumers) {
                if (consumer === provider || !nodeIds.has(`svc:${consumer}`))
                    continue
                edges.push({
                    id: `e:b:${binding.id}:${consumer}`,
                    from: `svc:${consumer}`,
                    to: `svc:${provider}`,
                    kind: 'binding',
                    label: binding.alias,
                })
            }
        }
    }
    for (const install of input.toolInstalls) {
        for (const target of install.targets) {
            if (
                install.toolServiceId !== null &&
                nodeIds.has(`svc:${target}`) &&
                nodeIds.has(`svc:${install.toolServiceId}`)
            ) {
                edges.push({
                    id: `e:t:${install.id}:${target}`,
                    from: `svc:${install.toolServiceId}`,
                    to: `svc:${target}`,
                    kind: 'tool',
                    label: install.mode,
                })
            }
        }
    }
    // Drop edges whose ends do not exist (a router pointing at a deleted service).
    const valid = edges.filter(
        (edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to)
    )
    return layoutLayers({ nodes, edges: valid })
}

/**
 * Left-to-right layers: the internet first, then edge pieces, then services by how many binding
 * hops separate them from something the edge reaches (consumers left of providers). Cycles are
 * tolerated: a node already placed is not moved again.
 */
export function layoutLayers(graph: NetworkGraph): NetworkGraph {
    const layer = new Map<string, number>()
    for (const node of graph.nodes) {
        if (node.kind === 'internet') layer.set(node.id, 0)
        else if (node.kind === 'entrypoint') layer.set(node.id, 1)
        else if (node.kind === 'router') layer.set(node.id, 2)
        else if (node.kind === 'lb') layer.set(node.id, 3)
    }
    const bindingEdges = graph.edges.filter(
        (edge) => edge.kind === 'binding' || edge.kind === 'tool'
    )
    // Services reached from the edge sit at 4; their providers one column further right, and so on.
    const reached = new Set(
        graph.edges
            .filter((edge) => edge.kind === 'route' || edge.kind === 'balance')
            .map((edge) => edge.to)
            .filter((id) => id.startsWith('svc:'))
    )
    const services = graph.nodes.filter((node) => node.id.startsWith('svc:'))
    for (const service of services)
        if (reached.has(service.id)) layer.set(service.id, 4)
    // Relax: a provider is at least one layer right of each consumer. Bounded passes so a cycle ends.
    for (let pass = 0; pass < services.length + 1; pass += 1) {
        let changed = false
        for (const edge of bindingEdges) {
            const from = layer.get(edge.from) ?? 4
            const target = edge.kind === 'tool' ? from : from + 1
            const current = layer.get(edge.to)
            if (
                edge.kind === 'binding' &&
                (current === undefined || current < target) &&
                target <= 4 + services.length
            ) {
                layer.set(edge.to, target)
                changed = true
            }
        }
        if (!changed) break
    }
    for (const service of services)
        if (!layer.has(service.id)) layer.set(service.id, 4)
    return {
        edges: graph.edges,
        nodes: graph.nodes.map((node) => ({
            ...node,
            layer: layer.get(node.id) ?? node.layer,
        })),
    }
}

/** Nodes grouped by column, in a stable order, for drawing. */
export function columns(graph: NetworkGraph): GraphNode[][] {
    const byLayer = new Map<number, GraphNode[]>()
    for (const node of graph.nodes)
        byLayer.set(node.layer, [...(byLayer.get(node.layer) ?? []), node])
    return [...byLayer.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, nodes]) =>
            nodes.sort((a, b) => a.label.localeCompare(b.label))
        )
}

// ── audits ───────────────────────────────────────────────────────────────────

export interface PortConflict {
    kind: 'duplicate-in-service' | 'published-twice'
    port: number
    services: string[]
    message: string
}

/**
 * Two things that cannot both be true:
 *  - one service has the same port number open in two processes (the second would fail to bind);
 *  - two services publish the same node port (only one can have it).
 */
export function findPortConflicts(
    services: readonly ServiceTopology[]
): PortConflict[] {
    const conflicts: PortConflict[] = []
    for (const service of services) {
        const seen = new Map<string, PortDecl>()
        for (const port of service.ports) {
            const key = `${String(port.number)}/${port.protocol === 'udp' ? 'udp' : 'tcp'}`
            const first = seen.get(key)
            if (first && first.processId !== port.processId) {
                conflicts.push({
                    kind: 'duplicate-in-service',
                    port: port.number,
                    services: [service.name],
                    message: `${service.name} opens ${String(port.number)} in two processes; the second cannot start.`,
                })
            }
            seen.set(key, port)
        }
    }
    const published = new Map<number, string[]>()
    for (const service of services) {
        for (const port of service.ports) {
            if (port.publishedAs !== null)
                published.set(port.publishedAs, [
                    ...(published.get(port.publishedAs) ?? []),
                    service.name,
                ])
        }
    }
    for (const [number, names] of published) {
        const unique = [...new Set(names)]
        if (unique.length > 1) {
            conflicts.push({
                kind: 'published-twice',
                port: number,
                services: unique,
                message: `${unique.join(' and ')} both publish node port ${String(number)}.`,
            })
        }
    }
    return conflicts
}

export type Severity = 'info' | 'warn' | 'danger'

export interface ExposureFinding {
    severity: Severity
    serviceId: string
    port: number
    message: string
}

const SENSITIVE_PORTS = new Set([
    5432, 3306, 6379, 27017, 9200, 11211, 5672, 9092, 4222, 22,
])

/**
 * What a security review would flag: sensitive ports open wider than the project, public ports
 * with no router serving them, and the reverse (a router for a port that is not public).
 */
export function exposureFindings(
    services: readonly ServiceTopology[],
    routers: readonly RouterDecl[],
    loadBalancers: readonly LoadBalancerDecl[]
): ExposureFinding[] {
    const findings: ExposureFinding[] = []
    const routedPorts = new Set<string>()
    for (const router of routers) {
        if (!router.enabled) continue
        if (router.target.type === 'service')
            routedPorts.add(router.target.portId)
        else {
            const lb = loadBalancers.find(
                (entry) =>
                    entry.id ===
                    (router.target.type === 'lb' ? router.target.lbId : '')
            )
            for (const target of lb?.targets ?? [])
                routedPorts.add(target.portId)
        }
    }
    for (const service of services) {
        for (const port of service.ports) {
            if (
                SENSITIVE_PORTS.has(port.number) &&
                exposureRank(port.exposure) >= exposureRank('global')
            ) {
                findings.push({
                    severity: 'danger',
                    serviceId: service.serviceId,
                    port: port.number,
                    message: `${service.name} exposes ${port.name} (${String(port.number)}) beyond its project.`,
                })
            }
            if (port.publishedAs !== null && SENSITIVE_PORTS.has(port.number)) {
                findings.push({
                    severity: 'danger',
                    serviceId: service.serviceId,
                    port: port.number,
                    message: `${service.name} publishes ${port.name} on node port ${String(port.publishedAs)}: anyone who can reach the node can try it.`,
                })
            }
            if (port.exposure === 'public' && !routedPorts.has(port.id)) {
                findings.push({
                    severity: 'warn',
                    serviceId: service.serviceId,
                    port: port.number,
                    message: `${service.name} port ${String(port.number)} is marked public but no router serves it.`,
                })
            }
            if (port.exposure !== 'public' && routedPorts.has(port.id)) {
                findings.push({
                    severity: 'info',
                    serviceId: service.serviceId,
                    port: port.number,
                    message: `A router serves ${service.name} port ${String(port.number)}, which is marked ${port.exposure}. The router makes it reachable anyway.`,
                })
            }
            if (!port.confirmed && port.source !== 'declared') {
                findings.push({
                    severity: 'info',
                    serviceId: service.serviceId,
                    port: port.number,
                    message: `${service.name} port ${String(port.number)} was detected (${port.source}) and is not confirmed yet.`,
                })
            }
        }
    }
    return findings
}

// ── network policy ───────────────────────────────────────────────────────────

export type PolicyVerdict =
    { allowed: true; by: string } | { allowed: false; by: string }

/**
 * Can `consumer` open `port` of `provider`? Order of evaluation, like a firewall: an explicit
 * deny wins; then an explicit allow; then a binding; then the project's default stance.
 */
export function evaluatePolicy(
    network: Pick<ProjectNetwork, 'defaultStance' | 'policies'>,
    consumer: Pick<ServiceTopology, 'serviceId' | 'projectId'>,
    provider: Pick<ServiceTopology, 'serviceId' | 'projectId'>,
    port: Pick<PortDecl, 'id' | 'number' | 'exposure'>,
    bindings: readonly Binding[]
): PolicyVerdict {
    const applies = (policy: NetworkPolicy): boolean =>
        policy.enabled &&
        (policy.from.includes(EVERY_SERVICE) ||
            policy.from.includes(consumer.serviceId)) &&
        (policy.to.includes(EVERY_SERVICE) ||
            policy.to.includes(provider.serviceId)) &&
        (policy.ports.length === 0 || policy.ports.includes(port.number))
    const denied = network.policies.find(
        (policy) => policy.action === 'deny' && applies(policy)
    )
    if (denied) return { allowed: false, by: `Denied by “${denied.name}”.` }
    const reach = canReach(consumer, provider, port, bindings)
    if (!reach.reachable) return { allowed: false, by: reach.reason }
    const allowed = network.policies.find(
        (policy) => policy.action === 'allow' && applies(policy)
    )
    if (allowed) return { allowed: true, by: `Allowed by “${allowed.name}”.` }
    const bound = bindings.some(
        (binding) =>
            binding.providerId === provider.serviceId &&
            binding.providerPortId === port.id &&
            (binding.consumerId === EVERY_SERVICE ||
                binding.consumerId === consumer.serviceId)
    )
    if (bound) return { allowed: true, by: 'A binding connects them.' }
    return network.defaultStance === 'allow-project'
        ? {
              allowed: true,
              by: 'The project network allows traffic inside the project by default.',
          }
        : {
              allowed: false,
              by: 'The project network denies everything that no policy or binding allows.',
          }
}

/** Every (consumer, provider, port) pair and its verdict: the reachability matrix. */
export function reachabilityMatrix(
    services: readonly ServiceTopology[],
    network: Pick<ProjectNetwork, 'defaultStance' | 'policies'>,
    bindings: readonly Binding[]
): {
    consumer: string
    provider: string
    port: PortDecl
    verdict: PolicyVerdict
}[] {
    const rows: {
        consumer: string
        provider: string
        port: PortDecl
        verdict: PolicyVerdict
    }[] = []
    for (const consumer of services) {
        for (const provider of services) {
            if (consumer.serviceId === provider.serviceId) continue
            for (const port of provider.ports) {
                rows.push({
                    consumer: consumer.serviceId,
                    provider: provider.serviceId,
                    port,
                    verdict: evaluatePolicy(
                        network,
                        consumer,
                        provider,
                        port,
                        bindings
                    ),
                })
            }
        }
    }
    return rows
}
