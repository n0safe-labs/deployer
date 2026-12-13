import {
    Groups,
    GroupsPath,
    NetworkProviders,
    ReleasesPreviews,
    ServicesServiceId,
    ServicesServiceIdComponents,
    SettingsIntegrations,
} from '@/routes'

import { INTERNAL_PROJECT_ID, ORG_ID, nodeIds } from '../types'

import type {
    EnvKind,
    InfraEdge,
    InfraEvent,
    InfraGraph,
    InfraKind,
    InfraNode,
    InfraSnapshot,
    InfraStatus,
    SnapshotEnvironment,
    SnapshotPreview,
    SnapshotProject,
    SnapshotService,
    EdgeKind,
} from '../types'

/**
 * Turns a snapshot of what exists into the graph. Pure: same snapshot, same graph.
 *
 * The builder owns every decision about where a thing sits and what connects to what, so a new
 * screen never has to rediscover that "a domain belongs to its environment" or "a binding from a
 * preview to the staging database crosses an environment".
 */

export function statusOf(
    service: Pick<SnapshotService, 'active' | 'replicas' | 'healthyReplicas'>
): InfraStatus {
    if (!service.active || service.replicas === 0) return 'idle'
    if (service.healthyReplicas === 0) return 'fault'
    if (service.healthyReplicas < service.replicas) return 'motion'
    return 'live'
}

function kindOfService(service: SnapshotService): InfraKind {
    switch (service.kind) {
        case 'database':
            return 'database'
        case 'worker':
            return 'worker'
        case 'job':
            return 'job'
        case 'tool':
            return 'tool'
        default:
            return 'service'
    }
}

interface Where {
    projectId: string | null
    environmentId: string | null
}

export function buildInfra(snapshot: InfraSnapshot): InfraGraph {
    const nodes: InfraNode[] = []
    const edges: InfraEdge[] = []
    const where = new Map<string, Where>()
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
            >
    ) => {
        if (seen.has(node.id)) return
        seen.add(node.id)
        const full: InfraNode = {
            projectId: null,
            environmentId: null,
            envKind: null,
            previewId: null,
            meta: {},
            href: null,
            ...node,
        }
        nodes.push(full)
        where.set(full.id, {
            projectId: full.projectId,
            environmentId: full.environmentId,
        })
    }

    let edgeSequence = 0
    const addEdge = (
        from: string,
        to: string,
        kind: EdgeKind,
        label: string,
        external = false
    ) => {
        if (!seen.has(from) || !seen.has(to) || from === to) return
        const a = where.get(from)
        const b = where.get(to)
        const crossProject =
            a?.projectId != null &&
            b?.projectId != null &&
            a.projectId !== b.projectId
        const crossEnv =
            !crossProject &&
            a?.projectId != null &&
            a.projectId === b?.projectId &&
            a.environmentId != null &&
            b.environmentId != null &&
            a.environmentId !== b.environmentId
        edgeSequence += 1
        edges.push({
            id: `e${String(edgeSequence)}:${kind}:${from}>${to}`,
            from,
            to,
            kind,
            label,
            crossEnv,
            crossProject,
            external,
        })
    }

    addNode({
        id: ORG_ID,
        kind: 'organization',
        label: snapshot.organization.name,
        sublabel: `${String(snapshot.projects.length)} project${snapshot.projects.length === 1 ? '' : 's'}`,
        parentId: null,
        scope: 'project',
        status: 'unknown',
        href: Groups(),
    })

    // ── providers and externals sit at the top, shared by everything ───────────
    for (const provider of snapshot.providers) {
        addNode({
            id: nodeIds.provider(provider.id),
            kind: 'provider',
            label: provider.name,
            sublabel: provider.type,
            parentId: ORG_ID,
            scope: 'global',
            status: provider.status,
            href:
                provider.type === 'dns'
                    ? NetworkProviders()
                    : SettingsIntegrations(),
            meta: { Type: provider.type },
        })
    }
    for (const external of snapshot.externals) {
        addNode({
            id: nodeIds.external(external.id),
            kind: 'external',
            label: external.name,
            sublabel: external.host,
            parentId: ORG_ID,
            scope: 'external',
            status: 'unknown',
            meta: { Host: external.host },
        })
    }

    // ── an index of every service, so a binding can point across projects ──────
    const serviceIndex = new Map<
        string,
        { project: SnapshotProject; service: SnapshotService }
    >()
    for (const project of snapshot.projects)
        for (const service of project.services)
            serviceIndex.set(service.id, { project, service })

    /** The graph nodes a service is drawn as: one per environment it runs in, or its single unplaced node. */
    const instanceNodes = (service: SnapshotService): string[] => {
        const unplaced = nodeIds.unplaced(service.id)
        if (service.scope === 'global')
            return seen.has(unplaced) ? [unplaced] : []
        const ids = service.environmentIds
            .map((environmentId) => nodeIds.instance(service.id, environmentId))
            .filter((id) => seen.has(id))
        if (ids.length > 0) return ids
        return seen.has(unplaced) ? [unplaced] : []
    }

    /**
     * A preview is a mode of a service: one deployment hangs off the service's instance in the
     * environment it was cut from. What it is wired to is drawn as edges: to a real instance
     * (`binds`, crossing an environment when it is not the baseline), or to another preview, its own
     * copy, or a stub (`previews`).
     */
    const addPreviews = (project: SnapshotProject) => {
        const envById = new Map(
            project.environments.map((env) => [env.id, env])
        )
        const serviceById = new Map(
            project.services.map((service) => [service.id, service])
        )
        const statusFor: Record<SnapshotPreview['status'], InfraStatus> = {
            running: 'live',
            building: 'motion',
            failed: 'fault',
            sleeping: 'idle',
            'awaiting-approval': 'idle',
        }
        const wordFor: Record<SnapshotPreview['status'], string> = {
            running: 'running',
            building: 'building',
            failed: 'failed',
            sleeping: 'asleep',
            'awaiting-approval': 'waiting for approval',
        }
        for (const preview of project.previews) {
            const service = serviceById.get(preview.serviceId)
            if (!service) continue
            const baseline = envById.get(preview.baselineEnvironmentId)
            const host = nodeIds.instance(
                service.id,
                preview.baselineEnvironmentId
            )
            const previewNode = nodeIds.preview(preview.id)
            addNode({
                id: previewNode,
                kind: 'preview',
                label: preview.label,
                sublabel: `${preview.branch ?? service.name}, ${wordFor[preview.status]}`,
                parentId: seen.has(host)
                    ? host
                    : baseline
                      ? nodeIds.environment(baseline.id)
                      : nodeIds.project(project.id),
                scope: 'project',
                status: statusFor[preview.status],
                projectId: project.id,
                environmentId: baseline?.id ?? null,
                previewId: preview.id,
                href: ReleasesPreviews(),
                meta: {
                    Service: service.name,
                    'Cut from': baseline?.name ?? 'unknown',
                    ...(preview.branch ? { Branch: preview.branch } : {}),
                    ...(preview.url ? { Address: preview.url } : {}),
                    ...(preview.expiresAt
                        ? { Expires: preview.expiresAt }
                        : {}),
                },
            })
        }
        // Wiring is added in a second pass so a preview can point at one declared after it.
        for (const preview of project.previews) {
            const from = nodeIds.preview(preview.id)
            if (!seen.has(from)) continue
            for (const wiring of preview.wiring) {
                const dependency = serviceById.get(wiring.dependencyId)
                const pin = wiring.pinned ? ', pinned' : ''
                const target = wiring.target
                switch (target.kind) {
                    case 'instance': {
                        if (!dependency) break
                        const instance =
                            dependency.scope === 'global'
                                ? nodeIds.unplaced(dependency.id)
                                : nodeIds.instance(
                                      dependency.id,
                                      target.environmentId
                                  )
                        addEdge(
                            from,
                            seen.has(instance)
                                ? instance
                                : (instanceNodes(dependency)[0] ?? instance),
                            'binds',
                            `${wiring.alias} (${target.access}${pin})`
                        )
                        break
                    }
                    case 'preview':
                        addEdge(
                            from,
                            nodeIds.preview(target.previewId),
                            'previews',
                            `${wiring.alias} (its preview${pin})`
                        )
                        break
                    case 'own':
                    case 'stub': {
                        const part = nodeIds.previewPart(
                            preview.id,
                            wiring.dependencyId
                        )
                        addNode({
                            id: part,
                            kind:
                                target.kind === 'own'
                                    ? dependency
                                        ? kindOfService(dependency)
                                        : 'service'
                                    : 'tool',
                            label:
                                target.kind === 'own'
                                    ? `${dependency?.name ?? wiring.alias} copy`
                                    : target.name,
                            sublabel:
                                target.kind === 'own'
                                    ? target.summary
                                    : 'Stand-in',
                            parentId: from,
                            scope: 'project',
                            status: 'live',
                            projectId: project.id,
                            environmentId:
                                where.get(from)?.environmentId ?? null,
                            previewId: preview.id,
                            meta:
                                target.kind === 'own'
                                    ? { Data: target.summary }
                                    : { 'Stand-in': target.name },
                        })
                        addEdge(
                            from,
                            part,
                            'previews',
                            `${wiring.alias} (${target.kind === 'own' ? 'own copy' : 'stub'}${pin})`
                        )
                        break
                    }
                    case 'denied':
                        break
                }
            }
        }
    }

    /**
     * A service that holds several primitives opens into them: one node per component under the
     * instance, and the wires between components as edges that never leave the instance. A service
     * with one component draws no children, so a plain web app looks exactly as before.
     */
    const addComponents = (
        project: SnapshotProject,
        service: SnapshotService,
        environmentId: string,
        env: SnapshotEnvironment | undefined
    ) => {
        const components = service.components ?? []
        if (components.length < 2) return
        const parent = nodeIds.instance(service.id, environmentId)
        for (const component of components) {
            const parentStatus = statusOf(service)
            addNode({
                id: nodeIds.component(service.id, environmentId, component.id),
                kind: 'component',
                label: component.name,
                sublabel: `${component.primitive}${component.ports.length > 0 ? `, ${component.ports[0] ?? ''}` : ''}`,
                parentId: parent,
                scope: 'project',
                status:
                    component.replicas === 0 && parentStatus === 'live'
                        ? 'idle'
                        : parentStatus,
                projectId: project.id,
                environmentId,
                envKind: env?.kind ?? null,
                href: ServicesServiceIdComponents({ serviceId: service.id }),
                meta: {
                    Primitive: component.primitive,
                    Source: component.source,
                    Copies: String(component.replicas),
                    ...(component.ports.length > 0
                        ? { Ports: component.ports.join('; ') }
                        : {}),
                },
            })
        }
        for (const link of service.componentLinks ?? []) {
            addEdge(
                nodeIds.component(
                    service.id,
                    environmentId,
                    link.fromComponentId
                ),
                nodeIds.component(
                    service.id,
                    environmentId,
                    link.toComponentId
                ),
                'binds',
                link.alias
            )
        }
    }

    // ── projects, environments, domains, instances ─────────────────────────────
    for (const project of snapshot.projects) {
        const projectNode = nodeIds.project(project.id)
        const liveEnvs = project.environments.length
        const previews = project.previews.length
        addNode({
            id: projectNode,
            kind: 'project',
            label: project.name,
            sublabel: `${String(liveEnvs)} environment${liveEnvs === 1 ? '' : 's'}${previews > 0 ? `, ${String(previews)} preview${previews === 1 ? '' : 's'}` : ''}`,
            parentId: ORG_ID,
            scope: 'project',
            status: 'unknown',
            projectId: project.id,
            href: Groups(),
            meta: {
                Services: String(project.services.length),
                'Base domain': project.baseDomain ?? 'none',
            },
        })
        if (project.network) {
            addNode({
                id: nodeIds.network(project.id),
                kind: 'network',
                label: 'Project network',
                sublabel: `${project.network.cidr}, ${project.network.stance === 'deny-all' ? 'deny by default' : 'open inside'}`,
                parentId: projectNode,
                scope: 'project',
                status: project.network.mutualTls ? 'live' : 'idle',
                projectId: project.id,
                href: Groups(),
                meta: {
                    Range: project.network.cidr,
                    'Default stance': project.network.stance,
                    'Mutual TLS': project.network.mutualTls ? 'on' : 'off',
                },
            })
        }

        const envById = new Map<string, SnapshotEnvironment>(
            project.environments.map((env) => [env.id, env])
        )
        for (const env of project.environments) {
            addNode({
                id: nodeIds.environment(env.id),
                kind: 'environment',
                label: env.name,
                sublabel: env.kind,
                parentId: projectNode,
                scope: 'project',
                status: 'unknown',
                projectId: project.id,
                environmentId: env.id,
                envKind: env.kind,
                href: Groups(),
                meta: { Kind: env.kind },
            })
        }

        // Instances (and the services not placed anywhere).
        for (const service of project.services) {
            const kind = kindOfService(service)
            const base = {
                kind,
                label: service.name,
                scope:
                    service.scope === 'global'
                        ? ('global' as const)
                        : ('project' as const),
                status: statusOf(service),
                projectId: project.id,
                href: ServicesServiceId({ serviceId: service.id }),
            }
            if (service.scope === 'global') {
                addNode({
                    ...base,
                    id: nodeIds.unplaced(service.id),
                    sublabel: `Shared, ${String(service.healthyReplicas)}/${String(service.replicas)} replicas`,
                    parentId: ORG_ID,
                    meta: { Owner: project.name },
                })
                continue
            }
            const placed = service.environmentIds.filter((environmentId) =>
                envById.has(environmentId)
            )
            if (placed.length === 0) {
                addNode({
                    ...base,
                    id: nodeIds.unplaced(service.id),
                    sublabel: 'Not deployed yet',
                    parentId: projectNode,
                    status: 'idle',
                })
                continue
            }
            for (const environmentId of placed) {
                const env = envById.get(environmentId)
                addNode({
                    ...base,
                    id: nodeIds.instance(service.id, environmentId),
                    sublabel: `${String(service.healthyReplicas)}/${String(service.replicas)} replicas${service.port !== null ? `, :${String(service.port)}` : ''}${(service.components?.length ?? 0) > 1 ? `, ${String(service.components?.length ?? 0)} components` : ''}`,
                    parentId: nodeIds.environment(environmentId),
                    environmentId,
                    envKind: env?.kind ?? null,
                    meta: {
                        Environment: env?.name ?? environmentId,
                        ...(service.port !== null
                            ? { Port: String(service.port) }
                            : {}),
                    },
                })
                addComponents(project, service, environmentId, env)
            }
        }

        // Domains, their routers and balancers.
        const productionEnv =
            project.environments.find((env) => env.kind === 'production') ??
            project.environments[0]
        for (const domain of project.domains) {
            const environmentId =
                domain.environmentId ?? productionEnv?.id ?? null
            const env = environmentId ? envById.get(environmentId) : undefined
            const parentId =
                environmentId && envById.has(environmentId)
                    ? nodeIds.environment(environmentId)
                    : projectNode
            const domainNode = nodeIds.domain(domain.id)
            addNode({
                id: domainNode,
                kind: 'domain',
                label: domain.domain,
                sublabel: domain.verified ? 'Verified' : 'Waiting for DNS',
                parentId,
                scope: 'project',
                status: domain.verified ? 'live' : 'motion',
                projectId: project.id,
                environmentId: env?.id ?? null,
                envKind: env?.kind ?? null,
                href: GroupsPath({ path: ['domains'] }),
            })
            // The domain depends on its DNS provider, so the edge points from the domain to it.
            if (domain.dnsProviderId)
                addEdge(
                    domainNode,
                    nodeIds.provider(domain.dnsProviderId),
                    'uses',
                    'DNS'
                )

            const targets = domain.targetServiceIds
                .map((serviceId) =>
                    project.services.find((service) => service.id === serviceId)
                )
                .filter(
                    (service): service is SnapshotService =>
                        service !== undefined
                )
            if (targets.length === 0) continue
            const routerNode = nodeIds.router(domain.id)
            addNode({
                id: routerNode,
                kind: 'router',
                label: 'Router',
                sublabel: domain.domain,
                parentId,
                scope: 'project',
                status: 'live',
                projectId: project.id,
                environmentId: env?.id ?? null,
                envKind: env?.kind ?? null,
                href: Groups(),
            })
            addEdge(domainNode, routerNode, 'routes', 'host')
            let last = routerNode
            if (domain.viaLoadBalancer) {
                const lbNode = nodeIds.lb(domain.id)
                addNode({
                    id: lbNode,
                    kind: 'lb',
                    label: 'Load balancer',
                    sublabel: `${String(targets.length)} target${targets.length === 1 ? '' : 's'}`,
                    parentId,
                    scope: 'project',
                    status: 'live',
                    projectId: project.id,
                    environmentId: env?.id ?? null,
                    envKind: env?.kind ?? null,
                    href: Groups(),
                })
                addEdge(routerNode, lbNode, 'routes', '')
                last = lbNode
            }
            for (const target of targets) {
                const instance = environmentId
                    ? nodeIds.instance(target.id, environmentId)
                    : nodeIds.unplaced(target.id)
                const to = seen.has(instance)
                    ? instance
                    : nodeIds.unplaced(target.id)
                // A router that sends traffic to one component's port reaches that component, not the whole service.
                const owners = (
                    environmentId
                        ? (domain.targetComponentIds?.[target.id] ?? [])
                        : []
                )
                    .map((componentId) =>
                        nodeIds.component(
                            target.id,
                            environmentId ?? '',
                            componentId
                        )
                    )
                    .filter((id) => seen.has(id))
                if (owners.length === 0) addEdge(last, to, 'routes', '')
                else
                    for (const owner of owners)
                        addEdge(last, owner, 'routes', '')
            }
        }
    }

    // ── tools ──────────────────────────────────────────────────────────────────
    for (const project of snapshot.projects) {
        for (const tool of project.tools) {
            const toolNode = nodeIds.tool(`${project.id}:${tool.id}`)
            addNode({
                id: toolNode,
                kind: 'tool',
                label: tool.name,
                sublabel: tool.enabled
                    ? tool.scope === 'global'
                        ? 'Shared tool'
                        : 'Project tool'
                    : 'Not running',
                parentId:
                    tool.scope === 'global'
                        ? ORG_ID
                        : nodeIds.project(project.id),
                scope: tool.scope === 'global' ? 'global' : 'project',
                status: tool.enabled ? 'live' : 'idle',
                projectId: tool.scope === 'global' ? null : project.id,
                href: GroupsPath({ path: ['tools'] }),
            })
            for (const targetId of tool.targetServiceIds) {
                const entry = serviceIndex.get(targetId)
                if (!entry) continue
                for (const instance of instanceNodes(entry.service))
                    addEdge(toolNode, instance, 'tool', '')
            }
        }
    }

    // ── bindings: who talks to whom, and across what ───────────────────────────
    // An explicit provider environment wins; otherwise the provider in the consumer's own environment.
    const resolveProvider = (
        provider: SnapshotService,
        consumerEnv: string | null,
        explicitEnv: string | null
    ): string | undefined => {
        if (provider.scope === 'global') return nodeIds.unplaced(provider.id)
        if (explicitEnv && provider.environmentIds.includes(explicitEnv))
            return nodeIds.instance(provider.id, explicitEnv)
        if (
            explicitEnv === null &&
            consumerEnv !== null &&
            provider.environmentIds.includes(consumerEnv)
        )
            return nodeIds.instance(provider.id, consumerEnv)
        return instanceNodes(provider)[0]
    }

    for (const project of snapshot.projects) {
        for (const binding of project.bindings) {
            const consumer = serviceIndex.get(binding.consumerId)
            const provider = serviceIndex.get(binding.providerId)
            if (!consumer || !provider) continue
            const consumerEnvs = binding.consumerEnvironmentId
                ? [binding.consumerEnvironmentId]
                : consumer.service.environmentIds
            const consumerNodes =
                consumerEnvs.length > 0
                    ? consumerEnvs.map((environmentId) =>
                          nodeIds.instance(consumer.service.id, environmentId)
                      )
                    : [nodeIds.unplaced(consumer.service.id)]
            for (const [index, from] of consumerNodes.entries()) {
                if (!seen.has(from)) continue
                const target = resolveProvider(
                    provider.service,
                    consumerEnvs[index] ?? null,
                    binding.providerEnvironmentId
                )
                if (target) addEdge(from, target, 'binds', binding.alias)
            }
        }
    }

    // ── providers deliver code and images ──────────────────────────────────────
    for (const project of snapshot.projects) {
        for (const service of project.services) {
            for (const instance of instanceNodes(service)) {
                if (service.gitProviderId)
                    addEdge(
                        nodeIds.provider(service.gitProviderId),
                        instance,
                        'deploys',
                        'git'
                    )
                if (service.registryId)
                    addEdge(
                        nodeIds.provider(service.registryId),
                        instance,
                        'deploys',
                        'image'
                    )
            }
        }
    }

    // ── previews: deployments of a service, living on its instance in the baseline ──
    for (const project of snapshot.projects) addPreviews(project)

    // ── externals ──────────────────────────────────────────────────────────────
    for (const external of snapshot.externals) {
        for (const serviceId of external.usedBy) {
            const entry = serviceIndex.get(serviceId)
            if (!entry) continue
            for (const instance of instanceNodes(entry.service))
                addEdge(
                    instance,
                    nodeIds.external(external.id),
                    'uses',
                    'calls',
                    true
                )
        }
    }

    // ── the platform itself, as a project among projects ───────────────────────
    if (snapshot.platform.length > 0) {
        const internalNode = nodeIds.project(INTERNAL_PROJECT_ID)
        addNode({
            id: internalNode,
            kind: 'project',
            label: '_internal',
            sublabel: `${String(snapshot.platform.length)} platform services`,
            parentId: ORG_ID,
            scope: 'platform',
            status: 'unknown',
            projectId: INTERNAL_PROJECT_ID,
            href: Groups(),
        })
        for (const service of snapshot.platform) {
            addNode({
                id: nodeIds.platform(service.name),
                kind: 'platform',
                label: service.name,
                sublabel: `${String(service.running)}/${String(service.total)} running, ${service.role}`,
                parentId: internalNode,
                scope: 'platform',
                status:
                    service.total === 0
                        ? 'unknown'
                        : service.running === service.total
                          ? 'live'
                          : service.running === 0
                            ? 'fault'
                            : 'motion',
                projectId: INTERNAL_PROJECT_ID,
                href: GroupsPath({ path: ['_internal'] }),
                meta: { Role: service.role },
            })
        }
        for (const service of snapshot.platform) {
            for (const target of service.links)
                addEdge(
                    nodeIds.platform(service.name),
                    nodeIds.platform(target),
                    'binds',
                    ''
                )
        }
        // Every public domain is routed by the platform's edge.
        if (seen.has(nodeIds.platform('traefik'))) {
            for (const project of snapshot.projects) {
                for (const domain of project.domains)
                    addEdge(
                        nodeIds.domain(domain.id),
                        nodeIds.platform('traefik'),
                        'uses',
                        'edge'
                    )
            }
        }
    }

    const events: InfraEvent[] = snapshot.events.filter((event) =>
        seen.has(event.nodeId)
    )
    return { nodes, edges, events }
}

/** Environment kinds present in the graph, for the filter chips. */
export function envKindsIn(graph: InfraGraph): EnvKind[] {
    return [
        ...new Set(
            graph.nodes
                .map((node) => node.envKind)
                .filter((kind): kind is EnvKind => kind !== null)
        ),
    ]
}
