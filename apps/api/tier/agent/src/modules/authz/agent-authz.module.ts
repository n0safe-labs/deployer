import { createGlobalModule, AccessPolicy } from '@deployer/nest-effect'
import { Authz, type AuthzOptions } from '@deployer/nest-effect/authz'
import { installScopeCapabilitySource } from '@deployer/shared/core/authz/access-policy/access-policy'
import { RemoteProjectScopeCapabilitySource } from '@deployer/shared/core/authz/project-scope-capability/project-scope-capability.remote'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/peer-reads'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { AgentAuthorization } from '@/core/access/agent-authorization.service'

/**
 * The agent boundary's authorization wiring.
 *
 * Global because every capability and workflow module checks permissions through
 * the shared `Authz` service and `AgentAuthorization` without importing this
 * module. The project membership source is installed into the shared process
 * policy exactly as the BFF does, and `Authz` is built from the one
 * `AccessPolicy` the auth module provides.
 */
export const AgentAuthzModule = createGlobalModule(
    {
        providers: [
            {
                provide: RemoteProjectScopeCapabilitySource,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) => {
                    const source = new RemoteProjectScopeCapabilitySource.live(
                        new PeerReads(services, secrets, 'svc-agent')
                    )
                    installScopeCapabilitySource(source)
                    return source
                },
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: Authz,
                useFactory: (policy: AuthzOptions) =>
                    new Authz.live(policy.store),
                inject: [AccessPolicy],
            },
            {
                provide: AgentAuthorization,
                useClass: AgentAuthorization.live,
            },
        ],
        exports: [AgentAuthorization, Authz],
    },
    AgentAuthorization,
    Authz
)
