import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import type { NodeLogEvent, NodeLogInput } from '@deployer/node-agent-contracts'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    NodeLogs,
    type NodeLogsShape,
} from '../services/node-logs/node-logs.service'

import { LogsController } from './logs.controller'

const input: NodeLogInput = {
    service: 'svc-bff',
    tail: 20,
    follow: false,
}

async function* eventsOf(
    ...values: readonly NodeLogEvent[]
): AsyncGenerator<NodeLogEvent> {
    await Promise.resolve()
    for (const value of values) yield value
}

const collect = async (iterable: AsyncIterable<NodeLogEvent>) => {
    const events: NodeLogEvent[] = []
    for await (const event of iterable) events.push(event)
    return events
}

describe('LogsController', () => {
    let procedures: LogsController
    let received: NodeLogInput | null

    const contextFor = (stream: NodeLogsShape['stream']) =>
        effectContext(
            Context.empty().pipe(
                Context.add(NodeLogs, { stream } as NodeLogsShape)
            )
        )

    beforeEach(() => {
        received = null
        procedures = new LogsController()
    })

    it('exposes the service stream as the procedure output', async () => {
        const stream: NodeLogsShape['stream'] = (value) => {
            received = value
            return Effect.succeed(
                eventsOf(
                    {
                        type: 'line',
                        container: 'c1',
                        stream: 'stdout',
                        line: 'hello',
                    },
                    { type: 'ended' }
                )
            )
        }
        const events = await callProcedure<AsyncIterable<NodeLogEvent>>(
            procedures.stream(),
            input,
            contextFor(stream)
        )

        expect(received).toEqual(input)
        await expect(collect(events)).resolves.toEqual([
            {
                type: 'line',
                container: 'c1',
                stream: 'stdout',
                line: 'hello',
            },
            { type: 'ended' },
        ])
    })
})
