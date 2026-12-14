import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { ConfigRepoModule } from '@/modules/config-repo/config-repo.module'
import { GroupStore } from '@/modules/group/repositories/group.repository'
import { ProjectDomainModule } from '@/modules/project/project.module'
import { ServiceDomainModule } from '@/modules/service/service.module'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ManifestController } from './controllers/manifest.controller'
import { ReleasePolicyRepository } from './repositories/release-policy.repository'
import { ManifestService } from './services/manifest.service'
import { ReleasePolicyService } from './services/release-policy.service'

/**
 * `deployer.yaml` — a project described by a file (`FEAT-087`, `PROJ-053`).
 *
 * `plan`/`drift` read through the project and service domains. `apply` writes
 * through the config-repo's transactional writer (the same one a git commit
 * apply uses), so project, environments, services, edges and the lock land in
 * ONE transaction — a failure leaves nothing half-applied. This module adds
 * only the declarative layer + its lock.
 */
export class ManifestDomainModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            ProjectCoreModule,
            ProjectDomainModule,
            ServiceDomainModule,
            ConfigRepoModule,
        ],
        controllers: [ManifestController],
        providers: [
            effectHostProvider(),
            { provide: GroupStore, useValue: GroupStore.live },
            { provide: ManifestService, useValue: ManifestService.live },
            {
                provide: ReleasePolicyRepository,
                useValue: ReleasePolicyRepository.live,
            },
            {
                provide: ReleasePolicyService,
                useValue: ReleasePolicyService.live,
            },
        ],
        exports: [],
    },
    DatabasePort,
    GroupStore
) {}
