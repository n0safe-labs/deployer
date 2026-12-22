import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { meshImagesPullContract, meshImagesPutContract } from '../mesh/images'

import { meshNodeRetryAdmissionContract } from './admission'
import { meshNodeConfigureContract } from './configure'
import { meshNodeEgressContract } from './egress'
import { meshNodeLabelsContract } from './labels'
import {
    meshNodeRevokeSealedSecretContract,
    meshNodeSealedSecretContract,
} from './sealed-secret'
import {
    meshNodeFleetSecretsContract,
    meshNodeRetirePlatformSecretContract,
    meshNodeRotatePlatformSecretContract,
} from './secrets'
import { meshNodeSettingsContract } from './settings'
import { meshNodeStateContract, meshNodeStatePublicContract } from './state'
import { meshNodeStatusContract } from './status'

/**
 * The node door: what the node's own services ask their agent about the node itself.
 *
 * Served on the agent's unix socket only, so a peer agent cannot configure another node even with the swarm's
 * credential. The agent is the only service that runs on every node, so it is the one that owns the node's local
 * database and answers for it.
 */
export const meshNodeContract = oc
    .meta(openapi({ tags: ['Mesh node'], prefix: '/node' }))
    .router({
        configure: meshNodeConfigureContract,
        egress: meshNodeEgressContract,
        labels: meshNodeLabelsContract,
        retirePlatformSecret: meshNodeRetirePlatformSecretContract,
        rotatePlatformSecret: meshNodeRotatePlatformSecretContract,
        fleetSecrets: meshNodeFleetSecretsContract,
        putImage: meshImagesPutContract,
        pullImage: meshImagesPullContract,
        retryOverlayAdmission: meshNodeRetryAdmissionContract,
        revokeSealedSecret: meshNodeRevokeSealedSecretContract,
        sealedSecret: meshNodeSealedSecretContract,
        settings: meshNodeSettingsContract,
        state: meshNodeStateContract,
        statePublic: meshNodeStatePublicContract,
        status: meshNodeStatusContract,
    })

export type MeshNodeContract = typeof meshNodeContract

export * from './admission'
export * from './configure'
export * from './egress'
export * from './egress-rules'
export * from './labels'
export * from './platform-secret-ring'
export * from './sealed-secret'
export * from './secrets'
export * from './settings'
export * from './state'
export * from './status'
export * from './exec-sessions'
export * from './runtime-audit'
export * from './runtime-job'
export * from './workload-credentials'
export * from './engine-broker'
export * from './last-good-ingress'
export * from './build-worker'
