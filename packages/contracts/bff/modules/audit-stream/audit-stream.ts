import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Audit SIEM streaming — `/audit-stream/*`.
 *
 * Tenant-scoped sink configuration, per-source checkpoints, the append-only
 * delivery attempt ledger and the real connection-test endpoint. There is no
 * credential field on any read shape: create/rotate reveal the sealed
 * credential once, list/get/update/enable/disable/test/status/deliveries never
 * carry it. Endpoint URLs refuse userinfo, query strings and fragments.
 *
 * Platform-scoped sinks (`organizationId = null`) require a superAdmin to
 * mutate. Organizations in the body are a requested target only; the server
 * derives memberships from the authenticated session and refuses anything
 * outside them. Platform audit events are delivered to org-scoped sinks only
 * when a persisted project/service ownership row proves the tenant; auth audit
 * events only when `detail.organizationId` names the tenant.
 */

export const AUDIT_SIEM_NAME_MAX = 200
export const AUDIT_SIEM_ENDPOINT_MAX = 2048
export const AUDIT_SIEM_PREFIX_MAX = 100
export const AUDIT_SIEM_PREFIX_COUNT_MAX = 32
export const AUDIT_SIEM_BATCH_SIZE_MIN = 1
export const AUDIT_SIEM_BATCH_SIZE_MAX = 500
export const AUDIT_SIEM_BATCH_SIZE_DEFAULT = 100
export const AUDIT_SIEM_TIMEOUT_MIN_MS = 1_000
export const AUDIT_SIEM_TIMEOUT_MAX_MS = 30_000
export const AUDIT_SIEM_TIMEOUT_DEFAULT_MS = 10_000
export const AUDIT_SIEM_BACKOFF_BASE_MIN_MS = 100
export const AUDIT_SIEM_BACKOFF_BASE_MAX_MS = 600_000
export const AUDIT_SIEM_BACKOFF_BASE_DEFAULT_MS = 1_000
export const AUDIT_SIEM_BACKOFF_MAX_MIN_MS = 100
export const AUDIT_SIEM_BACKOFF_MAX_MAX_MS = 3_600_000
export const AUDIT_SIEM_BACKOFF_MAX_DEFAULT_MS = 60_000
export const AUDIT_SIEM_MAX_ATTEMPTS_MIN = 1
export const AUDIT_SIEM_MAX_ATTEMPTS_MAX = 20
export const AUDIT_SIEM_MAX_ATTEMPTS_DEFAULT = 5
export const AUDIT_SIEM_CREDENTIAL_MIN = 8
export const AUDIT_SIEM_CREDENTIAL_MAX = 512
export const AUDIT_SIEM_TEST_MESSAGE_MAX = 1_000

export const auditSiemSourceSchema = z.enum(['platform_audit', 'auth_audit'])
export type AuditSiemSource = z.output<typeof auditSiemSourceSchema>

export const auditSiemKindSchema = z.enum([
    'webhook',
    'splunk_hec',
    'syslog_tcp',
])
export type AuditSiemKind = z.output<typeof auditSiemKindSchema>

export const auditSiemTestStatusSchema = z.enum(['ok', 'failed'])
export type AuditSiemTestStatus = z.output<typeof auditSiemTestStatusSchema>

export const auditSiemAttemptStatusSchema = z.enum(['delivered', 'failed'])
export type AuditSiemAttemptStatus = z.output<
    typeof auditSiemAttemptStatusSchema
>

export const auditSiemConfigSchema = z
    .object({
        /** Only meaningful for syslog_tcp; the server rejects true elsewhere. */
        tls: z.boolean().default(false),
    })
    .strict()
export type AuditSiemConfig = z.output<typeof auditSiemConfigSchema>

export const auditSiemFilterSchema = z
    .object({
        sources: z
            .array(auditSiemSourceSchema)
            .min(1)
            .max(2)
            .refine((items) => new Set(items).size === items.length, {
                message: 'Each source may be selected only once.',
            }),
        actionPrefixes: z
            .array(z.string().trim().min(1).max(AUDIT_SIEM_PREFIX_MAX))
            .max(AUDIT_SIEM_PREFIX_COUNT_MAX)
            .default([]),
        resourceTypePrefixes: z
            .array(z.string().trim().min(1).max(AUDIT_SIEM_PREFIX_MAX))
            .max(AUDIT_SIEM_PREFIX_COUNT_MAX)
            .default([]),
    })
    .strict()
export type AuditSiemFilter = z.output<typeof auditSiemFilterSchema>

const retryFields = {
    maxAttempts: z
        .number()
        .int()
        .min(AUDIT_SIEM_MAX_ATTEMPTS_MIN)
        .max(AUDIT_SIEM_MAX_ATTEMPTS_MAX),
    backoffBaseMs: z
        .number()
        .int()
        .min(AUDIT_SIEM_BACKOFF_BASE_MIN_MS)
        .max(AUDIT_SIEM_BACKOFF_BASE_MAX_MS),
    backoffMaxMs: z
        .number()
        .int()
        .min(AUDIT_SIEM_BACKOFF_MAX_MIN_MS)
        .max(AUDIT_SIEM_BACKOFF_MAX_MAX_MS),
    timeoutMs: z
        .number()
        .int()
        .min(AUDIT_SIEM_TIMEOUT_MIN_MS)
        .max(AUDIT_SIEM_TIMEOUT_MAX_MS),
} as const

export const auditSiemRetryPolicySchema = z
    .object(retryFields)
    .strict()
    .refine((value) => value.backoffMaxMs >= value.backoffBaseMs, {
        message: 'backoffMaxMs must be at least backoffBaseMs.',
        path: ['backoffMaxMs'],
    })
export type AuditSiemRetryPolicy = z.output<typeof auditSiemRetryPolicySchema>

export const auditSiemRetryPolicyPatchSchema = z
    .object({
        maxAttempts: retryFields.maxAttempts.optional(),
        backoffBaseMs: retryFields.backoffBaseMs.optional(),
        backoffMaxMs: retryFields.backoffMaxMs.optional(),
        timeoutMs: retryFields.timeoutMs.optional(),
    })
    .strict()
export type AuditSiemRetryPolicyPatch = z.output<
    typeof auditSiemRetryPolicyPatchSchema
>

const credentialSchema = z
    .string()
    .min(AUDIT_SIEM_CREDENTIAL_MIN)
    .max(AUDIT_SIEM_CREDENTIAL_MAX)
    .refine((value) => !/[\r\n]/.test(value), {
        message: 'A credential may not contain a line break.',
    })

function validHttpEndpoint(endpoint: string): string | null {
    let parsed: URL
    try {
        parsed = new URL(endpoint)
    } catch {
        return 'Enter a valid http(s) endpoint URL.'
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return 'Only http and https endpoints are supported.'
    }
    if (parsed.username !== '' || parsed.password !== '') {
        return 'Endpoint URLs may not contain embedded credentials.'
    }
    if (parsed.search !== '' || parsed.hash !== '') {
        return 'Endpoint URLs may not contain a query string or fragment.'
    }
    return null
}

function validSyslogEndpoint(endpoint: string): string | null {
    const trimmed = endpoint.trim()
    const bracketed = /^\[([^\]]+)\]:(\d{1,5})$/.exec(trimmed)
    const plain = /^([^:\s/]+):(\d{1,5})$/.exec(trimmed)
    const host = bracketed?.[1] ?? plain?.[1]
    const portText = bracketed?.[2] ?? plain?.[2]
    if (host === undefined || portText === undefined) {
        return 'Syslog endpoints must be host:port.'
    }
    const port = Number(portText)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return 'Syslog port must be between 1 and 65535.'
    }
    if (/[\s/@?#\r\n]/.test(host) || host.includes('..')) {
        return 'Syslog endpoint host is not valid.'
    }
    return null
}

export function validateAuditSiemEndpoint(
    kind: AuditSiemKind,
    endpoint: string
): string | null {
    const value = endpoint.trim()
    if (value.length === 0 || value.length > AUDIT_SIEM_ENDPOINT_MAX) {
        return `Endpoint must be between 1 and ${String(AUDIT_SIEM_ENDPOINT_MAX)} characters.`
    }
    return kind === 'syslog_tcp'
        ? validSyslogEndpoint(value)
        : validHttpEndpoint(value)
}

/** One stored sink as the screen reads it. No credential field exists. */
export const auditSiemSinkSchema = z.object({
    id: z.uuid(),
    /** Null for a platform-scoped sink; superAdmin mutation only. */
    organizationId: z.string().nullable(),
    scope: z.enum(['platform', 'organization']),
    name: z.string(),
    kind: auditSiemKindSchema,
    endpoint: z.string(),
    config: auditSiemConfigSchema,
    filter: auditSiemFilterSchema,
    retryPolicy: auditSiemRetryPolicySchema,
    batchSize: z.number().int().min(1).max(AUDIT_SIEM_BATCH_SIZE_MAX),
    /** Whether a sealed signing secret/HEC token is stored; never the value. */
    hasCredential: z.boolean(),
    enabled: z.boolean(),
    lastTestAt: z.iso.datetime().nullable(),
    lastTestStatus: auditSiemTestStatusSchema.nullable(),
    lastTestError: z.string().nullable(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    rowVersion: z.number().int().positive(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type AuditSiemSink = z.output<typeof auditSiemSinkSchema>

export const auditSiemListQuerySchema = z
    .object({
        kind: auditSiemKindSchema.optional(),
        enabled: z
            .enum(['true', 'false'])
            .transform((value) => value === 'true')
            .optional(),
    })
    .strict()
export type AuditSiemListQuery = z.output<typeof auditSiemListQuerySchema>

export const auditSiemListSchema = z.object({
    items: z.array(auditSiemSinkSchema),
})
export type AuditSiemList = z.output<typeof auditSiemListSchema>

export const auditSiemCreateSchema = z
    .object({
        /** Requested tenant target; the server verifies membership from the session. */
        organizationId: z.string().trim().min(1).max(300).optional(),
        name: z.string().trim().min(1).max(AUDIT_SIEM_NAME_MAX),
        kind: auditSiemKindSchema,
        endpoint: z.string().trim().min(1).max(AUDIT_SIEM_ENDPOINT_MAX),
        config: auditSiemConfigSchema.default({ tls: false }),
        filter: auditSiemFilterSchema.default({
            sources: ['platform_audit'],
            actionPrefixes: [],
            resourceTypePrefixes: [],
        }),
        retryPolicy: auditSiemRetryPolicySchema.default({
            maxAttempts: AUDIT_SIEM_MAX_ATTEMPTS_DEFAULT,
            backoffBaseMs: AUDIT_SIEM_BACKOFF_BASE_DEFAULT_MS,
            backoffMaxMs: AUDIT_SIEM_BACKOFF_MAX_DEFAULT_MS,
            timeoutMs: AUDIT_SIEM_TIMEOUT_DEFAULT_MS,
        }),
        batchSize: z
            .number()
            .int()
            .min(AUDIT_SIEM_BATCH_SIZE_MIN)
            .max(AUDIT_SIEM_BATCH_SIZE_MAX)
            .default(AUDIT_SIEM_BATCH_SIZE_DEFAULT),
        /** Write-only; sealed at rest. Generated when omitted for HTTP sinks. */
        credential: credentialSchema.optional(),
    })
    .strict()
    .superRefine((value, ctx) => {
        const endpointError = validateAuditSiemEndpoint(
            value.kind,
            value.endpoint
        )
        if (endpointError !== null) {
            ctx.addIssue({
                code: 'custom',
                message: endpointError,
                path: ['endpoint'],
            })
        }
        if (value.kind === 'syslog_tcp' && value.credential !== undefined) {
            ctx.addIssue({
                code: 'custom',
                message:
                    'sink_credential_not_applicable: syslog_tcp does not use a credential.',
                path: ['credential'],
            })
        }
        if (value.kind !== 'syslog_tcp' && value.config.tls) {
            ctx.addIssue({
                code: 'custom',
                message: 'tls is only supported for syslog_tcp.',
                path: ['config', 'tls'],
            })
        }
    })
export type AuditSiemCreate = z.output<typeof auditSiemCreateSchema>

export const auditSiemUpdateSchema = z
    .object({
        rowVersion: z.number().int().positive(),
        name: z.string().trim().min(1).max(AUDIT_SIEM_NAME_MAX).optional(),
        endpoint: z
            .string()
            .trim()
            .min(1)
            .max(AUDIT_SIEM_ENDPOINT_MAX)
            .optional(),
        config: auditSiemConfigSchema.optional(),
        filter: auditSiemFilterSchema.optional(),
        retryPolicy: auditSiemRetryPolicySchema.optional(),
        batchSize: z
            .number()
            .int()
            .min(AUDIT_SIEM_BATCH_SIZE_MIN)
            .max(AUDIT_SIEM_BATCH_SIZE_MAX)
            .optional(),
    })
    .strict()
export type AuditSiemUpdate = z.output<typeof auditSiemUpdateSchema>

export const auditSiemRowVersionSchema = z
    .object({ rowVersion: z.number().int().positive() })
    .strict()
export type AuditSiemRowVersion = z.output<typeof auditSiemRowVersionSchema>

export const auditSiemCredentialResultSchema = z.object({
    sink: auditSiemSinkSchema,
    /** Returned only by create/rotate; null for syslog_tcp. */
    credential: z.string().nullable(),
    credentialShownOnce: z.boolean(),
})
export type AuditSiemCredentialResult = z.output<
    typeof auditSiemCredentialResultSchema
>

export const auditSiemRotateCredentialSchema = z
    .object({ credential: credentialSchema.optional() })
    .strict()
export type AuditSiemRotateCredential = z.output<
    typeof auditSiemRotateCredentialSchema
>

export const auditSiemDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type AuditSiemDeleteResult = z.output<typeof auditSiemDeleteResultSchema>

export const auditSiemTestBodySchema = z
    .object({
        message: z
            .string()
            .trim()
            .min(1)
            .max(AUDIT_SIEM_TEST_MESSAGE_MAX)
            .optional(),
    })
    .strict()
export type AuditSiemTestBody = z.output<typeof auditSiemTestBodySchema>

export const auditSiemTestResultSchema = z.object({
    status: z.literal('ok'),
    reason: z.null(),
    testedAt: z.iso.datetime(),
})
export type AuditSiemTestResult = z.output<typeof auditSiemTestResultSchema>

export const auditSiemTestSchema = z.object({
    sink: auditSiemSinkSchema,
    result: auditSiemTestResultSchema,
})
export type AuditSiemTest = z.output<typeof auditSiemTestSchema>

export const auditSiemCheckpointSchema = z.object({
    sinkId: z.uuid(),
    source: auditSiemSourceSchema,
    lastDeliveredId: z.number().int().nonnegative(),
    lastDeliveredAt: z.iso.datetime().nullable(),
    leaseOwner: z.string().nullable(),
    leaseExpiresAt: z.iso.datetime().nullable(),
    nextAttemptAt: z.iso.datetime(),
    consecutiveFailures: z.number().int().nonnegative(),
    lastAttemptAt: z.iso.datetime().nullable(),
    lastAttemptStatus: auditSiemAttemptStatusSchema.nullable(),
    lastHttpStatus: z.number().int().min(100).max(599).nullable(),
    lastError: z.string().nullable(),
    updatedAt: z.iso.datetime(),
    /** Latest source id minus the checkpoint; null when the source read failed. */
    latestEventId: z.number().int().nonnegative().nullable(),
    lagEvents: z.number().int().nonnegative().nullable(),
})
export type AuditSiemCheckpoint = z.output<typeof auditSiemCheckpointSchema>

export const auditSiemStatusSchema = z.object({
    sink: auditSiemSinkSchema,
    checkpoints: z.array(auditSiemCheckpointSchema),
    generatedAt: z.iso.datetime(),
})
export type AuditSiemStatus = z.output<typeof auditSiemStatusSchema>

export const auditSiemDeliveriesQuerySchema = z
    .object({
        source: auditSiemSourceSchema.optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
    })
    .strict()
export type AuditSiemDeliveriesQuery = z.output<
    typeof auditSiemDeliveriesQuerySchema
>

export const auditSiemDeliverySchema = z.object({
    id: z.uuid(),
    sinkId: z.uuid(),
    source: auditSiemSourceSchema,
    batchKey: z.string(),
    firstEventId: z.number().int().nonnegative(),
    lastEventId: z.number().int().nonnegative(),
    eventCount: z.number().int().positive(),
    attempt: z.number().int().positive(),
    status: auditSiemAttemptStatusSchema,
    httpStatus: z.number().int().min(100).max(599).nullable(),
    error: z.string().nullable(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    deliveredAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
})
export type AuditSiemDelivery = z.output<typeof auditSiemDeliverySchema>

export const auditSiemDeliveriesSchema = z.object({
    items: z.array(auditSiemDeliverySchema),
    generatedAt: z.iso.datetime(),
})
export type AuditSiemDeliveries = z.output<typeof auditSiemDeliveriesSchema>

const sinkOps = standard.zod(auditSiemSinkSchema, 'auditSiemSink')
const listOps = standard.zod(auditSiemListSchema, 'auditSiemSinkList')
const createdOps = standard.zod(
    auditSiemCredentialResultSchema,
    'auditSiemSinkCreated'
)
const deleteOps = standard.zod(
    auditSiemDeleteResultSchema,
    'auditSiemSinkDelete'
)
const testOps = standard.zod(auditSiemTestSchema, 'auditSiemSinkTest')
const statusOps = standard.zod(auditSiemStatusSchema, 'auditSiemSinkStatus')
const deliveriesOps = standard.zod(
    auditSiemDeliveriesSchema,
    'auditSiemSinkDeliveries'
)

const idParams = z.object({ id: z.uuid() })

export const auditSiemListContract = listOps
    .list()
    .path('/sinks')
    .input((b) => b.query(auditSiemListQuerySchema))
    .output(auditSiemListSchema)
    .summary('List visible SIEM sinks without credentials')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditSiemGetContract = sinkOps
    .read()
    .path('/sinks/{id}')
    .input((b) => b.params(idParams))
    .output(auditSiemSinkSchema)
    .summary('Read one SIEM sink without credentials')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditSiemCreateContract = createdOps
    .create()
    .path('/sinks')
    .input((b) => b.body(auditSiemCreateSchema))
    .output(auditSiemCredentialResultSchema)
    .summary('Create a SIEM sink (credential shown once)')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditSiemUpdateContract = sinkOps
    .patch()
    .path('/sinks/{id}')
    .input((b) => b.params(idParams).body(auditSiemUpdateSchema))
    .output(auditSiemSinkSchema)
    .summary('Update a SIEM sink with optimistic rowVersion')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditSiemEnableContract = sinkOps
    .create()
    .path('/sinks/{id}/enable')
    .input((b) => b.params(idParams).body(auditSiemRowVersionSchema))
    .output(auditSiemSinkSchema)
    .summary('Enable a sink; checkpoint/state are preserved')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditSiemDisableContract = sinkOps
    .create()
    .path('/sinks/{id}/disable')
    .input((b) => b.params(idParams).body(auditSiemRowVersionSchema))
    .output(auditSiemSinkSchema)
    .summary('Disable a sink; checkpoint/state are preserved')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditSiemDeleteContract = deleteOps
    .delete()
    .path('/sinks/{id}')
    .input((b) => b.params(idParams).query(auditSiemRowVersionSchema))
    .output(auditSiemDeleteResultSchema)
    .summary('Delete a sink; its checkpoints and delivery ledger cascade')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditSiemTestContract = testOps
    .create()
    .path('/sinks/{id}/test')
    .input((b) => b.params(idParams).body(auditSiemTestBodySchema))
    .output(auditSiemTestSchema)
    .summary('Send a real test payload to the configured sink')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditSiemRotateCredentialContract = createdOps
    .create()
    .path('/sinks/{id}/rotate-credential')
    .input((b) => b.params(idParams).body(auditSiemRotateCredentialSchema))
    .output(auditSiemCredentialResultSchema)
    .summary('Rotate the sink credential (shown once)')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditSiemStatusContract = statusOps
    .read()
    .path('/sinks/{id}/status')
    .input((b) => b.params(idParams))
    .output(auditSiemStatusSchema)
    .summary('Read sink checkpoints, delivery lag and last errors')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditSiemDeliveriesContract = deliveriesOps
    .list()
    .path('/sinks/{id}/deliveries')
    .input((b) => b.params(idParams).query(auditSiemDeliveriesQuerySchema))
    .output(auditSiemDeliveriesSchema)
    .summary('Read the append-only delivery attempt ledger')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const auditStreamContract = oc
    .meta(
        openapi({
            tags: ['Audit stream'],
            prefix: '/audit-stream',
        })
    )
    .router({
        list: auditSiemListContract,
        get: auditSiemGetContract,
        create: auditSiemCreateContract,
        update: auditSiemUpdateContract,
        enable: auditSiemEnableContract,
        disable: auditSiemDisableContract,
        delete: auditSiemDeleteContract,
        test: auditSiemTestContract,
        rotateCredential: auditSiemRotateCredentialContract,
        status: auditSiemStatusContract,
        deliveries: auditSiemDeliveriesContract,
    })

export type AuditStreamContract = typeof auditStreamContract
