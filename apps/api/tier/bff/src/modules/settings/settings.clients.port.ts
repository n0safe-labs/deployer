import { Context } from 'effect'

import type { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The typed clients the settings screens call, as one Effect key.
 *
 * Same shape and reason as `AttentionClientsPort`: `ServiceClientRegistry` is a `@Global()` Nest
 * provider, not a `Context.Service`, so a procedure cannot `yield*` it. The port names the one
 * member the readers use (`bindEffect`), and the module binds it to the single registry with
 * `useExisting`.
 */
export class SettingsClientsPort extends Context.Service<
    SettingsClientsPort,
    Pick<ServiceClientRegistry, 'bindEffect'>
>()('bff/SettingsClientsPort') {}
