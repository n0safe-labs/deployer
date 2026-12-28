import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClientRegistry, ServiceClients } from '@deployer/shared/server'

import { InboxModule } from '../inbox/inbox.module'
import { PlatformMetricsModule } from '../platform-metrics/platform-metrics.module'

import { UsageController } from './controllers/usage.controller'
import { OperationalReportRepository } from './repositories/operational-report.repository'
import { UsageService } from './services/usage.service'
import { UsageClientsPort } from './usage.clients.port'

/**
 * Usage — the dashboard's `/settings/usage` screen, plus the two BFF-owned reports.
 *
 * ── WHY IT IMPORTS TWO SIBLING MODULES ──────────────────────────────────────
 * The SLO report reads the same evidence the platform SLO panel reads
 * (`PlatformMetricsModule`), and the incident report reads the same ledger the
 * incident screen reads (`InboxModule`). Reimplementing either query here would be a
 * second source of truth; importing the exports makes the report a render of the
 * shipped model. Both modules already export the services and repositories their
 * reads need.
 *
 * The reader is declared here, like every module in this tier. The clients are not:
 * the port is bound to the one `@Global()` registry with `useExisting`. Identity
 * owns the stored operational-report rows; this module reaches them through its
 * internal contract.
 */
export class UsageModule extends createModuleContext(
    {
        imports: [PlatformMetricsModule, InboxModule],
        controllers: [UsageController],
        providers: [
            { provide: UsageClientsPort, useExisting: ServiceClientRegistry },
            {
                provide: OperationalReportRepository,
                useClass: OperationalReportRepository.live,
            },
            { provide: UsageService, useClass: UsageService.live },
        ],
    },
    ServiceClients,
    PlatformSecret
) {}
