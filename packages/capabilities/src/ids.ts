/**
 * The vocabulary shared by the settings registry, the impact engine, the ingress kind registry
 * and the extension platform.
 *
 * This package is a LEAF: it imports nothing from the workspace, nothing from Node, and nothing
 * from React. Values in, values out — so the server and the dashboard can run the same rule and
 * cannot disagree (`24-extensibility-program.md` §24.7.1).
 */

/** A JSON value. `undefined` is NOT a JSON value: ABSENT is the missing key. */
export type Json =
    | null
    | boolean
    | number
    | string
    | readonly Json[]
    | { readonly [key: string]: Json }

/** The building blocks a service is made of (`apps/dashboard/src/domains/topology/types.ts`). */
export type Primitive =
    | 'webapp'
    | 'api'
    | 'static-site'
    | 'worker'
    | 'cron'
    | 'job'
    | 'database'
    | 'cache'
    | 'queue'
    | 'object-storage'
    | 'search'
    | 'tool'
    | 'proxy'
    | 'gateway'
    | 'function'

export type PrimitiveGroup = 'serve' | 'run' | 'data' | 'support' | 'edge'

export type ServiceKind =
    | 'app'
    | 'worker'
    | 'database'
    | 'tool'
    | 'proxy'
    | 'job'

/** A stack template id (`compose`, `dockerfile`, …); the catalogue is the authority on values. */
export type Stack = string

export type EnvironmentKind =
    | 'production'
    | 'staging'
    | 'development'
    | 'custom'

/**
 * What the service can actually do right now. Every conditional rule reads this instead of
 * guessing from an id: a missing fact is a bug in the caller, never a silent default.
 */
export type CapabilityFacts = {
    readonly runner: string
    readonly builder: string
    readonly stack: Stack | null
    readonly primitive: Primitive
    readonly environmentKind: EnvironmentKind
    readonly swarm: boolean
    readonly tls: boolean
    readonly traefikVersion: string
    readonly nodeCount: number
    /** Providers the service is linked to (github, gitlab, custom…). */
    readonly providers: readonly string[]
    /** The caller's project role, for approval gates (`21b-impact-algorithm.md`). */
    readonly requesterRole: string | null
    /** True when the requester is the project's only member: approval needs a second person. */
    readonly soleMember: boolean
}
