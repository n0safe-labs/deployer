import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the registries screen calls, as one Effect key.
 *
 * Same shape and reason as `SettingsClientsPort`: `ServiceClientRegistry` is a `@Global()` Nest
 * provider, not a `Context.Service`, so a procedure cannot `yield*` it. The port names the one
 * member the screen uses (`effectFor`), and the module binds it to the single registry with
 * `useExisting`.
 */
export class RegistriesClientsPort extends Context.Service<
    RegistriesClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/RegistriesClientsPort') {}
