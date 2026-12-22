import { oc, eventIterator } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export const RUNTIME_PROCESS_NAME_MAX_LENGTH = 63
export const RUNTIME_PROCESS_TTL_MIN_SECONDS = 60
export const RUNTIME_PROCESS_TTL_MAX_SECONDS = 86400
export const RUNTIME_PROCESS_TTL_DEFAULT_SECONDS = 3600
export const RUNTIME_PROCESS_EXEC_TIMEOUT_MIN_MS = 100
export const RUNTIME_PROCESS_EXEC_TIMEOUT_MAX_MS = 30000
export const RUNTIME_PROCESS_EXEC_TIMEOUT_DEFAULT_MS = 10000
export const RUNTIME_PROCESS_EXEC_MAX_OUTPUT_BYTES = 65536
export const RUNTIME_PROCESS_EXEC_DEFAULT_MAX_OUTPUT_BYTES = 65536
export const RUNTIME_PROCESS_TASK_TTL_MIN_SECONDS = 30
export const RUNTIME_PROCESS_TASK_TTL_MAX_SECONDS = 3600
export const RUNTIME_PROCESS_TASK_TTL_DEFAULT_SECONDS = 600
export const RUNTIME_PROCESS_TASK_TIMEOUT_MIN_MS = 100
export const RUNTIME_PROCESS_TASK_TIMEOUT_MAX_MS = 30000
export const RUNTIME_PROCESS_TASK_TIMEOUT_DEFAULT_MS = 10000
export const RUNTIME_PROCESS_TASK_OUTPUT_MIN_BYTES = 256
export const RUNTIME_PROCESS_TASK_OUTPUT_MAX_BYTES = 262144
export const RUNTIME_PROCESS_TASK_OUTPUT_DEFAULT_BYTES = 65536
export const RUNTIME_PROCESS_LOGS_LIMIT_DEFAULT = 100
export const RUNTIME_PROCESS_LOGS_LIMIT_MAX = 500

export const runtimeProcessStatusSchema = z.enum([
    'starting',
    'running',
    'stopped',
    'failed',
])

export const runtimeProcessLogStreamSchema = z.enum(['stdout', 'stderr'])

export const runtimeProcessLogLevelSchema = z.enum([
    'debug',
    'info',
    'warn',
    'error',
])

export const runtimeProcessLogConfigSchema = z.object({
    driver: z.literal('json-file'),
    maxSize: z.string().min(1).max(32),
    maxFile: z.number().int().positive(),
})

export const RUNTIME_PROCESS_SIGNALS = [
    'SIGTERM',
    'SIGKILL',
    'SIGHUP',
    'SIGINT',
    'SIGUSR1',
    'SIGUSR2',
    'SIGSTOP',
    'SIGCONT',
] as const

export const runtimeProcessSignalSchema = z
    .object({
        signal: z.enum(RUNTIME_PROCESS_SIGNALS),
    })
    .strict()

export type RuntimeProcessSignal = z.infer<typeof runtimeProcessSignalSchema>

export const runtimeProcessSignalNameSchema = z.enum(RUNTIME_PROCESS_SIGNALS)
export type RuntimeProcessSignalName = z.infer<
    typeof runtimeProcessSignalNameSchema
>

export const runtimeProcessHealthStatusSchema = z.enum([
    'healthy',
    'unhealthy',
    'unknown',
])
export const runtimeProcessHealthSourceSchema = z.enum(['engine', 'none'])

export const runtimeProcessHealthSchema = z.object({
    status: runtimeProcessHealthStatusSchema,
    source: runtimeProcessHealthSourceSchema,
    checkedAt: z.iso.datetime().nullable(),
    reason: z.string().nullable(),
})

export type RuntimeProcessHealth = z.infer<typeof runtimeProcessHealthSchema>

export const runtimeProcessSchema = z.object({
    id: z.uuid(),
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    workloadId: z.string(),
    nodeId: z.string(),
    name: z.string(),
    image: z.string(),
    imageDigest: z.string(),
    command: z.array(z.string()),
    status: runtimeProcessStatusSchema,
    containerId: z.string().nullable(),
    exitCode: z.number().int().nullable(),
    restartCount: z.number().int().nonnegative(),
    pidsLimit: z.number().int().positive(),
    memoryBytes: z.number().int().positive(),
    nanoCpus: z.number().int().positive(),
    diskBytes: z.number().int().positive(),
    logConfig: runtimeProcessLogConfigSchema,
    ownershipLabels: z.record(z.string(), z.string()),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().nullable(),
    stoppedAt: z.iso.datetime().nullable(),
    lastError: z.string().nullable(),
    health: runtimeProcessHealthSchema.optional(),
})

export type RuntimeProcess = z.infer<typeof runtimeProcessSchema>

export const RUNTIME_PROCESS_HARDENING_MANUAL_PATH =
    'Operator → Runtime → workload process policy (hardening must stay non-root/non-privileged/read-only/no-new-privileges/seccomp RuntimeDefault/cap drop ALL)'

export const runtimeProcessSeccompProfileSchema = z.enum(['RuntimeDefault'])

export const runtimeProcessPolicySchema = z.object({
    maxChildren: z.number().int().positive(),
    createRateLimitPerMinute: z.number().int().positive(),
    killSwitch: z.boolean(),
    execEnabled: z.boolean(),
    execRequiresApproval: z.boolean(),
    taskCommandAllowlist: z.array(z.string()).nullable(),
    maxCpuNano: z.number().int().positive(),
    maxMemoryBytes: z.number().int().positive(),
    runAsUid: z.number().int().positive(),
    runAsGid: z.number().int().positive(),
    privileged: z.boolean(),
    capabilitiesDrop: z.array(z.string()),
    capabilitiesAdd: z.array(z.string()),
    readonlyRootfs: z.boolean(),
    noNewPrivileges: z.boolean(),
    seccompProfile: runtimeProcessSeccompProfileSchema,
    revision: z.number().int().positive(),
})

export type RuntimeProcessPolicy = z.infer<typeof runtimeProcessPolicySchema>

export const runtimeProcessPolicyUpdateInputSchema = z
    .object({
        maxChildren: z.number().int().positive().optional(),
        createRateLimitPerMinute: z.number().int().positive().optional(),
        killSwitch: z.boolean().optional(),
        execEnabled: z.boolean().optional(),
        execRequiresApproval: z.boolean().optional(),
        taskCommandAllowlist: z.array(z.string()).nullable().optional(),
        maxCpuNano: z.number().int().positive().optional(),
        maxMemoryBytes: z.number().int().positive().optional(),
        runAsUid: z.number().int().optional(),
        runAsGid: z.number().int().optional(),
        privileged: z.boolean().optional(),
        capabilitiesDrop: z.array(z.string()).optional(),
        capabilitiesAdd: z.array(z.string()).optional(),
        readonlyRootfs: z.boolean().optional(),
        noNewPrivileges: z.boolean().optional(),
        seccompProfile: z.string().optional(),
        revision: z.number().int().positive().optional(),
    })
    .strict()
    .refine((value) => Object.keys(value).length > 0, {
        message: 'At least one policy field must be provided',
    })

export type RuntimeProcessPolicyUpdateInput = z.input<
    typeof runtimeProcessPolicyUpdateInputSchema
>

export const runtimeProcessQuotaSchema = z.object({
    maxChildren: z.number().int().positive(),
    createRateLimitPerMinute: z.number().int().positive(),
    killSwitch: z.boolean(),
    execEnabled: z.boolean(),
    execRequiresApproval: z.boolean(),
})

export const runtimeProcessListSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    processes: z.array(runtimeProcessSchema),
    quota: runtimeProcessQuotaSchema,
    generatedAt: z.iso.datetime(),
})

export type RuntimeProcessList = z.infer<typeof runtimeProcessListSchema>

export const runtimeProcessCreateInputSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1)
            .max(32)
            .regex(/^[a-z0-9][a-z0-9-]*$/)
            .optional(),
        image: z
            .string()
            .trim()
            .min(1)
            .max(512)
            .regex(/^[^\s@]+@sha256:[0-9a-f]{64}$/),
        command: z.array(z.string().trim().min(1).max(1024)).min(1).max(64),
        env: z
            .record(z.string().min(1).max(128), z.string().max(4096))
            .optional(),
        ttlSeconds: z
            .number()
            .int()
            .min(RUNTIME_PROCESS_TTL_MIN_SECONDS)
            .max(RUNTIME_PROCESS_TTL_MAX_SECONDS)
            .default(RUNTIME_PROCESS_TTL_DEFAULT_SECONDS),
    })
    .strict()

export type RuntimeProcessCreateInput = z.input<
    typeof runtimeProcessCreateInputSchema
>

export const runtimeProcessExecInputSchema = z
    .object({
        processId: z.uuid(),
        command: z.array(z.string().trim().min(1).max(1024)).min(1).max(64),
        timeoutMs: z
            .number()
            .int()
            .min(RUNTIME_PROCESS_EXEC_TIMEOUT_MIN_MS)
            .max(RUNTIME_PROCESS_EXEC_TIMEOUT_MAX_MS)
            .default(RUNTIME_PROCESS_EXEC_TIMEOUT_DEFAULT_MS),
        maxOutputBytes: z
            .number()
            .int()
            .min(RUNTIME_PROCESS_TASK_OUTPUT_MIN_BYTES)
            .max(RUNTIME_PROCESS_EXEC_MAX_OUTPUT_BYTES)
            .default(RUNTIME_PROCESS_EXEC_DEFAULT_MAX_OUTPUT_BYTES),
    })
    .strict()

export type RuntimeProcessExecInput = z.input<
    typeof runtimeProcessExecInputSchema
>

export const runtimeProcessExecSchema = z.object({
    execId: z.uuid(),
    processId: z.uuid(),
    exitCode: z.number().int(),
    output: z.string(),
    outputTruncated: z.boolean(),
    timedOut: z.boolean(),
    durationMs: z.number().int().nonnegative(),
    commandDigest: z.string(),
    auditId: z.string().nullable(),
    executedAt: z.iso.datetime(),
})

export type RuntimeProcessExec = z.infer<typeof runtimeProcessExecSchema>

export const runtimeProcessLogsQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
    tail: z.coerce
        .number()
        .int()
        .min(0)
        .max(RUNTIME_PROCESS_LOGS_LIMIT_MAX)
        .default(RUNTIME_PROCESS_LOGS_LIMIT_DEFAULT),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(RUNTIME_PROCESS_LOGS_LIMIT_MAX)
        .default(RUNTIME_PROCESS_LOGS_LIMIT_DEFAULT),
})

export const runtimeProcessLogLineSchema = z.object({
    id: z.string(),
    processId: z.uuid(),
    at: z.iso.datetime(),
    stream: runtimeProcessLogStreamSchema,
    level: runtimeProcessLogLevelSchema,
    message: z.string(),
})

export type RuntimeProcessLogLine = z.infer<typeof runtimeProcessLogLineSchema>

export const runtimeProcessTaskInputSchema = z
    .object({
        command: z.array(z.string().trim().min(1).max(512)).min(1).max(32),
        timeoutMs: z
            .number()
            .int()
            .min(RUNTIME_PROCESS_TASK_TIMEOUT_MIN_MS)
            .max(RUNTIME_PROCESS_TASK_TIMEOUT_MAX_MS)
            .default(RUNTIME_PROCESS_TASK_TIMEOUT_DEFAULT_MS),
        ttlSeconds: z
            .number()
            .int()
            .min(RUNTIME_PROCESS_TASK_TTL_MIN_SECONDS)
            .max(RUNTIME_PROCESS_TASK_TTL_MAX_SECONDS)
            .default(RUNTIME_PROCESS_TASK_TTL_DEFAULT_SECONDS),
        maxOutputBytes: z
            .number()
            .int()
            .min(RUNTIME_PROCESS_TASK_OUTPUT_MIN_BYTES)
            .max(RUNTIME_PROCESS_TASK_OUTPUT_MAX_BYTES)
            .default(RUNTIME_PROCESS_TASK_OUTPUT_DEFAULT_BYTES),
    })
    .strict()

export type RuntimeProcessTaskInput = z.input<
    typeof runtimeProcessTaskInputSchema
>

export const runtimeProcessTaskStatusSchema = z.enum([
    'pending',
    'running',
    'succeeded',
    'failed',
    'timed_out',
    'cancelled',
])

export const runtimeProcessTaskSchema = z.object({
    taskId: z.uuid(),
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    image: z.string(),
    imageDigest: z.string(),
    commandDigest: z.string(),
    status: runtimeProcessTaskStatusSchema,
    exitCode: z.number().int().nullable(),
    output: z.string(),
    outputTruncated: z.boolean(),
    timedOut: z.boolean(),
    timeoutMs: z.number().int().positive(),
    ttlSeconds: z.number().int().positive(),
    maxOutputBytes: z.number().int().positive(),
    startedAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().nullable(),
    error: z.string().nullable(),
})

export type RuntimeProcessTask = z.infer<typeof runtimeProcessTaskSchema>

export const runtimeProcessIdParamsSchema = z.object({
    processId: z.uuid(),
})

export const runtimeProcessTaskIdParamsSchema = z.object({
    taskId: z.uuid(),
})

export const runtimeProcessesListContract = standard
    .zod(runtimeProcessListSchema, 'runtimeProcessList')
    .list()
    .path('/v1/processes')
    .input((b) => b.query(z.object({})))
    .output(runtimeProcessListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessGetContract = standard
    .zod(runtimeProcessSchema, 'runtimeProcess')
    .list()
    .path('/v1/processes/{processId}')
    .input((b) => b.params(runtimeProcessIdParamsSchema))
    .output(runtimeProcessSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/processes',
})
    .input((b) => b.body(runtimeProcessCreateInputSchema))
    .output(runtimeProcessSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessStopContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/processes/{processId}/stop',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeProcessIdParamsSchema))
    .output(runtimeProcessSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessRestartContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/processes/{processId}/restart',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeProcessIdParamsSchema))
    .output(runtimeProcessSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessPolicyGetContract = standard
    .zod(runtimeProcessPolicySchema, 'runtimeProcessPolicy')
    .list()
    .path('/v1/processes/policy')
    .input((b) => b.query(z.object({})))
    .output(runtimeProcessPolicySchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessPolicyUpdateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/processes/policy',
})
    .input((b) => b.body(runtimeProcessPolicyUpdateInputSchema))
    .output(runtimeProcessPolicySchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessStartContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/processes/{processId}/start',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeProcessIdParamsSchema))
    .output(runtimeProcessSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessSignalContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/processes/{processId}/signal',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b.params(runtimeProcessIdParamsSchema).body(runtimeProcessSignalSchema)
    )
    .output(runtimeProcessSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessLogsContract = standard
    .zod(runtimeProcessLogLineSchema, 'runtimeProcessLogLine')
    .list()
    .path('/v1/processes/{processId}/logs')
    .input((b) =>
        b
            .params(runtimeProcessIdParamsSchema)
            .query(runtimeProcessLogsQuerySchema)
    )
    .output(eventIterator(runtimeProcessLogLineSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessExecContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/processes/exec',
})
    .input((b) => b.body(runtimeProcessExecInputSchema))
    .output(runtimeProcessExecSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessTaskRunContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/processes/tasks',
})
    .input((b) => b.body(runtimeProcessTaskInputSchema))
    .output(runtimeProcessTaskSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessTaskGetContract = standard
    .zod(runtimeProcessTaskSchema, 'runtimeProcessTask')
    .list()
    .path('/v1/processes/tasks/{taskId}')
    .input((b) => b.params(runtimeProcessTaskIdParamsSchema))
    .output(runtimeProcessTaskSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeProcessesContract = oc.router({
    list: runtimeProcessesListContract,
    policy: oc.router({
        get: runtimeProcessPolicyGetContract,
        update: runtimeProcessPolicyUpdateContract,
    }),
    get: runtimeProcessGetContract,
    create: runtimeProcessCreateContract,
    stop: runtimeProcessStopContract,
    restart: runtimeProcessRestartContract,
    start: runtimeProcessStartContract,
    signal: runtimeProcessSignalContract,
    logs: runtimeProcessLogsContract,
    exec: runtimeProcessExecContract,
    tasks: oc.router({
        run: runtimeProcessTaskRunContract,
        get: runtimeProcessTaskGetContract,
    }),
})

export type RuntimeProcessesContract = typeof runtimeProcessesContract
