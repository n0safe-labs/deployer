/**
 * The service topology model: what runs, on which ports, who may talk to it, and how a request
 * finds its way there.
 *
 * A SERVICE is no longer "a web app with one port". It is a named unit that runs one or more
 * PROCESSES, each listening on named PORTS. A port has an EXPOSURE (how far it reaches), and a
 * BINDING connects a consumer service to a provider's port under a stable internal name. TOOLS
 * (a database console, a metrics exporter, a mail catcher) declare what they can run beside and
 * how to detect a match. ROUTERS, MIDDLEWARES and LOAD BALANCERS describe the path a request
 * takes from the edge to a replica, and a TRACE explains one such path hop by hop.
 *
 * This file is types only. The pure logic lives next to it (`detect`, `match`, `route`, `graph`)
 * and has specs; the screens only render what these produce.
 */

import type { Primitive, PrimitiveGroup } from '@deployer/capabilities'

import type { ComposeSource } from '../compose/compose-source'
import type { BuildDecl, SourceDecl } from '../../source/model'
import type { RunnerDecl } from '../../source/models/runner'

// ── services, processes, ports ───────────────────────────────────────────────

export type ServiceKind =
    'app' | 'worker' | 'database' | 'tool' | 'proxy' | 'job'

export const SERVICE_KINDS: readonly {
    value: ServiceKind
    label: string
    hint: string
}[] = [
    {
        value: 'app',
        label: 'Application',
        hint: 'Serves requests: a website, an API.',
    },
    {
        value: 'worker',
        label: 'Worker',
        hint: 'Does background work; usually no public port.',
    },
    {
        value: 'database',
        label: 'Database',
        hint: 'Stores data other services connect to.',
    },
    {
        value: 'tool',
        label: 'Tool',
        hint: 'A helper other services use: a console, an exporter, a mail catcher.',
    },
    {
        value: 'proxy',
        label: 'Proxy',
        hint: 'Sits in front of other services.',
    },
    {
        value: 'job',
        label: 'Job',
        hint: 'Runs to completion on a schedule or on demand.',
    },
]

/**
 * PRIMITIVES are the building blocks a service is made of. A plain web app is one primitive; a
 * docker-compose stack imported as one service is several (a web app, a worker, a database, a
 * cache). Each primitive brings defaults (how many replicas, how far its ports reach, whether it
 * keeps state), so choosing "database" already means "one replica, project-wide port, pinned
 * volume, never scaled by the autoscaler".
 */
export type { Primitive, PrimitiveGroup } from '@deployer/capabilities'

export interface PrimitiveInfo {
    value: Primitive
    label: string
    hint: string
    group: PrimitiveGroup
    /** The coarse kind the rest of the product (filters, icons) uses. */
    kind: ServiceKind
    defaultReplicas: number
    defaultExposure: Exposure
    /** Keeps data between restarts: gets a volume and a stable identity, and is never scaled to zero. */
    stateful: boolean
    /** Port protocol a new port of this primitive starts with. */
    defaultProtocol: PortProtocol
    /** Process type the primitive runs as. */
    processType: ProcessType
}

export const PRIMITIVES: readonly PrimitiveInfo[] = [
    {
        value: 'webapp',
        label: 'Web app',
        hint: 'A site people open in a browser.',
        group: 'serve',
        kind: 'app',
        defaultReplicas: 2,
        defaultExposure: 'public',
        stateful: false,
        defaultProtocol: 'http',
        processType: 'web',
    },
    {
        value: 'api',
        label: 'API',
        hint: 'Serves requests from other programs.',
        group: 'serve',
        kind: 'app',
        defaultReplicas: 2,
        defaultExposure: 'project',
        stateful: false,
        defaultProtocol: 'http',
        processType: 'web',
    },
    {
        value: 'static-site',
        label: 'Static site',
        hint: 'Files served as they are, no server code.',
        group: 'serve',
        kind: 'app',
        defaultReplicas: 1,
        defaultExposure: 'public',
        stateful: false,
        defaultProtocol: 'http',
        processType: 'web',
    },
    {
        value: 'function',
        label: 'Function',
        hint: 'Code that runs per request and scales to zero.',
        group: 'serve',
        kind: 'app',
        defaultReplicas: 0,
        defaultExposure: 'project',
        stateful: false,
        defaultProtocol: 'http',
        processType: 'web',
    },
    {
        value: 'worker',
        label: 'Worker',
        hint: 'Takes jobs from a queue and does them.',
        group: 'run',
        kind: 'worker',
        defaultReplicas: 1,
        defaultExposure: 'service',
        stateful: false,
        defaultProtocol: 'tcp',
        processType: 'worker',
    },
    {
        value: 'cron',
        label: 'Scheduled task',
        hint: 'Runs on a schedule, then stops.',
        group: 'run',
        kind: 'job',
        defaultReplicas: 0,
        defaultExposure: 'process',
        stateful: false,
        defaultProtocol: 'tcp',
        processType: 'cron',
    },
    {
        value: 'job',
        label: 'One-off job',
        hint: 'Runs once when asked: a migration, an import.',
        group: 'run',
        kind: 'job',
        defaultReplicas: 0,
        defaultExposure: 'process',
        stateful: false,
        defaultProtocol: 'tcp',
        processType: 'release',
    },
    {
        value: 'database',
        label: 'Database',
        hint: 'Stores data other services connect to.',
        group: 'data',
        kind: 'database',
        defaultReplicas: 1,
        defaultExposure: 'project',
        stateful: true,
        defaultProtocol: 'tcp',
        processType: 'web',
    },
    {
        value: 'cache',
        label: 'Cache',
        hint: 'Keeps hot data in memory.',
        group: 'data',
        kind: 'database',
        defaultReplicas: 1,
        defaultExposure: 'project',
        stateful: false,
        defaultProtocol: 'tcp',
        processType: 'web',
    },
    {
        value: 'queue',
        label: 'Message queue',
        hint: 'Carries messages between services.',
        group: 'data',
        kind: 'database',
        defaultReplicas: 1,
        defaultExposure: 'project',
        stateful: true,
        defaultProtocol: 'tcp',
        processType: 'web',
    },
    {
        value: 'object-storage',
        label: 'Object storage',
        hint: 'Files and blobs over an S3-style API.',
        group: 'data',
        kind: 'database',
        defaultReplicas: 1,
        defaultExposure: 'project',
        stateful: true,
        defaultProtocol: 'http',
        processType: 'web',
    },
    {
        value: 'search',
        label: 'Search index',
        hint: 'Full-text search over your data.',
        group: 'data',
        kind: 'database',
        defaultReplicas: 1,
        defaultExposure: 'project',
        stateful: true,
        defaultProtocol: 'http',
        processType: 'web',
    },
    {
        value: 'tool',
        label: 'Tool',
        hint: 'A helper other services use: a console, an exporter, a mail catcher.',
        group: 'support',
        kind: 'tool',
        defaultReplicas: 1,
        defaultExposure: 'project',
        stateful: false,
        defaultProtocol: 'http',
        processType: 'sidecar',
    },
    {
        value: 'proxy',
        label: 'Proxy',
        hint: 'Sits in front of other services.',
        group: 'edge',
        kind: 'proxy',
        defaultReplicas: 2,
        defaultExposure: 'public',
        stateful: false,
        defaultProtocol: 'http',
        processType: 'web',
    },
    {
        value: 'gateway',
        label: 'API gateway',
        hint: 'One entrance that routes to many APIs and applies policy.',
        group: 'edge',
        kind: 'proxy',
        defaultReplicas: 2,
        defaultExposure: 'public',
        stateful: false,
        defaultProtocol: 'http',
        processType: 'web',
    },
]

export const PRIMITIVE_GROUP_LABEL: Record<PrimitiveGroup, string> = {
    serve: 'Serve requests',
    run: 'Run work',
    data: 'Keep data',
    support: 'Support',
    edge: 'Edge',
}

export function primitiveInfo(primitive: Primitive): PrimitiveInfo {
    const fallback = PRIMITIVES[0]
    if (fallback === undefined) throw new Error('No primitives are defined')
    return PRIMITIVES.find((entry) => entry.value === primitive) ?? fallback
}

export type PortProtocol = 'http' | 'https' | 'grpc' | 'tcp' | 'udp'

/**
 * How far a port reaches, narrowest first. A port can always be reached from anything narrower
 * than or equal to its exposure and from nowhere wider.
 *
 *  process  only the process that opened it
 *  service  every process of the same service (sidecars)
 *  project  every service of the same project
 *  global   every project on this node, through a binding the owner granted
 *  public   the internet, through a router
 */
export type Exposure = 'process' | 'service' | 'project' | 'global' | 'public'

export const EXPOSURES: readonly Exposure[] = [
    'process',
    'service',
    'project',
    'global',
    'public',
]

export const EXPOSURE_LABEL: Record<Exposure, string> = {
    process: 'This process only',
    service: 'This service',
    project: 'This group',
    global: 'An ancestor group',
    public: 'The internet',
}

export type ProcessType = 'web' | 'worker' | 'release' | 'cron' | 'sidecar'

/** Where a port came from. `declared` is what the operator typed; the rest are detections. */
export type DetectionSource =
    | 'declared'
    | 'image'
    | 'dockerfile'
    | 'compose'
    | 'procfile'
    | 'env'
    | 'framework'
    | 'label'
    | 'listening'
    | 'probe'

export interface ProcessDecl {
    id: string
    /** The component (sub-service) this process belongs to. */
    componentId: string
    name: string
    type: ProcessType
    command: string | null
    replicas: number
}

export interface PortDecl {
    id: string
    name: string
    number: number
    protocol: PortProtocol
    exposure: Exposure
    /** The port published on the node's own interface, when there is one. */
    publishedAs: number | null
    processId: string
    source: DetectionSource
    /** 0 to 1. A declared port is 1. */
    confidence: number
    /** An operator accepted (or typed) this port. An unconfirmed detection is only a suggestion. */
    confirmed: boolean
}

/** Where a service comes from, so "split it differently" and "update from the compose file" can work. */
export type ServiceOrigin =
    | { type: 'image'; ref: string }
    | { type: 'git'; ref: string }
    | { type: 'compose'; ref: string; composeService: string | null }
    | { type: 'template'; ref: string }
    | { type: 'manual' }
    | { type: 'platform' }

/**
 * A COMPONENT is one primitive inside a service: the web app of a stack, its worker, its
 * database. A service with several components is COMPOSITE. Components share the service's name
 * and project but scale, place and expose independently, and a component's ports can be
 * "promoted" so the service as a whole exposes them under a name.
 */
export interface ComponentDecl {
    id: string
    name: string
    primitive: Primitive
    image: string | null
    placement: PlacementPolicy
    rollout: RolloutPolicy
    /** The compose service this component came from, when it was split from one. */
    composeService: string | null
    /**
     * What is specific to this kind of primitive, as plain strings: a cron's `schedule`, a
     * database's `engine` and `storage`, a function's `timeoutSeconds`. The create form writes it
     * and the component's settings read it; nothing else interprets it.
     */
    config?: Record<string, string>
    /** Where this component comes from. Each component of a composite service has its own. */
    source?: SourceDecl
    /** How its source becomes an image; null when the source already is one. */
    build?: BuildDecl | null
    /** How its image is executed: command, health probe, volumes, limits, how it is stopped. */
    runner?: RunnerDecl
}

/**
 * A wire between two components of the SAME service: the web app reaches the database of its own
 * stack under `db`, with `DATABASE_URL`. It is not a binding (a binding names another service),
 * so it never appears in the project network and never needs a grant.
 */
export interface ComponentLink {
    id: string
    fromComponentId: string
    toComponentId: string
    /** The port of the target component the link uses; null means its first port. */
    toPortId: string | null
    alias: string
    envVar: string | null
}

export interface ServiceTopology {
    serviceId: string
    projectId: string
    name: string
    /** The kind of the primary component; composite services show every primitive they hold. */
    kind: ServiceKind
    /** `project` stays inside its project; `global` is shared by projects that were granted it. */
    scope: 'project' | 'global'
    origin: ServiceOrigin
    image: string | null
    labels: Record<string, string>
    replicas: number
    healthyReplicas: number
    components: ComponentDecl[]
    /** Wires between components of this service. Absent on a service with one component. */
    componentLinks?: ComponentLink[]
    processes: ProcessDecl[]
    ports: PortDecl[]
    /**
     * The environments this service is placed in. The infrastructure graph reads this, so
     * "production and staging" is a property of the service, not a rule applied when drawing it.
     * Empty means "not placed yet" (a draft, or a global service that is not tied to one project
     * environment).
     */
    environments: string[]
    /** Where `<internalName>` resolves inside the project network. */
    internalName: string
    /** The compose file this service was imported from, and the baseline a reviewer accepted. */
    compose?: ComposeSource
}

// ── placement, rollout, policy (the Kubernetes-shaped part) ──────────────────

/**
 * `replicated`  N copies anywhere that fits.
 * `global`      exactly one on every node that matches (a node agent, a log shipper).
 * `stateful`    N copies with a stable identity and their own volume (`db-0`, `db-1`).
 */
export type PlacementMode = 'replicated' | 'global' | 'stateful'

export interface PlacementPolicy {
    mode: PlacementMode
    replicas: number
    /** Only nodes whose labels include all of these. */
    nodeSelector: Record<string, string>
    /** Spread copies across `node`, `zone` or `region`; `maxSkew` is the largest allowed imbalance. */
    spread: {
        by: 'node' | 'zone' | 'region'
        maxSkew: number
        whenUnsatisfiable: 'schedule' | 'block'
    } | null
    /** Prefer, require or avoid sharing a node with another component. */
    affinity: { with: string; kind: 'prefer' | 'require' | 'avoid' }[]
    /** At least this many copies stay up during voluntary disruptions (drain, rollout). */
    minAvailable: number
    priority: 'low' | 'normal' | 'high' | 'critical'
}

export type RolloutStrategy = 'rolling' | 'recreate' | 'blue-green' | 'canary'

export interface RolloutPolicy {
    strategy: RolloutStrategy
    maxSurge: number
    maxUnavailable: number
    /** For `canary`: send `weight` percent, wait, then continue. */
    canarySteps: { weight: number; pauseMinutes: number }[]
    autoRollback: boolean
}

/**
 * The project network: its name resolution, its default stance and the rules that open or close
 * paths between services. `deny-all` is how an enterprise starts: nothing talks until a policy
 * (or a binding) says so.
 */
export interface NetworkPolicy {
    id: string
    name: string
    action: 'allow' | 'deny'
    /** Service ids or `*`. */
    from: string[]
    to: string[]
    /** Port numbers, or empty for all. */
    ports: number[]
    enabled: boolean
}

export interface ProjectNetwork {
    projectId: string
    name: string
    cidr: string
    dnsSuffix: string
    defaultStance: 'allow-project' | 'deny-all'
    /** Encrypt service-to-service traffic with mutual TLS. */
    mutualTls: boolean
    egress: 'open' | 'restricted'
    egressAllow: string[]
    policies: NetworkPolicy[]
}

// ── bindings: who may reach what, under which name ───────────────────────────

/** `*` as a consumer means "every service of the scope". */
export const EVERY_SERVICE = '*'

export interface Binding {
    id: string
    consumerId: string
    providerId: string
    providerPortId: string
    /** The DNS name the consumer uses: `redis`, `db.shop.internal`. */
    alias: string
    /** The environment variable injected into the consumer ("REDIS_URL"), or null for none. */
    envVar: string | null
    /** `project` stays inside the project; `global` is visible to other projects (needs a grant). */
    scope: 'project' | 'global'
    /** Projects allowed to consume a `global` binding; `*` is all of them. */
    grantedProjects: string[]
    /**
     * Which environment of the consumer this applies to; absent or null means all of them. Lets
     * production bind to the production database and staging to staging's, with one declaration each.
     */
    consumerEnvId?: string | null
    /**
     * Which environment of the provider answers. Absent or null means "the same as the consumer's",
     * and for a preview "the environment it was cut from". An explicit value pointing at another
     * environment is a crossing, and the infrastructure graph flags it.
     */
    providerEnvId?: string | null
    createdAt: string
}

// ── tools and what they can run on ───────────────────────────────────────────

export interface RunsOn {
    kinds?: ServiceKind[]
    /** Glob patterns on the image reference: `postgres:*`, `*redis*`. */
    imagePatterns?: string[]
    portNumbers?: number[]
    portNames?: string[]
    protocols?: PortProtocol[]
    /** Every listed label must match. */
    labels?: Record<string, string>
    /** Glob patterns on the service name. */
    nameGlobs?: string[]
}

export type ToolCategory =
    | 'database-console'
    | 'observability'
    | 'mail'
    | 'storage'
    | 'security'
    | 'proxy'
    | 'queue'

export interface ToolDecl {
    id: string
    name: string
    description: string
    category: ToolCategory
    image: string
    /**
     * `sidecar` runs beside each matched service; `shared` is one instance every matched service
     * uses; `standalone` has no target.
     */
    mode: 'sidecar' | 'shared' | 'standalone'
    scope: 'project' | 'global'
    runsOn: RunsOn
    /** How the platform decides a service is a match when nobody declared it. */
    detect: DetectionSource[]
    ports: {
        name: string
        number: number
        protocol: PortProtocol
        exposure: Exposure
    }[]
    /** Variables injected into the tool, with `${target.host}` and `${target.port}` templates. */
    env: Record<string, string>
}

export interface ToolInstall {
    id: string
    toolId: string
    /** The service that runs the tool, once it is deployed; null while it is only planned. */
    toolServiceId: string | null
    projectId: string
    /** Service ids the tool is attached to. */
    targets: string[]
    mode: ToolDecl['mode']
    enabled: boolean
    /** `auto` when the detector attached it, `manual` when an operator did. */
    attachedBy: 'auto' | 'manual'
    createdAt: string
}

// ── routing: entrypoints, routers, middlewares, load balancers ───────────────

export interface Entrypoint {
    id: string
    name: string
    port: number
    protocol: 'http' | 'https' | 'tcp'
    /** Terminates TLS here. */
    tls: boolean
}

export type MiddlewareKind =
    | 'redirect-https'
    | 'strip-prefix'
    | 'basic-auth'
    | 'ip-allow'
    | 'rate-limit'
    | 'headers'
    | 'compress'
    | 'cors'

export interface MiddlewareDecl {
    id: string
    name: string
    kind: MiddlewareKind
    /** Kind-specific, all strings so the form can edit them without a schema per kind. */
    config: Record<string, string>
}

export type RouteTarget =
    | { type: 'service'; serviceId: string; portId: string }
    | { type: 'lb'; lbId: string }

export interface RouterDecl {
    id: string
    name: string
    enabled: boolean
    entrypoints: string[]
    hosts: string[]
    pathPrefix: string | null
    methods: string[]
    headers: Record<string, string>
    middlewares: string[]
    target: RouteTarget
    /** Highest wins. `null` means "by specificity", like Traefik's default. */
    priority: number | null
    tls: boolean
}

export type LbAlgorithm =
    'round_robin' | 'least_conn' | 'ip_hash' | 'weighted' | 'random'

export const LB_ALGORITHMS: readonly {
    value: LbAlgorithm
    label: string
    hint: string
}[] = [
    {
        value: 'round_robin',
        label: 'Round robin',
        hint: 'Each replica in turn.',
    },
    {
        value: 'least_conn',
        label: 'Least connections',
        hint: 'The replica with the fewest open connections.',
    },
    {
        value: 'ip_hash',
        label: 'Client address',
        hint: 'The same client always lands on the same replica.',
    },
    {
        value: 'weighted',
        label: 'Weighted',
        hint: 'Replicas receive a share proportional to their weight.',
    },
    { value: 'random', label: 'Random', hint: 'Any healthy replica.' },
]

export interface LbTarget {
    serviceId: string
    portId: string
    /** Share of traffic for `weighted`, and for canary splits between services. */
    weight: number
}

export interface LoadBalancerDecl {
    id: string
    name: string
    algorithm: LbAlgorithm
    targets: LbTarget[]
    healthCheck: {
        path: string
        intervalSeconds: number
        timeoutSeconds: number
        healthyThreshold: number
        unhealthyThreshold: number
    } | null
    sticky: { enabled: boolean; cookie: string; ttlSeconds: number }
    retries: number
    timeoutSeconds: number
    circuitBreaker: { enabled: boolean; errorRatioPercent: number }
}

// ── tracing one request ──────────────────────────────────────────────────────

export interface TraceRequest {
    url: string
    method: string
    headers: Record<string, string>
    clientIp: string
    /** Set by the sticky cookie the client already holds, when it holds one. */
    stickyCookie?: string
}

export type HopKind =
    | 'client'
    | 'dns'
    | 'entrypoint'
    | 'tls'
    | 'router'
    | 'middleware'
    | 'lb'
    | 'service'
    | 'replica'

export interface Hop {
    kind: HopKind
    label: string
    detail: string
    /** False when the request stops here. */
    ok: boolean
}

export interface TraceOutcome {
    status: number
    reason: string
}

export interface Trace {
    hops: Hop[]
    outcome: TraceOutcome
    /** Routers considered, with why each did or did not match: the "why not this one?" answer. */
    considered: {
        routerId: string
        name: string
        matched: boolean
        reason: string
    }[]
}
