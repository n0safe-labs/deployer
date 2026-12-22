import { createModuleContext } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'

import { FleetDb } from '@/core/database/fleet-db'

import { RegistriesStore } from '../providers/registry/repositories/registries.repository'

import { RegistryMutationsController } from './controllers/registry-mutations.controller'
import { RegistryMutationCredentialsPort } from './registry-mutations.ports'
import { RegistryMutationStore } from './repositories/registry-mutations.repository'
import { RegistryMutationsService } from './services/registry-mutations.service'

/**
 * External registry tag/manifest mutations (H09 feature 5).
 *
 * Self-contained Nest module: the credential port is the production adapter over
 * the existing `RegistriesStore` (which reads the encrypted `registries` row),
 * the ledger/policies use the fleet database, and the service is exposed for the
 * controller. Register this module once from the fleet app module (snippet in
 * H09-integration.md); no existing module/barrel is edited here.
 */
export class RegistryMutationsModule extends createModuleContext({
    imports: [GlobalDatabaseModule],
    controllers: [RegistryMutationsController],
    providers: [
        { provide: FleetDb, useValue: FleetDb.live },
        { provide: RegistriesStore, useClass: RegistriesStore.live },
        {
            provide: RegistryMutationCredentialsPort,
            useClass: RegistryMutationCredentialsPort.live,
        },
        {
            provide: RegistryMutationStore,
            useClass: RegistryMutationStore.live,
        },
        {
            provide: RegistryMutationsService,
            useClass: RegistryMutationsService.live,
        },
    ],
    exports: [RegistryMutationsService],
}) {}
