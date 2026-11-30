import { Context } from 'effect'

import type { ServiceClientRegistry } from './service-registry'

/**
 * The service-client registry, as an Effect service.
 *
 * ── WHY A TAG OVER THE REGISTRY ─────────────────────────────────────────────
 * A delegated handler is `procedure(contract).effect(...)`, so it must `yield*` what it
 * calls rather than receive it through a constructor. The registry already builds
 * Effect-mode clients (`effectFor`); this tag is the one line that makes it reachable
 * from a generator and, with it, visible to the requirement audit: the module that owns
 * the generated controllers provides it, so a missing provider fails the build instead
 * of a call.
 *
 * The shape is the registry itself rather than a hand-written copy of it: `effectFor` is
 * generic over the contract, and restating that signature would make one of the two
 * copies drift.
 */
export class ServiceClients extends Context.Service<
    ServiceClients,
    ServiceClientRegistry
>()('bff/ServiceClients') {}
