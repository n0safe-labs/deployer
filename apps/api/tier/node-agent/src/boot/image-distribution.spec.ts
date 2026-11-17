import { createHash } from 'node:crypto'

import { Effect } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'

import {
    adminClient,
    type BootedAgent,
    bootAgent,
    freshDataDir,
    removeDataDir,
} from './boot-agent'

const run = Effect.runPromise

/** Peers gossip only inside one swarm credential, so the two agents of this spec share one. */
const SWARM_SECRET = 'image-distribution-spec-credential-0123456789'

const digestOf = (bytes: Uint8Array): string =>
    `sha256:${createHash('sha256').update(bytes).digest('hex')}`

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)

/** Poll until `check` answers true; gossip is asynchronous, the assertion should not be a sleep. */
async function eventually(
    check: () => Promise<boolean>,
    timeoutMs = 10_000
): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        if (await check()) return
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error('condition did not become true in time')
}

describe('registry-less image distribution between real agents (NET-079)', () => {
    const running: BootedAgent[] = []
    const dirs: string[] = []

    afterAll(async () => {
        await Promise.all(
            running.map((agent) => agent.stop().catch(() => undefined))
        )
        dirs.forEach(removeDataDir)
    })

    async function boot(pin?: { seeds?: readonly string[] }): Promise<BootedAgent> {
        const agent = await bootAgent({
            dataDir: freshDataDir(),
            pin: { secret: SWARM_SECRET, ...(pin ?? {}) },
        })
        running.push(agent)
        dirs.push(agent.dataDir)
        return agent
    }

    it('a blob built on A is fetched and verified on B, and corrupted bytes are never stored', async () => {
        const a = await boot()
        const b = await boot({ seeds: [a.ws] })

        const aId = (await run(adminClient(a).node.state({}))).agentId
        // B learns A through gossip; wait for the roster entry the fetch will use.
        await eventually(async () => {
            const view = await run(adminClient(b).roster.view({}))
            return view.agents.some((agent) => agent.nodeId === aId)
        })

        const image = bytesOf('a small image tar')
        const digest = digestOf(image)
        const stored = await run(
            adminClient(a).node.putImage({
                digest,
                data: Buffer.from(image).toString('base64'),
            })
        )
        expect(stored).toEqual({ digest, size: image.byteLength, stored: true })

        // B does not have it: acquire verifies and stores, naming the peer it came from.
        const pulled = await run(
            adminClient(b).node.pullImage({ digest })
        )
        expect(pulled).toEqual({ digest, source: aId })
        const have = await run(adminClient(b).images.have({}))
        expect(have.digests).toContain(digest)
        const blob = await run(adminClient(b).images.blob({ digest }))
        expect(Buffer.from(blob.data, 'base64')).toEqual(Buffer.from(image))

        // A second acquire is local, not another network round trip.
        expect(await run(adminClient(b).node.pullImage({ digest }))).toEqual({
            digest,
            source: 'local',
        })

        // Bytes that do not hash to the digest are refused before they reach the store.
        await expect(
            run(
                adminClient(a).node.putImage({
                    digest,
                    data: Buffer.from('not that image').toString('base64'),
                })
            )
        ).rejects.toBeDefined()
        // A digest nobody has fails as `unavailable`, not as an empty image.
        await expect(
            run(
                adminClient(b).node.pullImage({
                    digest: `sha256:${'0'.repeat(64)}`,
                })
            )
        ).rejects.toBeDefined()
    }, 90_000)
})
