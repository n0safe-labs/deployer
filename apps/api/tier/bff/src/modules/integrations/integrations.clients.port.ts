import { Context } from 'effect'

import type { EnvService } from '@deployer/shared/config/env/env.module'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The typed clients the integrations screens fan out to, as one Effect key.
 *
 * Same shape and reason as `AttentionClientsPort`: `ServiceClientRegistry` is a
 * `@Global()` Nest provider, not a `Context.Service`, so a procedure cannot `yield*` it.
 * The port names the one member the reads use (`effectFor`) and the module binds it to
 * the single registry with `useExisting`.
 */
export class IntegrationsClientsPort extends Context.Service<
    IntegrationsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/IntegrationsClientsPort') {}

/**
 * The environment reads the integrations module may perform.
 *
 * `EnvService` is an ordinary Nest provider, so it cannot be a `yield*` target.
 * This tag names the one member used (SMTP transport presence for email
 * channels); the module binds it with `useExisting`, like the email and
 * notifications modules.
 */
export class IntegrationsEnvPort extends Context.Service<
    IntegrationsEnvPort,
    Pick<EnvService, 'get'>
>()('bff/IntegrationsEnvPort') {}
