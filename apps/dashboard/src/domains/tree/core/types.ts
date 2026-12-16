/**
 * The tree of groups and services.
 *
 * Two things are created: a GROUP and a SERVICE. Groups hold groups and services to any depth (8
 * levels); a service is a leaf in exactly one group. Everything else (environments, domains,
 * providers, routers, boundaries) is a setting of a group or a service, or is generated from
 * settings. See `docs/architecture/deployer-model.html`.
 *
 * The platform API only knows flat projects, so the dashboard layers the tree on top: a real
 * project is a top-level group (`projectId` set), and everything below or between is kept in the
 * browser. The model here is pure data and functions; nothing in this folder reads the network.
 */

export type EnvKind = 'production' | 'staging' | 'development' | 'custom'

export const ENV_KINDS: readonly EnvKind[] = [
    'production',
    'staging',
    'development',
    'custom',
]

/**
 * The only distinction policy cares about: is this environment production or not. Names are free
 * (staging, qa, prod-eu); the stored `kind` is kept for compatibility and maps to a tier. Anything
 * that is not `production` is `other`. New code reads the tier, never the kind.
 */
export type EnvTier = 'production' | 'other'

export const ENV_TIERS: readonly EnvTier[] = ['production', 'other']

export function tierOf(kind: EnvKind): EnvTier {
    return kind === 'production' ? 'production' : 'other'
}

/** The deepest a tree may go, counting the root as level 1. */
export const MAX_DEPTH = 8

export const ROOT_ID = 'grp:root'

export interface GroupNode {
    id: string
    parentId: string | null
    /** Lowercase letters, digits and dashes: it is one part of a path. */
    slug: string
    /** What the person reads. Defaults to the slug. */
    name: string
    description: string
    /** Set when this group is a real project of the platform API (a top-level group). */
    projectId: string | null
    /** Reserved groups (`_internal`) are hidden by default and cannot be edited or deleted. */
    reserved: boolean
}

export interface ServiceNode {
    id: string
    groupId: string
    slug: string
    name: string
    /** The platform API project that backs it, when it is a real service. */
    projectId: string | null
    /** The stored service facts, when the API returned them. */
    type?: string
    providerId?: string
    port?: number | null
}

// ── settings ─────────────────────────────────────────────────────────────────

export type SectionId =
    | 'environments'
    | 'domains'
    | 'providers'
    | 'source'
    | 'runner'
    | 'network'
    | 'routing'
    | 'variables'
    | 'placement'
    | 'releases'
    | 'previews'
    | 'access'
    | 'operations'
    | 'ownership'
    | 'statusPage'

/**
 * How a key combines across levels.
 *
 *  override  one value; the nearest level wins
 *  merge     lists and maps add up from the root to the leaf
 *  default   like override, but written as a starting value (shown as such)
 *
 * `enforce` is not a mode of a key but a property of one entry: a level may enforce any key, and
 * nothing below may loosen it.
 */
export type KeyMode = 'override' | 'merge' | 'default'

export type SettingValue =
    string | number | boolean | string[] | Record<string, string>

export type ValueType =
    'string' | 'number' | 'boolean' | 'list' | 'map' | 'choice'

export interface KeyDef {
    key: string
    section: SectionId
    label: string
    hint: string
    type: ValueType
    mode: KeyMode
    /** For `choice`. */
    options?: readonly string[]
    /** For `boolean` keys where `true` is the stricter value: a lower level may tighten but not loosen. */
    strictWhen?: boolean
}

export interface SettingEntry {
    id: string
    nodeId: string
    key: string
    value: SettingValue
    /** Nothing below this level may change it (merge keys: nothing below may remove from it). */
    enforced: boolean
    /** Applies only to instances of this environment kind. Null applies to all. */
    envKind: EnvKind | null
    /**
     * Narrows the choices below this level (never widens): the values of a select or multiselect, or
     * the range of a number or duration. Null leaves the choices as the groups above left them.
     * Restrictions intersect down the tree. A violation of one always blocks deploys.
     */
    allow?: Allow | null
}

export type Allow =
    | { kind: 'values'; values: string[] }
    | { kind: 'range'; min?: number; max?: number }

export interface EnvDeclaration {
    id: string
    nodeId: string
    name: string
    kind: EnvKind
    /** Promotion order: lower first (development, staging, production). */
    order: number
    /** An ancestor enforced it: a lower level may not rename or remove it. */
    enforced: boolean
}

export interface Blueprint {
    nodeId: string
    /** A stack id from the add-service launcher, or null for "ask". */
    stack: string | null
    primitive: string | null
    builder: string | null
    runnerKind: string | null
    tier: string | null
    owner: string | null
}

export interface ServicePort {
    id: string
    serviceId: string
    name: string
    number: number
    protocol: 'http' | 'https' | 'grpc' | 'tcp' | 'udp'
    exposure: Exposure
    confirmed: boolean
}

export interface ServiceBinding {
    id: string
    consumerId: string
    providerPortId: string
    alias: string
    envVar: string | null
    consumerEnvId: string | null
    providerEnvId: string | null
}

export interface NetworkPolicy {
    id: string
    groupId: string
    effect: 'allow' | 'deny'
    fromServiceId: string | null
    toServiceId: string | null
    port: number | null
}

export interface TreeState {
    /** Root group version from the last tree read; sent as expectedVersion on save. */
    version?: number
    groups: GroupNode[]
    services: ServiceNode[]
    settings: SettingEntry[]
    environments: EnvDeclaration[]
    /** Which declared environments each service runs in, by declaration id. Missing means "not chosen yet". */
    serviceEnvironments: Record<string, string[]>
    blueprints: Blueprint[]
    ports: ServicePort[]
    bindings: ServiceBinding[]
    policies: NetworkPolicy[]
}

export const EMPTY_TREE: TreeState = {
    version: 1,
    groups: [],
    services: [],
    settings: [],
    environments: [],
    serviceEnvironments: {},
    blueprints: [],
    ports: [],
    bindings: [],
    policies: [],
}

// ── exposure ─────────────────────────────────────────────────────────────────

/** How far a port reaches, as a distance up the tree. */
export type Exposure =
    | { kind: 'process' }
    | { kind: 'service' }
    | { kind: 'group' }
    | { kind: 'ancestor'; groupId: string }
    | { kind: 'public' }
