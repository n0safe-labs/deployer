import { describe, expect, it } from 'vitest'

import { createLoopbackChannel } from './channel'
import { configuratorCommandSchema, type ConfiguratorCommand } from './commands'
import { configuratorEventSchema } from './events'
import { negotiate, PROTOCOL_VERSION } from './version'

// typed, not `as const`: the schemas want mutable arrays (`JSONType[]`), and a
// readonly tuple is a different type even though the JSON is identical.
const command: ConfiguratorCommand = {
    type: 'configuration.update',
    revision: 3,
    patch: { host: 'node-1', ports: [80, 443] },
}

const event = {
    eventId: '7',
    sequence: 7,
    type: 'implementation.progress',
    operationId: 'op-1',
    revision: 3,
    progress: 0.5,
    message: 'pulling images',
} as const

const snapshot = {
    eventId: '8',
    sequence: 8,
    type: 'session.snapshot',
    revision: 3,
    configuration: { host: 'node-1' },
} as const

describe('protocol schemas', () => {
    it('round-trips a command', () => {
        expect(configuratorCommandSchema.parse(command)).toEqual(command)
    })

    it('round-trips events', () => {
        expect(configuratorEventSchema.parse(event)).toEqual(event)
        expect(configuratorEventSchema.parse(snapshot)).toEqual(snapshot)
    })

    it('rejects an unknown type', () => {
        expect(() =>
            configuratorCommandSchema.parse({ type: 'configuration.nope' })
        ).toThrow()
        expect(() =>
            configuratorEventSchema.parse({ ...event, type: 'nope' })
        ).toThrow()
    })
})

describe('loopback channel', () => {
    it('delivers a command and records an event', async () => {
        const { channel, push, received } = createLoopbackChannel()
        push(command)

        const iterator = channel.commands[Symbol.asyncIterator]()
        await expect(iterator.next()).resolves.toEqual({
            done: false,
            value: command,
        })

        await channel.send(event)
        expect(received).toEqual([event])

        await channel.close()
        await expect(iterator.next()).resolves.toEqual({ done: true })
    })
})

describe('negotiate', () => {
    it('accepts the same major', () => {
        expect(negotiate(PROTOCOL_VERSION)).toEqual({ ok: true })
    })

    it('rejects a different major', () => {
        const result = negotiate(PROTOCOL_VERSION + 1)
        expect(result.ok).toBe(false)
    })
})
