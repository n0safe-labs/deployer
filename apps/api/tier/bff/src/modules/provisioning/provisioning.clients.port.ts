import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed fleet client the Provision screen reads and writes through.
 *
 * `ServiceClientRegistry` is a plain Nest provider, so the Effect service yields this port
 * instead of the registry itself. The module binds the two with `useExisting`.
 */
export class ProvisioningClientsPort extends Context.Service<
    ProvisioningClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/ProvisioningClientsPort') {}
