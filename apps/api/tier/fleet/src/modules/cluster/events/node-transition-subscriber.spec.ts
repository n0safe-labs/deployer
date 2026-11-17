import { Effect, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import type { ClusterNodeInventoryRow } from '@deployer/fleet-contracts'

import { NodeTransitionSubscriber } from './node-transition-subscriber'

const row = (
    nodeId: string,
    state: 'active' | 'down'
): ClusterNodeInventoryRow =>
    ({
        nodeId,
        hostname: `${nodeId}.local`,
        state,
    }) as ClusterNodeInventoryRow

function subscriber(frames: ClusterNodeInventoryRow[][]) {
    const events: { topic: string; payload: Record<string, unknown> }[] = []
    const service = new NodeTransitionSubscriber.live(
        { observeNodes: () => Stream.fromIterable(frames) },
        {
            enqueue: (input) =>
                Effect.sync(() => {
                    events.push(input)
                }),
        },
        () => new Date('2026-11-17T10:00:00.000Z')
    )
    return { service, events }
}

describe('NodeTransitionSubscriber', () => {
    it('does not announce the initial inventory', async () => {
        const { service, events } = subscriber([
            [row('n1', 'active'), row('n2', 'active')],
        ])

        await Effect.runPromise(service.run())

        expect(events).toEqual([])
    })

    it('emits one node.down when a node stops being active', async () => {
        const { service, events } = subscriber([
            [row('n1', 'active')],
            [row('n1', 'down')],
        ])

        await Effect.runPromise(service.run())

        expect(events).toHaveLength(1)
        expect(events[0]?.topic).toBe('node.down')
        expect(events[0]?.payload).toMatchObject({
            eventType: 'node.down',
            aggregateType: 'node',
            aggregateId: 'n1',
        })
    })

    it('emits node.up on recovery and stays quiet while the state is unchanged', async () => {
        const { service, events } = subscriber([
            [row('n1', 'active')],
            [row('n1', 'down')],
            [row('n1', 'down')],
            [row('n1', 'active')],
        ])

        await Effect.runPromise(service.run())

        expect(events.map((event) => event.topic)).toEqual([
            'node.down',
            'node.up',
        ])
    })

    it('is a no-op without a publisher', async () => {
        const service = new NodeTransitionSubscriber.live(
            { observeNodes: () => Stream.fromIterable([[row('n1', 'down')]]) },
            null
        )

        await expect(Effect.runPromise(service.run())).resolves.toBeUndefined()
    })
})
