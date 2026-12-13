import { TOOL_CATALOG } from '../core/catalog'
import { toolsFor } from '../detect-match/match'
import {
    DEFAULT_PLACEMENT,
    DEFAULT_ROLLOUT,
    type ProjectTopologyState,
} from '../core/seed'
import { newId } from '../core/state'
import { primitiveInfo } from '../core/types'

import type { ComposeSource } from '../compose/compose-source'
import type {
    Binding,
    ComponentDecl,
    ComponentLink,
    Exposure,
    LoadBalancerDecl,
    PlacementMode,
    PortDecl,
    PortProtocol,
    Primitive,
    ProcessDecl,
    RolloutStrategy,
    RouteTarget,
    RouterDecl,
    ServiceOrigin,
    ServiceTopology,
    ToolInstall,
} from '../core/types'
import type { BuildDecl, SourceDecl } from '../../source/model'
import type { RunnerDecl } from '../../source/models/runner'

/**
 * Creating a service, as one pure step.
 *
 * The project API creates the real row. Everything the row cannot hold — which environments it is
 * placed in, its ports and how far they reach, replicas, placement, rollout, bindings — is written
 * to the topology in the same operation, so the graph, the service pages and the preview planner
 * read one model instead of guessing. The function is pure: the store applies it, a spec can check
 * it, and a future backend receives the same shape.
 */

export interface ServicePortSpec {
    number: number
    name: string
    protocol: PortProtocol
    exposure: Exposure
    publishedAs: number | null
}

export interface ServiceDependencySpec {
    providerId: string
    /** The provider port; null means "its first port". */
    providerPortId: string | null
    alias: string
    envVar: string | null
}

/**
 * One more component of a composite service: its own primitive, image, command, copies, placement
 * and ports. The service's top-level fields describe its FIRST component; these are the rest.
 */
export interface ComponentSpec {
    name: string
    primitive: Primitive
    image: string | null
    command: string | null
    replicas: number
    placement: PlacementMode
    rollout: RolloutStrategy
    ports: readonly ServicePortSpec[]
    config: Readonly<Record<string, string>>
    source?: SourceDecl
    build?: BuildDecl | null
    runner?: RunnerDecl
}

/** A wire between two components of the new service, by component name. */
export interface ComponentLinkSpec {
    fromName: string
    toName: string
    /** The target's port number; null means its first port. */
    toPort: number | null
    alias: string
    envVar: string | null
}

export interface CreatedServiceSpec {
    serviceId: string
    projectId: string
    name: string
    primitive: Primitive
    scope: 'project' | 'global'
    origin: ServiceOrigin
    image: string | null
    /** Environment ids, in the order the form listed them. Empty = not placed (a draft/global). */
    environments: readonly string[]
    replicas: number
    placement: PlacementMode
    rollout: RolloutStrategy
    ports: readonly ServicePortSpec[]
    dependencies: readonly ServiceDependencySpec[]
    baseDomain: string | null
    /** Name of the first component. Defaults to `main`; a stack names it (`web`). */
    primaryName?: string
    /** Labels stored on the service: tier, owner. */
    labels?: Readonly<Record<string, string>>
    /** Start command of the first component. */
    command?: string | null
    /** Primitive-specific settings of the first component. */
    config?: Readonly<Record<string, string>>
    /** Where the first component comes from, and how it is built. */
    source?: SourceDecl
    build?: BuildDecl | null
    runner?: RunnerDecl
    /** The other components, when the service is composite. */
    components?: readonly ComponentSpec[]
    /** Wires between the components. */
    componentLinks?: readonly ComponentLinkSpec[]
    /** Where the compose file lives, when the service was imported from one. */
    compose?: ComposeSource
}

function slug(text: string): string {
    return (
        text
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'service'
    )
}

function defaultHealthCheck() {
    return {
        path: '/health',
        intervalSeconds: 10,
        timeoutSeconds: 3,
        healthyThreshold: 2,
        unhealthyThreshold: 3,
    }
}

function componentFrom(
    id: string,
    name: string,
    spec: Pick<
        ComponentSpec,
        | 'primitive'
        | 'image'
        | 'command'
        | 'replicas'
        | 'placement'
        | 'rollout'
        | 'config'
        | 'source'
        | 'build'
        | 'runner'
    >
): { component: ComponentDecl; process: ProcessDecl; replicas: number } {
    const info = primitiveInfo(spec.primitive)
    const replicas = Math.max(0, Math.trunc(spec.replicas))
    const processId = `${id}:p0`
    const config = { ...spec.config }
    return {
        replicas,
        component: {
            id,
            name,
            primitive: spec.primitive,
            image: spec.image,
            placement: {
                ...DEFAULT_PLACEMENT,
                mode: spec.placement,
                replicas,
                minAvailable: replicas > 1 ? 1 : 0,
                priority: info.stateful ? 'high' : 'normal',
            },
            rollout: {
                ...DEFAULT_ROLLOUT,
                strategy: spec.rollout,
                maxSurge: replicas > 1 ? 1 : 0,
                maxUnavailable: replicas > 1 ? 1 : 0,
            },
            composeService: null,
            ...(Object.keys(config).length > 0 ? { config } : {}),
            ...(spec.source !== undefined ? { source: spec.source } : {}),
            ...(spec.build !== undefined ? { build: spec.build } : {}),
            ...(spec.runner !== undefined ? { runner: spec.runner } : {}),
        },
        process: {
            id: processId,
            componentId: id,
            name: info.processType === 'web' ? 'web' : info.processType,
            type: info.processType,
            command: spec.command,
            replicas,
        },
    }
}

export function serviceFromSpec(
    state: ProjectTopologyState,
    spec: CreatedServiceSpec
): ServiceTopology {
    const info = primitiveInfo(spec.primitive)
    const primaryId = `${spec.serviceId}:main`
    const primary = componentFrom(
        primaryId,
        spec.primaryName?.trim() ?? 'main',
        {
            primitive: spec.primitive,
            image: spec.image,
            command: spec.command ?? null,
            replicas: spec.replicas,
            placement: spec.placement,
            rollout: spec.rollout,
            config: spec.config ?? {},
            ...(spec.source !== undefined ? { source: spec.source } : {}),
            ...(spec.build !== undefined ? { build: spec.build } : {}),
            ...(spec.runner !== undefined ? { runner: spec.runner } : {}),
        }
    )
    const built = [primary]
    const usedIds = new Set([primaryId])
    for (const extra of spec.components ?? []) {
        let id = `${spec.serviceId}:${slug(extra.name)}`
        for (let n = 2; usedIds.has(id); n += 1)
            id = `${spec.serviceId}:${slug(extra.name)}-${String(n)}`
        usedIds.add(id)
        built.push(componentFrom(id, extra.name, extra))
    }

    const ports: PortDecl[] = []
    const portLists: readonly (readonly ServicePortSpec[])[] = [
        spec.ports,
        ...(spec.components ?? []).map((entry) => entry.ports),
    ]
    portLists.forEach((list, at) => {
        const owner = built[at]
        if (!owner) return
        for (const port of list) {
            ports.push({
                id: `${spec.serviceId}:port:${String(ports.length)}:${String(port.number)}`,
                name: port.name.trim() === '' ? 'port' : port.name.trim(),
                number: port.number,
                protocol: port.protocol,
                exposure: port.exposure,
                publishedAs: port.publishedAs,
                processId: owner.process.id,
                source: 'declared',
                confidence: 1,
                confirmed: true,
            })
        }
    })

    const idByName = new Map(
        built.map((entry) => [slug(entry.component.name), entry.component.id])
    )
    const componentLinks: ComponentLink[] = []
    for (const link of spec.componentLinks ?? []) {
        const from = idByName.get(slug(link.fromName))
        const to = idByName.get(slug(link.toName))
        if (from === undefined || to === undefined || from === to) continue
        const targetProcess = built.find((entry) => entry.component.id === to)
            ?.process.id
        const port =
            ports.find(
                (entry) =>
                    entry.processId === targetProcess &&
                    (link.toPort === null || entry.number === link.toPort)
            ) ?? ports.find((entry) => entry.processId === targetProcess)
        componentLinks.push({
            id: `${spec.serviceId}:link:${String(componentLinks.length)}`,
            fromComponentId: from,
            toComponentId: to,
            toPortId: port?.id ?? null,
            alias:
                link.alias.trim() === ''
                    ? slug(link.toName)
                    : link.alias.trim(),
            envVar:
                link.envVar === null || link.envVar.trim() === ''
                    ? null
                    : link.envVar.trim(),
        })
    }

    const suffix =
        state.network.dnsSuffix.trim() === ''
            ? 'project.internal'
            : state.network.dnsSuffix
    return {
        serviceId: spec.serviceId,
        projectId: spec.projectId,
        name: spec.name,
        kind: info.kind,
        scope: spec.scope,
        origin: spec.origin,
        image: spec.image,
        labels: { ...(spec.labels ?? {}) },
        replicas: primary.replicas,
        healthyReplicas: primary.replicas,
        components: built.map((entry) => entry.component),
        ...(componentLinks.length > 0 ? { componentLinks } : {}),
        processes: built.map((entry) => entry.process),
        ports,
        environments: [...new Set(spec.environments)],
        internalName: `${slug(spec.name)}.${suffix}`,
        ...(spec.compose === undefined ? {} : { compose: spec.compose }),
    }
}

/** Applies a new service, its bindings, its public routes and the tools that detect it. */
export function addCreatedService(
    state: ProjectTopologyState,
    spec: CreatedServiceSpec
): ProjectTopologyState {
    if (state.services.some((service) => service.serviceId === spec.serviceId))
        return state
    const service = serviceFromSpec(state, spec)

    const bindings: Binding[] = []
    for (const dependency of spec.dependencies) {
        const provider = state.services.find(
            (entry) => entry.serviceId === dependency.providerId
        )
        if (!provider) continue
        const port =
            provider.ports.find(
                (entry) => entry.id === dependency.providerPortId
            ) ?? provider.ports[0]
        if (!port) continue
        const alias =
            dependency.alias.trim() === ''
                ? slug(provider.name)
                : dependency.alias.trim()
        bindings.push({
            id: newId('bind'),
            consumerId: spec.serviceId,
            providerId: provider.serviceId,
            providerPortId: port.id,
            alias,
            envVar:
                dependency.envVar?.trim() === ''
                    ? null
                    : (dependency.envVar?.trim() ?? null),
            scope: 'project',
            grantedProjects: [],
            createdAt: new Date().toISOString(),
        })
    }

    const routers: RouterDecl[] = []
    const loadBalancers: LoadBalancerDecl[] = []
    const projectSlug =
        state.network.dnsSuffix.replace(/\.internal$/, '') || 'project'
    const domain = spec.baseDomain ?? `${projectSlug}.example.test`
    const middlewares = state.middlewares
        .filter(
            (entry) =>
                entry.kind === 'redirect-https' ||
                entry.kind === 'headers' ||
                entry.kind === 'compress'
        )
        .map((entry) => entry.id)
    const entrypoints =
        state.entrypoints.length > 0
            ? state.entrypoints.map((entry) => entry.id)
            : ['web', 'websecure']
    const replicasOf = (processId: string) =>
        service.processes.find((entry) => entry.id === processId)?.replicas ??
        service.replicas
    const componentOf = (processId: string) => {
        const process = service.processes.find(
            (entry) => entry.id === processId
        )
        return service.components.find(
            (entry) => entry.id === process?.componentId
        )
    }
    const publicPorts = service.ports.filter(
        (port) => port.exposure === 'public'
    )
    const seenPerComponent = new Map<string, number>()
    publicPorts.forEach((port) => {
        const owner = componentOf(port.processId)
        const primaryComponent =
            owner === undefined || owner.id === `${spec.serviceId}:main`
        const label = primaryComponent
            ? spec.name
            : `${spec.name} ${owner.name}`
        const hostBase = primaryComponent
            ? slug(spec.name)
            : `${slug(spec.name)}-${slug(owner.name)}`
        const seen = seenPerComponent.get(owner?.id ?? '') ?? 0
        seenPerComponent.set(owner?.id ?? '', seen + 1)
        let target: RouteTarget = {
            type: 'service',
            serviceId: spec.serviceId,
            portId: port.id,
        }
        if (replicasOf(port.processId) > 1) {
            const lb: LoadBalancerDecl = {
                id: `${spec.serviceId}:lb:${port.id}`,
                name: `${label} ${port.name} balancer`,
                algorithm: 'round_robin',
                targets: [
                    { serviceId: spec.serviceId, portId: port.id, weight: 1 },
                ],
                healthCheck: defaultHealthCheck(),
                sticky: {
                    enabled: false,
                    cookie: 'dpl_route',
                    ttlSeconds: 3600,
                },
                retries: 2,
                timeoutSeconds: 30,
                circuitBreaker: { enabled: false, errorRatioPercent: 50 },
            }
            loadBalancers.push(lb)
            target = { type: 'lb', lbId: lb.id }
        }
        routers.push({
            id: `${spec.serviceId}:router:${port.id}`,
            name: `${label} ${port.name}`,
            enabled: true,
            entrypoints,
            hosts: [
                `${hostBase}${seen === 0 ? '' : `-${String(port.number)}`}.${domain}`,
            ],
            pathPrefix: null,
            methods: [],
            headers: {},
            middlewares,
            target,
            priority: null,
            tls: true,
        })
    })

    // The same strong-match rule as the seed: a created Postgres gets its console proposed, not
    // silently attached.
    const installs: ToolInstall[] = []
    if (service.kind !== 'tool') {
        for (const entry of toolsFor(service, TOOL_CATALOG)) {
            if (entry.match.score < 4 || entry.tool.detect.includes('label'))
                continue
            if (
                state.toolInstalls.some(
                    (install) => install.toolId === entry.tool.id
                )
            )
                continue
            if (installs.some((install) => install.toolId === entry.tool.id))
                continue
            installs.push({
                id: newId('inst'),
                toolId: entry.tool.id,
                toolServiceId: null,
                projectId: state.projectId,
                targets: [spec.serviceId],
                mode: entry.tool.mode,
                enabled: false,
                attachedBy: 'auto',
                createdAt: new Date().toISOString(),
            })
        }
    }

    return {
        ...state,
        services: [...state.services, service],
        bindings: [...state.bindings, ...bindings],
        routers: [...state.routers, ...routers],
        loadBalancers: [...state.loadBalancers, ...loadBalancers],
        toolInstalls: [...state.toolInstalls, ...installs],
    }
}
