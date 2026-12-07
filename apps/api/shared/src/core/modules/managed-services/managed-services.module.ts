import { createGlobalModule } from '@deployer/nest-effect'

import { EnvModule, EnvService } from '../../../config/env/env.module'

import { ManagedServices } from './managed-services.service'

/**
 * Global home of the `MANAGED_*` ownership flags.
 *
 * Import this once in a module graph and any module can inject `ManagedServices`.
 * The service is a `Context.Service`, so consumers get the same typed shape they
 * get from every other platform service; there are no per-flag Nest tokens to
 * keep in sync with the env schema.
 */
export const ManagedServicesModule = createGlobalModule({
    imports: [EnvModule],
    providers: [
        {
            provide: ManagedServices,
            useFactory: (env: EnvService) => new ManagedServices.live(env),
            inject: [EnvService],
        },
    ],
    exports: [ManagedServices],
})
