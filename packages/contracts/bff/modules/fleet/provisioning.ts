import z from 'zod/v4'

import {
    adoptCloudServerInputSchema,
    cloudAccountSchema,
    cloudAccountValidationSchema,
    cloudAccountValidationsSchema,
    cloudImageSchema,
    cloudJoinReadinessSchema,
    cloudReconcileResultSchema,
    cloudRegionSchema,
    cloudServerSchema,
    cloudSizeSchema,
    createCloudAccountInputSchema,
    createCloudServerInputSchema,
    destroyCloudServerInputSchema,
    updateCloudAccountInputSchema,
} from '@deployer/fleet-contracts'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The Fleet → Provision screen.
 *
 * It composes the fleet service's cloud accounts, servers and join readiness into the one
 * payload the page renders. A source that fails is named in `notChecked` and left empty, never
 * rendered as zero.
 */
export const provisioningOverviewSchema = z.object({
    accounts: z.array(cloudAccountSchema),
    servers: z.array(cloudServerSchema),
    joinReadiness: cloudJoinReadinessSchema.nullable(),
    notChecked: z.array(z.enum(['accounts', 'servers', 'joinReadiness'])),
    generatedAt: z.string(),
})
export type ProvisioningOverview = z.output<typeof provisioningOverviewSchema>

export const provisioningOptionsSchema = z.object({
    accountId: z.uuid(),
    regions: z.array(cloudRegionSchema),
    sizes: z.array(cloudSizeSchema),
    images: z.array(cloudImageSchema),
    notChecked: z.array(z.enum(['regions', 'sizes', 'images'])),
    generatedAt: z.string(),
})
export type ProvisioningOptions = z.output<typeof provisioningOptionsSchema>

const provisioningOverviewOps = standard.zod(
    provisioningOverviewSchema,
    'provisioningOverview'
)
const provisioningOptionsOps = standard.zod(
    provisioningOptionsSchema,
    'provisioningOptions'
)
const provisioningAccountOps = standard.zod(
    cloudAccountSchema,
    'provisioningAccount'
)
const provisioningServerOps = standard.zod(
    cloudServerSchema,
    'provisioningServer'
)
const provisioningValidationOps = standard.zod(
    cloudAccountValidationSchema,
    'provisioningValidation'
)
const provisioningValidationsOps = standard.zod(
    cloudAccountValidationsSchema,
    'provisioningValidations'
)
const provisioningAdoptServerOps = standard.zod(
    cloudServerSchema,
    'provisioningAdoptServer'
)
const provisioningReconcileOps = standard.zod(
    cloudReconcileResultSchema,
    'provisioningReconcile'
)

export const provisioningOverviewContract = provisioningOverviewOps
    .list()
    .path('/fleet/provision')
    .input(z.object({}).optional())
    .output(provisioningOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningOptionsContract = provisioningOptionsOps
    .list()
    .path('/fleet/provision/options')
    .input((b) =>
        b.query(
            z.object({
                accountId: z.uuid(),
                region: z.string().min(1).max(120).optional(),
            })
        )
    )
    .output(provisioningOptionsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningCreateAccountContract = provisioningAccountOps
    .create()
    .path('/fleet/provision/accounts')
    .input((b) => b.body(createCloudAccountInputSchema))
    .output(cloudAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningUpdateAccountContract = provisioningAccountOps
    .create()
    .path('/fleet/provision/accounts/update')
    .input((b) =>
        b.body(updateCloudAccountInputSchema.extend({ id: z.uuid() }))
    )
    .output(cloudAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningDeleteAccountContract = provisioningAccountOps
    .create()
    .path('/fleet/provision/accounts/delete')
    .input((b) => b.body(z.object({ id: z.uuid() })))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningValidateAccountContract = provisioningValidationOps
    .create()
    .path('/fleet/provision/accounts/validate')
    .input((b) => b.body(z.object({ id: z.uuid() })))
    .output(cloudAccountValidationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningAccountValidationsContract = provisioningValidationsOps
    .list()
    .path('/fleet/provision/accounts/validations')
    .input((b) =>
        b.query(
            z.object({
                accountId: z.uuid(),
                limit: z.coerce.number().int().min(1).max(200).optional(),
            })
        )
    )
    .output(cloudAccountValidationsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningAdoptServerContract = provisioningAdoptServerOps
    .create()
    .path('/fleet/provision/servers/adopt')
    .input((b) => b.body(adoptCloudServerInputSchema))
    .output(cloudServerSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningCreateServerContract = provisioningServerOps
    .create()
    .path('/fleet/provision/servers')
    .input((b) => b.body(createCloudServerInputSchema))
    .output(cloudServerSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningDestroyServerContract = provisioningServerOps
    .create()
    .path('/fleet/provision/servers/destroy')
    .input((b) => b.body(destroyCloudServerInputSchema))
    .output(z.object({ serverId: z.uuid(), destroyed: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningReconcileContract = provisioningReconcileOps
    .create()
    .path('/fleet/provision/servers/reconcile')
    .input((b) => b.body(z.object({})))
    .output(cloudReconcileResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const provisioningContract = {
    overview: provisioningOverviewContract,
    options: provisioningOptionsContract,
    createAccount: provisioningCreateAccountContract,
    updateAccount: provisioningUpdateAccountContract,
    deleteAccount: provisioningDeleteAccountContract,
    validateAccount: provisioningValidateAccountContract,
    accountValidations: provisioningAccountValidationsContract,
    createServer: provisioningCreateServerContract,
    adoptServer: provisioningAdoptServerContract,
    destroyServer: provisioningDestroyServerContract,
    reconcile: provisioningReconcileContract,
}

export type ProvisioningContract = typeof provisioningContract

// The dashboard consumes the screen contract package only; these are the service-owned types
// the screen renders, re-exported here so the web app never imports a service contract directly.
export type {
    AdoptCloudServerInput,
    CloudAccountValidation,
    CloudAccountValidationRecord,
    CloudAccountValidations,
    CloudAccountView,
    CloudJoinReadiness,
    CloudProvider,
    CloudReconcileResult,
    CloudServerStatus,
    CloudServerView,
    CreateCloudAccountInput,
    CreateCloudServerInput,
    DestroyCloudServerInput,
    UpdateCloudAccountInput,
} from '@deployer/fleet-contracts'
