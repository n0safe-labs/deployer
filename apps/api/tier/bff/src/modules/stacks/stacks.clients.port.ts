import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client the compose stacks screen calls, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`,
 * so a procedure cannot `yield*` it. The port names the one member used
 * (`effectFor`), and the module binds it to the single registry with `useExisting`.
 */
export class StacksClientsPort extends Context.Service<
    StacksClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/StacksClientsPort') {}
