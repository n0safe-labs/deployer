import { Context } from 'effect'

import { MESH_INTERFACE_NAME } from './wireguard/wireguard'

/** Where the interface and its `syncconf` file live. Defaults to the agent's state dir; dev can override it. */
export class WireguardPaths extends Context.Service<
    WireguardPaths,
    { readonly interfaceName: string; readonly configPath: string }
>()('node-agent/WireguardPaths') {
    static readonly live = class WireguardPathsImpl {
        interfaceName = MESH_INTERFACE_NAME
        configPath = `${process.env.NODE_AGENT_STATE_DIR ?? '/var/lib/deployer/node-agent'}/wireguard.conf`
    }
}
