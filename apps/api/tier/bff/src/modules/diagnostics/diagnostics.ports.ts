import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The fleet cluster read (node inventory) and the runtime log read the
 * diagnostics collectors compose.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a
 * `Context.Service`, so the module binds this port to the one registry with
 * `useExisting`, exactly like `LogsClientsPort`.
 */
export class DiagnosticsClientsPort extends Context.Service<
    DiagnosticsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/DiagnosticsClientsPort') {}
