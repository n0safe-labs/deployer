import { Context } from 'effect'

import type { ApiEnv } from '@deployer/env'

/**
 * The environment reads this screen may perform.
 *
 * It is a port, not the Nest `EnvService` class: the Effect layer sees only the
 * getter it uses, and the module binds it with `useExisting` to the concrete
 * provider. That keeps the service testable without constructing the whole env
 * module, and matches the email settings module's `EmailEnvPort`.
 */
export type NotificationEnvPortShape = {
    readonly get: (key: keyof ApiEnv) => unknown
}

export class NotificationEnvPort extends Context.Service<
    NotificationEnvPort,
    NotificationEnvPortShape
>()('bff/NotificationEnvPort') {}
