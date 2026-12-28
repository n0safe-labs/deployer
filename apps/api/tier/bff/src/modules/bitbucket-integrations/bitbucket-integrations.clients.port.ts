import { Context } from 'effect'

import type { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The fleet client the Bitbucket integrations procedures call, as one Effect key.
 *
 * Same shape and reason as `IntegrationsClientsPort`: `ServiceClientRegistry` is a
 * `@Global()` Nest provider, not a `Context.Service`, so a procedure cannot `yield*` it.
 * The port names the one member the screen uses (`bindEffect`) and the module binds it
 * to the single registry with `useExisting`.
 */
export class BitbucketIntegrationsClientsPort extends Context.Service<
    BitbucketIntegrationsClientsPort,
    Pick<ServiceClientRegistry, 'bindEffect'>
>()('bff/BitbucketIntegrationsClientsPort') {}
