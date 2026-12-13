import type { AgentLoadShape } from './services/agent-load/agent-load.service'
import type { NodeAgentsShape } from './services/node-agents/node-agents.service'

/**
 * Boot-time seams for specs that need a world no environment variable can describe.
 *
 * Kept in a neutral module because both the mesh domain and the (global) observability module
 * provide services built from it; importing one from the other would be a cycle.
 */
export const meshBootOverrides: {
    nodeAgents?: (base: NodeAgentsShape) => NodeAgentsShape
    /** A boot spec's own pressure reader: the real one sees a test host's spikes and may grant direct links. */
    agentLoad?: AgentLoadShape
} = {}
