import { createGlobalModule } from '@deployer/nest-effect'

import { TunnelRegistry } from './tunnel-registry'

/**
 * The accepted-tunnel registry. Global because the session service needs the
 * current link while the tunnel module needs the session service: separating
 * the registry from the gateway keeps that dependency acyclic.
 */
export class RelayTunnelRegistryModule extends createGlobalModule({
    providers: [{ provide: TunnelRegistry, useClass: TunnelRegistry.live }],
    exports: [TunnelRegistry],
}) {}
