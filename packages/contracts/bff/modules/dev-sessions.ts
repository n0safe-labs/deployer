import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    devEnvironmentKindSchema,
    devSessionSchema,
    getDevSessionHistoryRequestSchema as runtimeGetDevSessionHistoryRequestSchema,
    getDevSessionHistoryResponseSchema,
    heartbeatDevSessionResponseSchema,
    serviceEnvironmentCapabilitySchema,
    setServiceEnvironmentCapabilityResponseSchema,
    startDevSessionRequestSchema,
    startDevSessionResponseSchema,
    stopDevSessionRequestSchema,
    stopDevSessionResponseSchema,
} from '@deployer/runtime-contracts/modules/dev-sessions/index'

/**
 * Dev sessions — the dashboard's development-mode console (D04, S081–S091).
 *
 * ── SCREEN SHAPES, RUNTIME FACTS ───────────────────────────────────────────
 * The runtime owns the session lifecycle, the token and the capability rows;
 * this surface composes them for one screen. `current` answers the session
 * AND its capability together, because the console must say "not enabled"
 * differently from "not running" — a null capability is deny, never hidden.
 *
 * ── THE TOKEN APPEARS ONCE, AND IS PRESENTED BACK ──────────────────────────
 * Only `start` returns a token, and only in its start response: the plaintext
 * shown at issuance (`null` when an already-running session is returned).
 * `heartbeat` is the one procedure that carries token material back: the
 * caller presents that one-time-revealed token, and the BFF forwards it to
 * the runtime, which validates it against the stored hash. The plaintext is
 * never logged or persisted by either tier — only its hash is stored.
 *
 * ── THE ACTOR IS NEVER IN THE BODY ─────────────────────────────────────────
 * `setCapability` names the service, environment and flags; who enabled the
 * row is taken from the authenticated context by the BFF, exactly as the
 * runtime contract requires.
 */

export {
    devEnvironmentKindSchema,
    devSessionHistoryCommandSchema,
    devSessionHistoryEventSchema,
    devSessionRefusalCodeSchema,
    devSessionRefusalSchema,
    devSessionSchema,
    devSessionStateSchema,
    getDevSessionHistoryRequestSchema,
    getDevSessionHistoryResponseSchema,
    getDevSessionRequestSchema,
    getDevSessionResponseSchema,
    getServiceEnvironmentCapabilityRequestSchema,
    getServiceEnvironmentCapabilityResponseSchema,
    heartbeatDevSessionRequestSchema,
    heartbeatDevSessionResponseSchema,
    probeDevSessionCapabilityRequestSchema,
    probeDevSessionCapabilityResponseSchema,
    reapDevSessionsRequestSchema,
    reapDevSessionsResponseSchema,
    serviceEnvironmentCapabilitySchema,
    setServiceEnvironmentCapabilityRequestSchema,
    setServiceEnvironmentCapabilityResponseSchema,
    startDevSessionRequestSchema,
    startDevSessionResponseSchema,
    stopDevSessionRequestSchema,
    stopDevSessionResponseSchema,
} from '@deployer/runtime-contracts/modules/dev-sessions/index'
export type {
    DevEnvironmentKind,
    DevSession,
    DevSessionHistoryCommand,
    DevSessionHistoryEvent,
    DevSessionRefusal,
    DevSessionRefusalCode,
    DevSessionState,
    GetDevSessionHistoryRequest,
    GetDevSessionHistoryResponse,
    GetDevSessionRequest,
    GetDevSessionResponse,
    GetServiceEnvironmentCapabilityRequest,
    GetServiceEnvironmentCapabilityResponse,
    HeartbeatDevSessionRequest,
    HeartbeatDevSessionResponse,
    ProbeDevSessionCapabilityRequest,
    ProbeDevSessionCapabilityResponse,
    ReapDevSessionsRequest,
    ReapDevSessionsResponse,
    ServiceEnvironmentCapability,
    SetServiceEnvironmentCapabilityRequest,
    SetServiceEnvironmentCapabilityResponse,
    StartDevSessionRequest,
    StartDevSessionResponse,
    StopDevSessionRequest,
    StopDevSessionResponse,
} from '@deployer/runtime-contracts/modules/dev-sessions/index'
export {
    DEV_SESSION_HEARTBEAT_TIMEOUT_MS,
    DEV_SESSION_TOKEN_TTL_MS,
    DEV_SESSION_TTL_MS,
} from '@deployer/runtime-contracts/modules/dev-sessions/index'

// ── Current (session + capability, one read) ────────────────────────────────

export const devSessionsCurrentInputSchema = z.object({
    serviceId: z.string().min(1),
})
export type DevSessionsCurrentInput = z.input<
    typeof devSessionsCurrentInputSchema
>

/** `capability: null` means deny (no row); it is said, not omitted. */
export const devSessionsCurrentSchema = z.object({
    session: devSessionSchema.nullable(),
    capability: serviceEnvironmentCapabilitySchema.nullable(),
})
export type DevSessionsCurrent = z.output<typeof devSessionsCurrentSchema>

// ── Heartbeat (the caller presents the token it was issued at start) ────────

/**
 * Strict: the token is presented as `token`, never as a hash. The BFF cannot
 * source it server-side (only the hash is stored), so the caller forwards the
 * one-time-revealed plaintext and the runtime validates it against the hash.
 */
export const devSessionsHeartbeatInputSchema = z
    .object({
        sessionId: z.string().min(1),
        token: z.string().min(1),
    })
    .strict()
export type DevSessionsHeartbeatInput = z.input<
    typeof devSessionsHeartbeatInputSchema
>

// ── Set capability (kind optional at the edge; flags default-deny) ──────────

export const devSessionsSetCapabilityInputSchema = z
    .object({
        serviceId: z.string().min(1),
        environment: z.string().min(1),
        /** Omit to keep the row's existing kind (screens rarely change it). */
        kind: devEnvironmentKindSchema.optional(),
        enabled: z.boolean().default(false),
        allowDeployment: z.boolean().default(false),
        allowPreview: z.boolean().default(false),
        allowDevSession: z.boolean().default(false),
    })
    .strict()
export type DevSessionsSetCapabilityInput = z.input<
    typeof devSessionsSetCapabilityInputSchema
>

const devSessionsStartOps = standard.zod(
    startDevSessionResponseSchema,
    'devSessionsStart'
)
const devSessionsStopOps = standard.zod(
    stopDevSessionResponseSchema,
    'devSessionsStop'
)
const devSessionsHeartbeatOps = standard.zod(
    heartbeatDevSessionResponseSchema,
    'devSessionsHeartbeat'
)
const devSessionsCurrentOps = standard.zod(
    devSessionsCurrentSchema,
    'devSessionsCurrent'
)
const devSessionsSetCapabilityOps = standard.zod(
    setServiceEnvironmentCapabilityResponseSchema,
    'devSessionsSetCapability'
)

/**
 * Start the dev session of one service. The token is in this answer only.
 *
 * The declared empty `query` part is deliberate: a body-only standard
 * `create()` collapses to a flat input, while the dashboard calls these
 * procedures with the detailed envelope (`call({ body })`) — the same shape
 * every params+body procedure has. Declaring the empty part forces the
 * detailed envelope without adding a params requirement.
 */
export const devSessionsStartContract = devSessionsStartOps
    .create()
    .path('/dev-sessions/start')
    .input((b) => b.query(z.object({})).body(startDevSessionRequestSchema))
    .output(startDevSessionResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Stop the dev session of one service (optionally: one named session). */
export const devSessionsStopContract = devSessionsStopOps
    .create()
    .path('/dev-sessions/stop')
    .input((b) => b.query(z.object({})).body(stopDevSessionRequestSchema))
    .output(stopDevSessionResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Keep one session's heartbeat lease alive from the console. The caller
 * presents the token revealed at start; it is forwarded to the runtime for
 * validation against the stored hash, never logged or persisted.
 */
export const devSessionsHeartbeatContract = devSessionsHeartbeatOps
    .create()
    .path('/dev-sessions/heartbeat')
    .input((b) => b.query(z.object({})).body(devSessionsHeartbeatInputSchema))
    .output(heartbeatDevSessionResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The service's current session and its capability row, in one read.
 *
 * Built with `list()`, not `read()`: `read()` always contributes an
 * `{ id }` params part this collection-level query does not carry, which
 * would make the client demand `{ params: { id }, query }`. `list()` starts
 * with no input, so the declared query alone defines `{ query }`.
 */
export const devSessionsHistoryInputSchema =
    runtimeGetDevSessionHistoryRequestSchema
export type DevSessionsHistoryInput = z.input<
    typeof devSessionsHistoryInputSchema
>

const devSessionsHistoryOps = standard.zod(
    getDevSessionHistoryResponseSchema,
    'devSessionsHistory'
)

/** One session's bounded, redacted timeline (events + command/exit history). */
export const devSessionsHistoryContract = devSessionsHistoryOps
    .list()
    .path('/dev-sessions/history')
    .input((b) => b.query(devSessionsHistoryInputSchema))
    .output(getDevSessionHistoryResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const devSessionsCurrentContract = devSessionsCurrentOps
    .list()
    .path('/dev-sessions/current')
    .input((b) => b.query(devSessionsCurrentInputSchema))
    .output(devSessionsCurrentSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Enable or disable an environment kind for one service. The actor comes from
 * the authenticated context; every flag omitted is deny.
 */
export const devSessionsSetCapabilityContract = devSessionsSetCapabilityOps
    .create()
    .path('/dev-sessions/capability')
    .input((b) =>
        b.query(z.object({})).body(devSessionsSetCapabilityInputSchema)
    )
    .output(setServiceEnvironmentCapabilityResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const devSessionsBffContract = oc.router({
    start: devSessionsStartContract,
    stop: devSessionsStopContract,
    heartbeat: devSessionsHeartbeatContract,
    current: devSessionsCurrentContract,
    history: devSessionsHistoryContract,
    setCapability: devSessionsSetCapabilityContract,
})

export type DevSessionsBffContract = typeof devSessionsBffContract
