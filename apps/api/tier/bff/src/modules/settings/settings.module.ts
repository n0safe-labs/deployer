import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { SettingsAccountController } from './controllers/account.controller'
import { SettingsNodeController } from './controllers/node.controller'
import { SettingsSecretsController } from './controllers/secrets.controller'
import { AccountService } from './services/account.service'
import { NodeService } from './services/node.service'
import { SecretsService } from './services/secrets.service'
import { SettingsClientsPort } from './settings.clients.port'

/**
 * Settings — the dashboard's Settings section (account, this node, secrets).
 *
 * The readers are declared here, like every module in this tier. The clients are not: the
 * port is bound to the one `@Global()` registry with `useExisting`.
 */
export class SettingsModule extends createModuleContext(
    {
        controllers: [
            SettingsAccountController,
            SettingsNodeController,
            SettingsSecretsController,
        ],
        providers: [
            {
                provide: SettingsClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: AccountService, useClass: AccountService.live },
            { provide: NodeService, useClass: NodeService.live },
            { provide: SecretsService, useClass: SecretsService.live },
        ],
        // The config facade composes the node's own reads and writes through the
        // SAME service the Settings screen uses; exporting it keeps one writer.
        exports: [NodeService, SettingsClientsPort],
    },
    NodeService,
    SettingsClientsPort
) {}
