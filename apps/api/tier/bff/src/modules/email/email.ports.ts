import { Context } from 'effect'

import type { EnvService } from '@deployer/shared/config/env/env.module'

/**
 * The environment reader the email settings service may yield.
 *
 * `EnvService` is an ordinary Nest provider, so it cannot be a `yield*` target.
 * This tag names the one member used; the module binds it with `useExisting`.
 */
export class EmailEnvPort extends Context.Service<
    EmailEnvPort,
    Pick<EnvService, 'get'>
>()('bff/EmailEnvPort') {}
