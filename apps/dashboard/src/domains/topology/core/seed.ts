import { sourceFromImage } from '../../source/model'

import { TOOL_CATALOG } from './catalog'
import {
    detectPorts,
    guessProtocol,
    knownImage,
    portName,
} from '../detect-match/detect'
import { toolsFor, suggestEnvVar } from '../detect-match/match'
import { hashString } from '../route-traefik/route'
import { primitiveInfo } from './types'

import type {
    Binding,
    ComponentDecl,
    Entrypoint,
    LoadBalancerDecl,
    MiddlewareDecl,
    PlacementPolicy,
    PortDecl,
    Primitive,
    ProcessDecl,
    ProjectNetwork,
    RolloutPolicy,
    RouterDecl,
    ServiceTopology,
    ToolDecl,
    ToolInstall,
} from './types'

/**
 * A believable topology for a project, derived from its REAL services.
 *
 * The platform's project API knows each service's name, type, port and whether it is active,
 * but nothing about processes, exposure, bindings or routing (that is the backend gap this model
 * documents). So the topology is seeded from the real rows with the detector's heuristics, then
 * kept in the preview store where it can be edited. When the backend learns to hold a topology,
 * `seedTopology` is replaced by a read and the screens do not change.
 */

export interface RealService {
    id: string
    name: string
    type: string
    port: number | null
    active: boolean
    image?: string | null
    /** Placement already known (from containers or a write); absent means "derive it". */
    environmentIds?: readonly string[]
}

/** A project environment as the project detail row describes it. */
export interface RealEnvironment {
    id: string
    name: string
    slug: string
    kind: string
}

export interface ProjectTopologyState {
    projectId: string
    services: ServiceTopology[]
    bindings: Binding[]
    entrypoints: Entrypoint[]
    routers: RouterDecl[]
    middlewares: MiddlewareDecl[]
    loadBalancers: LoadBalancerDecl[]
    network: ProjectNetwork
    toolInstalls: ToolInstall[]
    /** Tools the operator declared, beside the built-in catalog. */
    customTools: ToolDecl[]
}

export const DEFAULT_PLACEMENT: PlacementPolicy = {
    mode: 'replicated',
    replicas: 1,
    nodeSelector: {},
    spread: null,
    affinity: [],
    minAvailable: 0,
    priority: 'normal',
}

export const DEFAULT_ROLLOUT: RolloutPolicy = {
    strategy: 'rolling',
    maxSurge: 1,
    maxUnavailable: 0,
    canarySteps: [],
    autoRollback: true,
}

const NOW = () => new Date().toISOString()

/** Guesses the primitive of a real service from its name, type and image. */
export function primitiveForReal(service: RealService): Primitive {
    const name = service.name.toLowerCase()
    const type = service.type.toLowerCase()
    const known = knownImage(service.image ?? null)
    if (known?.kind === 'database') {
        if (/redis|valkey|memcached/.test(service.image ?? name)) return 'cache'
        return 'database'
    }
    if (
        type === 'database' ||
        /(^|[-_])(db|postgres|mysql|mariadb|mongo)([-_]|$)/.test(name)
    )
        return 'database'
    if (/redis|valkey|cache/.test(name)) return 'cache'
    if (/rabbit|kafka|nats|queue/.test(name) && !name.includes('worker'))
        return 'queue'
    if (/cron|schedul/.test(name)) return 'cron'
    if (/worker|consumer|jobs?$/.test(name)) return 'worker'
    if (/migrat|seed/.test(name)) return 'job'
    if (/proxy|gateway|nginx|traefik/.test(name)) return 'proxy'
    if (/admin|console|mail|grafana|prometheus|exporter/.test(name))
        return 'tool'
    if (/(^|[-_])(api|backend|server|svc)([-_]|$)/.test(name)) return 'api'
    if (/static|docs|site|landing/.test(name)) return 'static-site'
    return 'webapp'
}

function slug(text: string): string {
    return (
        text
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'service'
    )
}

type EnvClass = 'production' | 'staging' | 'development' | 'custom'

function classifyEnvironment(row: RealEnvironment): EnvClass {
    if (row.kind === 'preview' || row.kind === 'ephemeral') return 'custom'
    const text = `${row.slug} ${row.name}`.toLowerCase()
    if (/(^|[^a-z])(prod|production|live|main)([^a-z]|$)/.test(text))
        return 'production'
    if (/(stag|staging|qa|uat|pre-?prod)/.test(text)) return 'staging'
    if (/(^|[^a-z])(dev|development|local|sandbox)([^a-z]|$)/.test(text))
        return 'development'
    return 'custom'
}

/**
 * Where a seeded service runs. A real row does not say, so the old drawing rule becomes data here:
 * production always, staging too while the service is active. The form can override the result,
 * and the graph reads whatever this field holds. Previews are never environments.
 */
export function placementFor(
    service: Pick<RealService, 'active' | 'environmentIds'>,
    environments: readonly RealEnvironment[]
): string[] {
    if (service.environmentIds !== undefined)
        return [...new Set(service.environmentIds)]
    const stable = environments.filter(
        (row) => row.kind !== 'preview' && row.kind !== 'ephemeral'
    )
    const production =
        stable.find((row) => classifyEnvironment(row) === 'production') ??
        stable[0]
    const staging = stable.find((row) => classifyEnvironment(row) === 'staging')
    const ids =
        service.active && staging && staging.id !== production?.id
            ? [production?.id, staging.id]
            : [production?.id]
    return [...new Set(ids.filter((id): id is string => id !== undefined))]
}

export function seedService(
    projectId: string,
    projectSlug: string,
    service: RealService,
    environments: readonly RealEnvironment[] = []
): ServiceTopology {
    const primitive = primitiveForReal(service)
    const info = primitiveInfo(primitive)
    const componentId = `${service.id}:main`
    const processId = `${service.id}:main:p0`
    const detected = detectPorts({
        name: service.name,
        image: service.image ?? null,
    })
    const portNumber =
        service.port ??
        detected[0]?.number ??
        (info.kind === 'database' ? 5432 : 3000)
    const replicas = service.active ? Math.max(0, info.defaultReplicas) : 0
    const healthy = service.active ? replicas : 0
    const component: ComponentDecl = {
        id: componentId,
        name: 'main',
        primitive,
        image: service.image ?? null,
        placement: {
            ...DEFAULT_PLACEMENT,
            mode: info.stateful ? 'stateful' : 'replicated',
            replicas,
            minAvailable: replicas > 1 ? 1 : 0,
            priority: info.stateful ? 'high' : 'normal',
        },
        rollout: {
            ...DEFAULT_ROLLOUT,
            maxUnavailable: replicas > 1 ? 1 : 0,
            maxSurge: replicas > 1 ? 1 : 0,
            strategy: info.stateful ? 'recreate' : 'rolling',
        },
        composeService: null,
        // A real service that runs a published image has a known source; one built from a repository
        // does not (the project row holds no provider), so its Build tab offers to record it.
        ...(service.image !== undefined &&
        service.image !== null &&
        service.image !== ''
            ? { source: sourceFromImage(service.image), build: null }
            : {}),
    }
    const process: ProcessDecl = {
        id: processId,
        componentId,
        name: info.processType === 'web' ? 'web' : info.processType,
        type: info.processType,
        command: null,
        replicas,
    }
    const ports: PortDecl[] =
        primitive === 'cron' || primitive === 'job' || primitive === 'worker'
            ? []
            : [
                  {
                      id: `${service.id}:port:${String(portNumber)}`,
                      name:
                          detected.find((entry) => entry.number === portNumber)
                              ?.name ?? portName(portNumber),
                      number: portNumber,
                      protocol:
                          detected.find((entry) => entry.number === portNumber)
                              ?.protocol ?? guessProtocol(portNumber),
                      exposure:
                          service.port !== null
                              ? info.defaultExposure
                              : 'project',
                      publishedAs: null,
                      processId,
                      source:
                          service.port !== null
                              ? 'declared'
                              : (detected[0]?.source ?? 'framework'),
                      confidence:
                          service.port !== null
                              ? 1
                              : (detected[0]?.confidence ?? 0.5),
                      confirmed: service.port !== null,
                  },
              ]
    return {
        serviceId: service.id,
        projectId,
        name: service.name,
        kind: info.kind,
        scope: 'project',
        origin: service.image
            ? { type: 'image', ref: service.image }
            : { type: 'manual' },
        image: service.image ?? null,
        labels: {},
        replicas,
        healthyReplicas: healthy,
        components: [component],
        processes: [process],
        ports,
        environments: placementFor(service, environments),
        internalName: `${slug(service.name)}.${projectSlug}.internal`,
    }
}

export function seedNetwork(
    projectId: string,
    projectSlug: string
): ProjectNetwork {
    const octet = (hashString(projectId) % 200) + 20
    return {
        projectId,
        name: `${projectSlug}-net`,
        cidr: `10.${String(octet)}.0.0/24`,
        dnsSuffix: `${projectSlug}.internal`,
        defaultStance: 'allow-project',
        mutualTls: false,
        egress: 'open',
        egressAllow: [],
        policies: [],
    }
}

export const BASE_ENTRYPOINTS: readonly Entrypoint[] = [
    { id: 'web', name: 'web', port: 80, protocol: 'http', tls: false },
    {
        id: 'websecure',
        name: 'websecure',
        port: 443,
        protocol: 'https',
        tls: true,
    },
]

export const BASE_MIDDLEWARES: readonly MiddlewareDecl[] = [
    {
        id: 'mw-https',
        name: 'Redirect to HTTPS',
        kind: 'redirect-https',
        config: {},
    },
    {
        id: 'mw-headers',
        name: 'Security headers',
        kind: 'headers',
        config: { set: 'Strict-Transport-Security, X-Content-Type-Options' },
    },
    { id: 'mw-compress', name: 'Compress', kind: 'compress', config: {} },
]

export function seedTopology(
    projectId: string,
    projectName: string,
    baseDomain: string | null,
    realServices: readonly RealService[],
    environments: readonly RealEnvironment[] = []
): ProjectTopologyState {
    const projectSlug = slug(projectName)
    const services = realServices.map((service) =>
        seedService(projectId, projectSlug, service, environments)
    )
    const domain = baseDomain ?? `${projectSlug}.example.test`

    const providers = services.filter((service) =>
        service.components.some((c) =>
            ['database', 'cache', 'queue', 'search', 'object-storage'].includes(
                c.primitive
            )
        )
    )
    const consumers = services.filter((service) =>
        service.components.some((c) =>
            ['webapp', 'api', 'worker'].includes(c.primitive)
        )
    )
    const bindings: Binding[] = []
    for (const consumer of consumers) {
        for (const provider of providers) {
            const port = provider.ports[0]
            if (!port) continue
            bindings.push({
                id: `bind:${consumer.serviceId}:${provider.serviceId}`,
                consumerId: consumer.serviceId,
                providerId: provider.serviceId,
                providerPortId: port.id,
                alias: slug(provider.name),
                envVar: suggestEnvVar(provider, port),
                scope: 'project',
                grantedProjects: [],
                createdAt: NOW(),
            })
        }
    }

    const routers: RouterDecl[] = []
    const loadBalancers: LoadBalancerDecl[] = []
    for (const service of services) {
        const port = service.ports.find((entry) => entry.exposure === 'public')
        if (!port) continue
        const lbId = `lb:${service.serviceId}`
        if (service.replicas > 1) {
            loadBalancers.push({
                id: lbId,
                name: `${service.name} balancer`,
                algorithm: 'round_robin',
                targets: [
                    {
                        serviceId: service.serviceId,
                        portId: port.id,
                        weight: 1,
                    },
                ],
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
            })
        }
        routers.push({
            id: `rt:${service.serviceId}`,
            name: `${service.name} public`,
            enabled: true,
            entrypoints: ['web', 'websecure'],
            hosts: [`${slug(service.name)}.${domain}`],
            pathPrefix: null,
            methods: [],
            headers: {},
            middlewares: ['mw-https', 'mw-headers', 'mw-compress'],
            target:
                service.replicas > 1
                    ? { type: 'lb', lbId }
                    : {
                          type: 'service',
                          serviceId: service.serviceId,
                          portId: port.id,
                      },
            priority: null,
            tls: true,
        })
    }

    const toolInstalls: ToolInstall[] = []
    for (const service of services) {
        if (service.kind === 'tool') continue
        for (const entry of toolsFor(service, TOOL_CATALOG)) {
            // Only the strong matches are attached on their own: a weak one is a suggestion, not an action.
            if (entry.match.score < 4 || entry.tool.detect.includes('label'))
                continue
            const existing = toolInstalls.find(
                (install) => install.toolId === entry.tool.id
            )
            if (existing) existing.targets.push(service.serviceId)
            else
                toolInstalls.push({
                    id: `inst:${entry.tool.id}`,
                    toolId: entry.tool.id,
                    toolServiceId: null,
                    projectId,
                    targets: [service.serviceId],
                    mode: entry.tool.mode,
                    enabled: false,
                    attachedBy: 'auto',
                    createdAt: NOW(),
                })
        }
    }

    return {
        projectId,
        services,
        bindings,
        entrypoints: [...BASE_ENTRYPOINTS],
        routers,
        middlewares: [...BASE_MIDDLEWARES],
        loadBalancers,
        network: seedNetwork(projectId, projectSlug),
        toolInstalls,
        customTools: [],
    }
}
