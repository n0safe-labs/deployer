import { describe, expect, it, vi } from 'vitest'

import { nodeLogDoor } from './node-logs'

import type { ClientContext, ClientLink } from '@orpc/client'

const link = (call: ClientLink<ClientContext>['call']) =>
    ({ call }) as ClientLink<ClientContext>

describe('nodeLogDoor', () => {
    it('reads the roster and streams through the agent contract paths', async () => {
        const roster = {
            self: { nodeId: 'agent-a', labels: {} },
            agents: [{ nodeId: 'agent-b', labels: {} }],
        }
        const events = (async function* () {
            // An async iterator is what the agent returns over the wire.
            await Promise.resolve()
            yield {
                type: 'line' as const,
                container: 'c1',
                stream: 'stdout' as const,
                line: 'hello',
            }
            yield { type: 'ended' as const }
        })()
        const call = vi.fn((path: readonly string[]) =>
            Promise.resolve(path[0] === 'roster' ? roster : events)
        ) as unknown as ClientLink<ClientContext>['call']

        const door = nodeLogDoor(link(call))

        await expect(door.roster()).resolves.toEqual(roster)
        const stream = await door.stream({
            node: 'agent-b',
            container: 'c1',
            tail: 20,
            follow: false,
        })
        const received = []
        for await (const event of stream) received.push(event)

        expect(received).toEqual([
            {
                type: 'line',
                container: 'c1',
                stream: 'stdout',
                line: 'hello',
            },
            { type: 'ended' },
        ])
        expect(call).toHaveBeenCalledWith(
            ['roster', 'view'],
            {},
            { context: {} }
        )
        expect(call).toHaveBeenCalledWith(
            ['logs', 'stream'],
            {
                node: 'agent-b',
                container: 'c1',
                tail: 20,
                follow: false,
            },
            { context: {} }
        )
    })
})
