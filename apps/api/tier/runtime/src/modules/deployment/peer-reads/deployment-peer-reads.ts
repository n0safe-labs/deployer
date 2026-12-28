import { Effect } from 'effect'

import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

/** One peer-read client per deployment-owning Nest module. */
export const DEPLOYMENT_PEER_READS = Symbol('runtime/DeploymentPeerReads')

export function createDeploymentPeerReads(
    services: ServiceClientRegistry,
    secrets: PlatformSecretShape
): PeerReads {
    return new PeerReads(services, secrets, 'svc-runtime')
}

/** Fallback for a static live repository provided outside the module factory. */
export function deploymentPeerReadsFromContext(): Effect.Effect<
    PeerReads,
    never,
    ServiceClients | PlatformSecret
> {
    return Effect.gen(function* () {
        const services = yield* ServiceClients
        const secrets = yield* PlatformSecret
        return createDeploymentPeerReads(services, secrets)
    })
}
