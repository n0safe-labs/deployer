import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export {
    SIDECARS_FEATURE,
    SIDECARS_FEATURE_SCOPES,
    SIDECARS_MANAGE_SCOPE,
    SIDECARS_PROCEDURE_REGISTRY_ADDITIONS,
    SIDECARS_READ_SCOPE,
} from './registry'

export const runtimeSidecarStatusSchema = z.enum([
    'starting',
    'running',
    'stopped',
    'failed',
    'removed',
])

export type RuntimeSidecarStatus = z.infer<typeof runtimeSidecarStatusSchema>

export const runtimeSidecarRestartPolicySchema = z.enum([
    'no',
    'on_failure',
    'always',
])

export type RuntimeSidecarRestartPolicy = z.infer<
    typeof runtimeSidecarRestartPolicySchema
>

export const runtimeSidecarEnvRefSchema = z
    .object({
        name: z.string().trim().min(1).max(256),
        secretRef: z.string().trim().min(1).max(512),
    })
    .strict()

export type RuntimeSidecarEnvRef = z.infer<typeof runtimeSidecarEnvRefSchema>

export const runtimeSidecarEnvRefProofsSchema = z
    .record(z.string().trim().min(1).max(256), z.string().min(1).max(4_096))
    .refine((value) => Object.keys(value).length <= 32, {
        message: 'Sidecar envRefProofs must have at most 32 entries',
    })

export type RuntimeSidecarEnvRefProofs = z.infer<
    typeof runtimeSidecarEnvRefProofsSchema
>

export const runtimeSidecarPortSchema = z
    .object({
        port: z.number().int().min(1).max(65535),
        protocol: z.enum(['tcp', 'udp']),
    })
    .strict()

export type RuntimeSidecarPort = z.infer<typeof runtimeSidecarPortSchema>

export const runtimeSidecarVolumeSchema = z
    .object({
        name: z.string().trim().min(1).max(128),
        mountPath: z.string().trim().min(1).max(1024),
        sizeBytes: z.number().int().positive().optional(),
    })
    .strict()

export type RuntimeSidecarVolume = z.infer<typeof runtimeSidecarVolumeSchema>

export const runtimeSidecarResourcesSchema = z
    .object({
        pidsLimit: z.number().int().positive().optional(),
        memoryBytes: z.number().int().positive().optional(),
        nanoCpus: z.number().int().positive().optional(),
        diskBytes: z.number().int().positive().optional(),
    })
    .strict()

export type RuntimeSidecarResources = z.infer<
    typeof runtimeSidecarResourcesSchema
>

export const runtimeSidecarHardeningSchema = z
    .object({
        runAsUid: z.number().int().nonnegative().optional(),
        runAsGid: z.number().int().nonnegative().optional(),
        privileged: z.boolean().optional(),
        capabilitiesDrop: z
            .array(z.string().trim().min(1).max(64))
            .max(64)
            .optional(),
        capabilitiesAdd: z
            .array(z.string().trim().min(1).max(64))
            .max(64)
            .optional(),
        readonlyRootfs: z.boolean().optional(),
        noNewPrivileges: z.boolean().optional(),
        seccompProfile: z.string().trim().min(1).max(100).optional(),
    })
    .strict()

export type RuntimeSidecarHardening = z.infer<
    typeof runtimeSidecarHardeningSchema
>

export const runtimeSidecarReadinessSchema = z
    .object({
        httpGet: z
            .object({
                path: z.string().trim().min(1).max(1024),
                port: z.number().int().min(1).max(65535),
            })
            .strict()
            .optional(),
        tcpSocket: z
            .object({
                port: z.number().int().min(1).max(65535),
            })
            .strict()
            .optional(),
        initialDelaySeconds: z
            .number()
            .int()
            .nonnegative()
            .max(3600)
            .optional(),
        timeoutSeconds: z.number().int().positive().max(300).optional(),
        failureThreshold: z.number().int().positive().max(100).optional(),
    })
    .strict()

export type RuntimeSidecarReadiness = z.infer<
    typeof runtimeSidecarReadinessSchema
>

const runtimeSidecarSpecFields = {
    env: z.record(z.string().min(1).max(256), z.string().max(4096)).optional(),
    envRefs: z.array(runtimeSidecarEnvRefSchema).max(32).optional(),
    ports: z.array(runtimeSidecarPortSchema).max(16).optional(),
    volumes: z.array(runtimeSidecarVolumeSchema).max(8).optional(),
    resources: runtimeSidecarResourcesSchema.optional(),
    hardening: runtimeSidecarHardeningSchema.optional(),
    readiness: runtimeSidecarReadinessSchema.optional(),
    restartPolicy: runtimeSidecarRestartPolicySchema.default('no'),
    ttlSeconds: z.number().int().min(60).max(86400).default(3600),
}

export const runtimeSidecarSpecSchema = z
    .object(runtimeSidecarSpecFields)
    .strict()

export type RuntimeSidecarSpec = z.infer<typeof runtimeSidecarSpecSchema>

export const runtimeSidecarHealthSchema = z.object({
    status: z.enum(['healthy', 'unhealthy', 'unknown']),
    source: z.enum(['engine', 'none']),
    reason: z.string().nullable(),
})

export type RuntimeSidecarHealth = z.infer<typeof runtimeSidecarHealthSchema>

export const runtimeSidecarSchema = z.object({
    id: z.uuid(),
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    workloadId: z.string(),
    nodeId: z.string(),
    parentProcessId: z.uuid().nullable(),
    name: z.string(),
    image: z.string(),
    imageDigest: z.string(),
    command: z.array(z.string()),
    status: runtimeSidecarStatusSchema,
    containerId: z.string().nullable(),
    exitCode: z.number().int().nullable(),
    restartCount: z.number().int().nonnegative(),
    pidsLimit: z.number().int().positive(),
    memoryBytes: z.number().int().positive(),
    nanoCpus: z.number().int().positive(),
    diskBytes: z.number().int().positive(),
    spec: runtimeSidecarSpecSchema,
    ownershipLabels: z.record(z.string(), z.string()),
    expiresAt: z.iso.datetime().nullable(),
    stoppedAt: z.iso.datetime().nullable(),
    removedAt: z.iso.datetime().nullable(),
    lastError: z.string().nullable(),
    health: runtimeSidecarHealthSchema.nullable().optional(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeSidecar = z.infer<typeof runtimeSidecarSchema>

export const runtimeSidecarCreateInputSchema = z
    .object({
        name: z.string().trim().min(1).max(128).optional(),
        parentProcessId: z.uuid().optional(),
        image: z
            .string()
            .trim()
            .min(1)
            .max(512)
            .regex(/^[^\s@]+@sha256:[0-9a-f]{64}$/),
        command: z.array(z.string().trim().min(1).max(1024)).min(1).max(64),
        ...runtimeSidecarSpecFields,
        envRefProofs: runtimeSidecarEnvRefProofsSchema.optional(),
    })
    .strict()

export type RuntimeSidecarCreateInput = z.input<
    typeof runtimeSidecarCreateInputSchema
>

export const runtimeSidecarQuotaSchema = z.object({
    maxSidecars: z.number().int(),
    active: z.number().int(),
})

export type RuntimeSidecarQuota = z.infer<typeof runtimeSidecarQuotaSchema>

export const runtimeSidecarsListSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    sidecars: z.array(runtimeSidecarSchema),
    quota: runtimeSidecarQuotaSchema,
    generatedAt: z.iso.datetime(),
})

export type RuntimeSidecarsList = z.infer<typeof runtimeSidecarsListSchema>

export const runtimeSidecarParamsSchema = z.object({
    sidecarId: z.uuid(),
})

export type RuntimeSidecarParams = z.infer<typeof runtimeSidecarParamsSchema>

export const runtimeSidecarStartBodySchema = z
    .object({
        envRefProofs: runtimeSidecarEnvRefProofsSchema.optional(),
    })
    .strict()

export type RuntimeSidecarStartBody = z.infer<
    typeof runtimeSidecarStartBodySchema
>

export const runtimeSidecarLogsQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
    tail: z.coerce.number().int().min(0).max(500).default(100),
    limit: z.coerce.number().int().min(1).max(500).default(100),
})

export type RuntimeSidecarLogsQuery = z.input<
    typeof runtimeSidecarLogsQuerySchema
>

export const runtimeSidecarLogLineSchema = z.object({
    id: z.string(),
    sidecarId: z.uuid(),
    at: z.iso.datetime(),
    stream: z.enum(['stdout', 'stderr']),
    level: z.enum(['debug', 'info', 'warn', 'error']),
    message: z.string(),
})

export type RuntimeSidecarLogLine = z.infer<typeof runtimeSidecarLogLineSchema>

export const runtimeSidecarLogsSchema = z.object({
    sidecarId: z.uuid(),
    lines: z.array(runtimeSidecarLogLineSchema),
    generatedAt: z.iso.datetime(),
})

export type RuntimeSidecarLogs = z.infer<typeof runtimeSidecarLogsSchema>

export const runtimeSidecarRemoveSchema = z.object({
    removed: z.literal(true),
})

export type RuntimeSidecarRemove = z.infer<typeof runtimeSidecarRemoveSchema>

export const runtimeSidecarsListContract = standard
    .zod(runtimeSidecarsListSchema, 'runtimeSidecarsList')
    .list()
    .path('/v1/sidecars')
    .input((b) => b.query(z.object({})))
    .output(runtimeSidecarsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSidecarCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/sidecars',
})
    .input((b) => b.body(runtimeSidecarCreateInputSchema))
    .output(runtimeSidecarSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSidecarGetContract = standard
    .zod(runtimeSidecarSchema, 'runtimeSidecar')
    .list()
    .path('/v1/sidecars/{sidecarId}')
    .input((b) => b.params(runtimeSidecarParamsSchema))
    .output(runtimeSidecarSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSidecarStartContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/sidecars/{sidecarId}/start',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeSidecarParamsSchema)
            .body(runtimeSidecarStartBodySchema.optional())
    )
    .output(runtimeSidecarSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSidecarStopContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/sidecars/{sidecarId}/stop',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeSidecarParamsSchema))
    .output(runtimeSidecarSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSidecarLogsContract = standard
    .zod(runtimeSidecarLogsSchema, 'runtimeSidecarLogs')
    .list()
    .path('/v1/sidecars/{sidecarId}/logs')
    .input((b) =>
        b
            .params(runtimeSidecarParamsSchema)
            .query(runtimeSidecarLogsQuerySchema)
    )
    .output(runtimeSidecarLogsSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSidecarRemoveContract = new RouteBuilder({
    method: 'DELETE',
    path: '/v1/sidecars/{sidecarId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeSidecarParamsSchema))
    .output(runtimeSidecarRemoveSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSidecarsContract = oc.router({
    list: runtimeSidecarsListContract,
    create: runtimeSidecarCreateContract,
    get: runtimeSidecarGetContract,
    start: runtimeSidecarStartContract,
    stop: runtimeSidecarStopContract,
    logs: runtimeSidecarLogsContract,
    remove: runtimeSidecarRemoveContract,
})

export type RuntimeSidecarsContract = typeof runtimeSidecarsContract

export const domainAppSidecarsListContract = standard
    .zod(runtimeSidecarsListSchema, 'domainAppSidecarsList')
    .list()
    .path('/app/v1/runtime/sidecars')
    .input((b) => b.query(z.object({})))
    .output(runtimeSidecarsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSidecarsCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/sidecars',
})
    .input((b) => b.body(runtimeSidecarCreateInputSchema))
    .output(runtimeSidecarSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSidecarsGetContract = standard
    .zod(runtimeSidecarSchema, 'domainAppSidecar')
    .list()
    .path('/app/v1/runtime/sidecars/{sidecarId}')
    .input((b) => b.params(runtimeSidecarParamsSchema))
    .output(runtimeSidecarSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSidecarsStartContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/sidecars/{sidecarId}/start',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeSidecarParamsSchema)
            .body(runtimeSidecarStartBodySchema.optional())
    )
    .output(runtimeSidecarSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSidecarsStopContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/sidecars/{sidecarId}/stop',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeSidecarParamsSchema))
    .output(runtimeSidecarSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSidecarsLogsContract = standard
    .zod(runtimeSidecarLogsSchema, 'domainAppSidecarLogs')
    .list()
    .path('/app/v1/runtime/sidecars/{sidecarId}/logs')
    .input((b) =>
        b
            .params(runtimeSidecarParamsSchema)
            .query(runtimeSidecarLogsQuerySchema)
    )
    .output(runtimeSidecarLogsSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSidecarsRemoveContract = new RouteBuilder({
    method: 'DELETE',
    path: '/app/v1/runtime/sidecars/{sidecarId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeSidecarParamsSchema))
    .output(runtimeSidecarRemoveSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
