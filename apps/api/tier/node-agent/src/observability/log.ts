import { logger } from '@n0safe-labs/logger'

/**
 * The agent's one log surface. Business code must not reach `console` directly: the deployment
 * decides where logs go, and a scoped logger carries the component name with every line.
 *
 * Kept as a plain object so a spec can `vi.spyOn(nodeAgentLog, 'warn')` and assert what was reported.
 */
const scoped = logger.scope('node-agent')

export const nodeAgentLog = {
    debug: (message: string): void => {
        scoped.debug(message)
    },
    info: (message: string): void => {
        scoped.info(message)
    },
    warn: (message: string): void => {
        scoped.warn(message)
    },
    error: (message: string): void => {
        scoped.error(message)
    },
}
