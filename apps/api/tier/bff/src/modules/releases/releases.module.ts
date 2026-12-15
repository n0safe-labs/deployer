import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'
import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { ReleaseSetController } from './controllers/release-set.controller'
import { ReleasesController } from './controllers/releases.controller'
import { ReleasesClientsPort } from './releases.clients.port'
import { ReleaseInsightsService } from './services/release-insights.service'
import { ReleasePreviewsService } from './services/release-previews.service'
import { ReleaseSetService } from './services/release-set.service'
import { ReleasesService } from './services/releases.service'

/**
 * Releases — the dashboard's Releases section.
 *
 * Declares the readers it consumes, like every module in this tier (visibility follows Nest, so a
 * sibling's providers are not borrowed). The typed clients come from the `@Global()`
 * `ServiceClientsModule`; the port names the one registry member the screens call through.
 * Nothing here touches the platform database: every fact lives in a service.
 */
export class ReleasesModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [ReleasesController, ReleaseSetController],
        providers: [
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: ReleasesClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: ReleasesService, useClass: ReleasesService.live },
            {
                provide: ReleaseSetService,
                useClass: ReleaseSetService.live,
            },
            {
                provide: ReleasePreviewsService,
                useClass: ReleasePreviewsService.live,
            },
            {
                provide: ReleaseInsightsService,
                useClass: ReleaseInsightsService.live,
            },
        ],
        // C10: the AI module reads release facts through this service. The
        // module still owns the reads; the assistant never queries a table.
        exports: [ReleasesService],
    },
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService
) {}
