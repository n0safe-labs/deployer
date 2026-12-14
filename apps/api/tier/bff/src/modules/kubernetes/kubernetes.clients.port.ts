import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client the Kubernetes screen calls, as one Effect key.
 *
 * Same shape and reason as `BuildServersClientsPort`: `ServiceClientRegistry`
 * is a `@Global()` Nest provider, not a `Context.Service`, so a procedure cannot
 * `yield*` it. The port names the one member the screen uses (`effectFor`), and
 * the module binds it to the single registry with `useExisting`.
 */
export class KubernetesClientsPort extends Context.Service<
    KubernetesClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/KubernetesClientsPort') {}
