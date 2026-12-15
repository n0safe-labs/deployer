import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The runtime and identity clients this module yields, as one Effect key.
 *
 * The registry is a Nest provider, not a `Context.Service`; the port names the
 * one member used and the module binds it with `useExisting`, so there is still
 * one client instance.
 */
export class SecretRotationClientsPort extends Context.Service<
    SecretRotationClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/SecretRotationClientsPort') {}
