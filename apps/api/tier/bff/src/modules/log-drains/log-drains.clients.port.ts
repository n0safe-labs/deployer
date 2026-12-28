import { Context } from 'effect'

import type { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The typed runtime client the log-drain screen composes, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`,
 * so a procedure cannot `yield*` it. This port names the one member used
 * (`bindEffect`), and the module binds it to the single registry with `useExisting`.
 */
export class LogDrainsClientsPort extends Context.Service<
    LogDrainsClientsPort,
    Pick<ServiceClientRegistry, 'bindEffect'>
>()('bff/LogDrainsClientsPort') {}
