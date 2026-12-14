import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed runtime client the Docker-cleanup screen calls, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`,
 * so a procedure cannot `yield*` it. This port names the one member used
 * (`effectFor`), and the module binds it to the single registry with `useExisting`.
 */
export class DockerCleanupClientsPort extends Context.Service<
    DockerCleanupClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/DockerCleanupClientsPort') {}
