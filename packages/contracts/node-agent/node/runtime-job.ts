import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Node-agent admin job executor (admin door only).
 *
 * The runtime tier dispatches node-targeted runtime-app jobs over the target
 * node's admin unix socket through this contract. It is intentionally absent
 * from `nodeAgentContract` and `SERVICE_DOOR_PROCEDURES`: only the 0600 admin
 * socket serves it. Every input is fully explicit and bounded so the agent can
 * rebuild a hardened Docker spec without trusting a caller-supplied spec.
 */

const digestImageSchema = z
    .string()
    .min(1)
    .max(700)
    .regex(/^[^\s@]+@sha256:[0-9a-f]{64}$/)

const jobIdSchema = z.string().min(1).max(256)
const nodeIdSchema = z.string().min(1).max(256)
const leaseOwnerSchema = z.string().min(1).max(256)
const attemptSchema = z.number().int().min(1).max(1_000_000)
const leaseMsSchema = z.number().int().min(100).max(3_600_000)
const idempotencyKeySchema = z.string().min(1).max(256)

export const runtimeAdminJobImageSchema = digestImageSchema

export const runtimeAdminJobCommandSchema = z
    .array(z.string().min(1).max(4096))
    .min(1)
    .max(64)

export const runtimeAdminJobEnvSchema = z
    .record(z.string().min(1).max(256), z.string().max(8192))
    .refine((value) => Object.keys(value).length <= 64, {
        message: 'At most 64 environment entries are allowed',
    })

export const runtimeAdminJobLabelsSchema = z
    .record(z.string().min(1).max(256), z.string().max(2048))
    .refine((value) => Object.keys(value).length <= 32, {
        message: 'At most 32 labels are allowed',
    })

export const runtimeAdminJobNetworkModeSchema = z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/)
    .refine((value) => !['host', 'bridge', 'default'].includes(value), {
        message: 'Unsafe network mode',
    })

export const runtimeAdminJobHardeningSchema = z
    .object({
        runAsUid: z.number().int().min(1).max(2_147_483_647),
        runAsGid: z.number().int().min(1).max(2_147_483_647),
        pidsLimit: z.number().int().min(1).max(65_536),
        memoryBytes: z.number().int().min(1).max(1_099_511_627_776),
        nanoCpus: z.number().int().min(1).max(64_000_000_000),
    })
    .strict()

export const runtimeAdminJobPayloadSchema = z
    .object({
        kind: z.literal('task'),
        image: digestImageSchema,
        command: runtimeAdminJobCommandSchema,
        env: runtimeAdminJobEnvSchema.optional(),
        timeoutMs: z.number().int().min(100).max(300_000),
        maxOutputBytes: z.number().int().min(1).max(65_536).default(65_536),
        networkMode: runtimeAdminJobNetworkModeSchema.optional(),
        ownershipLabels: runtimeAdminJobLabelsSchema,
        hardening: runtimeAdminJobHardeningSchema,
    })
    .strict()

export type RuntimeAdminJobPayload = z.output<
    typeof runtimeAdminJobPayloadSchema
>

export const runtimeAdminJobExecInputSchema = z
    .object({
        jobId: jobIdSchema,
        nodeId: nodeIdSchema,
        leaseOwner: leaseOwnerSchema,
        attempt: attemptSchema,
        leaseMs: leaseMsSchema,
        idempotencyKey: idempotencyKeySchema,
        payload: runtimeAdminJobPayloadSchema,
    })
    .strict()

export type RuntimeAdminJobExecInput = z.output<
    typeof runtimeAdminJobExecInputSchema
>
export type RuntimeAdminJobExecInputWire = z.input<
    typeof runtimeAdminJobExecInputSchema
>

export const runtimeAdminJobResultSchema = z.object({
    taskId: z.string().min(1).max(256),
    exitCode: z.number().int().min(0).max(1_000_000),
    outputTruncated: z.boolean(),
    timedOut: z.boolean(),
    durationMs: z.number().int().nonnegative(),
})

export type RuntimeAdminJobResult = z.output<typeof runtimeAdminJobResultSchema>

export const runtimeAdminJobExecSuccessSchema = z.object({
    ok: z.literal(true),
    nodeId: nodeIdSchema,
    jobId: jobIdSchema,
    replayed: z.boolean(),
    result: runtimeAdminJobResultSchema,
})

export const runtimeAdminJobExecRefusalSchema = z.object({
    ok: z.literal(false),
    nodeId: nodeIdSchema,
    jobId: jobIdSchema,
    code: z.string().min(1).max(128),
    dependency: z.string().min(1).max(128),
    manualPath: z.string().min(1).max(512),
    message: z.string().min(1).max(512),
    retryable: z.boolean(),
})

export const runtimeAdminJobExecOutputSchema = z.discriminatedUnion('ok', [
    runtimeAdminJobExecSuccessSchema,
    runtimeAdminJobExecRefusalSchema,
])

export type RuntimeAdminJobExecSuccess = z.output<
    typeof runtimeAdminJobExecSuccessSchema
>
export type RuntimeAdminJobExecRefusal = z.output<
    typeof runtimeAdminJobExecRefusalSchema
>
export type RuntimeAdminJobExecOutput = z.output<
    typeof runtimeAdminJobExecOutputSchema
>

export const runtimeAdminJobHeartbeatInputSchema = z
    .object({
        jobId: jobIdSchema,
        leaseOwner: leaseOwnerSchema,
        attempt: attemptSchema,
        leaseMs: leaseMsSchema,
    })
    .strict()

export type RuntimeAdminJobHeartbeatInput = z.output<
    typeof runtimeAdminJobHeartbeatInputSchema
>
export type RuntimeAdminJobHeartbeatInputWire = z.input<
    typeof runtimeAdminJobHeartbeatInputSchema
>

export const runtimeAdminJobHeartbeatOutputSchema = z.object({
    ok: z.boolean(),
    nodeId: nodeIdSchema,
    jobId: jobIdSchema,
    leaseExpiresAt: z.string().nullable(),
    heartbeatAt: z.string().nullable(),
    reason: z.string().min(1).max(256).nullable(),
})

export type RuntimeAdminJobHeartbeatOutput = z.output<
    typeof runtimeAdminJobHeartbeatOutputSchema
>

const execOps = standard.zod(
    runtimeAdminJobExecInputSchema,
    'runtimeAdminJobExec'
)
const heartbeatOps = standard.zod(
    runtimeAdminJobHeartbeatInputSchema,
    'runtimeAdminJobHeartbeat'
)

/** Execute one runtime-app task on this node's Docker engine. Admin door only. */
export const runtimeAdminJobExecContract = execOps
    .create({ bodySchema: runtimeAdminJobExecInputSchema })
    .path('/runtime-job/exec')
    .input((b) => b.body(runtimeAdminJobExecInputSchema))
    .output(runtimeAdminJobExecOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Extend the node-local job lease while the remote executor is running. Admin door only. */
export const runtimeAdminJobHeartbeatContract = heartbeatOps
    .create({ bodySchema: runtimeAdminJobHeartbeatInputSchema })
    .path('/runtime-job/heartbeat')
    .input((b) => b.body(runtimeAdminJobHeartbeatInputSchema))
    .output(runtimeAdminJobHeartbeatOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAdminJobContract = oc.router({
    exec: runtimeAdminJobExecContract,
    heartbeat: runtimeAdminJobHeartbeatContract,
})
