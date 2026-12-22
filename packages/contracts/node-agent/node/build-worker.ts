import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Rootless BuildKit builder worker wire contract.
 *
 * This is the node-agent's builder-worker door, separate from the admin
 * runtime-job contract. A job spec names a digest-pinned rootless builder image
 * and an allowlisted egress policy; it never carries organization control
 * credentials, a Docker socket, a database URL, a Swarm grant or a join token.
 */

const DIGEST_PATTERN = /^(?:[^\s@]+@)?sha256:[0-9a-f]{64}$/
const ISO_TIMESTAMP =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/
const CONTROL_SOCKET_VALUE =
    /\/var\/run\/docker\.sock|docker\.sock|\/run\/deployer-node|\/run\/deployer\/|\/var\/run\/deployer\//i
const FORBIDDEN_FIELD =
    /^(?:dockerSocket|docker_socket|dockerHost|docker_host|databaseUrl|database_url|platformSecret|platform_secret|platformSecretRing|swarmGrant|swarmJoinGrant|swarmCredential|joinToken|meshJoinToken|controlCredentials|credentials|secrets?|password|privateKey|workerToken)$/i

function containsForbidden(value: unknown, depth = 0): boolean {
    if (depth > 8) return true
    if (typeof value === 'string') return CONTROL_SOCKET_VALUE.test(value)
    if (Array.isArray(value)) {
        return value.some((entry) => containsForbidden(entry, depth + 1))
    }
    if (value === null || typeof value !== 'object') return false
    for (const [key, entry] of Object.entries(
        value as Record<string, unknown>
    )) {
        if (FORBIDDEN_FIELD.test(key)) return true
        if (containsForbidden(entry, depth + 1)) return true
    }
    return false
}

export const buildWorkerEgressAllowEntrySchema = z
    .object({
        host: z.string().trim().min(1).max(253).optional(),
        cidr: z.string().trim().min(1).max(64).optional(),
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
        const host = entry.host?.trim().toLowerCase()
        if (
            host !== undefined &&
            (host.includes('*') ||
                host === '169.254.169.254' ||
                host.startsWith('169.254.') ||
                host === 'localhost' ||
                host === '127.0.0.1' ||
                host === 'metadata.google.internal')
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['host'],
                message:
                    'Wildcard, metadata or loopback egress hosts are refused',
            })
        }
        const cidr = entry.cidr?.trim().toLowerCase()
        if (
            cidr !== undefined &&
            (cidr.includes('*') ||
                cidr === '0.0.0.0/0' ||
                cidr === '::/0' ||
                cidr.startsWith('169.254.') ||
                cidr.startsWith('127.'))
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['cidr'],
                message:
                    'Wildcard, metadata or loopback egress CIDRs are refused',
            })
        }
    })

export const buildWorkerEgressPolicySchema = z
    .object({
        mode: z.literal('allowlist').optional(),
        allowlist: z.array(buildWorkerEgressAllowEntrySchema).max(32),
    })
    .strict()
export type BuildWorkerEgressPolicy = z.output<
    typeof buildWorkerEgressPolicySchema
>

export const buildWorkerJobSpecSchema = z
    .object({
        jobId: z.string().trim().min(1).max(256),
        buildAttemptId: z.string().trim().min(1).max(256),
        organizationId: z.string().trim().min(1).max(128),
        nodeId: z.string().trim().min(1).max(128),
        leaseOwner: z.string().trim().min(1).max(256),
        attempt: z.number().int().min(1).max(5),
        leaseExpiresAt: z.string().regex(ISO_TIMESTAMP),
        imageDigest: z.string().min(8).max(700).regex(DIGEST_PATTERN),
        egressPolicy: buildWorkerEgressPolicySchema,
        payload: z
            .record(z.string(), z.unknown())
            .refine(
                (value) => !containsForbidden(value),
                'Build worker payload may not carry control credentials or sockets'
            ),
    })
    .strict()
    .refine(
        (value) => !containsForbidden(value),
        'Build worker job spec may not carry control credentials or sockets'
    )
export type BuildWorkerJobSpec = z.output<typeof buildWorkerJobSpecSchema>

export const buildWorkerJobHeartbeatInputSchema = z
    .object({
        jobId: z.string().trim().min(1).max(256),
        leaseOwner: z.string().trim().min(1).max(256),
        attempt: z.number().int().min(1).max(5),
        leaseMs: z.number().int().min(1_000).max(3_600_000),
    })
    .strict()
export type BuildWorkerJobHeartbeatInput = z.output<
    typeof buildWorkerJobHeartbeatInputSchema
>

export const buildWorkerJobResultSchema = z
    .object({
        jobId: z.string().trim().min(1).max(256),
        workerNodeId: z.string().trim().min(1).max(128),
        imageDigest: z.string().min(8).max(700).regex(DIGEST_PATTERN),
        sourceDigest: z.string().trim().min(1).max(256),
        builderVersion: z.string().trim().min(1).max(128),
        startedAt: z.string().regex(ISO_TIMESTAMP),
        finishedAt: z.string().regex(ISO_TIMESTAMP),
        egressPolicyHash: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict()
export type BuildWorkerJobResult = z.output<typeof buildWorkerJobResultSchema>

export const buildWorkerJobRefusalSchema = z.object({
    code: z.string().min(1).max(128),
    reason: z.string().min(1).max(1000),
    dependency: z.string().min(1).max(128),
    manualPath: z.string().min(1).max(1000),
})
export type BuildWorkerJobRefusal = z.output<typeof buildWorkerJobRefusalSchema>

export const buildWorkerJobExecOutputSchema = z.discriminatedUnion('ok', [
    z.object({
        ok: z.literal(true),
        result: buildWorkerJobResultSchema,
    }),
    z.object({
        ok: z.literal(false),
        refusal: buildWorkerJobRefusalSchema,
    }),
])
export type BuildWorkerJobExecOutput = z.output<
    typeof buildWorkerJobExecOutputSchema
>

const execOps = standard.zod(buildWorkerJobSpecSchema, 'buildWorkerJobExec')
const heartbeatOps = standard.zod(
    buildWorkerJobSpecSchema,
    'buildWorkerJobHeartbeat'
)

export const buildWorkerJobExecContract = execOps
    .create()
    .path('/build-worker/job/exec')
    .input((b) => b.body(buildWorkerJobSpecSchema))
    .output(buildWorkerJobExecOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildWorkerJobHeartbeatContract = heartbeatOps
    .create()
    .path('/build-worker/job/heartbeat')
    .input((b) => b.body(buildWorkerJobHeartbeatInputSchema))
    .output(buildWorkerJobExecOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildWorkerContract = oc.router({
    exec: buildWorkerJobExecContract,
    heartbeat: buildWorkerJobHeartbeatContract,
})
