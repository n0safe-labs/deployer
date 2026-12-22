import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import {
    drFreshNodeRestoreInputSchema,
    drFreshNodeRestoreResultSchema,
    drManifestGetQuerySchema,
    drManifestListQuerySchema,
    drManifestPublishInputSchema,
    drManifestPublishResultSchema,
    drManifestViewSchema,
    drRecoveryKitCreateInputSchema,
    drRecoveryKitListQuerySchema,
    drRecoveryKitRecoverInputSchema,
    drRecoveryKitRecoverResultSchema,
    drRecoveryKitSchema,
    drRestoreAttestationInputSchema,
    drRestoreAttestationListQuerySchema,
    drRestoreAttestationSchema,
    drReplicationErrorPayloadSchema,
    drShardRepairInputSchema,
    drShardRepairResultSchema,
} from './schemas'

export const DR_REPLICATION_REFUSED_CODE = 'DR_REPLICATION_REFUSED'
export const DR_REPLICATION_REFUSED_STATUS = 424

export function drReplicationRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(DR_REPLICATION_REFUSED_CODE)
        .message('The DR replication operation was refused')
        .status(DR_REPLICATION_REFUSED_STATUS)
        .data(drReplicationErrorPayloadSchema)
}

const drErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    drReplicationRefusedError(e),
]

const manifestOps = standard.zod(drManifestViewSchema, 'drManifest')
const manifestListOps = standard.zod(
    drManifestViewSchema.array(),
    'drManifestList'
)
const repairResultOps = standard.zod(
    drShardRepairResultSchema,
    'drShardRepairResult'
)
const attestationOps = standard.zod(
    drRestoreAttestationSchema,
    'drRestoreAttestation'
)
const attestationListOps = standard.zod(
    drRestoreAttestationSchema.array(),
    'drRestoreAttestationList'
)
const recoveryKitOps = standard.zod(drRecoveryKitSchema, 'drRecoveryKit')
const recoveryKitListOps = standard.zod(
    drRecoveryKitSchema.array(),
    'drRecoveryKitList'
)
const recoveryResultOps = standard.zod(
    drRecoveryKitRecoverResultSchema,
    'drRecoveryKitRecoverResult'
)
const freshRestoreResultOps = standard.zod(
    drFreshNodeRestoreResultSchema,
    'drFreshNodeRestoreResult'
)

export const drManifestPublishContract = manifestOps
    .create()
    .path('/manifests/publish')
    .input((b) => b.body(drManifestPublishInputSchema))
    .output(drManifestPublishResultSchema)
    .errors(drErrors)
    .build()

export const drManifestListContract = manifestListOps
    .list()
    .path('/manifests')
    .input((b) => b.query(drManifestListQuerySchema))
    .output(drManifestViewSchema.array())
    .errors(drErrors)
    .build()

export const drManifestGetContract = manifestOps
    .list()
    .path('/manifests/get')
    .input((b) => b.query(drManifestGetQuerySchema))
    .output(drManifestViewSchema)
    .errors(drErrors)
    .build()

export const drShardRepairContract = repairResultOps
    .create()
    .path('/manifests/repair')
    .input((b) => b.body(drShardRepairInputSchema))
    .output(drShardRepairResultSchema)
    .errors(drErrors)
    .build()

export const drRestoreAttestationCreateContract = attestationOps
    .create()
    .path('/attestations')
    .input((b) => b.body(drRestoreAttestationInputSchema))
    .output(drRestoreAttestationSchema)
    .errors(drErrors)
    .build()

export const drRestoreAttestationListContract = attestationListOps
    .list()
    .path('/attestations')
    .input((b) => b.query(drRestoreAttestationListQuerySchema))
    .output(drRestoreAttestationSchema.array())
    .errors(drErrors)
    .build()

export const drRecoveryKitCreateContract = recoveryKitOps
    .create()
    .path('/recovery-kits')
    .input((b) => b.body(drRecoveryKitCreateInputSchema))
    .output(drRecoveryKitSchema)
    .errors(drErrors)
    .build()

export const drRecoveryKitListContract = recoveryKitListOps
    .list()
    .path('/recovery-kits')
    .input((b) => b.query(drRecoveryKitListQuerySchema))
    .output(drRecoveryKitSchema.array())
    .errors(drErrors)
    .build()

export const drRecoveryKitRecoverContract = recoveryResultOps
    .create()
    .path('/recovery-kits/recover')
    .input((b) => b.body(drRecoveryKitRecoverInputSchema))
    .output(drRecoveryKitRecoverResultSchema)
    .errors(drErrors)
    .build()

export const drFreshNodeRestoreContract = freshRestoreResultOps
    .create()
    .path('/restore')
    .input((b) => b.body(drFreshNodeRestoreInputSchema))
    .output(drFreshNodeRestoreResultSchema)
    .errors(drErrors)
    .build()

/** The fleet service's DR replication, repair, restore and recovery-kit procedures. */
export const drReplicationContract = oc
    .meta(openapi({ tags: ['DR replication'], prefix: '/dr-replication' }))
    .router({
        publishManifest: drManifestPublishContract,
        listManifests: drManifestListContract,
        getManifest: drManifestGetContract,
        repairShards: drShardRepairContract,
        createAttestation: drRestoreAttestationCreateContract,
        listAttestations: drRestoreAttestationListContract,
        createRecoveryKit: drRecoveryKitCreateContract,
        listRecoveryKits: drRecoveryKitListContract,
        recoverFromKit: drRecoveryKitRecoverContract,
        freshNodeRestore: drFreshNodeRestoreContract,
    })

export type DrReplicationContract = typeof drReplicationContract
