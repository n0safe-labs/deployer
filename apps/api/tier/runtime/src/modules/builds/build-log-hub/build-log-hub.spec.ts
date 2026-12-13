import { Effect, Stream } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import type { BuildLogLine } from '@deployer/runtime-contracts/modules/builds'

import {
    buildLogHub,
    close,
    isTruncated,
    markTruncated,
    publish,
    reset,
    subscribe,
} from './build-log-hub'

const ATTEMPT = '11111111-1111-4111-8111-111111111111'

function line(seq: number, text = `line ${String(seq)}`): BuildLogLine {
    return {
        attemptId: ATTEMPT,
        seq,
        at: '2026-12-13T10:00:00.000Z',
        stream: 'stdout',
        text,
        redactions: 0,
    }
}

async function collect(
    stream: Stream.Stream<BuildLogLine, never>,
    take: number
): Promise<readonly BuildLogLine[]> {
    return Effect.runPromise(
        Stream.runCollect(stream.pipe(Stream.take(take))) as Effect.Effect<
            readonly BuildLogLine[]
        >
    )
}

afterEach(() => {
    reset()
})

describe('build log hub', () => {
    it('replays the ring after the cursor, then follows live lines in order', async () => {
        publish(ATTEMPT, line(0))
        publish(ATTEMPT, line(1))
        publish(ATTEMPT, line(2))

        const stream = await Effect.runPromise(subscribe(ATTEMPT, 1))
        // A line published before the consumer starts is still in the ring, so
        // the replay + live path does not depend on timing.
        publish(ATTEMPT, line(3))

        const lines = await collect(stream, 2)
        expect(lines.map((entry) => entry.seq)).toEqual([2, 3])
    })

    it('bounds the in-memory ring and starts a late subscriber at the oldest kept line', async () => {
        for (let seq = 0; seq < 600; seq += 1) {
            publish(ATTEMPT, line(seq))
        }
        const stream = await Effect.runPromise(subscribe(ATTEMPT, -1))
        const lines = await collect(stream, 500)

        expect(lines).toHaveLength(500)
        expect(lines[0]?.seq).toBe(100)
        expect(lines[499]?.seq).toBe(599)
    })

    it('ends every subscriber stream when the attempt closes', async () => {
        publish(ATTEMPT, line(0))
        const stream = await Effect.runPromise(subscribe(ATTEMPT, -1))
        publish(ATTEMPT, line(1))
        close(ATTEMPT)
        publish(ATTEMPT, line(2))

        const lines = await collect(stream, 10)
        expect(lines.map((entry) => entry.seq)).toEqual([0, 1])
        // A late subscriber gets an already-ended stream, never a hang.
        const late = await Effect.runPromise(subscribe(ATTEMPT, -1))
        const lateLines = await collect(late, 10)
        expect(lateLines).toHaveLength(0)
    })

    it('remembers truncation only for the open attempt', () => {
        expect(isTruncated(ATTEMPT)).toBe(false)
        markTruncated(ATTEMPT)
        expect(isTruncated(ATTEMPT)).toBe(true)
        close(ATTEMPT)
        expect(isTruncated(ATTEMPT)).toBe(false)
    })

    it('is the process singleton the executor and the SSE handler share', () => {
        expect(buildLogHub.publish).toBe(publish)
        expect(buildLogHub.subscribe).toBe(subscribe)
    })
})
