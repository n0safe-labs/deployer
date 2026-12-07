/**
 * The infrastructure graph: one model for everything a company runs.
 *
 * The principle: EVERYTHING IS A NODE IN ONE GRAPH, and everything has a place in a hierarchy.
 * The organization contains projects; a project contains environments (production, staging,
 * development, ...); an environment contains its domains and
 * the instances of the services deployed there; tools, load balancers and routers belong to the
 * project or the environment they serve. The platform's own services are in the graph too, under
 * the hidden `_internal` project, so "what does my API depend on?" has one answer whether the
 * dependency is a customer database or the platform's own queue.
 *
 * Containment (parent and child) is NOT an edge. Edges are the things that connect: a domain
 * routes to a service, a service binds to a database, a preview deployment is wired to whatever it uses,
 * a git provider deploys a service, a global tool is shared by many. An edge may cross a boundary
 * (a preview talking to the staging database, a staging service calling production), and those
 * crossings are the most useful thing the graph can show, so they are computed, not drawn by hand.
 *
 * Everything here is plain data and pure functions; the screens only draw it.
 */

export type EnvKind = 'production' | 'staging' | 'development' | 'custom'

export const ENV_KINDS: readonly { value: EnvKind; label: string }[] = [
    { value: 'production', label: 'Production' },
    { value: 'staging', label: 'Staging' },
    { value: 'development', label: 'Development' },
    { value: 'custom', label: 'Other' },
]

export type InfraKind =
    | 'organization'
    | 'group'
    | 'project'
    | 'environment'
    | 'instance'
    | 'domain'
    | 'service'
    | 'database'
    | 'worker'
    | 'job'
    | 'tool'
    | 'router'
    | 'lb'
    | 'network'
    | 'provider'
    | 'external'
    | 'platform'
    /** A preview deployment of a service: a mode of the service, never an environment. */
    | 'preview'
    /** One primitive inside a composite service: its web app, its tool, its database. */
    | 'component'

/** Where a node's responsibility sits. Drives the colour of its border and the findings. */
export type InfraScope = 'project' | 'global' | 'platform' | 'external'

export type InfraStatus = 'live' | 'motion' | 'fault' | 'idle' | 'unknown'

export interface InfraNode {
    id: string
    kind: InfraKind
    label: string
    /** One quiet line under the label ("3 replicas", "app.example.com"). */
    sublabel: string
    /** The container this node sits in; null only for the organization. */
    parentId: string | null
    scope: InfraScope
    status: InfraStatus
    projectId: string | null
    environmentId: string | null
    envKind: EnvKind | null
    /** For a preview deployment and the copies/stubs hanging off it: which preview. */
    previewId: string | null
    /** A deep link into the dashboard, when the node has a page. */
    href: string | null
    /** Facts for the side panel, already formatted. */
    meta: Record<string, string>
}

export type EdgeKind =
    /** A request travels this way: domain to router to balancer to service. */
    | 'routes'
    /** A service connects to another under a name (a binding). */
    | 'binds'
    /** A service uses a platform or external provider (DNS, registry, mail). */
    | 'uses'
    /** A git provider or registry delivers code or images to a service. */
    | 'deploys'
    /** A preview deployment is wired to another preview, its own copy, or a stub. */
    | 'previews'
    /** A tool is attached to a service. */
    | 'tool'
    /** One global service serves many environments. */
    | 'shares'

export interface InfraEdge {
    id: string
    from: string
    to: string
    kind: EdgeKind
    label: string
    /** The two ends sit in different environments of the same project. */
    crossEnv: boolean
    /** The two ends sit in different projects. */
    crossProject: boolean
    /** One end is outside the platform. */
    external: boolean
}

export type EventKind =
    | 'release'
    | 'deploy'
    | 'scale'
    | 'incident'
    | 'config'
    | 'preview'
    | 'access'
    | 'alert'
export type EventSeverity = 'info' | 'warn' | 'danger'

/** Something that happened to a node, shown on it and in the event rail. */
export interface InfraEvent {
    id: string
    at: string
    nodeId: string
    kind: EventKind
    severity: EventSeverity
    summary: string
}

export interface InfraGraph {
    nodes: InfraNode[]
    edges: InfraEdge[]
    events: InfraEvent[]
}

// ── the snapshot the builder reads ───────────────────────────────────────────

/**
 * What the screens collect (from real hooks where they exist, from preview data where not) and
 * hand to `buildInfra`. Keeping this a plain shape means the builder has no idea where the
 * numbers came from, which is exactly what lets a real backend replace the mocks one field at a
 * time.
 */
/** One primitive of a composite service. A service with a single component has none of these in the graph. */
export interface SnapshotComponent {
    id: string
    name: string
    /** "Web app", "Database": the primitive's own word. */
    primitive: string
    kind: 'app' | 'worker' | 'database' | 'tool' | 'proxy' | 'job'
    replicas: number
    /** "http 3000 (public)", already worded. */
    ports: string[]
    /** "acme/shop @ main on GitHub", already worded. */
    source: string
}

/** A wire between two components of the same service. */
export interface SnapshotComponentLink {
    fromComponentId: string
    toComponentId: string
    alias: string
}

export interface SnapshotService {
    id: string
    name: string
    kind: 'app' | 'worker' | 'database' | 'tool' | 'proxy' | 'job'
    port: number | null
    active: boolean
    replicas: number
    healthyReplicas: number
    /** Environments it is deployed to. Empty means "not deployed anywhere yet". */
    environmentIds: string[]
    /** `project`, or `global` for a service shared across projects. */
    scope: 'project' | 'global'
    gitProviderId: string | null
    registryId: string | null
    /** Set when the service holds several primitives; the graph opens the instance into them. */
    components?: SnapshotComponent[]
    componentLinks?: SnapshotComponentLink[]
}

export interface SnapshotEnvironment {
    id: string
    name: string
    kind: EnvKind
}

export type PreviewAccess = 'read-only' | 'read-write' | 'namespaced'

/** What one dependency of a preview deployment is connected to. */
export type SnapshotWiringTarget =
    | { kind: 'instance'; environmentId: string; access: PreviewAccess }
    | { kind: 'preview'; previewId: string }
    | { kind: 'own'; summary: string }
    | { kind: 'stub'; name: string }
    | { kind: 'denied' }

export interface SnapshotPreviewWiring {
    dependencyId: string
    alias: string
    target: SnapshotWiringTarget
    pinned: boolean
}

/** One preview of one service, for one change. It lives on the service's instance in its baseline. */
export interface SnapshotPreview {
    id: string
    serviceId: string
    /** Short name, e.g. "pr-412". */
    label: string
    branch: string | null
    /** The environment it was cut from. */
    baselineEnvironmentId: string
    url: string | null
    expiresAt: string | null
    status: 'running' | 'building' | 'failed' | 'sleeping' | 'awaiting-approval'
    wiring: SnapshotPreviewWiring[]
}

export interface SnapshotDomain {
    id: string
    domain: string
    environmentId: string | null
    verified: boolean
    /** Service ids the domain's router sends traffic to. */
    targetServiceIds: string[]
    dnsProviderId: string | null
    viaLoadBalancer: boolean
    /**
     * For a composite service: which of its components owns the port the router sends traffic to,
     * by service id. Absent or empty means "the service as a whole".
     */
    targetComponentIds?: Record<string, string[]>
}

export interface SnapshotBinding {
    id: string
    consumerId: string
    providerId: string
    alias: string
    /** The environment the consumer runs in; null means "all of its environments". */
    consumerEnvironmentId: string | null
    /** The environment the provider runs in; null means "the same as the consumer". */
    providerEnvironmentId: string | null
}

export interface SnapshotTool {
    id: string
    name: string
    scope: 'project' | 'global'
    targetServiceIds: string[]
    enabled: boolean
}

export interface SnapshotProject {
    id: string
    name: string
    baseDomain: string | null
    environments: SnapshotEnvironment[]
    domains: SnapshotDomain[]
    services: SnapshotService[]
    previews: SnapshotPreview[]
    bindings: SnapshotBinding[]
    tools: SnapshotTool[]
    /** Project-level network facts shown on the project node. */
    network: {
        cidr: string
        stance: 'allow-project' | 'deny-all'
        mutualTls: boolean
    } | null
}

export interface SnapshotProvider {
    id: string
    type: 'git' | 'dns' | 'registry' | 'cloud' | 'notification'
    name: string
    status: 'live' | 'fault' | 'idle' | 'unknown'
}

export interface SnapshotExternal {
    id: string
    name: string
    host: string
    /** Service ids that call it. */
    usedBy: string[]
}

export interface InfraSnapshot {
    organization: { id: string; name: string }
    projects: SnapshotProject[]
    providers: SnapshotProvider[]
    externals: SnapshotExternal[]
    /** The platform's own services, shown under `_internal`; empty hides the branch. */
    platform: {
        id: string
        name: string
        role: string
        running: number
        total: number
        links: string[]
    }[]
    events: InfraEvent[]
}

// ── view state ───────────────────────────────────────────────────────────────

export interface InfraFilters {
    envKinds: EnvKind[]
    /** Which kinds of node are drawn at all. A hidden kind's edges are lifted to its parent. */
    kinds: InfraKind[]
    showPreviews: boolean
    showPlatform: boolean
    showExternal: boolean
    /** Only draw edges that cross a boundary: the risk view. */
    onlyCrossings: boolean
    query: string
}

export const ALL_KINDS: readonly InfraKind[] = [
    'organization',
    'group',
    'project',
    'environment',
    'instance',
    'domain',
    'service',
    'database',
    'worker',
    'job',
    'tool',
    'router',
    'lb',
    'network',
    'provider',
    'external',
    'platform',
    'preview',
    'component',
]

export const DEFAULT_FILTERS: InfraFilters = {
    envKinds: ['production', 'staging', 'development', 'custom'],
    kinds: [...ALL_KINDS],
    showPreviews: true,
    showPlatform: false,
    showExternal: true,
    onlyCrossings: false,
    query: '',
}

/** The ids of containers currently opened. */
export type Expansion = ReadonlySet<string>

// ── ids ──────────────────────────────────────────────────────────────────────

export const ORG_ID = 'org'
export const INTERNAL_PROJECT_ID = '_internal'
export const nodeIds = {
    project: (projectId: string) => `project:${projectId}`,
    environment: (environmentId: string) => `env:${environmentId}`,
    domain: (domainId: string) => `domain:${domainId}`,
    /** A service as deployed in one environment. */
    instance: (serviceId: string, environmentId: string) =>
        `inst:${serviceId}@${environmentId}`,
    /** A service that is not deployed to any environment yet. */
    unplaced: (serviceId: string) => `svc:${serviceId}`,
    tool: (toolId: string) => `tool:${toolId}`,
    provider: (providerId: string) => `provider:${providerId}`,
    external: (externalId: string) => `ext:${externalId}`,
    platform: (name: string) => `platform:${name}`,
    /** A preview deployment. */
    preview: (previewId: string) => `preview:${previewId}`,
    /** One component of a service, as deployed in one environment. */
    component: (
        serviceId: string,
        environmentId: string,
        componentId: string
    ) => `comp:${serviceId}@${environmentId}:${componentId}`,
    /** A copy or stub that belongs to one preview deployment. */
    previewPart: (previewId: string, dependencyId: string) =>
        `previewpart:${previewId}:${dependencyId}`,
    router: (domainId: string) => `router:${domainId}`,
    lb: (domainId: string) => `lb:${domainId}`,
    network: (projectId: string) => `net:${projectId}`,
    group: (parentId: string, name: string) => `group:${parentId}:${name}`,
    /** A group addressed by its path in the tree (`northwind/storefront`). */
    treeGroup: (path: string) => `tgroup:${path}`,
    /** A service addressed by its path in the tree (`northwind/storefront/shop`). */
    treeService: (path: string) => `treesvc:${path}`,
    /** One instance of a tree service (`shop@production`); `shared` when it has no environments. */
    treeInstance: (path: string, environment: string) =>
        `treeinst:${path}@${environment}`,
    treeComponent: (path: string, environment: string, componentId: string) =>
        `treecomp:${path}@${environment}:${componentId}`,
} as const
