import { Context } from 'effect'

import type { ServiceClientRegistry } from '@deployer/shared/server'

/**
 * The typed runtime client the backups module composes, as one Effect key.
 *
 * `ServiceClientRegistry` is a `@Global()` Nest provider, not a `Context.Service`,
 * so a procedure cannot `yield*` it. This port names the one member used
 * (`bindEffect`), and the module provides it from this screen's own long-deadline
 * registry with `useFactory`.
 *
 * Both the request path (`BackupsService`) and the background scheduler
 * (`PlatformBackupScheduler`) reach the runtime through this key, so the
 * deadline and the client identity are decided in one place.
 */
export class BackupsClientsPort extends Context.Service<
    BackupsClientsPort,
    Pick<ServiceClientRegistry, 'bindEffect'>
>()('bff/BackupsClientsPort') {}
