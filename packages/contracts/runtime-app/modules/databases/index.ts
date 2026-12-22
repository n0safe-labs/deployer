import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export const RUNTIME_DATABASE_BRANCH_TTL_MIN_SECONDS = 60
export const RUNTIME_DATABASE_BRANCH_TTL_MAX_SECONDS = 30 * 24 * 60 * 60
export const RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD = 5
export const RUNTIME_DATABASE_BRANCH_SUFFIX_MAX_LENGTH = 40

export const RUNTIME_DATABASE_CREDENTIAL_TTL_DEFAULT_SECONDS = 900
export const RUNTIME_DATABASE_CREDENTIAL_TTL_MIN_SECONDS = 60
export const RUNTIME_DATABASE_CREDENTIAL_TTL_MAX_SECONDS = 86400
export const RUNTIME_DATABASE_CREDENTIAL_OVERLAP_DEFAULT_SECONDS = 300
export const RUNTIME_DATABASE_CREDENTIAL_OVERLAP_MAX_SECONDS = 3600
export const RUNTIME_DATABASE_CREDENTIAL_QUOTA_PER_DATABASE = 5

export const runtimeDatabaseEngineSchema = z.enum([
    'postgres',
    'mysql',
    'mariadb',
    'mongodb',
    'redis',
])

export type RuntimeDatabaseEngine = z.infer<typeof runtimeDatabaseEngineSchema>

export const runtimeDatabaseStatusSchema = z.enum([
    'provisioning',
    'running',
    'stopped',
    'failed',
    'removing',
])

export type RuntimeDatabaseStatus = z.infer<typeof runtimeDatabaseStatusSchema>

export const runtimeDatabaseBindingSchema = z.object({
    databaseId: z.uuid(),
    name: z.string(),
    engine: runtimeDatabaseEngineSchema,
    status: runtimeDatabaseStatusSchema,
    databaseName: z.string(),
    username: z.string(),
    host: z.string(),
    port: z.number().int(),
    publicPort: z.number().int().nullable(),
    credentialRef: z.string(),
    serviceId: z.string(),
    projectId: z.string(),
})

export type RuntimeDatabaseBinding = z.infer<
    typeof runtimeDatabaseBindingSchema
>

export const runtimeDatabasesListSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    databases: z.array(runtimeDatabaseBindingSchema),
    generatedAt: z.iso.datetime(),
})

export type RuntimeDatabasesList = z.infer<typeof runtimeDatabasesListSchema>

export const runtimeDatabaseConnectionHelperQuerySchema = z.object({
    databaseId: z.uuid().optional(),
})

export const runtimeDatabaseConnectionHelperCommandSchema = z.object({
    id: z.string().min(1),
    label: z.string().min(1),
    command: z.string().min(1),
})

export const runtimeDatabaseConnectionHelperHelperSchema = z.object({
    engine: runtimeDatabaseEngineSchema,
    host: z.string().min(1),
    port: z.number().int(),
    database: z.string().min(1),
    username: z.string().min(1),
    publicPort: z.number().int().nullable(),
    urlTemplate: z.string().min(1),
    envSnippet: z.string().min(1),
    commands: z.array(runtimeDatabaseConnectionHelperCommandSchema).min(1),
    note: z.string().min(1),
})

export const runtimeDatabaseConnectionHelperSchema = z.object({
    databaseId: z.uuid(),
    name: z.string(),
    engine: runtimeDatabaseEngineSchema,
    credentialRef: z.string(),
    source: z.literal('managed_database_binding'),
    helper: runtimeDatabaseConnectionHelperHelperSchema,
    generatedAt: z.iso.datetime(),
})

export type RuntimeDatabaseConnectionHelper = z.infer<
    typeof runtimeDatabaseConnectionHelperSchema
>

export const runtimeDatabaseRotateInputSchema = z
    .object({
        databaseId: z.uuid().optional(),
    })
    .strict()

export type RuntimeDatabaseRotateInput = z.infer<
    typeof runtimeDatabaseRotateInputSchema
>

export const runtimeDatabaseRotateSchema = z.object({
    databaseId: z.uuid(),
    engine: runtimeDatabaseEngineSchema,
    rotated: z.literal(true),
    operationId: z.string().nullable(),
    operationStatus: z.string(),
    rotatedAt: z.iso.datetime(),
})

export type RuntimeDatabaseRotate = z.infer<typeof runtimeDatabaseRotateSchema>

export const runtimeDatabaseBranchModeSchema = z.enum([
    'live',
    'backup',
    'pitr',
])

export type RuntimeDatabaseBranchMode = z.infer<
    typeof runtimeDatabaseBranchModeSchema
>

export const runtimeDatabaseBranchStatusSchema = z.enum([
    'creating',
    'restoring',
    'ready',
    'failed',
    'expiring',
    'expired',
    'deleting',
    'deleted',
])

export type RuntimeDatabaseBranchStatus = z.infer<
    typeof runtimeDatabaseBranchStatusSchema
>

export const runtimeDatabaseBranchConnectionSchema = z.object({
    engine: runtimeDatabaseEngineSchema,
    host: z.string(),
    port: z.number().int(),
    database: z.string(),
    username: z.string(),
    credentialRef: z.string(),
})

export type RuntimeDatabaseBranchConnection = z.infer<
    typeof runtimeDatabaseBranchConnectionSchema
>

export const runtimeDatabaseBranchMetadataSchema = z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.null()])
)

export type RuntimeDatabaseBranchMetadata = z.infer<
    typeof runtimeDatabaseBranchMetadataSchema
>

export const runtimeDatabaseBranchSchema = z.object({
    id: z.uuid(),
    sourceDatabaseId: z.uuid(),
    name: z.string(),
    databaseName: z.string(),
    engine: runtimeDatabaseEngineSchema,
    mode: runtimeDatabaseBranchModeSchema,
    status: runtimeDatabaseBranchStatusSchema,
    usable: z.boolean(),
    expiresAt: z.iso.datetime().nullable(),
    createdBy: z.string().nullable(),
    lastError: z.string().nullable(),
    metadata: runtimeDatabaseBranchMetadataSchema.nullable(),
    connection: runtimeDatabaseBranchConnectionSchema.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeDatabaseBranch = z.infer<typeof runtimeDatabaseBranchSchema>

export const runtimeDatabaseBranchesListQuerySchema = z.object({
    sourceDatabaseId: z.uuid().optional(),
    status: runtimeDatabaseBranchStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
})

export type RuntimeDatabaseBranchesListQuery = z.infer<
    typeof runtimeDatabaseBranchesListQuerySchema
>

export const runtimeDatabaseBranchesListSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    sourceDatabaseId: z.uuid(),
    branches: z.array(runtimeDatabaseBranchSchema),
    generatedAt: z.iso.datetime(),
})

export type RuntimeDatabaseBranchesList = z.infer<
    typeof runtimeDatabaseBranchesListSchema
>

export const runtimeDatabaseBranchCreateInputSchema = z
    .object({
        sourceDatabaseId: z.uuid().optional(),
        name: z
            .string()
            .trim()
            .min(1)
            .max(RUNTIME_DATABASE_BRANCH_SUFFIX_MAX_LENGTH),
        mode: runtimeDatabaseBranchModeSchema.default('live'),
        ttlSeconds: z
            .number()
            .int()
            .min(RUNTIME_DATABASE_BRANCH_TTL_MIN_SECONDS)
            .max(RUNTIME_DATABASE_BRANCH_TTL_MAX_SECONDS)
            .optional(),
        backupExecutionId: z.uuid().optional(),
        pitrTargetAt: z.iso.datetime().optional(),
        cloneOfBranchId: z.uuid().optional(),
    })
    .strict()

export type RuntimeDatabaseBranchCreateInput = z.input<
    typeof runtimeDatabaseBranchCreateInputSchema
>

export const runtimeDatabaseBranchDeleteParamsSchema = z.object({
    branchId: z.uuid(),
})

export const runtimeDatabaseBranchDeleteSchema = z.object({
    deleted: z.literal(true),
    branchId: z.uuid(),
    message: z.string(),
})

export type RuntimeDatabaseBranchDelete = z.infer<
    typeof runtimeDatabaseBranchDeleteSchema
>

export const runtimeDatabasesListContract = standard
    .zod(runtimeDatabasesListSchema, 'runtimeDatabasesList')
    .list()
    .path('/v1/databases')
    .input(z.object({}))
    .output(runtimeDatabasesListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDatabaseConnectionHelperContract = standard
    .zod(
        runtimeDatabaseConnectionHelperSchema,
        'runtimeDatabaseConnectionHelper'
    )
    .list()
    .path('/v1/databases/connection-helper')
    .input((b) => b.query(runtimeDatabaseConnectionHelperQuerySchema))
    .output(runtimeDatabaseConnectionHelperSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDatabaseRotateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/databases/rotate-credentials',
})
    .input((b) => b.body(runtimeDatabaseRotateInputSchema))
    .output(runtimeDatabaseRotateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDatabaseBranchesListContract = standard
    .zod(runtimeDatabaseBranchesListSchema, 'runtimeDatabaseBranchesList')
    .list()
    .path('/v1/databases/branches')
    .input((b) => b.query(runtimeDatabaseBranchesListQuerySchema))
    .output(runtimeDatabaseBranchesListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDatabaseBranchCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/databases/branches',
})
    .input((b) => b.body(runtimeDatabaseBranchCreateInputSchema))
    .output(runtimeDatabaseBranchSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDatabaseBranchDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/v1/databases/branches/{branchId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeDatabaseBranchDeleteParamsSchema))
    .output(runtimeDatabaseBranchDeleteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

// ─── H03 database credential leases and connection delivery ─────────────────

export const runtimeDatabaseCredentialLeaseStatusSchema = z.enum([
    'active',
    'overlap',
    'used',
    'expired',
    'revoked',
    'failed',
])

export type RuntimeDatabaseCredentialLeaseStatus = z.infer<
    typeof runtimeDatabaseCredentialLeaseStatusSchema
>

export const runtimeDatabaseCredentialLeaseSchema = z.object({
    id: z.uuid(),
    databaseId: z.uuid(),
    engine: runtimeDatabaseEngineSchema,
    databaseName: z.string(),
    username: z.string(),
    role: z.string().nullable(),
    secretRef: z.string(),
    generation: z.number().int().positive(),
    status: runtimeDatabaseCredentialLeaseStatusSchema,
    issuedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    overlapExpiresAt: z.iso.datetime().nullable(),
    redeemedAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
})

export type RuntimeDatabaseCredentialLease = z.infer<
    typeof runtimeDatabaseCredentialLeaseSchema
>

export const runtimeDatabaseCredentialLeaseInputSchema = z
    .object({
        databaseId: z.uuid().optional(),
        ttlSeconds: z
            .number()
            .int()
            .min(RUNTIME_DATABASE_CREDENTIAL_TTL_MIN_SECONDS)
            .max(RUNTIME_DATABASE_CREDENTIAL_TTL_MAX_SECONDS)
            .optional(),
        overlapSeconds: z
            .number()
            .int()
            .min(0)
            .max(RUNTIME_DATABASE_CREDENTIAL_OVERLAP_MAX_SECONDS)
            .optional(),
        role: z.string().trim().min(1).max(64).optional(),
    })
    .strict()

export type RuntimeDatabaseCredentialLeaseInput = z.input<
    typeof runtimeDatabaseCredentialLeaseInputSchema
>

export const runtimeDatabaseCredentialRedeemInputSchema = z
    .object({
        leaseId: z.uuid(),
    })
    .strict()

export type RuntimeDatabaseCredentialRedeemInput = z.infer<
    typeof runtimeDatabaseCredentialRedeemInputSchema
>

export const runtimeDatabaseCredentialRedeemSchema = z.object({
    leaseId: z.uuid(),
    databaseId: z.uuid(),
    engine: runtimeDatabaseEngineSchema,
    host: z.string(),
    port: z.number().int(),
    databaseName: z.string(),
    username: z.string(),
    password: z.string(),
    url: z.string(),
    generation: z.number().int().positive(),
    expiresAt: z.iso.datetime(),
    status: z.enum(['active', 'overlap']),
})

export type RuntimeDatabaseCredentialRedeem = z.infer<
    typeof runtimeDatabaseCredentialRedeemSchema
>

export const runtimeDatabaseCredentialRevokeInputSchema = z
    .object({
        leaseId: z.uuid(),
        reason: z.string().trim().max(200).optional(),
    })
    .strict()

export type RuntimeDatabaseCredentialRevokeInput = z.infer<
    typeof runtimeDatabaseCredentialRevokeInputSchema
>

export const runtimeDatabaseCredentialRevokeSchema = z.object({
    leaseId: z.uuid(),
    revoked: z.literal(true),
    revokedAt: z.iso.datetime(),
})

export type RuntimeDatabaseCredentialRevoke = z.infer<
    typeof runtimeDatabaseCredentialRevokeSchema
>

export const runtimeDatabaseCredentialsListQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().optional(),
    status: runtimeDatabaseCredentialLeaseStatusSchema.optional(),
})

export type RuntimeDatabaseCredentialsListQuery = z.infer<
    typeof runtimeDatabaseCredentialsListQuerySchema
>

export const runtimeDatabaseCredentialsListSchema = z.object({
    leases: z.array(runtimeDatabaseCredentialLeaseSchema),
    nextCursor: z.string().nullable(),
    generatedAt: z.iso.datetime(),
})

export type RuntimeDatabaseCredentialsList = z.infer<
    typeof runtimeDatabaseCredentialsListSchema
>

export const runtimeDatabaseConnectionDeliveryQuerySchema = z.object({
    databaseId: z.uuid().optional(),
})

export type RuntimeDatabaseConnectionDeliveryQuery = z.infer<
    typeof runtimeDatabaseConnectionDeliveryQuerySchema
>

export const runtimeDatabaseConnectionDeliveryFileSchema = z.object({
    id: z.enum(['env', 'dsn']),
    path: z.string(),
    mode: z.literal('0400'),
    previousPath: z.string(),
})

export type RuntimeDatabaseConnectionDeliveryFile = z.infer<
    typeof runtimeDatabaseConnectionDeliveryFileSchema
>

export const runtimeDatabaseConnectionDeliverySchema = z.object({
    databaseId: z.uuid(),
    engine: runtimeDatabaseEngineSchema,
    credentialRef: z.string(),
    source: z.literal('managed_database_binding'),
    files: z.array(runtimeDatabaseConnectionDeliveryFileSchema),
    env: z.record(z.string(), z.string()),
    mount: z.object({
        source: z.string(),
        target: z.string(),
        readOnly: z.literal(true),
    }),
    leaseRequired: z.literal(true),
    generatedAt: z.iso.datetime(),
})

export type RuntimeDatabaseConnectionDelivery = z.infer<
    typeof runtimeDatabaseConnectionDeliverySchema
>

export const runtimeDatabasesCredentialsListContract = standard
    .zod(
        runtimeDatabaseCredentialsListSchema,
        'runtimeDatabasesCredentialsList'
    )
    .list()
    .path('/v1/databases/credentials')
    .input((b) => b.query(runtimeDatabaseCredentialsListQuerySchema))
    .output(runtimeDatabaseCredentialsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDatabasesCredentialLeaseContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/databases/credentials/lease',
})
    .input((b) => b.body(runtimeDatabaseCredentialLeaseInputSchema))
    .output(runtimeDatabaseCredentialLeaseSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDatabasesCredentialRedeemContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/databases/credentials/redeem',
})
    .input((b) => b.body(runtimeDatabaseCredentialRedeemInputSchema))
    .output(runtimeDatabaseCredentialRedeemSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDatabasesCredentialRevokeContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/databases/credentials/revoke',
})
    .input((b) => b.body(runtimeDatabaseCredentialRevokeInputSchema))
    .output(runtimeDatabaseCredentialRevokeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDatabaseConnectionDeliveryContract = standard
    .zod(
        runtimeDatabaseConnectionDeliverySchema,
        'runtimeDatabaseConnectionDelivery'
    )
    .list()
    .path('/v1/databases/connection-delivery')
    .input((b) => b.query(runtimeDatabaseConnectionDeliveryQuerySchema))
    .output(runtimeDatabaseConnectionDeliverySchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

// Domain app route contracts for integration into `runtimeDomainAppContract`.
export const domainAppDatabasesCredentialsListContract = standard
    .zod(
        runtimeDatabaseCredentialsListSchema,
        'domainAppDatabasesCredentialsList'
    )
    .list()
    .path('/app/v1/runtime/databases/credentials')
    .input((b) => b.query(runtimeDatabaseCredentialsListQuerySchema))
    .output(runtimeDatabaseCredentialsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppDatabaseCredentialLeaseContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/databases/credentials/lease',
})
    .input((b) => b.body(runtimeDatabaseCredentialLeaseInputSchema))
    .output(runtimeDatabaseCredentialLeaseSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppDatabaseCredentialRedeemContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/databases/credentials/redeem',
})
    .input((b) => b.body(runtimeDatabaseCredentialRedeemInputSchema))
    .output(runtimeDatabaseCredentialRedeemSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppDatabaseCredentialRevokeContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/databases/credentials/revoke',
})
    .input((b) => b.body(runtimeDatabaseCredentialRevokeInputSchema))
    .output(runtimeDatabaseCredentialRevokeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppDatabaseConnectionDeliveryContract = standard
    .zod(
        runtimeDatabaseConnectionDeliverySchema,
        'domainAppDatabaseConnectionDelivery'
    )
    .list()
    .path('/app/v1/runtime/databases/connection-delivery')
    .input((b) => b.query(runtimeDatabaseConnectionDeliveryQuerySchema))
    .output(runtimeDatabaseConnectionDeliverySchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDatabasesContract = oc.router({
    list: runtimeDatabasesListContract,
    connectionHelper: runtimeDatabaseConnectionHelperContract,
    rotateCredentials: runtimeDatabaseRotateContract,
    credentials: oc.router({
        list: runtimeDatabasesCredentialsListContract,
        lease: runtimeDatabasesCredentialLeaseContract,
        redeem: runtimeDatabasesCredentialRedeemContract,
        revoke: runtimeDatabasesCredentialRevokeContract,
    }),
    connectionDelivery: runtimeDatabaseConnectionDeliveryContract,
    branches: oc.router({
        list: runtimeDatabaseBranchesListContract,
        create: runtimeDatabaseBranchCreateContract,
        delete: runtimeDatabaseBranchDeleteContract,
    }),
})

export type RuntimeDatabasesContract = typeof runtimeDatabasesContract

export { DATABASE_CREDENTIAL_PROCEDURE_REGISTRY_ADDITIONS } from './registry'
