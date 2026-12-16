import {
    defaultBuild,
    emptySource,
    imageRefOf,
    needsBuild,
    sourceFromImage,
    type BuildDecl,
    type SourceDecl,
} from '../../source/model'
import { defaultRunner } from '../../source/models/runner'

import { healthFromCompose, volumesFromCompose } from '../compose/compose'
import {
    acceptComposeCheck,
    recordComposeCheck,
    type ComposeSnapshot,
    type ComposeSource,
} from '../compose/compose-source'
import {
    DEFAULT_PLACEMENT,
    DEFAULT_ROLLOUT,
    type ProjectTopologyState,
} from './seed'
import { primitiveInfo } from './types'

import type { PlannedComponent, SplitPlan } from '../compose/compose'
import type {
    Binding,
    ComponentDecl,
    LoadBalancerDecl,
    MiddlewareDecl,
    NetworkPolicy,
    PlacementPolicy,
    PortDecl,
    ProcessDecl,
    ProjectNetwork,
    RolloutPolicy,
    RouteTarget,
    RouterDecl,
    ServiceTopology,
    ToolDecl,
    ToolInstall,
} from './types'
import type { RunnerDecl } from '../../source/models/runner'

/**
 * Every change a screen can make to a project's topology, as a pure function from state to
 * state. The preview store applies them; a real backend would receive the same operations as
 * procedures. Keeping them pure makes them testable and keeps the screens free of bookkeeping.
 *
 * Conventions: an unknown id is a no-op (the screen may race a delete); a function that must
 * keep an invariant (a service keeps at least one component) refuses by returning the state
 * unchanged.
 */

type State = ProjectTopologyState

let sequence = 0
export function newId(prefix: string): string {
    sequence += 1
    return `${prefix}-${Date.now().toString(36)}${sequence.toString(36)}`
}

function mapService(
    state: State,
    serviceId: string,
    change: (service: ServiceTopology) => ServiceTopology
): State {
    return {
        ...state,
        services: state.services.map((service) =>
            service.serviceId === serviceId ? change(service) : service
        ),
    }
}

/** Replicas shown for a service: the sum over its components' placement, healthy follows unless stopped. */
export function recount(service: ServiceTopology): ServiceTopology {
    const replicas = service.components.reduce(
        (total, component) => total + component.placement.replicas,
        0
    )
    return {
        ...service,
        replicas,
        healthyReplicas: Math.min(
            service.healthyReplicas === 0 && replicas > 0
                ? replicas
                : service.healthyReplicas,
            replicas
        ),
    }
}

// ── services and components ──────────────────────────────────────────────────

export function addService(state: State, service: ServiceTopology): State {
    return { ...state, services: [...state.services, service] }
}

export function removeService(state: State, serviceId: string): State {
    return {
        ...state,
        services: state.services.filter(
            (service) => service.serviceId !== serviceId
        ),
        bindings: state.bindings.filter(
            (binding) =>
                binding.providerId !== serviceId &&
                binding.consumerId !== serviceId
        ),
        routers: state.routers.filter(
            (router) =>
                router.target.type !== 'service' ||
                router.target.serviceId !== serviceId
        ),
        loadBalancers: state.loadBalancers.map((lb) => ({
            ...lb,
            targets: lb.targets.filter(
                (target) => target.serviceId !== serviceId
            ),
        })),
        toolInstalls: state.toolInstalls.map((install) => ({
            ...install,
            targets: install.targets.filter((target) => target !== serviceId),
        })),
        network: {
            ...state.network,
            policies: state.network.policies.map((policy) => ({
                ...policy,
                from: policy.from.filter((id) => id !== serviceId),
                to: policy.to.filter((id) => id !== serviceId),
            })),
        },
    }
}

export function updateService(
    state: State,
    serviceId: string,
    patch: Partial<
        Pick<
            ServiceTopology,
            'name' | 'scope' | 'labels' | 'internalName' | 'environments'
        >
    >
): State {
    return mapService(state, serviceId, (service) => ({ ...service, ...patch }))
}

export function addComponent(
    state: State,
    serviceId: string,
    component: Omit<ComponentDecl, 'id'> & { id?: string }
): State {
    return mapService(state, serviceId, (service) => {
        const id = component.id ?? newId(`${serviceId}:c`)
        const info = primitiveInfo(component.primitive)
        const process: ProcessDecl = {
            id: `${id}:p0`,
            componentId: id,
            name: info.processType === 'web' ? 'web' : info.processType,
            type: info.processType,
            command: null,
            replicas: component.placement.replicas,
        }
        return recount({
            ...service,
            components: [...service.components, { ...component, id }],
            processes: [...service.processes, process],
        })
    })
}

export function removeComponent(
    state: State,
    serviceId: string,
    componentId: string
): State {
    const service = state.services.find(
        (entry) => entry.serviceId === serviceId
    )
    if (!service || service.components.length <= 1) return state
    const processIds = new Set(
        service.processes
            .filter((process) => process.componentId === componentId)
            .map((process) => process.id)
    )
    const removedPorts = new Set(
        service.ports
            .filter((port) => processIds.has(port.processId))
            .map((port) => port.id)
    )
    const next = mapService(state, serviceId, (current) =>
        recount({
            ...current,
            components: current.components.filter(
                (component) => component.id !== componentId
            ),
            processes: current.processes.filter(
                (process) => process.componentId !== componentId
            ),
            ports: current.ports.filter((port) => !removedPorts.has(port.id)),
        })
    )
    return {
        ...next,
        bindings: next.bindings.filter(
            (binding) => !removedPorts.has(binding.providerPortId)
        ),
        routers: next.routers.filter(
            (router) =>
                router.target.type !== 'service' ||
                !removedPorts.has(router.target.portId)
        ),
    }
}

export function updateComponent(
    state: State,
    serviceId: string,
    componentId: string,
    patch: Partial<Pick<ComponentDecl, 'name' | 'image' | 'primitive'>>
): State {
    return mapService(state, serviceId, (service) => ({
        ...service,
        components: service.components.map((component) =>
            component.id === componentId
                ? { ...component, ...patch }
                : component
        ),
    }))
}

export function setPlacement(
    state: State,
    serviceId: string,
    componentId: string,
    placement: PlacementPolicy
): State {
    return mapService(state, serviceId, (service) =>
        recount({
            ...service,
            components: service.components.map((component) =>
                component.id === componentId
                    ? { ...component, placement }
                    : component
            ),
            processes: service.processes.map((process) =>
                process.componentId === componentId
                    ? { ...process, replicas: placement.replicas }
                    : process
            ),
        })
    )
}

export function setRollout(
    state: State,
    serviceId: string,
    componentId: string,
    rollout: RolloutPolicy
): State {
    return mapService(state, serviceId, (service) => ({
        ...service,
        components: service.components.map((component) =>
            component.id === componentId ? { ...component, rollout } : component
        ),
    }))
}

// ── processes and ports ──────────────────────────────────────────────────────

export function addProcess(
    state: State,
    serviceId: string,
    process: Omit<ProcessDecl, 'id'>
): State {
    return mapService(state, serviceId, (service) => ({
        ...service,
        processes: [
            ...service.processes,
            { ...process, id: newId(`${serviceId}:p`) },
        ],
    }))
}

export function updateProcess(
    state: State,
    serviceId: string,
    processId: string,
    patch: Partial<Omit<ProcessDecl, 'id' | 'componentId'>>
): State {
    return mapService(state, serviceId, (service) => ({
        ...service,
        processes: service.processes.map((process) =>
            process.id === processId ? { ...process, ...patch } : process
        ),
    }))
}

export function removeProcess(
    state: State,
    serviceId: string,
    processId: string
): State {
    const service = state.services.find(
        (entry) => entry.serviceId === serviceId
    )
    if (!service) return state
    const removedPorts = new Set(
        service.ports
            .filter((port) => port.processId === processId)
            .map((port) => port.id)
    )
    const next = mapService(state, serviceId, (current) => ({
        ...current,
        processes: current.processes.filter(
            (process) => process.id !== processId
        ),
        ports: current.ports.filter((port) => port.processId !== processId),
    }))
    return {
        ...next,
        bindings: next.bindings.filter(
            (binding) => !removedPorts.has(binding.providerPortId)
        ),
    }
}

export function addPort(
    state: State,
    serviceId: string,
    port: Omit<PortDecl, 'id'>
): State {
    return mapService(state, serviceId, (service) => ({
        ...service,
        ports: [...service.ports, { ...port, id: newId(`${serviceId}:port`) }],
    }))
}

export function updatePort(
    state: State,
    serviceId: string,
    portId: string,
    patch: Partial<Omit<PortDecl, 'id' | 'processId'>>
): State {
    return mapService(state, serviceId, (service) => ({
        ...service,
        ports: service.ports.map((port) =>
            port.id === portId ? { ...port, ...patch } : port
        ),
    }))
}

/** An operator accepted a detected port: it stops being a suggestion. */
export function confirmPort(
    state: State,
    serviceId: string,
    portId: string
): State {
    return updatePort(state, serviceId, portId, { confirmed: true })
}

export function removePort(
    state: State,
    serviceId: string,
    portId: string
): State {
    const next = mapService(state, serviceId, (service) => ({
        ...service,
        ports: service.ports.filter((port) => port.id !== portId),
    }))
    const loadBalancers = next.loadBalancers.map((lb) => ({
        ...lb,
        targets: lb.targets.filter((target) => target.portId !== portId),
    }))
    const emptied = new Set(
        loadBalancers.filter((lb) => lb.targets.length === 0).map((lb) => lb.id)
    )
    return {
        ...next,
        bindings: next.bindings.filter(
            (binding) => binding.providerPortId !== portId
        ),
        // A router whose target port is gone, or whose balancer has nothing left to balance, would only ever answer 502/503.
        routers: next.routers.filter((router) =>
            router.target.type === 'service'
                ? router.target.portId !== portId
                : !emptied.has(router.target.lbId)
        ),
        loadBalancers,
    }
}

/** Replace a service's ports with the detector's candidates (keeping the confirmed ones). */
export function applyDetection(
    state: State,
    serviceId: string,
    detected: {
        number: number
        name: string
        protocol: PortDecl['protocol']
        source: PortDecl['source']
        confidence: number
    }[]
): State {
    return mapService(state, serviceId, (service) => {
        const processId = service.processes[0]?.id
        if (!processId) return service
        const kept = service.ports.filter((port) => port.confirmed)
        const added: PortDecl[] = detected
            .filter(
                (candidate) =>
                    !kept.some((port) => port.number === candidate.number)
            )
            .map((candidate) => ({
                id: newId(`${serviceId}:port`),
                name: candidate.name,
                number: candidate.number,
                protocol: candidate.protocol,
                exposure: 'project',
                publishedAs: null,
                processId,
                source: candidate.source,
                confidence: candidate.confidence,
                confirmed: false,
            }))
        return { ...service, ports: [...kept, ...added] }
    })
}

// ── bindings ─────────────────────────────────────────────────────────────────

export function addBinding(
    state: State,
    binding: Omit<Binding, 'id' | 'createdAt'>
): State {
    return {
        ...state,
        bindings: [
            ...state.bindings,
            {
                ...binding,
                id: newId('bind'),
                createdAt: new Date().toISOString(),
            },
        ],
    }
}

export function updateBinding(
    state: State,
    bindingId: string,
    patch: Partial<Omit<Binding, 'id' | 'createdAt'>>
): State {
    return {
        ...state,
        bindings: state.bindings.map((binding) =>
            binding.id === bindingId ? { ...binding, ...patch } : binding
        ),
    }
}

export function removeBinding(state: State, bindingId: string): State {
    return {
        ...state,
        bindings: state.bindings.filter((binding) => binding.id !== bindingId),
    }
}

// ── routing ──────────────────────────────────────────────────────────────────

export function addRouter(state: State, router: Omit<RouterDecl, 'id'>): State {
    return {
        ...state,
        routers: [...state.routers, { ...router, id: newId('rt') }],
    }
}

export function updateRouter(
    state: State,
    routerId: string,
    patch: Partial<Omit<RouterDecl, 'id'>>
): State {
    return {
        ...state,
        routers: state.routers.map((router) =>
            router.id === routerId ? { ...router, ...patch } : router
        ),
    }
}

export function removeRouter(state: State, routerId: string): State {
    return {
        ...state,
        routers: state.routers.filter((router) => router.id !== routerId),
    }
}

export function addMiddleware(
    state: State,
    middleware: Omit<MiddlewareDecl, 'id'>
): State {
    return {
        ...state,
        middlewares: [...state.middlewares, { ...middleware, id: newId('mw') }],
    }
}

export function updateMiddleware(
    state: State,
    middlewareId: string,
    patch: Partial<Omit<MiddlewareDecl, 'id'>>
): State {
    return {
        ...state,
        middlewares: state.middlewares.map((entry) =>
            entry.id === middlewareId ? { ...entry, ...patch } : entry
        ),
    }
}

export function removeMiddleware(state: State, middlewareId: string): State {
    return {
        ...state,
        middlewares: state.middlewares.filter(
            (entry) => entry.id !== middlewareId
        ),
        routers: state.routers.map((router) => ({
            ...router,
            middlewares: router.middlewares.filter((id) => id !== middlewareId),
        })),
    }
}

export function addLoadBalancer(
    state: State,
    lb: Omit<LoadBalancerDecl, 'id'>
): State {
    return {
        ...state,
        loadBalancers: [...state.loadBalancers, { ...lb, id: newId('lb') }],
    }
}

export function updateLoadBalancer(
    state: State,
    lbId: string,
    patch: Partial<Omit<LoadBalancerDecl, 'id'>>
): State {
    return {
        ...state,
        loadBalancers: state.loadBalancers.map((lb) =>
            lb.id === lbId ? { ...lb, ...patch } : lb
        ),
    }
}

/** Removing a balancer sends the routers that used it straight to its first target. */
export function removeLoadBalancer(state: State, lbId: string): State {
    const lb = state.loadBalancers.find((entry) => entry.id === lbId)
    const first = lb?.targets[0]
    return {
        ...state,
        loadBalancers: state.loadBalancers.filter((entry) => entry.id !== lbId),
        routers: state.routers.flatMap((router) => {
            if (router.target.type !== 'lb' || router.target.lbId !== lbId)
                return [router]
            return first
                ? [
                      {
                          ...router,
                          target: {
                              type: 'service' as const,
                              serviceId: first.serviceId,
                              portId: first.portId,
                          },
                      },
                  ]
                : []
        }),
    }
}

// ── network and policy ───────────────────────────────────────────────────────

export function updateNetwork(
    state: State,
    patch: Partial<Omit<ProjectNetwork, 'projectId' | 'policies'>>
): State {
    return { ...state, network: { ...state.network, ...patch } }
}

export function addPolicy(
    state: State,
    policy: Omit<NetworkPolicy, 'id'>
): State {
    return {
        ...state,
        network: {
            ...state.network,
            policies: [
                ...state.network.policies,
                { ...policy, id: newId('pol') },
            ],
        },
    }
}

export function updatePolicy(
    state: State,
    policyId: string,
    patch: Partial<Omit<NetworkPolicy, 'id'>>
): State {
    return {
        ...state,
        network: {
            ...state.network,
            policies: state.network.policies.map((policy) =>
                policy.id === policyId ? { ...policy, ...patch } : policy
            ),
        },
    }
}

export function removePolicy(state: State, policyId: string): State {
    return {
        ...state,
        network: {
            ...state.network,
            policies: state.network.policies.filter(
                (policy) => policy.id !== policyId
            ),
        },
    }
}

// ── tools ────────────────────────────────────────────────────────────────────

export function declareTool(state: State, tool: Omit<ToolDecl, 'id'>): State {
    return {
        ...state,
        customTools: [...state.customTools, { ...tool, id: newId('tool') }],
    }
}

export function removeCustomTool(state: State, toolId: string): State {
    return {
        ...state,
        customTools: state.customTools.filter((tool) => tool.id !== toolId),
        toolInstalls: state.toolInstalls.filter(
            (install) => install.toolId !== toolId
        ),
    }
}

export function installTool(
    state: State,
    install: Omit<ToolInstall, 'id' | 'createdAt' | 'projectId'>
): State {
    const existing = state.toolInstalls.find(
        (entry) => entry.toolId === install.toolId
    )
    if (existing) {
        return {
            ...state,
            toolInstalls: state.toolInstalls.map((entry) =>
                entry.id === existing.id
                    ? {
                          ...entry,
                          enabled: install.enabled,
                          targets: [
                              ...new Set([
                                  ...entry.targets,
                                  ...install.targets,
                              ]),
                          ],
                          attachedBy:
                              install.attachedBy === 'manual'
                                  ? 'manual'
                                  : entry.attachedBy,
                      }
                    : entry
            ),
        }
    }
    return {
        ...state,
        toolInstalls: [
            ...state.toolInstalls,
            {
                ...install,
                id: newId('inst'),
                projectId: state.projectId,
                createdAt: new Date().toISOString(),
            },
        ],
    }
}

export function updateToolInstall(
    state: State,
    installId: string,
    patch: Partial<Pick<ToolInstall, 'enabled' | 'targets' | 'mode'>>
): State {
    return {
        ...state,
        toolInstalls: state.toolInstalls.map((install) =>
            install.id === installId ? { ...install, ...patch } : install
        ),
    }
}

export function uninstallTool(state: State, installId: string): State {
    return {
        ...state,
        toolInstalls: state.toolInstalls.filter(
            (install) => install.id !== installId
        ),
    }
}

// ── applying a compose split ─────────────────────────────────────────────────

/**
 * Creates the services, components, ports, the public routes they need and the bindings a
 * `SplitPlan` describes. A service the backend already holds gets the id the caller passes in
 * `options.ids`; otherwise it is local (its id starts with `local-`) because nothing outside this
 * store holds it yet.
 */
/**
 * A compose service names an image (a published one: a registry source) or a build context (code
 * somewhere we do not know yet: a git source with no repository, which the service's Build tab
 * flags until a provider is chosen). Either way the component records where it comes from.
 */
function sourceOfPlanned(
    image: string | null,
    build: string | null,
    dockerfile: string | null,
    compose?: ComposeSource
): { source: SourceDecl; build: BuildDecl | null } {
    if (image !== null && image !== '' && build === null)
        return { source: sourceFromImage(image), build: null }
    const context = build ?? '.'
    const rootDirectory = context === '.' ? '' : context
    return {
        source:
            compose === undefined
                ? { ...emptySource('github'), rootDirectory }
                : {
                      ...emptySource('github'),
                      connectionId: compose.connectionId ?? compose.appId,
                      location: `${compose.owner}/${compose.repo}`,
                      refType: 'branch',
                      ref:
                          compose.branch.trim() === ''
                              ? 'main'
                              : compose.branch.trim(),
                      rootDirectory,
                  },
        build: {
            ...defaultBuild(),
            builder: 'dockerfile',
            dockerfilePath: dockerfile ?? 'Dockerfile',
            context: '.',
        },
    }
}

function runnerOfPlanned(
    entry: PlannedComponent,
    processType: ReturnType<typeof primitiveInfo>['processType']
): RunnerDecl {
    const base = defaultRunner({
        processType,
        stateful: entry.stateful,
        scalesToZero: entry.primitive === 'function',
        staticSite: entry.primitive === 'static-site',
        healthPath: '',
    })
    return {
        ...base,
        command: entry.command ?? '',
        health: healthFromCompose(entry.healthcheck) ?? base.health,
        volumes: volumesFromCompose(entry.volumes),
    }
}

export interface SplitApplyOptions {
    /** Backend ids by planned service name. A name without an id stays a local service. */
    ids?: ReadonlyMap<string, string>
    /** The project's own domain for public routes; the network suffix is used when absent. */
    baseDomain?: string | null
    /** Environment names the import places every new service in. */
    environments?: readonly string[]
}

export function applySplitPlan(
    state: State,
    plan: SplitPlan,
    composeName: string,
    compose?: ComposeSource,
    options: SplitApplyOptions = {}
): State {
    const projectSlug = state.network.dnsSuffix.replace(/\.internal$/, '')
    const configuredDomain = options.baseDomain?.trim() ?? ''
    const domain =
        configuredDomain === ''
            ? `${projectSlug}.example.test`
            : configuredDomain
    const idByName = new Map<string, string>()
    const created: ServiceTopology[] = []
    const routers: RouterDecl[] = []
    const loadBalancers: LoadBalancerDecl[] = []
    const slugOf = (text: string): string =>
        text
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'service'
    for (const planned of plan.services) {
        const serviceId = options.ids?.get(planned.name) ?? newId('local')
        idByName.set(planned.name, serviceId)
        const components: ComponentDecl[] = []
        const processes: ProcessDecl[] = []
        const ports: PortDecl[] = []
        planned.components.forEach((entry, index) => {
            const componentId = `${serviceId}:c${String(index)}`
            const info = primitiveInfo(entry.primitive)
            const processId = `${componentId}:p0`
            components.push({
                id: componentId,
                name: planned.components.length === 1 ? 'main' : entry.name,
                primitive: entry.primitive,
                image: entry.image,
                placement: {
                    ...DEFAULT_PLACEMENT,
                    mode: entry.stateful ? 'stateful' : 'replicated',
                    replicas: entry.replicas,
                    minAvailable: entry.replicas > 1 ? 1 : 0,
                },
                rollout: {
                    ...DEFAULT_ROLLOUT,
                    strategy: entry.stateful ? 'recreate' : 'rolling',
                },
                composeService: entry.composeService,
                runner: runnerOfPlanned(entry, info.processType),
                ...sourceOfPlanned(
                    entry.image,
                    entry.build,
                    entry.dockerfile,
                    compose
                ),
            })
            processes.push({
                id: processId,
                componentId,
                name: info.processType === 'web' ? 'web' : info.processType,
                type: info.processType,
                command: entry.command,
                replicas: entry.replicas,
            })
            for (const port of entry.ports) {
                ports.push({
                    id: `${processId}:port:${String(port.number)}`,
                    name: port.name,
                    number: port.number,
                    protocol: port.protocol,
                    exposure: port.exposure,
                    publishedAs: port.publishedAs,
                    processId,
                    source: 'compose',
                    confidence: 0.9,
                    confirmed: false,
                })
            }
        })
        const replicas = components.reduce(
            (total, component) => total + component.placement.replicas,
            0
        )
        const primary = components[0]
        created.push({
            serviceId,
            projectId: state.projectId,
            name: planned.name,
            kind: primary ? primitiveInfo(primary.primitive).kind : 'app',
            scope: 'project',
            origin: {
                type: 'compose',
                ref: composeName,
                composeService:
                    planned.components.length === 1
                        ? (planned.components[0]?.composeService ?? null)
                        : null,
            },
            image:
                planned.components.length === 1
                    ? (planned.components[0]?.image ?? null)
                    : null,
            labels: {},
            replicas,
            healthyReplicas: 0,
            components,
            processes,
            ports,
            environments: [...(options.environments ?? [])],
            internalName: `${slugOf(planned.name)}.${projectSlug}.internal`,
            ...(compose === undefined ? {} : { compose }),
        })

        // A public compose port becomes a route, so "it is published" does not only live in the port
        // table: the imported service is reachable the moment it is created.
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
        const seenPerComponent = new Map<string, number>()
        for (const port of ports.filter(
            (entry) => entry.exposure === 'public'
        )) {
            const process = processes.find(
                (entry) => entry.id === port.processId
            )
            const component = components.find(
                (entry) => entry.id === process?.componentId
            )
            const isPrimary =
                component === undefined || component.name === 'main'
            const label = isPrimary
                ? planned.name
                : `${planned.name} ${component.name}`
            const hostBase = isPrimary
                ? slugOf(planned.name)
                : `${slugOf(planned.name)}-${slugOf(component.name)}`
            const seen = seenPerComponent.get(component?.id ?? '') ?? 0
            seenPerComponent.set(component?.id ?? '', seen + 1)
            let target: RouteTarget = {
                type: 'service',
                serviceId,
                portId: port.id,
            }
            if ((process?.replicas ?? 0) > 1) {
                const lb: LoadBalancerDecl = {
                    id: `${serviceId}:lb:${port.id}`,
                    name: `${label} ${port.name} balancer`,
                    algorithm: 'round_robin',
                    targets: [{ serviceId, portId: port.id, weight: 1 }],
                    healthCheck: {
                        path: '/health',
                        intervalSeconds: 10,
                        timeoutSeconds: 3,
                        healthyThreshold: 2,
                        unhealthyThreshold: 3,
                    },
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
                id: `${serviceId}:router:${port.id}`,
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
        }
    }
    const bindings: Binding[] = []
    for (const planned of plan.bindings) {
        const consumerId = idByName.get(planned.consumer)
        const providerId = idByName.get(planned.provider)
        const provider = created.find(
            (service) => service.serviceId === providerId
        )
        const port =
            provider?.ports.find(
                (entry) =>
                    planned.port === null || entry.number === planned.port
            ) ?? provider?.ports[0]
        if (!consumerId || !providerId || !port) continue
        bindings.push({
            id: newId('bind'),
            consumerId,
            providerId,
            providerPortId: port.id,
            alias: planned.alias,
            envVar: planned.envVar,
            scope: 'project',
            grantedProjects: [],
            createdAt: new Date().toISOString(),
        })
    }
    return {
        ...state,
        services: [...state.services, ...created],
        bindings: [...state.bindings, ...bindings],
        routers: [...state.routers, ...routers],
        loadBalancers: [...state.loadBalancers, ...loadBalancers],
    }
}

/**
 * Moves one component to another source and build. The provider, the reference and the builder are
 * replaced as written; the component's image follows the source (a registry source pulls an image,
 * a code source builds one). When it is the service's first component the service's origin and
 * image follow too, so the list and the graph agree with the Build tab.
 */
export function setComponentSource(
    state: State,
    serviceId: string,
    componentId: string,
    source: SourceDecl,
    build: BuildDecl
): State {
    return {
        ...state,
        services: state.services.map((service) => {
            if (service.serviceId !== serviceId) return service
            const index = service.components.findIndex(
                (component) => component.id === componentId
            )
            if (index < 0) return service
            const image = imageRefOf(source)
            const components = service.components.map((component, at) =>
                at === index
                    ? {
                          ...component,
                          image: image === '' ? null : image,
                          source,
                          build: needsBuild(source) ? build : null,
                      }
                    : component
            )
            if (index !== 0) return { ...service, components }
            const origin: ServiceTopology['origin'] =
                image !== null && image !== ''
                    ? { type: 'image', ref: image }
                    : source.provider === 'template'
                      ? { type: 'template', ref: source.location }
                      : { type: 'git', ref: source.location }
            return {
                ...service,
                components,
                origin,
                image: image === '' ? null : image,
            }
        }),
    }
}

/**
 * Replaces how a component is executed. The process that runs it follows the runner's command, so
 * the ports tab and the graph keep agreeing with the Components tab.
 */
export function setComponentRunner(
    state: State,
    serviceId: string,
    componentId: string,
    runner: RunnerDecl
): State {
    return mapService(state, serviceId, (service) => ({
        ...service,
        components: service.components.map((component) =>
            component.id === componentId ? { ...component, runner } : component
        ),
        processes: service.processes.map((process) =>
            process.componentId === componentId
                ? {
                      ...process,
                      command:
                          runner.command.trim() === ''
                              ? null
                              : runner.command.trim(),
                  }
                : process
        ),
    }))
}

/**
 * Record what a provider says the compose file looks like now. The reviewed baseline is
 * never moved here: a difference becomes a pending review, and only `acceptServiceComposeReview`
 * makes it the new truth. That is the release gate.
 */
export function recordServiceComposeCheck(
    state: State,
    serviceId: string,
    snapshot: ComposeSnapshot,
    at = new Date().toISOString()
): State {
    return mapService(state, serviceId, (service) =>
        service.compose === undefined
            ? service
            : {
                  ...service,
                  compose: recordComposeCheck(
                      { ...service.compose, path: snapshot.path },
                      snapshot,
                      at
                  ),
              }
    )
}

/** A reviewer read the difference; it becomes the baseline the next check compares against. */
export function acceptServiceComposeReview(
    state: State,
    serviceId: string,
    at = new Date().toISOString()
): State {
    return mapService(state, serviceId, (service) =>
        service.compose === undefined
            ? service
            : { ...service, compose: acceptComposeCheck(service.compose, at) }
    )
}

/** Attach (or replace) the compose source of a service. */
export function setServiceComposeSource(
    state: State,
    serviceId: string,
    compose: ComposeSource
): State {
    return mapService(state, serviceId, (service) => ({ ...service, compose }))
}
