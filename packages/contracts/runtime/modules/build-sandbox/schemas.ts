import z from 'zod/v4'

export const BUILD_SANDBOX_MEMBER_KIND = 'builder' as const
export const BUILD_SANDBOX_CAPABILITY_CATALOG = [
    'buildkit-rootless',
    'attestation-sign',
    'egress-allowlist',
    'sbom',
] as const
export const BUILD_SANDBOX_MAX_PAYLOAD_BYTES = 256 * 1024
export const BUILD_SANDBOX_MAX_EGRESS_ENTRIES = 32
export const BUILD_SANDBOX_ATTESTATION_TYPE =
    'https://deployer.dev/attestations/build/v1'

const FORBIDDEN_CALLER_KEY =
    /^(?:organizationId|organization_id|controlCredentials|control_credentials|dockerSocket|docker_socket|dockerHost|docker_host|databaseUrl|database_url|dbUrl|platformSecret|platform_secret|swarmCredential|swarm_credential|joinToken|join_token|workerToken|worker_token|tokens?|apiKey|api_key|accessKey|access_key|credentials?|secrets?|password|privateKey|private_key|verified)$/i
const CONTROL_SOCKET_VALUE =
    /\/var\/run\/docker\.sock|docker\.sock|\/run\/deployer-node|\/run\/deployer\/|\/var\/run\/deployer\//i
const ISO_TIMESTAMP =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/
const DIGEST_PATTERN = /^(?:[^\s@]+@)?sha256:[0-9a-f]{64}$/
const HASH_PATTERN = /^[0-9a-f]{64}$/
const NODE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const LABEL_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$/
const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/
const CIDR_PATTERN = /^[0-9a-fA-F:.]+\/\d{1,3}$/

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasForbiddenCallerField(value: unknown, depth = 0): boolean {
    if (depth > 8) return true
    if (typeof value === 'string') {
        return CONTROL_SOCKET_VALUE.test(value)
    }
    if (Array.isArray(value)) {
        return value.some((entry) => hasForbiddenCallerField(entry, depth + 1))
    }
    if (!isRecord(value)) return false
    for (const [key, entry] of Object.entries(value)) {
        if (FORBIDDEN_CALLER_KEY.test(key)) return true
        if (hasForbiddenCallerField(entry, depth + 1)) return true
    }
    return false
}

function boundedRecordSchema(maxBytes: number, label: string) {
    return z
        .record(z.string(), z.unknown())
        .refine(
            (value) => !hasForbiddenCallerField(value),
            `${label} may not carry organizationId, control credentials, tokens or control sockets`
        )
        .refine(
            (value) => {
                try {
                    return (
                        Buffer.byteLength(JSON.stringify(value), 'utf8') <=
                        maxBytes
                    )
                } catch {
                    return false
                }
            },
            `${label} exceeds the ${String(maxBytes)} byte bound`
        )
}

export const buildSandboxLabelKeySchema = z
    .string()
    .min(1)
    .max(128)
    .regex(LABEL_KEY_PATTERN)

export const buildSandboxLabelValueSchema = z
    .string()
    .max(512)
    .refine(
        (value) => !/[\r\n]/.test(value) && !value.includes('\u0000'),
        'Label values must be single-line'
    )

export const buildSandboxLabelsSchema = z
    .record(buildSandboxLabelKeySchema, buildSandboxLabelValueSchema)
    .refine(
        (value) => Object.keys(value).length <= 64,
        'At most 64 labels are allowed'
    )

export const buildWorkerMemberKindSchema = z.literal(BUILD_SANDBOX_MEMBER_KIND)
export type BuildWorkerMemberKind = z.output<typeof buildWorkerMemberKindSchema>

export const buildWorkerCapabilitySchema = z.enum(
    BUILD_SANDBOX_CAPABILITY_CATALOG
)
export type BuildWorkerCapability = z.output<typeof buildWorkerCapabilitySchema>

export const buildWorkerCapabilitiesSchema = z
    .array(buildWorkerCapabilitySchema)
    .min(1)
    .max(16)
    .refine(
        (value) => new Set(value).size === value.length,
        'Builder capabilities must be unique'
    )

export const buildWorkerStatusSchema = z.enum([
    'online',
    'draining',
    'offline',
    'revoked',
])
export type BuildWorkerStatus = z.output<typeof buildWorkerStatusSchema>

export const buildWorkerEndpointSchema = z
    .string()
    .min(1)
    .max(512)
    .refine(
        (value) =>
            !/[\r\n]/.test(value) &&
            !value.includes('\u0000') &&
            !CONTROL_SOCKET_VALUE.test(value) &&
            !/DOCKER_HOST/i.test(value),
        'Builder endpoint must not name a Docker/control socket'
    )

export const buildWorkerLabelSetSchema = buildSandboxLabelsSchema

export const buildSandboxJobStatusSchema = z.enum([
    'queued',
    'dispatched',
    'running',
    'succeeded',
    'failed',
    'cancelled',
])
export type BuildSandboxJobStatus = z.output<typeof buildSandboxJobStatusSchema>

export const buildSandboxJobPrioritySchema = z
    .number()
    .int()
    .min(-1000)
    .max(1000)

export const buildSandboxPayloadSchema = boundedRecordSchema(
    BUILD_SANDBOX_MAX_PAYLOAD_BYTES,
    'Build job payload'
)

export const buildEgressAllowEntrySchema = z
    .object({
        host: z.string().trim().min(1).max(253).optional(),
        cidr: z.string().trim().min(1).max(64).optional(),
        port: z.number().int().min(1).max(65_535).optional(),
        ports: z
            .array(z.number().int().min(1).max(65_535))
            .min(1)
            .max(32)
            .optional(),
        protocol: z.enum(['tcp', 'udp']).optional(),
    })
    .strict()
    .superRefine((entry, ctx) => {
        if ((entry.host === undefined) === (entry.cidr === undefined)) {
            ctx.addIssue({
                code: 'custom',
                message: 'Egress entry must name exactly one of host or cidr',
            })
        }
        if (entry.host !== undefined) {
            const host = entry.host.trim().toLowerCase()
            if (host.includes('*')) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['host'],
                    message: 'Wildcard egress hosts are refused',
                })
            }
            if (
                host === '169.254.169.254' ||
                host === 'metadata.google.internal' ||
                host === 'metadata' ||
                host.startsWith('169.254.') ||
                host === 'localhost' ||
                host.endsWith('.localhost') ||
                host === '127.0.0.1'
            ) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['host'],
                    message:
                        'Metadata, loopback and control-plane egress hosts are refused',
                })
            }
            if (!HOST_PATTERN.test(host) && !host.includes(':')) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['host'],
                    message: 'Egress host is malformed',
                })
            }
        }
        if (entry.cidr !== undefined) {
            const cidr = entry.cidr.trim().toLowerCase()
            if (!CIDR_PATTERN.test(cidr)) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['cidr'],
                    message: 'Egress CIDR is malformed',
                })
            }
            if (
                cidr.includes('*') ||
                cidr === '0.0.0.0/0' ||
                cidr === '::/0' ||
                cidr.startsWith('169.254.') ||
                cidr.startsWith('127.') ||
                cidr.startsWith('fe80:')
            ) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['cidr'],
                    message:
                        'Wildcard, metadata, loopback or link-local egress CIDRs are refused',
                })
            }
        }
    })

export const buildEgressPolicySchema = z
    .object({
        mode: z.literal('allowlist').optional(),
        allowlist: z
            .array(buildEgressAllowEntrySchema)
            .max(BUILD_SANDBOX_MAX_EGRESS_ENTRIES),
        allowPrivateRanges: z.boolean().optional(),
        allowLoopback: z.boolean().optional(),
        allowControlPlane: z.boolean().optional(),
    })
    .strict()
export type BuildEgressPolicyInputContract = z.output<
    typeof buildEgressPolicySchema
>

export const buildAttestationStatementSchema = z
    .object({
        type: z.literal(BUILD_SANDBOX_ATTESTATION_TYPE),
        buildAttemptId: z.string().trim().min(1).max(256),
        jobId: z.string().trim().min(1).max(256),
        workerNodeId: z.string().trim().min(1).max(128),
        imageDigest: z
            .string()
            .min(8)
            .max(700)
            .regex(DIGEST_PATTERN, 'Image must be digest-pinned'),
        sourceDigest: z.string().trim().min(1).max(256),
        builderVersion: z.string().trim().min(1).max(128),
        startedAt: z.string().regex(ISO_TIMESTAMP),
        finishedAt: z.string().regex(ISO_TIMESTAMP),
        egressPolicyHash: z.string().regex(HASH_PATTERN),
    })
    .strict()
    .refine(
        (statement) =>
            Date.parse(statement.finishedAt) >= Date.parse(statement.startedAt),
        'finishedAt must not be earlier than startedAt'
    )
export type BuildAttestationStatementContract = z.output<
    typeof buildAttestationStatementSchema
>

export const buildAttestationSubmissionSchema = z
    .object({
        statement: buildAttestationStatementSchema,
        statementHash: z.string().regex(HASH_PATTERN),
        signerKeyId: z.string().trim().min(1).max(256),
        signerPublicKey: z.string().min(1).max(4096),
        signature: z.string().min(1).max(2048),
        signedAt: z.string().regex(ISO_TIMESTAMP),
    })
    .strict()
export type BuildAttestationSubmissionContract = z.output<
    typeof buildAttestationSubmissionSchema
>

export const buildWorkerSchema = z
    .object({
        id: z.uuid(),
        organizationId: z.string().min(1).max(128),
        nodeId: z.string().regex(NODE_ID_PATTERN),
        memberKind: buildWorkerMemberKindSchema,
        displayName: z.string().max(120).nullable(),
        capabilities: z.array(buildWorkerCapabilitySchema),
        status: buildWorkerStatusSchema,
        rootless: z.literal(true),
        buildkitVersion: z.string().max(128).nullable(),
        endpoint: z.string().max(512).nullable(),
        labels: buildSandboxLabelsSchema,
        maxJobs: z.number().int().min(1).max(64),
        activeJobs: z.number().int().min(0).max(64),
        lastHeartbeatAt: z.string().nullable(),
        createdAt: z.string(),
        updatedAt: z.string(),
        rowVersion: z.number().int().positive(),
    })
    .strict()
export type BuildWorkerContract = z.output<typeof buildWorkerSchema>

export const registerBuilderInputSchema = z
    .object({
        nodeId: z.string().regex(NODE_ID_PATTERN),
        memberKind: buildWorkerMemberKindSchema,
        displayName: z.string().trim().max(120).nullable().optional(),
        capabilities: buildWorkerCapabilitiesSchema,
        status: z.enum(['online', 'offline']).optional(),
        buildkitVersion: z.string().trim().max(128).nullable().optional(),
        endpoint: buildWorkerEndpointSchema.nullable().optional(),
        labels: buildWorkerLabelSetSchema.optional(),
        maxJobs: z.number().int().min(1).max(64).optional(),
        activeJobs: z.number().int().min(0).max(64).optional(),
        rootless: z.literal(true).optional(),
    })
    .strict()
export type RegisterBuilderInputContract = z.input<
    typeof registerBuilderInputSchema
>

export const buildWorkerParamsSchema = z.object({ workerId: z.uuid() }).strict()

export const heartbeatWorkerInputSchema = z
    .object({
        capabilities: buildWorkerCapabilitiesSchema.optional(),
        status: z.enum(['online', 'draining', 'offline']).optional(),
        activeJobs: z.number().int().min(0).max(64).optional(),
        buildkitVersion: z.string().trim().max(128).nullable().optional(),
        endpoint: buildWorkerEndpointSchema.nullable().optional(),
        labels: buildWorkerLabelSetSchema.optional(),
        rootless: z.literal(true).optional(),
    })
    .strict()
export type HeartbeatWorkerInputContract = z.input<
    typeof heartbeatWorkerInputSchema
>

export const enqueueBuildJobInputSchema = z
    .object({
        buildAttemptId: z.string().trim().min(1).max(256),
        serviceId: z.string().trim().min(1).max(256).nullable().optional(),
        deploymentId: z.string().trim().min(1).max(256).nullable().optional(),
        priority: buildSandboxJobPrioritySchema.optional(),
        payload: buildSandboxPayloadSchema,
        egressPolicy: buildEgressPolicySchema,
    })
    .strict()
export type EnqueueBuildJobInputContract = z.input<
    typeof enqueueBuildJobInputSchema
>

export const buildSandboxJobSchema = z
    .object({
        id: z.uuid(),
        organizationId: z.string().min(1).max(128),
        buildAttemptId: z.string().min(1).max(256),
        serviceId: z.string().max(256).nullable(),
        deploymentId: z.string().max(256).nullable(),
        workerId: z.uuid().nullable(),
        status: buildSandboxJobStatusSchema,
        priority: buildSandboxJobPrioritySchema,
        payload: z.record(z.string(), z.unknown()),
        egressPolicy: z.record(z.string(), z.unknown()),
        leaseOwner: z.string().max(256).nullable(),
        leaseExpiresAt: z.string().nullable(),
        attempts: z.number().int().nonnegative(),
        result: z.record(z.string(), z.unknown()).nullable(),
        errorCode: z.string().max(128).nullable(),
        errorMessage: z.string().max(1000).nullable(),
        createdAt: z.string(),
        updatedAt: z.string(),
        rowVersion: z.number().int().positive(),
    })
    .strict()
export type BuildSandboxJobContract = z.output<typeof buildSandboxJobSchema>

export const dispatchNextInputSchema = z
    .object({
        leaseOwner: z.string().trim().min(1).max(256),
        leaseMs: z.number().int().min(1_000).max(3_600_000),
        requiredCapabilities: z
            .array(buildWorkerCapabilitySchema)
            .max(16)
            .optional(),
        labels: buildSandboxLabelsSchema.optional(),
        region: z.string().trim().min(1).max(128).nullable().optional(),
    })
    .strict()
export type DispatchNextInputContract = z.input<typeof dispatchNextInputSchema>

export const dispatchNextOutputSchema = z
    .object({
        job: buildSandboxJobSchema.nullable(),
        worker: buildWorkerSchema.nullable(),
    })
    .strict()
export type DispatchNextOutputContract = z.output<
    typeof dispatchNextOutputSchema
>

export const completeBuildJobInputSchema = z
    .object({
        jobId: z.uuid(),
        leaseOwner: z.string().trim().min(1).max(256),
        attestation: buildAttestationSubmissionSchema,
        imageDigest: z
            .string()
            .min(8)
            .max(700)
            .regex(DIGEST_PATTERN)
            .optional(),
        sourceDigest: z.string().trim().min(1).max(256).optional(),
        expectedSignerKeyId: z.string().trim().min(1).max(256).optional(),
        result: boundedRecordSchema(
            BUILD_SANDBOX_MAX_PAYLOAD_BYTES,
            'Build job result'
        ).optional(),
    })
    .strict()
export type CompleteBuildJobInputContract = z.input<
    typeof completeBuildJobInputSchema
>

export const buildAttestationSchema = z
    .object({
        id: z.uuid(),
        organizationId: z.string().min(1).max(128),
        jobId: z.uuid(),
        buildAttemptId: z.string().min(1).max(256),
        statement: z.record(z.string(), z.unknown()),
        statementHash: z.string().regex(HASH_PATTERN),
        signerKeyId: z.string().min(1).max(256),
        signerPublicKey: z.string().min(1).max(4096),
        signature: z.string().min(1).max(2048),
        verified: z.boolean(),
        signedAt: z.string(),
        createdAt: z.string(),
    })
    .strict()
export type BuildAttestationContract = z.output<typeof buildAttestationSchema>

export const completeBuildJobOutputSchema = z
    .object({
        job: buildSandboxJobSchema,
        attestation: buildAttestationSchema,
    })
    .strict()
export type CompleteBuildJobOutputContract = z.output<
    typeof completeBuildJobOutputSchema
>

export const failBuildJobInputSchema = z
    .object({
        jobId: z.uuid(),
        leaseOwner: z.string().trim().min(1).max(256),
        errorCode: z.string().trim().min(1).max(128),
        errorMessage: z.string().max(1_000),
    })
    .strict()
export type FailBuildJobInputContract = z.input<typeof failBuildJobInputSchema>

export const cancelBuildJobInputSchema = z
    .object({
        jobId: z.uuid(),
        reason: z.string().max(500),
    })
    .strict()
export type CancelBuildJobInputContract = z.input<
    typeof cancelBuildJobInputSchema
>

export const buildSandboxRefusedPayloadSchema = z.object({
    code: z.string().min(1).max(128),
    message: z.string().min(1).max(1000),
    reason: z.string().min(1).max(1000),
    dependency: z.string().min(1).max(128),
    manualPath: z.string().min(1).max(1000),
    jobId: z.uuid().nullable(),
    workerId: z.uuid().nullable(),
})
export type BuildSandboxRefusedPayload = z.output<
    typeof buildSandboxRefusedPayloadSchema
>

export const buildSandboxDependencyPayloadSchema = z.object({
    code: z.string().min(1).max(128),
    message: z.string().min(1).max(1000),
    reason: z.string().min(1).max(1000),
    dependency: z.string().min(1).max(128),
    manualPath: z.string().min(1).max(1000),
})
export type BuildSandboxDependencyPayload = z.output<
    typeof buildSandboxDependencyPayloadSchema
>

export const buildAttestationInvalidPayloadSchema = z.object({
    code: z.string().min(1).max(128),
    message: z.string().min(1).max(1000),
    reason: z.string().min(1).max(1000),
})
export type BuildAttestationInvalidPayload = z.output<
    typeof buildAttestationInvalidPayloadSchema
>
