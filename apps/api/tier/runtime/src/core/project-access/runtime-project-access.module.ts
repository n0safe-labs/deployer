import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { RuntimeProjectAccessRepository } from './runtime-project-access.repository'

/**
 * Runtime-side project ownership and collaborator lookups, for modules that
 * gate a project.
 *
 * Replaces the shared project core module in runtime: the repository reads the
 * project rows through `PeerReads` (`svc-runtime` -> `svc-project`) instead of
 * querying project-owned tables in the runtime database. The service yields
 * the repository per call, so both tags are exported.
 */
export class RuntimeProjectAccessModule extends createModuleContext({
    providers: [
        {
            provide: ProjectAccessRepository,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new RuntimeProjectAccessRepository(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        { provide: ProjectAccessService, useClass: ProjectAccessService.live },
    ],
    // The service yields the repository per call, so a module that reaches the service must be able to reach it too.
    exports: [ProjectAccessService, ProjectAccessRepository],
}) {}
