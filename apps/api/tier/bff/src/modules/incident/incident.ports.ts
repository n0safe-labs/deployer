import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the incident read fans out to, as one Effect key.
 *
 * Same reason as the inbox's port: `ServiceClientRegistry` is a `@Global()` Nest
 * provider, not a `Context.Service`, so a procedure cannot `yield*` it. The port names
 * the one member the read uses and the module binds it to the ONE registry instance
 * with `useExisting`.
 */
export class IncidentClientsPort extends Context.Service<
    IncidentClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/IncidentClientsPort') {}
