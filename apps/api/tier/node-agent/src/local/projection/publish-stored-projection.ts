import { Effect } from 'effect'

import { decodeNodeConfig } from '../../modules/node/services/node-state/node-state.service'

import { writeNodeSecretsProjection } from './node-secrets-projection'

import type { AgentStore } from '../agent-store/agent-store'

/**
 * Publishes the stored node record into the read-only projection on boot.
 *
 * The agent calls this while opening its store, before any module lifecycle hook or transport starts. A missing
 * record writes nothing: a fresh node has no secret to project until setup configures it.
 */
export const publishStoredNodeSecretsProjection = async (
    store: Pick<AgentStore['Service'], 'nodeConfig'>,
    secretsDir: string
): Promise<void> => {
    const stored = await Effect.runPromise(store.nodeConfig())
    if (stored === null) return
    await Effect.runPromise(
        Effect.gen(function* () {
            const decoded = yield* decodeNodeConfig(stored.config)
            yield* writeNodeSecretsProjection(secretsDir, decoded)
        })
    )
}
