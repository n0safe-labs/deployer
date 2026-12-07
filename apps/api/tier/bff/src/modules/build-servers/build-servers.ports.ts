import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client the build-server screen calls, as one Effect key.
 *
 * Same shape and reason as `DockerCleanupClientsPort`: `ServiceClientRegistry`
 * is a `@Global()` Nest provider, not a `Context.Service`, so a procedure cannot
 * `yield*` it. The port names the one member used (`effectFor`), and the module
 * binds it to the single registry with `useExisting`.
 */
export class BuildServersClientsPort extends Context.Service<
    BuildServersClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/BuildServersClientsPort') {}
