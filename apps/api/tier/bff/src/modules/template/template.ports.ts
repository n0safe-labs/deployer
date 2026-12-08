import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed client to the project service's TEMPLATE contract, as one Effect key.
 *
 * ── WHY A SEPARATE BINDING ──────────────────────────────────────────────────
 * The template contract is project-owned, but it is deliberately not part of
 * `projectServiceContract`: that combined router already sits at TypeScript's
 * declaration-serialization limit, and adding 18 procedures pushes it over
 * (TS7056). This port binds the same registry to the template contract, so the
 * template module composes its reads without growing the shared service router.
 *
 * Same shape and reason as `TemplateClientsPort` before it: `ServiceClientRegistry`
 * is a `@Global()` Nest provider, not a `Context.Service`, so a procedure cannot
 * `yield*` it. The module binds the port to the ONE registry with `useExisting`.
 */
export class TemplateClientsPort extends Context.Service<
    TemplateClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/TemplateClientsPort') {}
