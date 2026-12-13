/**
 * The node-agent runtime door as the runners see it: a shared named volume
 * mounted into every workload container at a fixed directory, where the
 * agent publishes its socket.
 *
 * These literals MIRROR `packages/node/agent-container`
 * (`NODE_AGENT_RUNTIME_VOLUME` / `NODE_AGENT_RUNTIME_DIR` there) — this tier
 * cannot depend on that package, so the strings are duplicated here in this
 * ONE place. Keep the two sides byte-identical: a drifted volume or dir
 * means the workload mounts an empty volume and never finds the socket.
 */
export const NODE_AGENT_RUNTIME_VOLUME = 'deployer-node-runtime'

export const NODE_AGENT_RUNTIME_DIR = '/run/deployer-runtime'

export const NODE_AGENT_RUNTIME_SOCKET = `${NODE_AGENT_RUNTIME_DIR}/runtime.sock`
