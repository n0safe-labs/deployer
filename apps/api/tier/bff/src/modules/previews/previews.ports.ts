import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the previews screens call, as one Effect key.
 *
 * Same shape and reason as `RegistriesClientsPort`: `ServiceClientRegistry` is a
 * `@Global()` Nest provider, not a `Context.Service`, so a procedure cannot
 * `yield*` it. The port names the one member the screens use (`effectFor`), and
 * the module binds it to the single registry with `useExisting`.
 */
export class PreviewsClientsPort extends Context.Service<
    PreviewsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/PreviewsClientsPort') {}
