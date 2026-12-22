import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    clusterSetupConflictError,
    clusterSetupRefusedError,
} from '@deployer/fleet-contracts/modules/cluster-setup/contract'
import {
    clusterSpecRevisionSchema,
    getSpecQuerySchema,
    issueJoinCodeInputSchema,
    issuedJoinCodeSchema,
    joinCodeCapabilitySummarySchema,
    joinCodePreviewSchema,
    listRevisionsQuerySchema,
    previewJoinCodeInputSchema,
    redeemJoinCodeInputSchema,
    redeemJoinCodeResultSchema,
    reviseSpecInputSchema,
    revokeJoinCodeInputSchema,
} from '@deployer/fleet-contracts/modules/cluster-setup/schemas'
import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

export * from './schemas'
export {
    clusterSetupConflictError,
    clusterSetupRefusedError,
} from '@deployer/fleet-contracts/modules/cluster-setup/contract'

const clusterSetupErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    clusterSetupRefusedError(e),
    clusterSetupConflictError(e),
]

const specRevisionOps = standard.zod(
    clusterSpecRevisionSchema,
    'bffClusterSetupSpecRevision'
)
const specRevisionListOps = standard.zod(
    clusterSpecRevisionSchema.array(),
    'bffClusterSetupSpecRevisionList'
)
const issuedJoinCodeOps = standard.zod(
    issuedJoinCodeSchema,
    'bffClusterSetupIssuedJoinCode'
)
const joinCodePreviewOps = standard.zod(
    joinCodePreviewSchema,
    'bffClusterSetupJoinCodePreview'
)
const redeemJoinCodeOps = standard.zod(
    redeemJoinCodeResultSchema,
    'bffClusterSetupRedeemJoinCodeResult'
)
const joinCodeCapabilityOps = standard.zod(
    joinCodeCapabilitySummarySchema,
    'bffClusterSetupJoinCodeCapability'
)

export const bffClusterSetupGetSpecContract = specRevisionOps
    .list()
    .path('/fleet/cluster-setup/spec')
    .input((b) => b.query(getSpecQuerySchema))
    .output(clusterSpecRevisionSchema)
    .errors(clusterSetupErrors)
    .build()

export const bffClusterSetupReviseSpecContract = specRevisionOps
    .create()
    .path('/fleet/cluster-setup/spec')
    .input((b) => b.body(reviseSpecInputSchema))
    .output(clusterSpecRevisionSchema)
    .errors(clusterSetupErrors)
    .build()

export const bffClusterSetupListRevisionsContract = specRevisionListOps
    .list()
    .path('/fleet/cluster-setup/revisions')
    .input((b) => b.query(listRevisionsQuerySchema))
    .output(clusterSpecRevisionSchema.array())
    .errors(clusterSetupErrors)
    .build()

export const bffClusterSetupIssueJoinCodeContract = issuedJoinCodeOps
    .create()
    .path('/fleet/cluster-setup/join-codes')
    .input((b) => b.body(issueJoinCodeInputSchema))
    .output(issuedJoinCodeSchema)
    .errors(clusterSetupErrors)
    .build()

export const bffClusterSetupPreviewJoinCodeContract = joinCodePreviewOps
    .create()
    .path('/fleet/cluster-setup/join-codes/preview')
    .input((b) => b.body(previewJoinCodeInputSchema))
    .output(joinCodePreviewSchema)
    .errors(clusterSetupErrors)
    .build()

export const bffClusterSetupRedeemJoinCodeContract = redeemJoinCodeOps
    .create()
    .path('/fleet/cluster-setup/join-codes/redeem')
    .input((b) => b.body(redeemJoinCodeInputSchema))
    .output(redeemJoinCodeResultSchema)
    .errors(clusterSetupErrors)
    .build()

export const bffClusterSetupRevokeJoinCodeContract = joinCodeCapabilityOps
    .create()
    .path('/fleet/cluster-setup/join-codes/revoke')
    .input((b) => b.body(revokeJoinCodeInputSchema))
    .output(joinCodeCapabilitySummarySchema)
    .errors(clusterSetupErrors)
    .build()

export const bffClusterSetupContract = oc
    .meta(openapi({ tags: ['Cluster setup'] }))
    .router({
        getSpec: bffClusterSetupGetSpecContract,
        reviseSpec: bffClusterSetupReviseSpecContract,
        listRevisions: bffClusterSetupListRevisionsContract,
        issueJoinCode: bffClusterSetupIssueJoinCodeContract,
        previewJoinCode: bffClusterSetupPreviewJoinCodeContract,
        redeemJoinCode: bffClusterSetupRedeemJoinCodeContract,
        revokeJoinCode: bffClusterSetupRevokeJoinCodeContract,
    })

export type BffClusterSetupContract = typeof bffClusterSetupContract
