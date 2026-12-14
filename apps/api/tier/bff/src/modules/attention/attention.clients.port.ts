import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the attention read fans out to, as one Effect key.
 *
 * ── WHY A PORT AND NOT FOUR PROVIDERS ───────────────────────────────────────
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`,
 * so a procedure cannot `yield*` it directly. The port names exactly the member
 * the fan-out uses (`effectFor`), and the module binds it to the ONE registry with
 * `useExisting` — no factory, no second client instance.
 */
export class AttentionClientsPort extends Context.Service<
    AttentionClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/AttentionClientsPort') {}
