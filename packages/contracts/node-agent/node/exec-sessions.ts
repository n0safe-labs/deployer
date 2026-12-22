import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const digestSchema = z.string().regex(/^[0-9a-f]{64}$/)

export const EXEC_SESSION_ID_MAX_LENGTH = 128
export const EXEC_SESSION_ELEVATION_TOKEN_MAX_LENGTH = 8192
export const EXEC_SESSION_MAX_COMMAND_ARGS = 256
export const EXEC_SESSION_MAX_ARG_LENGTH = 4096
export const EXEC_SESSION_REASON_MAX_LENGTH = 512

export const execSessionStateSchema = z.enum([
    'active',
    'ended',
    'killed',
    'expired',
])
export type ExecSessionStateWire = z.output<typeof execSessionStateSchema>

export const execSessionEventKindSchema = z.enum([
    'command',
    'output',
    'exit',
    'error',
    'kill',
    'system',
])
export type ExecSessionEventKindWire = z.output<
    typeof execSessionEventKindSchema
>

export const execSessionBrokenReasonSchema = z.enum([
    'seq-gap',
    'prev-link',
    'payload-hash',
    'hash-mismatch',
    'head-mismatch',
])

export const execSessionSchema = z.object({
    sessionId: z.string().min(1).max(EXEC_SESSION_ID_MAX_LENGTH),
    nodeId: z.string().min(1),
    actorId: z.string().min(1),
    organizationId: z.string().min(1),
    elevationId: z.string().min(1),
    grantId: z.string().min(1),
    processId: z.string().min(1).nullable(),
    commandDigest: digestSchema,
    permissions: z.array(z.string().min(1)),
    state: execSessionStateSchema,
    startedAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().nonnegative(),
    endedAt: z.number().int().nonnegative().nullable(),
    killedAt: z.number().int().nonnegative().nullable(),
    killReason: z.string().nullable(),
    eventCount: z.number().int().nonnegative(),
    headHash: digestSchema,
    createdAt: z.number().int().nonnegative(),
})
export type ExecSessionWire = z.output<typeof execSessionSchema>

export const execElevationSchema = z.object({
    kind: z.literal('exec_elevation'),
    elevationId: z.string().min(1),
    grantId: z.string().min(1),
    actorId: z.string().min(1),
    organizationId: z.string().min(1),
    permissions: z.array(z.string().min(1)),
    nodeId: z.string().min(1).nullable(),
    issuedAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().nonnegative(),
    nonce: z.string().min(1),
})
export type ExecElevationWire = z.output<typeof execElevationSchema>

export const execSessionEventSchema = z.object({
    sessionId: z.string().min(1),
    seq: z.number().int().positive(),
    at: z.number().int().nonnegative(),
    kind: execSessionEventKindSchema,
    payload: z.unknown(),
    payloadHash: digestSchema,
    prevHash: digestSchema,
    hash: digestSchema,
})
export type ExecSessionEventWire = z.output<typeof execSessionEventSchema>

export const execSessionVerificationSchema = z.object({
    ok: z.boolean(),
    checked: z.number().int().nonnegative(),
    headHash: digestSchema,
    firstBroken: z
        .object({
            seq: z.number().int().nonnegative(),
            reason: execSessionBrokenReasonSchema,
        })
        .nullable(),
})
export type ExecSessionVerificationWire = z.output<
    typeof execSessionVerificationSchema
>

export const execKillSwitchSchema = z.object({
    engaged: z.boolean(),
    reason: z.string().nullable(),
    actorId: z.string().nullable(),
    updatedAt: z.number().int().nonnegative(),
})
export type ExecKillSwitchWire = z.output<typeof execKillSwitchSchema>

export const execSessionStartInputSchema = z
    .object({
        elevationToken: z
            .string()
            .min(1)
            .max(EXEC_SESSION_ELEVATION_TOKEN_MAX_LENGTH),
        processId: z.string().min(1).max(256).nullable().optional(),
        command: z
            .array(z.string().max(EXEC_SESSION_MAX_ARG_LENGTH))
            .min(1)
            .max(EXEC_SESSION_MAX_COMMAND_ARGS),
    })
    .strict()
    .refine((value) => (value.command[0] ?? '').trim().length > 0, {
        message: 'command[0] must be non-empty',
        path: ['command', 0],
    })
export type ExecSessionStartInputWire = z.output<
    typeof execSessionStartInputSchema
>

export const execSessionStartOutputSchema = z.object({
    session: execSessionSchema,
    elevation: execElevationSchema,
})
export type ExecSessionStartOutputWire = z.output<
    typeof execSessionStartOutputSchema
>

export const execSessionListInputSchema = z.object({
    state: execSessionStateSchema.optional(),
    nodeId: z.string().min(1).max(256).optional(),
    actorId: z.string().min(1).max(256).optional(),
    organizationId: z.string().min(1).max(256).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
})
export type ExecSessionListInputWire = z.output<
    typeof execSessionListInputSchema
>

export const execSessionListOutputSchema = z.object({
    sessions: z.array(execSessionSchema),
})
export type ExecSessionListOutputWire = z.output<
    typeof execSessionListOutputSchema
>

export const execSessionGetOutputSchema = z.object({
    session: execSessionSchema,
})
export type ExecSessionGetOutputWire = z.output<
    typeof execSessionGetOutputSchema
>

export const execSessionRecordInputSchema = z.object({
    kind: execSessionEventKindSchema,
    payload: z.unknown(),
})
export type ExecSessionRecordInputWire = z.output<
    typeof execSessionRecordInputSchema
>

export const execSessionRecordOutputSchema = z.object({
    session: execSessionSchema,
    event: execSessionEventSchema,
})
export type ExecSessionRecordOutputWire = z.output<
    typeof execSessionRecordOutputSchema
>

export const execSessionReplayOutputSchema = z.object({
    session: execSessionSchema,
    verification: execSessionVerificationSchema,
    events: z.array(execSessionEventSchema),
})
export type ExecSessionReplayOutputWire = z.output<
    typeof execSessionReplayOutputSchema
>

export const execSessionVerifyOutputSchema = z.object({
    session: execSessionSchema,
    verification: execSessionVerificationSchema,
})
export type ExecSessionVerifyOutputWire = z.output<
    typeof execSessionVerifyOutputSchema
>

export const execSessionKillInputSchema = z.object({
    reason: z
        .string()
        .trim()
        .min(1)
        .max(EXEC_SESSION_REASON_MAX_LENGTH)
        .nullable()
        .optional(),
})
export type ExecSessionKillInputWire = z.output<
    typeof execSessionKillInputSchema
>

export const execSessionKillOutputSchema = z.object({
    session: execSessionSchema,
})
export type ExecSessionKillOutputWire = z.output<
    typeof execSessionKillOutputSchema
>

export const execKillSwitchStatusOutputSchema = z.object({
    killSwitch: execKillSwitchSchema,
})
export type ExecKillSwitchStatusOutputWire = z.output<
    typeof execKillSwitchStatusOutputSchema
>

export const execKillSwitchEngageInputSchema = z
    .object({
        reason: z
            .string()
            .trim()
            .min(1)
            .max(EXEC_SESSION_REASON_MAX_LENGTH)
            .nullable()
            .optional(),
    })
    .strict()
export type ExecKillSwitchEngageInputWire = z.output<
    typeof execKillSwitchEngageInputSchema
>

export const execKillSwitchEngageOutputSchema = z.object({
    killSwitch: execKillSwitchSchema,
    killed: z.number().int().nonnegative(),
})
export type ExecKillSwitchEngageOutputWire = z.output<
    typeof execKillSwitchEngageOutputSchema
>

export const execKillSwitchDisengageOutputSchema = z.object({
    killSwitch: execKillSwitchSchema,
})
export type ExecKillSwitchDisengageOutputWire = z.output<
    typeof execKillSwitchDisengageOutputSchema
>

const sessionIdParamsSchema = z.object({
    id: z.string().min(1).max(EXEC_SESSION_ID_MAX_LENGTH),
})

const startOps = standard.zod(execSessionStartOutputSchema, 'execSessionStart')
const listOps = standard.zod(execSessionListOutputSchema, 'execSessionList')
const getOps = standard.zod(execSessionGetOutputSchema, 'execSessionGet')
const recordOps = standard.zod(
    execSessionRecordOutputSchema,
    'execSessionRecord'
)
const replayOps = standard.zod(
    execSessionReplayOutputSchema,
    'execSessionReplay'
)
const verifyOps = standard.zod(
    execSessionVerifyOutputSchema,
    'execSessionVerify'
)
const killOps = standard.zod(execSessionKillOutputSchema, 'execSessionKill')
const killSwitchStatusOps = standard.zod(
    execKillSwitchStatusOutputSchema,
    'execKillSwitchStatus'
)
const engageOps = standard.zod(
    execKillSwitchEngageOutputSchema,
    'execKillSwitchEngage'
)
const disengageOps = standard.zod(
    execKillSwitchDisengageOutputSchema,
    'execKillSwitchDisengage'
)

/** Start a recorded exec session; the elevation token must carry `container:exec`. Admin door only. */
export const execSessionStartContract = startOps
    .create()
    .path('/exec-sessions')
    .input((b) => b.body(execSessionStartInputSchema))
    .output(execSessionStartOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** List recorded exec sessions on this node. Admin door only. */
export const execSessionListContract = listOps
    .list()
    .path('/exec-sessions')
    .input(execSessionListInputSchema)
    .output(execSessionListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Read one exec session. Admin door only. */
export const execSessionGetContract = getOps
    .list()
    .path('/exec-sessions/{id}')
    .input((b) => b.params(sessionIdParamsSchema))
    .output(execSessionGetOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Append one redacted event to an active exec session. Admin door only. */
export const execSessionRecordContract = recordOps
    .create()
    .path('/exec-sessions/{id}/events')
    .input((b) =>
        b.params(sessionIdParamsSchema).body(execSessionRecordInputSchema)
    )
    .output(execSessionRecordOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Verify the session's hash chain and return its redacted events. Admin door only. */
export const execSessionReplayContract = replayOps
    .list()
    .path('/exec-sessions/{id}/replay')
    .input((b) => b.params(sessionIdParamsSchema))
    .output(execSessionReplayOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Verify the session's hash chain without replaying events. Admin door only. */
export const execSessionVerifyContract = verifyOps
    .list()
    .path('/exec-sessions/{id}/verify')
    .input((b) => b.params(sessionIdParamsSchema))
    .output(execSessionVerifyOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Kill one active exec session and record the kill event. Admin door only. */
export const execSessionKillContract = killOps
    .create()
    .path('/exec-sessions/{id}/kill')
    .input((b) =>
        b
            .params(sessionIdParamsSchema)
            .body(execSessionKillInputSchema.optional())
    )
    .output(execSessionKillOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Read the persisted kill switch state. Admin door only. */
export const execKillSwitchStatusContract = killSwitchStatusOps
    .list()
    .path('/exec-sessions/kill-switch')
    .input(z.object({}))
    .output(execKillSwitchStatusOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Engage the kill switch: refuse new sessions and kill every active one. Admin door only. */
export const execKillSwitchEngageContract = engageOps
    .create()
    .path('/exec-sessions/kill-switch/engage')
    .input(execKillSwitchEngageInputSchema.optional())
    .output(execKillSwitchEngageOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Disengage the kill switch. Admin door only. */
export const execKillSwitchDisengageContract = disengageOps
    .create()
    .path('/exec-sessions/kill-switch/disengage')
    .input(z.object({}))
    .output(execKillSwitchDisengageOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const execSessionsContract = oc.router({
    start: execSessionStartContract,
    list: execSessionListContract,
    get: execSessionGetContract,
    record: execSessionRecordContract,
    replay: execSessionReplayContract,
    verify: execSessionVerifyContract,
    kill: execSessionKillContract,
    killSwitchStatus: execKillSwitchStatusContract,
    engageKillSwitch: execKillSwitchEngageContract,
    disengageKillSwitch: execKillSwitchDisengageContract,
})

export type ExecSessionsContract = typeof execSessionsContract
