import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed service clients the registry mutations screen calls, as one Effect key.
 * Same shape as `RegistriesClientsPort`: the BFF binds `effectFor` to the one
 * `@Global()` `ServiceClientRegistry` with `useExisting`.
 */
export class RegistryMutationsClientsPort extends Context.Service<
    RegistryMutationsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/RegistryMutationsClientsPort') {}
