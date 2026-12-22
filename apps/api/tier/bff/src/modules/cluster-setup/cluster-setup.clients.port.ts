import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The one member of the shared service-client registry the cluster-setup
 * screen module uses. Bound to `ServiceClientRegistry` with `useExisting` in
 * the module, exactly like `FleetClientsPort`.
 */
export class ClusterSetupClientsPort extends Context.Service<
    ClusterSetupClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/ClusterSetupClientsPort') {}
