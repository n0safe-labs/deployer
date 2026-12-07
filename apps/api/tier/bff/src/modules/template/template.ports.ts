import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed client to the project service, as one Effect key.
 *
 * Same shape and reason as `RegistriesClientsPort`: `ServiceClientRegistry` is a `@Global()`
 * Nest provider, not a `Context.Service`, so a procedure cannot `yield*` it. The port names
 * the one member the delegation surface uses (`effectFor`), and the module binds it to the
 * single registry with `useExisting`.
 */
export class TemplateClientsPort extends Context.Service<
    TemplateClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/TemplateClientsPort') {}
