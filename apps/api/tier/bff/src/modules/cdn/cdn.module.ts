import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { CdnClientsPort } from './cdn.clients.port'
import { CdnController } from './controllers/cdn.controller'
import { CdnService } from './services/cdn.service'

/**
 * CDN configuration — the `/edge` CDN section.
 *
 * The runtime owns the rows, the published-host fact and the purge ledger; this
 * module is the screen's surface. The clients port is bound to the one
 * `@Global()` registry with `useExisting`.
 */
export class CdnModule extends createModuleContext({
    controllers: [CdnController],
    providers: [
        { provide: CdnClientsPort, useExisting: ServiceClientRegistry },
        { provide: CdnService, useClass: CdnService.live },
    ],
}) {}
