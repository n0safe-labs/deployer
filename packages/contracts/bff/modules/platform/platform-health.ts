import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { platformOperationalSummaryContract } from './platform-metrics'

/**
 * The platform roll-up — the one answer to "is this deployment fine?".
 *
 * ── WHY THIS IS A BFF COMPOSITION, NOT A PASSTHROUGH ────────────────────────
 * Each service exposes its own `/health/ready` (a local question about its own
 * dependencies). The operator's question is a join across every service plus a
 * verdict, and that join is what the edge owns. `deployer health` reads this one
 * endpoint instead of fanning out to seven ports itself.
 *
 * ── WHY THE ROUTE IS PUBLIC ─────────────────────────────────────────────────
 * Compose healthchecks, the ingress and the setup handover have no session. A
 * readiness probe that answers 401 fails exactly when it is needed. This is why
 * `platform.health` uses `accessPublic`, never `requireAuth`.
 *
 * ── WHY THREE STATES ────────────────────────────────────────────────────────
 * "every service answered but one is not ready" (degraded) and "nothing answered"
 * (unreachable) need different operator responses; collapsing them to a boolean
 * loses the distinction at the moment it matters.
 */

/**
 * One service's contribution to the roll-up.
 *
 * `latencyMs` is absent when the service did not answer at all — that is what
 * separates "unreachable" from "answered with a failure", and the two need
 * different next steps.
 */
export const platformServiceHealthSchema = z.object({
    name: z.string(),
    healthy: z.boolean(),
    /** False for a service that is probed and listed but deliberately excluded from the verdict (e.g. node-agent: one-per-node, not always scheduled). */
    required: z.boolean(),
    url: z.string(),
    /** Why it is unhealthy, when it is. One line the operator can act on. */
    reason: z.string().optional(),
    /** Round trip of the probe, when it answered. */
    latencyMs: z.number().optional(),
    /** The boot attempt the runtime reports, when it reports one. */
    attempt: z.number().int().nonnegative().optional(),
})
export type PlatformServiceHealth = z.output<typeof platformServiceHealthSchema>

/** Where the public and private lanes answer, when the edge reports them. */
export const platformHealthIngressSchema = z.object({
    public: z.object({
        url: z.string().nullable(),
        edge: z.string().nullable(),
    }),
    private: z.object({
        url: z.string().nullable(),
    }),
})
export type PlatformHealthIngress = z.output<typeof platformHealthIngressSchema>

/** The local engine's facts: the version, the swarm state and its size. */
export const platformHealthEngineSchema = z.object({
    docker: z.string().nullable(),
    swarm: z.string().nullable(),
    managers: z.number().int().nonnegative().nullable(),
    nodes: z.number().int().nonnegative().nullable(),
})
export type PlatformHealthEngine = z.output<typeof platformHealthEngineSchema>

/**
 * One artifact the deployment runs, as the CLI's resolver reports it.
 *
 * The BFF has no artifact resolver (the image catalog is a client-side fact in
 * local mode), so the server answers `artifacts: []` and the CLI merges its own
 * resolved list. The shape lives here because `platform.health` is the schema the
 * CLI's `--json` snapshots use.
 */
export const artifactRefSchema = z.object({
    name: z.string(),
    reference: z.string(),
    source: z.enum(['registry', 'local-build']),
    version: z.string(),
    digest: z.string().nullable(),
    present: z.boolean(),
    pinned: z.boolean(),
})
export type ArtifactRef = z.output<typeof artifactRefSchema>

export const platformHealthViewSchema = z.object({
    state: z.enum(['healthy', 'degraded', 'unreachable']),
    /** When the platform last reported a converged edge; null while unknown or never. */
    convergedAt: z.string().nullable(),
    services: z.array(platformServiceHealthSchema),
    ingress: platformHealthIngressSchema.nullable(),
    engine: platformHealthEngineSchema.nullable(),
    mode: z.enum(['production', 'local']),
    artifacts: z.array(artifactRefSchema),
    generatedAt: z.string(),
})
export type PlatformHealthView = z.output<typeof platformHealthViewSchema>

const platformHealthOps = standard.zod(
    platformHealthViewSchema,
    'platformHealth'
)

/**
 * Public by design: see the module comment. `health` therefore never exits 6.
 * `state` is `healthy|degraded|unreachable`; the CLI maps unreachable to exit 5
 * and degraded to exit 4.
 */
export const platformHealthContract = platformHealthOps
    .list()
    .path('/health/platform')
    .input(z.object({}).optional())
    .output(platformHealthViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffPlatformContract = oc.router({
    health: platformHealthContract,
    /**
     * The operational summary lives beside the readiness roll-up: both answer
     * "is this deployment fine?", one with reachability and one with counts and
     * alert signals. It requires `analytics:read` (unlike the public probe).
     */
    summary: platformOperationalSummaryContract,
})

export type PlatformContract = typeof bffPlatformContract
