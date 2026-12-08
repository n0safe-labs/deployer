import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client the secrets-provider screens call, as one Effect key.
 *
 * Same shape and reason as `BuildServersClientsPort`: `ServiceClientRegistry` is
 * a `@Global()` Nest provider, not a `Context.Service`, so a procedure cannot
 * `yield*` it. The port names the one member used (`effectFor`), and the module
 * binds it to the single registry with `useExisting`.
 */
export class SecretsProvidersClientsPort extends Context.Service<
    SecretsProvidersClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/SecretsProvidersClientsPort') {}
