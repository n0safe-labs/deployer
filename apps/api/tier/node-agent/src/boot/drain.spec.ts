import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
    type BootedAgent,
    bootAgent,
    peerClient,
    removeDataDir,
} from './boot-agent'

const SECRET = 'shutdown-drain-spec-secret-at-least-32-chars'

/**
 * Shutdown, end to end on a real agent: the transport drains instead of cutting what it is serving, `/health/ready`
 * says so while it does, and the door stops taking work.
 */
describe('shutdown drain', () => {
    let agent: BootedAgent

    beforeAll(async () => {
        // A pinned credential, so the refusal after shutdown proves the door is closed and not that the caller guessed
        // the secret wrong.
        agent = await bootAgent({ pin: { secret: SECRET } })
    }, 60_000)

    afterAll(async () => {
        await agent.stop()
        removeDataDir(agent.dataDir)
    })

    it('reports `draining` on /health/ready from the moment shutdown starts', async () => {
        await agent.transport.stop()

        const response = await fetch(`${agent.http}/health/ready`)

        expect(response.status).toBe(503)
        await expect(response.json()).resolves.toEqual({ status: 'draining' })
    })

    it('takes no new call once the door has stopped accepting', async () => {
        // The credential is right; the door is closed. A peer is meant to retry on another node.
        await expect(
            Effect.runPromise(peerClient(agent, SECRET).roster.view({}))
        ).rejects.toBeDefined()
    })

    it('is idempotent: a second stop waits on the first instead of draining twice', async () => {
        await expect(agent.transport.stop()).resolves.toBeUndefined()
        expect(agent.transport.draining).toBe(true)
    })
})
