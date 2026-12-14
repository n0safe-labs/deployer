import { createModuleContext } from '@deployer/nest-effect'

import { RelaySessionModule } from '../session/relay-session.module'

import { TunnelGateway } from './gateway/tunnel.gateway'

/** The CLI-facing WebSocket and its per-socket oRPC link. */
export class RelayTunnelModule extends createModuleContext({
    imports: [RelaySessionModule],
    providers: [TunnelGateway],
    exports: [TunnelGateway],
}) {}
