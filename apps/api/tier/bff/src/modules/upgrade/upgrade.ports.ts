import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed orchestrator client the upgrade screen composes, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`,
 * so a procedure cannot `yield*` it. This port names the one member used
 * (`effectFor`), and the module binds it to the single registry with `useExisting`.
 */
export class UpgradeClientsPort extends Context.Service<
    UpgradeClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/UpgradeClientsPort') {}
