import {
    createModuleContext,
    effectHostProvider,
} from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { DatabasePort } from '@project/core/database/database.port'

import { ProjectDomainModule } from '@/modules/project/project.module'
import { ServiceDomainModule } from '@/modules/service/service.module'

import { ManifestController } from './controllers/manifest.controller'
import { ManifestService } from './services/manifest.service'

/**
 * `deployer.yaml` — a project described by a file (`FEAT-087`, `PROJ-053`).
 *
 * The manifest commands are COMPOSED from the project and service domains:
 * plan reads through their services, apply writes through their services
 * (never SQL), so the release manifest, events and access checks stay in one
 * place. This module adds only the declarative layer + its lock.
 */
export class ManifestDomainModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            ProjectCoreModule,
            ProjectDomainModule,
            ServiceDomainModule,
        ],
        controllers: [ManifestController],
        providers: [
            effectHostProvider(),
            { provide: ManifestService, useValue: ManifestService.live },
        ],
        exports: [],
    },
    DatabasePort
) {}
