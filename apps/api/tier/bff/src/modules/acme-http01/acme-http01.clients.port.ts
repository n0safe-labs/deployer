import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed fleet client used by the ACME HTTP-01 BFF service.
 *
 * `ServiceClientRegistry` is a global Nest provider, not a Context.Service, so
 * this port names the one member used (`effectFor`) and the module binds it to
 * the registry with `useExisting`. Every call mints/carries the caller's
 * credentials and active organization through the registry's headers.
 */
export class AcmeHttp01ClientsPort extends Context.Service<
    AcmeHttp01ClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/AcmeHttp01ClientsPort') {}
