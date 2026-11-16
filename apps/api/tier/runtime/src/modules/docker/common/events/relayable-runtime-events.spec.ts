import { Effect, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { relayableRuntimeEvents } from './relayable-runtime-events'

describe('relayableRuntimeEvents', () => {
    it('passes every source except swarm tasks', async () => {
        const events = [
            'container',
            'image',
            'network',
            'volume',
            'service',
            'daemon',
            'node',
            'secret',
            'config',
            'builder',
            'unknown',
            'task',
        ].map((source) => ({ source }) as never)
        const relayed: { source: string }[] = [
            ...(await Effect.runPromise(
                relayableRuntimeEvents(
                    Stream.fromIterable(events)
                ).pipe(Stream.runCollect)
            )),
        ]
        expect(relayed.map((event) => event.source)).toEqual([
            'container',
            'image',
            'network',
            'volume',
            'service',
            'daemon',
            'node',
            'secret',
            'config',
            'builder',
            'unknown',
        ])
    })
})
