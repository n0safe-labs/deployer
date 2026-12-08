import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client the secrets-provider screens call, as one Effect key.
 *
 * Same shape and reason as `BuildServersClientsPort`: `ServiceClientRegistry` is
 * a Nest provider, not a `Context.Service`, so a procedure cannot `yield*` it.
 * The port names the one member used (`effectFor`). The module binds it to its
 * own registry with a 120 s deadline, because a live probe is longer than one
 * screen query.
 */
export class SecretsProvidersClientsPort extends Context.Service<
    SecretsProvidersClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/SecretsProvidersClientsPort') {}
