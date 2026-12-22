import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The one member of the shared service-client registry the failover-execution
 * screen module uses. Bound to `ServiceClientRegistry` with `useExisting` in
 * the module, exactly like `FleetClientsPort`.
 */
export class FailoverExecutionClientsPort extends Context.Service<
    FailoverExecutionClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/FailoverExecutionClientsPort') {}
