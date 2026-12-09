import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { RuntimeDb } from '../../core/database/runtime-db'

import { CdnPurgeProviderPort } from './cdn.provider'
import { CdnController } from './controllers/cdn.controller'
import { CdnRepository } from './repositories/cdn.repository'
import { CdnService } from './services/cdn.service'

/**
 * CDN configuration and purges for hosts the one ingress already publishes.
 *
 * This module does not build ingress: it reads `ingress_lane_publications` to
 * answer "is this host published?", stores cache policy, and asks a purge
 * provider to invalidate. With no credentials a purge is a persisted
 * `not_configured` refusal.
 *
 * Register in `apps/api/tier/runtime/src/app.module.ts` beside `AutomationModule`.
 */
export class CdnModule extends createModuleContext({
    imports: [DatabaseModule, ProjectCoreModule],
    controllers: [CdnController],
    providers: [
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        { provide: CdnRepository, useClass: CdnRepository.live },
        { provide: CdnPurgeProviderPort, useClass: CdnPurgeProviderPort.live },
        { provide: CdnService, useClass: CdnService.live },
    ],
}) {}
