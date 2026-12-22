import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import {
    CLUSTER_SETUP_CONFLICT_CODE,
    CLUSTER_SETUP_CONFLICT_STATUS,
    CLUSTER_SETUP_REFUSED_CODE,
    CLUSTER_SETUP_REFUSED_STATUS,
    clusterSetupConflictPayloadSchema,
    clusterSetupRefusedPayloadSchema,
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
} from './schemas'

export * from './schemas'

export function clusterSetupRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(CLUSTER_SETUP_REFUSED_CODE)
        .message('The cluster setup operation was refused')
        .status(CLUSTER_SETUP_REFUSED_STATUS)
        .data(clusterSetupRefusedPayloadSchema)
}

export function clusterSetupConflictError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(CLUSTER_SETUP_CONFLICT_CODE)
        .message('The cluster setup operation conflicts with persisted state')
        .status(CLUSTER_SETUP_CONFLICT_STATUS)
        .data(clusterSetupConflictPayloadSchema)
}

const clusterSetupErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    clusterSetupRefusedError(e),
    clusterSetupConflictError(e),
]

const specRevisionOps = standard.zod(
    clusterSpecRevisionSchema,
    'clusterSetupSpecRevision'
)
const specRevisionListOps = standard.zod(
    clusterSpecRevisionSchema.array(),
    'clusterSetupSpecRevisionList'
)
const issuedJoinCodeOps = standard.zod(
    issuedJoinCodeSchema,
    'clusterSetupIssuedJoinCode'
)
const joinCodePreviewOps = standard.zod(
    joinCodePreviewSchema,
    'clusterSetupJoinCodePreview'
)
const redeemJoinCodeOps = standard.zod(
    redeemJoinCodeResultSchema,
    'clusterSetupRedeemJoinCodeResult'
)
const joinCodeCapabilityOps = standard.zod(
    joinCodeCapabilitySummarySchema,
    'clusterSetupJoinCodeCapability'
)

export const clusterSetupGetSpecContract = specRevisionOps
    .list()
    .path('/spec')
    .input((b) => b.query(getSpecQuerySchema))
    .output(clusterSpecRevisionSchema)
    .errors(clusterSetupErrors)
    .build()

export const clusterSetupReviseSpecContract = specRevisionOps
    .create()
    .path('/spec')
    .input((b) => b.body(reviseSpecInputSchema))
    .output(clusterSpecRevisionSchema)
    .errors(clusterSetupErrors)
    .build()

export const clusterSetupListRevisionsContract = specRevisionListOps
    .list()
    .path('/revisions')
    .input((b) => b.query(listRevisionsQuerySchema))
    .output(clusterSpecRevisionSchema.array())
    .errors(clusterSetupErrors)
    .build()

export const clusterSetupIssueJoinCodeContract = issuedJoinCodeOps
    .create()
    .path('/join-codes')
    .input((b) => b.body(issueJoinCodeInputSchema))
    .output(issuedJoinCodeSchema)
    .errors(clusterSetupErrors)
    .build()

export const clusterSetupPreviewJoinCodeContract = joinCodePreviewOps
    .create()
    .path('/join-codes/preview')
    .input((b) => b.body(previewJoinCodeInputSchema))
    .output(joinCodePreviewSchema)
    .errors(clusterSetupErrors)
    .build()

export const clusterSetupRedeemJoinCodeContract = redeemJoinCodeOps
    .create()
    .path('/join-codes/redeem')
    .input((b) => b.body(redeemJoinCodeInputSchema))
    .output(redeemJoinCodeResultSchema)
    .errors(clusterSetupErrors)
    .build()

export const clusterSetupRevokeJoinCodeContract = joinCodeCapabilityOps
    .create()
    .path('/join-codes/revoke')
    .input((b) => b.body(revokeJoinCodeInputSchema))
    .output(joinCodeCapabilitySummarySchema)
    .errors(clusterSetupErrors)
    .build()

export const clusterSetupContract = oc
    .meta(openapi({ tags: ['Cluster setup'], prefix: '/cluster-setup' }))
    .router({
        getSpec: clusterSetupGetSpecContract,
        reviseSpec: clusterSetupReviseSpecContract,
        listRevisions: clusterSetupListRevisionsContract,
        issueJoinCode: clusterSetupIssueJoinCodeContract,
        previewJoinCode: clusterSetupPreviewJoinCodeContract,
        redeemJoinCode: clusterSetupRedeemJoinCodeContract,
        revokeJoinCode: clusterSetupRevokeJoinCodeContract,
    })

export type ClusterSetupContract = typeof clusterSetupContract
