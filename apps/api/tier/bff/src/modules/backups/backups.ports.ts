import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client `BackupsService` composes, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`,
 * so a procedure cannot `yield*` it. This port names the one member used
 * (`effectFor`), and the module binds it to the single registry with
 * `useExisting`.
 */
export class BackupsClientsPort extends Context.Service<
    BackupsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/BackupsClientsPort') {}
