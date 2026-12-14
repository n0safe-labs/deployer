import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { NetworkController } from './controllers/network.controller'
import { NetworkClientsPort } from './network.clients.port'
import { NetworkReadService } from './services/network-read.service'
import { NetworkWriteService } from './services/network-write.service'

/**
 * Network — the dashboard's Network section.
 *
 * The readers it consumes are declared here, like every module in this tier. The clients are
 * not: they come from the `@Global()` `ServiceClientModule`, and the port binds the one registry
 * with `useExisting`, so there is no second client instance.
 */
export class NetworkModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [NetworkController],
        providers: [
            {
                provide: NetworkClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: NetworkReadService, useClass: NetworkReadService.live },
            {
                provide: NetworkWriteService,
                useClass: NetworkWriteService.live,
            },
        ],
        // The config facade reads the same lane settings the Network screen reads.
        exports: [NetworkReadService, NetworkClientsPort],
    },
    NetworkReadService,
    NetworkWriteService,
    NetworkClientsPort,
    PlatformAuditService,
    PlatformAuditRepository,
    DatabasePort
) {}
