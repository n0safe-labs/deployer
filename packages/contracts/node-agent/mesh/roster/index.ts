import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { meshRosterAuditContract } from './audit'
import {
    meshAdmissionsContract,
    nodeAgentMeshDescribeAdmissionContract,
} from './member-admission'
import { meshRosterBlockContract, meshRosterUnblockContract } from './block'
import { meshCheckContract } from './check'
import { meshCosignContract } from './cosign'
import { meshCredentialContract } from './credential'
import { meshRosterExchangeContract } from './exchange'
import { meshJoinContract } from './join'
import { meshRevokeContract } from './revoke'
import { meshRotateContract } from './rotate'
import {
    meshRosterPlatformSecretContract,
    meshRosterRetirePlatformSecretContract,
} from './platform-secret'
import { meshRosterSecretsContract } from './secrets'
import { meshSettingContract } from './setting'
import { meshTokenContract } from './token'
import { meshViewContract } from './view'

/** The gossip between agents. Internal to the mesh. */
export const meshRosterContract = oc
    .meta(openapi({ tags: ['Mesh roster'], prefix: '/mesh/roster' }))
    .router({
        admissions: meshAdmissionsContract,
        audit: meshRosterAuditContract,
        block: meshRosterBlockContract,
        check: meshCheckContract,
        cosign: meshCosignContract,
        credential: meshCredentialContract,
        describeAdmission: nodeAgentMeshDescribeAdmissionContract,
        exchange: meshRosterExchangeContract,
        join: meshJoinContract,
        revoke: meshRevokeContract,
        platformSecret: meshRosterPlatformSecretContract,
        retirePlatformSecret: meshRosterRetirePlatformSecretContract,
        rotate: meshRotateContract,
        secrets: meshRosterSecretsContract,
        setting: meshSettingContract,
        token: meshTokenContract,
        unblock: meshRosterUnblockContract,
        view: meshViewContract,
    })

export type MeshRosterContract = typeof meshRosterContract

export * from './audit'
export * from './join-admission'
export * from './member-admission'
export * from './block'
export * from './check'
export * from './checkpoint'
export * from './cosign'
export * from './credential'
export * from './exchange'
export * from './hlc'
export * from './join'
export * from './revoke'
export * from './platform-secret'
export * from './rotate'
export * from './secrets'
export * from './setting'
export * from './token'
export * from './view'
