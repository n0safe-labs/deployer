import { createModuleContext } from '@deployer/nest-effect'
import { ServiceClientRegistry } from '@deployer/shared/server'

import { bffServiceClientOptions } from '@/clients/service-client-options'

import { SecretsProvidersController } from './controllers/secrets-providers.controller'
import { SecretsProvidersClientsPort } from './secrets-providers.clients.port'
import { SecretsProvidersService } from './services/secrets-providers.service'

/**
 * External secrets providers — `/settings/secrets/providers`.
 *
 * The runtime owns the documents, sealed credentials, HTTP clients, reference
 * resolution and the delete guard; this module is the edge's forwarding
 * surface. `packages/contracts/bff/index.ts` exports this namespace and the BFF
 * root imports the module.
 *
 * The test/status procedures run a LIVE probe that can make several provider
 * requests (an AppRole login then two checks; a universal-auth login then a
 * list). The row's 15 s registry deadline is a query budget, not a probe
 * budget, so this screen builds its own registry, like Backups does for a dump.
 * The runtime bounds the probe at 30 s and aborts its HTTP requests, so this
 * 120 s edge deadline is always the outer one.
 */
export class SecretsProvidersModule extends createModuleContext({
    controllers: [SecretsProvidersController],
    providers: [
        {
            provide: SecretsProvidersClientsPort,
            useFactory: () =>
                new ServiceClientRegistry({
                    ...bffServiceClientOptions,
                    timeoutMs: 120_000,
                }),
        },
        {
            provide: SecretsProvidersService,
            useClass: SecretsProvidersService.live,
        },
    ],
}) {}
