import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { DiagnosticsController } from './controllers/diagnostics.controller'
import { DiagnosticsClientsPort } from './diagnostics.ports'
import { DiagnosticBundleRepository } from './repositories/diagnostic-bundle.repository'
import {
    DiagnosticsService,
    DiagnosticsServiceImpl,
} from './services/diagnostics.service'

/**
 * Support diagnostic bundles — `/diagnostics`.
 *
 * The BFF collects the snapshot itself (versions, inventory, recent errors,
 * health, redacted config, deployments, activity) and stores the sealed
 * archive in the platform database; there is no downstream owner. The
 * clients port is bound to the one `@Global()` registry with `useExisting`,
 * like the logs screen, and `ScreenReadService` composes the project/runtime
 * reads the collectors need. The service takes constructor options with
 * defaults (env, fetch, per-section collectors), so the module builds it
 * with `useFactory` — Nest cannot inject that parameter.
 */
export class DiagnosticsModule extends createModuleContext(
    {
        controllers: [DiagnosticsController],
        providers: [
            {
                provide: DiagnosticsClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: DiagnosticBundleRepository,
                useClass: DiagnosticBundleRepository.live,
            },
            {
                provide: DiagnosticsService,
                useFactory: () => new DiagnosticsServiceImpl(),
            },
        ],
    },
    DiagnosticsService,
    DatabasePort
) {}
