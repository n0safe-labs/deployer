import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the releases screens fan out to, as one Effect key.
 *
 * ── WHY A PORT AND NOT THE REGISTRY ─────────────────────────────────────────
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`, so a procedure
 * cannot `yield*` it. The port names the one member the reads and writes use (`effectFor`) and the
 * module binds it to the ONE registry with `useExisting`.
 */
export class ReleasesClientsPort extends Context.Service<
    ReleasesClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/ReleasesClientsPort') {}
