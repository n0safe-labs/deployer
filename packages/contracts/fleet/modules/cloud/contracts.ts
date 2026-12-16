/**
 * Cloud node provisioning contracts.
 *
 * A cloud account holds a provider API token; the token is write-only (create/update inputs) and
 * never appears in a read model. The servers this platform created are tracked by their local row
 * and the provider's id; destroy is a confirmed, ownership-checked operation.
 */
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import z from 'zod/v4'

export const cloudProviderSchema = z.enum(['hetzner', 'digitalocean'])
export type CloudProvider = z.infer<typeof cloudProviderSchema>

/** A stored account as clients see it: no credential field exists, deliberately. */
export const cloudAccountSchema = z.object({
    id: z.uuid(),
    provider: cloudProviderSchema,
    label: z.string().min(1),
    isActive: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type CloudAccountView = z.infer<typeof cloudAccountSchema>

export const createCloudAccountInputSchema = z.object({
    provider: cloudProviderSchema,
    label: z.string().min(1).max(120),
    /** Provider API token. Encrypted at rest; never returned. */
    apiToken: z.string().min(1, 'API token is required'),
    isActive: z.boolean().optional(),
})
export type CreateCloudAccountInput = z.infer<
    typeof createCloudAccountInputSchema
>

export const updateCloudAccountInputSchema = z.object({
    label: z.string().min(1).max(120).optional(),
    /** Send only to rotate the token. */
    apiToken: z.string().min(1).optional(),
    isActive: z.boolean().optional(),
})
export type UpdateCloudAccountInput = z.infer<
    typeof updateCloudAccountInputSchema
>

/** The answer to a live provider probe. An invalid credential is data, not a page error. */
export const cloudAccountValidationSchema = z.object({
    valid: z.boolean(),
    detail: z.string().nullable(),
    checkedAt: z.string(),
})
export type CloudAccountValidation = z.infer<
    typeof cloudAccountValidationSchema
>

/** One persisted validation attempt; `detail` is redacted and never carries the token. */
export const cloudAccountValidationRecordSchema = z.object({
    id: z.uuid(),
    accountId: z.uuid(),
    valid: z.boolean(),
    detail: z.string().nullable(),
    checkedAt: z.string(),
    actorId: z.string().nullable(),
    createdAt: z.string(),
})
export type CloudAccountValidationRecord = z.infer<
    typeof cloudAccountValidationRecordSchema
>

export const cloudAccountValidationsSchema = z.object({
    validations: z.array(cloudAccountValidationRecordSchema),
})
export type CloudAccountValidations = z.infer<
    typeof cloudAccountValidationsSchema
>

export const cloudRegionSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    city: z.string().nullable(),
    country: z.string().nullable(),
    available: z.boolean(),
})
export type CloudRegion = z.infer<typeof cloudRegionSchema>

export const cloudSizeSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable(),
    cpu: z.number().int().nonnegative(),
    memoryMb: z.number().int().nonnegative(),
    diskGb: z.number().int().nonnegative(),
    /** The provider's monthly list price, or null when it reports none in this currency. */
    monthlyPrice: z.number().nullable(),
})
export type CloudSize = z.infer<typeof cloudSizeSchema>

export const cloudImageSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable(),
    architecture: z.string().nullable(),
    osFamily: z.string().nullable(),
})
export type CloudImage = z.infer<typeof cloudImageSchema>

export const cloudServerStatusSchema = z.enum([
    'requested',
    'creating',
    'running',
    'failed',
    'destroyed',
])
export type CloudServerStatus = z.infer<typeof cloudServerStatusSchema>

export const cloudServerSchema = z.object({
    id: z.uuid(),
    accountId: z.uuid(),
    accountLabel: z.string(),
    provider: cloudProviderSchema,
    /** The provider's id for the machine; null until the create call answered. */
    providerServerId: z.string().nullable(),
    name: z.string(),
    region: z.string(),
    size: z.string(),
    image: z.string(),
    sshKeyIds: z.array(z.string()),
    labels: z.record(z.string(), z.string()),
    status: cloudServerStatusSchema,
    lastError: z.string().nullable(),
    ipv4: z.string().nullable(),
    ipv6: z.string().nullable(),
    /** Set only when the machine was adopted with a verified provider-side ownership proof. */
    adoptedAt: z.string().nullable(),
    adoptedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    destroyedAt: z.string().nullable(),
})
export type CloudServerView = z.infer<typeof cloudServerSchema>

/** A value the cloud-init join path needs and does not have. `env` names the variable to set. */
export const cloudJoinGapSchema = z.object({
    key: z.string(),
    env: z.string(),
    message: z.string(),
})
export type CloudJoinGap = z.infer<typeof cloudJoinGapSchema>

export const cloudJoinReadinessSchema = z.object({
    ready: z.boolean(),
    gaps: z.array(cloudJoinGapSchema),
    /** Whether the manager's swarm inspect answered with a worker token. The token itself is never returned. */
    workerTokenAvailable: z.boolean(),
    checkedAt: z.string(),
})
export type CloudJoinReadiness = z.infer<typeof cloudJoinReadinessSchema>

export const createCloudServerInputSchema = z.object({
    accountId: z.uuid(),
    name: z
        .string()
        .min(1)
        .max(63)
        .regex(
            /^[a-zA-Z0-9][a-zA-Z0-9.-]*$/,
            'A server name starts with a letter or digit and uses letters, digits, dots and dashes'
        ),
    region: z.string().min(1).max(120),
    size: z.string().min(1).max(120),
    image: z.string().min(1).max(120),
    /** Provider SSH key ids, names or fingerprints; the provider resolves them. */
    sshKeys: z.array(z.string().min(1).max(256)).max(16).optional(),
    /** Additional provider labels/tags. The platform's ownership labels are always added. */
    labels: z
        .record(
            z
                .string()
                .min(1)
                .max(63)
                .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
            z.string().max(128)
        )
        .optional(),
})
export type CreateCloudServerInput = z.infer<
    typeof createCloudServerInputSchema
>

/**
 * Adopt an unowned provider server into this platform.
 *
 * Ownership proof is an operator-supplied nonce written to the provider's label/tag
 * (`deployer-adopt-proof` on Hetzner; `deployer-adopt-proof:<proof>` on DigitalOcean). The
 * fleet verifies it against the provider-reported labels before writing any local row.
 */
export const adoptCloudServerInputSchema = z.object({
    accountId: z.uuid(),
    providerServerId: z.string().trim().min(1).max(256),
    /** Non-secret proof marker; must match the provider-reported label/tag. */
    proof: z.string().trim().min(8).max(256),
})
export type AdoptCloudServerInput = z.infer<typeof adoptCloudServerInputSchema>

export const destroyCloudServerInputSchema = z.object({
    serverId: z.uuid(),
    /** Deliberately a literal: a client cannot send `false` and call it confirmation. */
    confirm: z.literal(true),
})
export type DestroyCloudServerInput = z.infer<
    typeof destroyCloudServerInputSchema
>

export const cloudReconcileResultSchema = z.object({
    /** Provider machines inspected that carry this platform's ownership labels. */
    checked: z.number().int().nonnegative(),
    /** Tracked rows whose provider-reported state changed. */
    updated: z.number().int().nonnegative(),
    /** Provider machines with an ownership label but no matching tracked row. Never adopted. */
    unowned: z.number().int().nonnegative(),
    /** Accounts whose provider listing failed; the rest of the reconcile still ran. */
    failures: z.array(
        z.object({
            accountId: z.uuid(),
            accountLabel: z.string(),
            detail: z.string(),
        })
    ),
    /**
     * Region labels written onto swarm nodes from their cloud servers. Counts are
     * objective: a conflict keeps the operator's label, a failed write is retried
     * on the next reconcile.
     */
    regionLabels: z.object({
        applied: z.number().int().nonnegative(),
        conflicts: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
    }),
    servers: z.array(cloudServerSchema),
})
export type CloudReconcileResult = z.infer<typeof cloudReconcileResultSchema>

const cloudAccountOps = standard.zod(cloudAccountSchema, 'cloudAccount')
const cloudServerOps = standard.zod(cloudServerSchema, 'cloudServer')
const cloudJoinReadinessOps = standard.zod(
    cloudJoinReadinessSchema,
    'cloudJoinReadiness'
)
const cloudReconcileResultOps = standard.zod(
    cloudReconcileResultSchema,
    'cloudReconcileResult'
)
const cloudAccountValidationOps = standard.zod(
    cloudAccountValidationSchema,
    'cloudAccountValidation'
)
const cloudAccountValidationsOps = standard.zod(
    cloudAccountValidationsSchema,
    'cloudAccountValidations'
)
const adoptCloudServerOps = standard.zod(cloudServerSchema, 'adoptCloudServer')
const cloudRegionOps = standard.zod(cloudRegionSchema, 'cloudRegion')
const cloudSizeOps = standard.zod(cloudSizeSchema, 'cloudSize')
const cloudImageOps = standard.zod(cloudImageSchema, 'cloudImage')

const accountIdQuerySchema = z.object({ accountId: z.uuid() })
const sizesQuerySchema = accountIdQuerySchema.extend({
    region: z.string().min(1).max(120).optional(),
})
const imagesQuerySchema = accountIdQuerySchema.extend({
    region: z.string().min(1).max(120).optional(),
})

export const cloudAccountsListContract = cloudAccountOps
    .list()
    .path('/cloud/accounts')
    .input(z.object({}))
    .output(z.object({ accounts: z.array(cloudAccountSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudAccountsCreateContract = cloudAccountOps
    .create()
    .path('/cloud/accounts')
    .input((b) => b.body(createCloudAccountInputSchema))
    .output(cloudAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudAccountsUpdateContract = cloudAccountOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/cloud/accounts/${p('id', z.uuid())}`)
            .body(updateCloudAccountInputSchema)
    )
    .output(cloudAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudAccountsDeleteContract = cloudAccountOps
    .delete()
    .input((b) => b.params((p) => p`/cloud/accounts/${p('id', z.uuid())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudAccountsValidateContract = cloudAccountValidationOps
    .read()
    .input((b) =>
        b.params((p) => p`/cloud/accounts/${p('id', z.uuid())}/validate`)
    )
    .output(cloudAccountValidationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudAccountsValidationsContract = cloudAccountValidationsOps
    .list()
    .input((b) =>
        b
            .params((p) => p`/cloud/accounts/${p('id', z.uuid())}/validations`)
            .query(
                z.object({
                    limit: z.coerce.number().int().min(1).max(200).default(50),
                })
            )
    )
    .output(cloudAccountValidationsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudRegionsContract = cloudRegionOps
    .list()
    .path('/cloud/regions')
    .input((b) => b.query(accountIdQuerySchema))
    .output(z.object({ regions: z.array(cloudRegionSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudSizesContract = cloudSizeOps
    .list()
    .path('/cloud/sizes')
    .input((b) => b.query(sizesQuerySchema))
    .output(z.object({ sizes: z.array(cloudSizeSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudImagesContract = cloudImageOps
    .list()
    .path('/cloud/images')
    .input((b) => b.query(imagesQuerySchema))
    .output(z.object({ images: z.array(cloudImageSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudServersListContract = cloudServerOps
    .list()
    .path('/cloud/servers')
    .input(z.object({}))
    .output(z.object({ servers: z.array(cloudServerSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudServersCreateContract = cloudServerOps
    .create()
    .path('/cloud/servers')
    .input((b) => b.body(createCloudServerInputSchema))
    .output(cloudServerSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudServersAdoptContract = adoptCloudServerOps
    .create()
    .path('/cloud/servers/adopt')
    .input((b) => b.body(adoptCloudServerInputSchema))
    .output(cloudServerSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudServersDestroyContract = cloudServerOps
    .create()
    .path('/cloud/servers/destroy')
    .input((b) => b.body(destroyCloudServerInputSchema))
    .output(z.object({ serverId: z.uuid(), destroyed: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudServersReconcileContract = cloudReconcileResultOps
    .create()
    .path('/cloud/servers/reconcile')
    .input((b) => b.body(z.object({})))
    .output(cloudReconcileResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudJoinReadinessContract = cloudJoinReadinessOps
    .list()
    .path('/cloud/join-readiness')
    .input(z.object({}))
    .output(cloudJoinReadinessSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const cloudContract = {
    accounts: {
        list: cloudAccountsListContract,
        create: cloudAccountsCreateContract,
        update: cloudAccountsUpdateContract,
        delete: cloudAccountsDeleteContract,
        validate: cloudAccountsValidateContract,
        validations: cloudAccountsValidationsContract,
    },
    regions: cloudRegionsContract,
    sizes: cloudSizesContract,
    images: cloudImagesContract,
    servers: {
        list: cloudServersListContract,
        create: cloudServersCreateContract,
        adopt: cloudServersAdoptContract,
        destroy: cloudServersDestroyContract,
        reconcile: cloudServersReconcileContract,
    },
    joinReadiness: cloudJoinReadinessContract,
}

export type CloudContract = typeof cloudContract
