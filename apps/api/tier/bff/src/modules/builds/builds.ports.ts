import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime clients the builds screen calls, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a
 * `Context.Service`, so a procedure cannot `yield*` it. The port names the one
 * member used (`effectFor`), and the module binds it to the single registry with
 * `useExisting` — the same shape as `BuildServersClientsPort`.
 */
export class BuildsClientsPort extends Context.Service<
    BuildsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/BuildsClientsPort') {}
