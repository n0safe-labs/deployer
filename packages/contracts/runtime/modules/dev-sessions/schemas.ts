import z from 'zod/v4'

/**
 * Development sessions, served by the runtime (D04, S081–S091 / S046–S054 /
 * S165 / S167). The procedure definitions live in `./contracts`; this file is
 * the pure schema surface both tiers build against.
 *
 * ── THE PUBLIC VIEW NEVER CARRIES TOKEN MATERIAL ───────────────────────────
 * `devSessionSchema` has no `token` and no `tokenHash` field, and it is a
 * plain (stripping) object: parsing a database row that still carries
 * `tokenHash` yields a view without it, never a leak and never a parse
 * failure for the extra column. The plaintext token exists only on spaces
 * where it is presented — `startDevSessionResponseSchema.token` (once, at
 * issuance) and `heartbeatDevSessionRequestSchema.token` (presented by the
 * caller) — and a null token on the start response means an existing live
 * session was returned (`alreadyRunning`), whose token was shown before.
 *
 * ── DEFAULT-DENY ───────────────────────────────────────────────────────────
 * Development is never implicit (S054/S165): the capability booleans on the
 * set request default to `false`, the database defaults them likewise, and
 * absence of a capability row means deny. A node without an exec path answers
 * the typed refusal `dev_sessions_unsupported` with a reason — it never
 * reports a session it cannot run.
 */

export const DEV_SESSION_TOKEN_TTL_MS = 15 * 60 * 1000
export const DEV_SESSION_TTL_MS = 4 * 60 * 60 * 1000
export const DEV_SESSION_HEARTBEAT_TIMEOUT_MS = 90 * 1000

export const devSessionStateSchema = z.enum([
    'requested',
    'provisioning',
    'running',
    'degraded',
    'stopping',
    'stopped',
    'expired',
    'failed',
])
export type DevSessionState = z.output<typeof devSessionStateSchema>

export const devEnvironmentKindSchema = z.enum([
    'production',
    'preview',
    'development',
    'custom',
])
export type DevEnvironmentKind = z.output<typeof devEnvironmentKindSchema>

/**
 * One service in one environment: may it deploy, preview, or host a dev
 * session there? Every flag is default-deny; `enabledBy`/`enabledAt` name the
 * operator who turned the row on, `updatedBy` the last writer.
 */
export const serviceEnvironmentCapabilitySchema = z.object({
    serviceId: z.string().min(1),
    environment: z.string().min(1),
    kind: devEnvironmentKindSchema,
    enabled: z.boolean(),
    allowDeployment: z.boolean(),
    allowPreview: z.boolean(),
    allowDevSession: z.boolean(),
    enabledBy: z.string().nullable(),
    enabledAt: z.string().nullable(),
    updatedBy: z.string().nullable(),
    updatedAt: z.string(),
})
export type ServiceEnvironmentCapability = z.output<
    typeof serviceEnvironmentCapabilitySchema
>

/**
 * The public session view. Deliberately has NO `token` / `tokenHash` field:
 * unknown keys are stripped by zod, so a DB row parsed through this schema
 * cannot leak token material (pinned by `dev-sessions.spec.ts`).
 */
export const devSessionSchema = z.object({
    id: z.string().min(1),
    serviceId: z.string().min(1),
    projectId: z.string().nullable(),
    environment: z.literal('development'),
    environmentSuffix: z.string(),
    imageTag: z.string(),
    workloadRef: z.string().nullable(),
    state: devSessionStateSchema,
    subjectUserId: z.string().min(1),
    tokenId: z.string().min(1),
    tokenExpiresAt: z.string(),
    startedAt: z.string().nullable(),
    lastHeartbeatAt: z.string().nullable(),
    expiresAt: z.string(),
    stoppedAt: z.string().nullable(),
    stopReason: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    logTail: z.array(z.string()),
})
export type DevSession = z.output<typeof devSessionSchema>

export const devSessionRefusalCodeSchema = z.enum([
    'dev_sessions_unsupported',
    'development_not_enabled',
    'environment_forbids_deployment',
    'environment_not_found',
    'dev_session_not_found',
    'dev_session_token_expired',
    'dev_session_token_revoked',
    'service_not_found',
    'dev_session_provisioning_failed',
])
export type DevSessionRefusalCode = z.output<typeof devSessionRefusalCodeSchema>

/**
 * A typed refusal. `dev_sessions_unsupported` always carries its `reason`
 * (the node has no exec path); every other code carries the sentence that
 * explains it to the operator who must act. `dev_session_provisioning_failed`
 * means the isolated dev workload could not be provisioned; its `reason`
 * carries the underlying failure.
 */
export const devSessionRefusalSchema = z.object({
    code: devSessionRefusalCodeSchema,
    reason: z.string().min(1),
})
export type DevSessionRefusal = z.output<typeof devSessionRefusalSchema>

// ── Start ───────────────────────────────────────────────────────────────────

export const startDevSessionRequestSchema = z
    .object({
        serviceId: z.string().min(1),
        projectId: z.string().min(1).nullable().optional(),
        /** Pin the image to run; omitted = the service's current image. */
        imageTag: z.string().min(1).optional(),
    })
    .strict()
export type StartDevSessionRequest = z.input<
    typeof startDevSessionRequestSchema
>

/**
 * `token` is the plaintext, shown ONCE at issuance. It is `null` when an
 * already-running live session is returned (`alreadyRunning: true`): that
 * token was shown when its session started and is never re-issued here.
 */
export const startDevSessionResponseSchema = z.object({
    session: devSessionSchema,
    token: z.string().nullable(),
    tokenExpiresAt: z.string(),
    alreadyRunning: z.boolean(),
})
export type StartDevSessionResponse = z.output<
    typeof startDevSessionResponseSchema
>

// ── Stop / heartbeat / current ──────────────────────────────────────────────

export const stopDevSessionRequestSchema = z
    .object({
        serviceId: z.string().min(1),
        /** Omit to stop the service's current live session. */
        sessionId: z.string().min(1).optional(),
    })
    .strict()
export type StopDevSessionRequest = z.input<typeof stopDevSessionRequestSchema>

export const stopDevSessionResponseSchema = z.object({
    session: devSessionSchema,
})
export type StopDevSessionResponse = z.output<
    typeof stopDevSessionResponseSchema
>

/**
 * The caller presents the plaintext `token` it was issued at start; the
 * runtime hashes it and compares against `token_hash`. There is deliberately
 * no `tokenHash` field — strict parsing rejects one.
 */
export const heartbeatDevSessionRequestSchema = z
    .object({
        sessionId: z.string().min(1),
        token: z.string().min(1),
    })
    .strict()
export type HeartbeatDevSessionRequest = z.input<
    typeof heartbeatDevSessionRequestSchema
>

export const heartbeatDevSessionResponseSchema = z.object({
    session: devSessionSchema,
})
export type HeartbeatDevSessionResponse = z.output<
    typeof heartbeatDevSessionResponseSchema
>

export const getDevSessionRequestSchema = z
    .object({
        serviceId: z.string().min(1),
    })
    .strict()
export type GetDevSessionRequest = z.input<typeof getDevSessionRequestSchema>

export const getDevSessionResponseSchema = z.object({
    /** The service's current live session, or `null` when it has none. */
    session: devSessionSchema.nullable(),
})
export type GetDevSessionResponse = z.output<typeof getDevSessionResponseSchema>

// ── History / timeline ──────────────────────────────────────────────────────

/**
 * One session's bounded, redacted ledger/timeline. Command and exit rows are
 * ledger events (`eventType` `command`/`exit`) whose metadata carries the
 * redacted command text or exit code; `commands` is the same history projected
 * as command/exit entries for the console timeline.
 */
export const devSessionHistoryEventSchema = z.object({
    id: z.string().min(1),
    sessionId: z.string().min(1),
    eventType: z.string().min(1),
    actor: z.string(),
    reason: z.string().nullable(),
    at: z.string(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
})
export type DevSessionHistoryEvent = z.output<
    typeof devSessionHistoryEventSchema
>

export const devSessionHistoryCommandSchema = z.object({
    id: z.string().min(1),
    sessionId: z.string().min(1),
    command: z.string().nullable(),
    exitCode: z.number().int().nullable(),
    at: z.string(),
})
export type DevSessionHistoryCommand = z.output<
    typeof devSessionHistoryCommandSchema
>

export const getDevSessionHistoryRequestSchema = z
    .object({
        serviceId: z.string().min(1),
        sessionId: z.string().min(1),
        limit: z.coerce.number().int().min(1).max(500).optional(),
    })
    .strict()
export type GetDevSessionHistoryRequest = z.input<
    typeof getDevSessionHistoryRequestSchema
>

export const getDevSessionHistoryResponseSchema = z.object({
    session: devSessionSchema,
    events: z.array(devSessionHistoryEventSchema),
    commands: z.array(devSessionHistoryCommandSchema),
})
export type GetDevSessionHistoryResponse = z.output<
    typeof getDevSessionHistoryResponseSchema
>

// ── Reap ────────────────────────────────────────────────────────────────────

export const reapDevSessionsRequestSchema = z
    .object({
        /** The instant to judge expiry/heartbeat against; omitted = now. */
        now: z.string().min(1).optional(),
    })
    .strict()
export type ReapDevSessionsRequest = z.input<
    typeof reapDevSessionsRequestSchema
>

export const reapDevSessionsResponseSchema = z.object({
    reapedSessionIds: z.array(z.string()),
    checkedAt: z.string(),
})
export type ReapDevSessionsResponse = z.output<
    typeof reapDevSessionsResponseSchema
>

// ── Per-environment capability ──────────────────────────────────────────────

export const getServiceEnvironmentCapabilityRequestSchema = z
    .object({
        serviceId: z.string().min(1),
        environment: z.string().min(1),
    })
    .strict()
export type GetServiceEnvironmentCapabilityRequest = z.input<
    typeof getServiceEnvironmentCapabilityRequestSchema
>

export const getServiceEnvironmentCapabilityResponseSchema = z.object({
    /** `null` = no row = deny (development is never implicit). */
    capability: serviceEnvironmentCapabilitySchema.nullable(),
})
export type GetServiceEnvironmentCapabilityResponse = z.output<
    typeof getServiceEnvironmentCapabilityResponseSchema
>

/**
 * The actor is NOT in this body: it comes from the authenticated context the
 * runtime already holds, so a caller cannot stamp another operator's id onto
 * `enabledBy`/`updatedBy`. Every flag defaults to deny.
 */
export const setServiceEnvironmentCapabilityRequestSchema = z
    .object({
        serviceId: z.string().min(1),
        environment: z.string().min(1),
        kind: devEnvironmentKindSchema,
        enabled: z.boolean().default(false),
        allowDeployment: z.boolean().default(false),
        allowPreview: z.boolean().default(false),
        allowDevSession: z.boolean().default(false),
    })
    .strict()
export type SetServiceEnvironmentCapabilityRequest = z.input<
    typeof setServiceEnvironmentCapabilityRequestSchema
>
export type SetServiceEnvironmentCapabilityInput = z.output<
    typeof setServiceEnvironmentCapabilityRequestSchema
>

export const setServiceEnvironmentCapabilityResponseSchema = z.object({
    capability: serviceEnvironmentCapabilitySchema,
})
export type SetServiceEnvironmentCapabilityResponse = z.output<
    typeof setServiceEnvironmentCapabilityResponseSchema
>

// ── Probe ───────────────────────────────────────────────────────────────────

/** Probe the node itself: no service is involved, so the body is empty. */
export const probeDevSessionCapabilityRequestSchema = z.object({}).strict()
export type ProbeDevSessionCapabilityRequest = z.input<
    typeof probeDevSessionCapabilityRequestSchema
>

/**
 * What this node can actually do. `supported: false` pairs with a `reason`
 * and is the honest answer a node without an exec path gives — the caller
 * surfaces `dev_sessions_unsupported`, never a green badge it cannot back.
 */
export const probeDevSessionCapabilityResponseSchema = z.object({
    supported: z.boolean(),
    reason: z.string().nullable(),
    execSupported: z.boolean(),
    isolationSupported: z.boolean(),
})
export type ProbeDevSessionCapabilityResponse = z.output<
    typeof probeDevSessionCapabilityResponseSchema
>
