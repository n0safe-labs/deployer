import { createModuleContext } from '@deployer/nest-effect'

import { RelayTunnelModule } from '../tunnel/relay-tunnel.module'

import { HealthController } from './health.controller'

/** Liveness and readiness routes. */
export class RelayHealthModule extends createModuleContext({
    imports: [RelayTunnelModule],
    controllers: [HealthController],
}) {}
