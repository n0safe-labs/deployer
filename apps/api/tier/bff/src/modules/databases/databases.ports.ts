import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client the managed-database screens call, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`,
 * so a procedure cannot `yield*` it. This port names the one member used
 * (`effectFor`), and the module binds it to the single registry with `useExisting`.
 */
export class DatabasesClientsPort extends Context.Service<
    DatabasesClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/DatabasesClientsPort') {}
