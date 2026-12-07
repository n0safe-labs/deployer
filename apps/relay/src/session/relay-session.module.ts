import { createModuleContext } from '@deployer/nest-effect'

import { RelayConfig } from '../config/relay-config'
import { RelayMetrics } from '../metrics/relay-metrics'
import { TunnelRegistry } from '../tunnel/tunnel-registry'

import { ControlController } from './control.controller'
import { RelayStoreModule } from './relay-store.module'
import { SessionFanout } from './session-fanout'
import { SessionStore } from './session-store'
import { SessionController } from './session.controller'
import { SessionService } from './session.service'

/** Owns the session state machine and the browser/control wire surface. */
export class RelaySessionModule extends createModuleContext({
    imports: [RelayStoreModule],
    controllers: [SessionController, ControlController],
    providers: [
        {
            provide: SessionService,
            useFactory: (
                ...deps: ConstructorParameters<typeof SessionService.live>
            ) => new SessionService.live(...deps),
            inject: [
                RelayConfig,
                SessionStore,
                SessionFanout,
                TunnelRegistry,
                RelayMetrics,
            ],
        },
    ],
    exports: [RelayStoreModule, SessionService],
}) {}
