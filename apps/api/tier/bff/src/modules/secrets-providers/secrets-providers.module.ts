import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { SecretsProvidersController } from './controllers/secrets-providers.controller'
import { SecretsProvidersClientsPort } from './secrets-providers.ports'
import { SecretsProvidersService } from './services/secrets-providers.service'

/**
 * External secrets providers — `/settings/secrets/providers`.
 *
 * The runtime owns the documents, sealed credentials, HTTP clients, reference
 * resolution and the delete guard; this module is the edge's forwarding
 * surface. The clients port is bound to the one `@Global()` registry with
 * `useExisting`.
 *
 * Wiring (not edited here because it is shared):
 *   - `apps/api/tier/bff/src/bff.module.ts` imports `SecretsProvidersModule`.
 *   - `packages/contracts/bff/index.ts` adds
 *     `export * from './modules/secrets-providers'` and adds
 *     `secretsProviders: typeof secretsProvidersContract` to `BffContractShape`
 *     and `bffContract`.
 *   - `apps/dashboard/src/app/(app)/settings/layout.tsx` only needs the route
 *     link if the providers screen gets its own tab; the existing page opens
 *     `/settings/secrets/providers` from the platform-secrets page.
 */
export class SecretsProvidersModule extends createModuleContext({
    controllers: [SecretsProvidersController],
    providers: [
        {
            provide: SecretsProvidersClientsPort,
            useExisting: ServiceClientRegistry,
        },
        {
            provide: SecretsProvidersService,
            useClass: SecretsProvidersService.live,
        },
    ],
}) {}
