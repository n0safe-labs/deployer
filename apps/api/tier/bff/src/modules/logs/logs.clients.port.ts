import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The runtime and project reads the log explorer composes.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`,
 * so the module binds this one-member port to the registry with `useExisting`,
 * exactly like the other screen modules that call more than one service.
 */
export class LogsClientsPort extends Context.Service<
    LogsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/LogsClientsPort') {}
