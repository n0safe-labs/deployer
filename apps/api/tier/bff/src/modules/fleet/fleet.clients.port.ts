import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the Fleet screens fan out to (`fleet` and `runtime`), as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`, so a procedure
 * cannot `yield*` it. The port names the one member used (`effectFor`) and the module binds it to
 * the ONE registry with `useExisting`, exactly like `AttentionClientsPort`.
 */
export class FleetClientsPort extends Context.Service<
    FleetClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/FleetClientsPort') {}

/**
 * The same registry shape with a long deadline, for the image security scan.
 *
 * That procedure is not a read that answers in a request: the runtime ensures the
 * scanner containers and may pull a scanner image before it sends the first stream
 * event. The shared 15 s deadline aborted it mid-setup and the console showed a
 * gateway failure while the scan kept running. Everything else in Fleet keeps the
 * normal deadline.
 */
export class ScanClientsPort extends Context.Service<
    ScanClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/ScanClientsPort') {}
