import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the usage screen calls, as one Effect key.
 *
 * Same shape and reason as `SettingsClientsPort`: `ServiceClientRegistry` is a `@Global()` Nest
 * provider, not a `Context.Service`, so a procedure cannot `yield*` it. The port names the one
 * member the readers use (`effectFor`), and the module binds it to the single registry with
 * `useExisting`.
 */
export class UsageClientsPort extends Context.Service<
    UsageClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/UsageClientsPort') {}
