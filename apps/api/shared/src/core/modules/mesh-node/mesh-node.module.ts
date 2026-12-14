/**
 * MeshNodeModule — the API's handle on THIS node's mesh agent.
 *
 * Global because the agent holds the cluster-wide settings several planes read
 * (ingress lanes, the public edge's state, the node doors — via
 * `ClusterSettings`) and the swarm plane asks it for this node's mesh address;
 * threading an import through each of them would only spread the same one-line
 * dependency.
 */

import { DEFAULT_AGENT_ADMIN_SOCKET, nodeDoor } from '@deployer/mesh-client'
import { createGlobalModule } from '@deployer/nest-effect'

import { EnvModule } from '../../../config/env/env.module'

import {
    AgentRollout,
    agentRolloutLifecycle,
} from './agent-rollout/agent-rollout.service'
import { ClusterSettings } from './cluster-settings/cluster-settings'
import {
    NodeAgentBootstrap,
    nodeAgentBootstrapLifecycle,
} from './node-agent-bootstrap/node-agent-bootstrap.service'

export const MeshNodeModule = createGlobalModule({
    imports: [EnvModule],
    providers: [
        // The cluster settings live on this node's agent, reached through its node door; the factory is how the door
        // gets its socket, and how a spec hands it a fake one.
        //
        // `ClusterSettings` only ever calls `settings()`/`writeSetting()` on its door client, and those two procedures
        // (`node.settings`, `roster.setting`) are served on the ADMIN door only now — the service door's allowlist no
        // longer carries them. The door client still routes them through its default (service) branch, whose link
        // selection dials `socketPath`, so this client is built pointing at the ADMIN socket: the settings calls land
        // on the admin door, and `adminSocketPath` names the same socket for the operator procedures. Every other
        // `nodeDoorFromEnv` consumer (status, view, labels, …) keeps the service socket, unchanged.
        //
        // The admin socket's path is a deployment mount (`NODE_AGENT_ADMIN_SOCKET`, the same variable
        // `nodeAgentAdminLink` reads; it is not part of the API env schema, so the factory reads the process env).
        // Where the deployment does not mount the admin socket into this process the settings calls are simply absent
        // (`ClusterSettings` fallbacks and unavailable writes) until that mount widens.
        {
            provide: ClusterSettings,
            useFactory: () => {
                const fromEnv = process.env.NODE_AGENT_ADMIN_SOCKET
                const adminSocketPath =
                    typeof fromEnv === 'string' && fromEnv !== ''
                        ? fromEnv
                        : DEFAULT_AGENT_ADMIN_SOCKET
                return new ClusterSettings.live(
                    nodeDoor({ socketPath: adminSocketPath, adminSocketPath })
                )
            },
        },
        NodeAgentBootstrap.provider,
        nodeAgentBootstrapLifecycle(),
        AgentRollout.provider,
        agentRolloutLifecycle(),
    ],
    exports: [ClusterSettings],
})
