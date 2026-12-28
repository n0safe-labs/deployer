import { Context } from 'effect'

import type { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The typed runtime client the build-server screen calls, as one Effect key.
 *
 * Same shape and reason as `DockerCleanupClientsPort`: `ServiceClientRegistry`
 * is a `@Global()` Nest provider, not a `Context.Service`, so a procedure cannot
 * `yield*` it. The port names the one member used (`bindEffect`), and the module
 * binds it to the single registry with `useExisting`.
 */
export class BuildServersClientsPort extends Context.Service<
    BuildServersClientsPort,
    Pick<ServiceClientRegistry, 'bindEffect'>
>()('bff/BuildServersClientsPort') {}
