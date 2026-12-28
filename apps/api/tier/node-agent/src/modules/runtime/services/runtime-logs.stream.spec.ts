import { describe, expect, it } from 'vitest'

import type { RuntimeLogsPage } from '@deployer/runtime-app-contracts'

import {
    multiplexLogStreams,
    type OpenedLogStream,
} from './runtime-logs.stream'

import type { LogFrame } from '../../../network/doors/log-frames/log-frames'

const frame = (stream: LogFrame['stream'], line: string): LogFrame => ({
    stream,
    line,
})

async function* framesOf(
    ...values: readonly LogFrame[]
): AsyncGenerator<LogFrame> {
    await Promise.resolve()
    for (const value of values) yield value
}

const stream = (
    container: OpenedLogStream['container'],
    frames: AsyncIterable<LogFrame>
): OpenedLogStream => ({ container, frames })

async function collect<T>(lines: AsyncIterable<T>): Promise<T[]> {
    const collected: T[] = []
    for await (const line of lines) collected.push(line)
    return collected
}

/** Bounded poll: cancellation is fire-and-forget, so it lands on a later microtask. */
async function eventually(check: () => boolean): Promise<void> {
    for (let attempt = 0; attempt < 50 && !check(); attempt += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
}

describe('multiplexLogStreams', () => {
    it("keeps every container's own order and emits both", async () => {
        const lines = await collect(
            multiplexLogStreams([
                stream(
                    { id: 'a' },
                    framesOf(frame('stdout', 'a1'), frame('stdout', 'a2'))
                ),
                stream({ id: 'b' }, framesOf(frame('stdout', 'b1'))),
            ])
        )

        expect(
            lines
                .filter((line) => line.containerId === 'a')
                .map((line) => line.text)
        ).toEqual(['a1', 'a2'])
        expect(
            lines
                .filter((line) => line.containerId === 'b')
                .map((line) => line.text)
        ).toEqual(['b1'])
        expect(lines.map((line) => line.text).sort()).toEqual([
            'a1',
            'a2',
            'b1',
        ])
    })

    it('drops blank frames and keeps ids distinct per container', async () => {
        const lines = await collect(
            multiplexLogStreams([
                stream(
                    { id: 'c1', name: 'api-1' },
                    framesOf(
                        frame('stdout', '   '),
                        frame('stdout', '2026-01-01T00:00:00.000Z same'),
                        frame('stdout', '2026-01-01T00:00:00.000Z same')
                    )
                ),
            ])
        )
        const ids = lines.map((line) => line.id)

        expect(lines.map((line) => line.text)).toEqual(['same', 'same'])
        expect(new Set(ids).size).toBe(2)
        expect(ids[0]?.endsWith(':1')).toBe(true)
        expect(ids[1]?.endsWith(':2')).toBe(true)
    })

    it('tags each line with its own container name and falls back to the id', async () => {
        const lines = await collect(
            multiplexLogStreams([
                stream(
                    { id: 'named', name: 'api-1' },
                    framesOf(frame('stdout', 'hello'))
                ),
                stream({ id: 'plain' }, framesOf(frame('stdout', 'hello'))),
            ])
        )
        const names = lines
            .map((line) => `${line.containerId}=${line.containerName}`)
            .sort()

        expect(names).toEqual(['named=api-1', 'plain=plain'])
    })

    it('ends immediately with no streams', async () => {
        await expect(collect(multiplexLogStreams([]))).resolves.toEqual([])
    })

    it('ends the other containers when one reader fails mid-stream', async () => {
        async function* failsAfterOneFrame(): AsyncGenerator<LogFrame> {
            await Promise.resolve()
            yield frame('stdout', 'a1')
            throw new Error('engine gone')
        }

        const lines = await collect(
            multiplexLogStreams([
                stream({ id: 'a' }, failsAfterOneFrame()),
                stream({ id: 'b' }, framesOf(frame('stdout', 'b1'))),
            ])
        )

        expect(
            lines.map((line) => `${line.containerId}:${line.text}`).sort()
        ).toEqual(['a:a1', 'b:b1'])
    })

    it('closes every reader when the consumer stops early', async () => {
        const closed: string[] = []
        const seen: RuntimeLogsPage['lines'] = []

        async function* endless(id: string): AsyncGenerator<LogFrame> {
            try {
                yield frame('stdout', `${id}-1`)
                // Suspended at the next `yield`, which is where a `return()` can end it.
                for (;;) {
                    await Promise.resolve()
                    yield frame('stdout', `${id}-more`)
                }
            } finally {
                closed.push(id)
            }
        }

        for await (const line of multiplexLogStreams([
            stream({ id: 'a' }, endless('a')),
            stream({ id: 'b' }, endless('b')),
        ])) {
            seen.push(line)
            break
        }

        await eventually(() => closed.length === 2)

        expect(seen).toHaveLength(1)
        expect(closed.sort()).toEqual(['a', 'b'])
    })
})
