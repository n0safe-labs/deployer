import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients to the project and runtime services, as one Effect key.
 *
 * ── WHY A PORT ──────────────────────────────────────────────────────────────
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a
 * `Context.Service`, so a procedure cannot `yield*` it. The module binds this
 * port to the ONE registry with `useExisting`, exactly as the template module
 * does. The port names only `effectFor`: every call the declarative service
 * makes is a lazy Effect client call against a contract it passes explicitly
 * (the project service's declarative contract, its project contract for the
 * composed environments list, and the runtime's deployment contract for
 * promote). The pairing of service name to contract stays visible at each
 * call site rather than being hidden behind a dedicated client class.
 */
export class DeclarativeClientsPort extends Context.Service<
    DeclarativeClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/DeclarativeClientsPort') {}
