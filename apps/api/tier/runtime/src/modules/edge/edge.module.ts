import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { EdgeFunctionController } from './controllers/edge-function.controller'
import { EdgeFunctionProviderPort } from './edge.provider'
import { EdgeFunctionRepository } from './repositories/edge-function.repository'
import { EdgeFunctionService } from './services/edge-function.service'

/**
 * Edge functions: definitions, version snapshots and the deploy/rollback ledger.
 *
 * The provider is a port with a live HTTP adapter; a module-level swap (or an
 * absent credential set) changes the outcome, never the definition's stored
 * state. Project scope and membership are read through the project peer contract.
 *
 * Register in `apps/api/tier/runtime/src/app.module.ts` beside `AutomationModule`.
 */
export class EdgeModule extends createModuleContext(
    {
        imports: [DatabaseModule],
        controllers: [EdgeFunctionController],
        providers: [
            // The repository yields the shared `DatabasePort` when a method
            // runs; `DatabaseModule` exports it, and it is extra context here.
            {
                provide: EdgeFunctionRepository,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new EdgeFunctionRepository.live(
                        new PeerReads(services, secrets, 'svc-runtime')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: EdgeFunctionProviderPort,
                useClass: EdgeFunctionProviderPort.live,
            },
            {
                provide: EdgeFunctionService,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new EdgeFunctionService.live(
                        new PeerReads(services, secrets, 'svc-runtime')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
        ],
    },
    DatabasePort
) {}
