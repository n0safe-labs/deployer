import { Context } from 'effect'

import type { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The typed clients the Network reads and writes fan out to, as one Effect key.
 *
 * ── WHY A PORT AND NOT A CLIENT CLASS ───────────────────────────────────────
 * The fleet service owns reachability, DNS accounts, tunnels and the certificate inventory, and there is no
 * dedicated fleet port yet. `ServiceClientRegistry` is a global Nest provider, not a
 * `Context.Service`, so a procedure cannot `yield*` it. The port names the one member
 * used (`bindEffect`) and the module binds it to the registry with `useExisting`,
 * exactly as the Board does for the inbox.
 */
export class NetworkClientsPort extends Context.Service<
    NetworkClientsPort,
    Pick<ServiceClientRegistry, 'bindEffect'>
>()('bff/NetworkClientsPort') {}
