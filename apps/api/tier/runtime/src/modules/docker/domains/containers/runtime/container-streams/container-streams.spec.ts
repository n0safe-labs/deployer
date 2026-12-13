import { Effect, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerContainerLogEntry } from '@deployer/contracts-entities'

import {
    streamLogs,
    streamProcessLogs,
    type LogsFollower,
} from './container-streams'

const entry = (timestamp: string, message: string) =>
    ({
        id: `${timestamp}${message}`,
        timestamp,
        stream: 'stdout',
        level: 'info',
        message,
    }) satisfies DockerContainerLogEntry

describe('container streams', () => {
    it('passes the requested window to the follow stream and emits a repeated line once', async () => {
        const a = entry('2026-10-01T10:00:10.000Z', 'a')
        const b = entry('2026-10-01T10:00:20.000Z', 'b')
        const follow = vi.fn<LogsFollower>(() => Stream.fromIterable([a, a, b]))

        const out = [
            ...(await Effect.runPromise(
                streamLogs(follow, {
                    tail: 50,
                    since: new Date('2026-10-01T09:00:00.000Z'),
                    until: new Date('2026-10-01T11:00:00.000Z'),
                }).pipe(Stream.runCollect)
            )),
        ]

        expect(out.map((line) => line.message)).toEqual(['a', 'b'])
        expect(follow).toHaveBeenCalledWith({
            tail: 50,
            sinceSeconds: Math.floor(
                Date.parse('2026-10-01T09:00:00.000Z') / 1_000
            ),
            untilSeconds: Math.floor(
                Date.parse('2026-10-01T11:00:00.000Z') / 1_000
            ),
        })
    })

    it('gives each subscriber its own dedupe state', async () => {
        const line = entry('2026-10-01T10:00:10.000Z', 'a')
        const follow: LogsFollower = () => Stream.fromIterable([line, line])
        const stream = streamLogs(follow, {})

        const first = [...(await Effect.runPromise(Stream.runCollect(stream)))]
        const second = [...(await Effect.runPromise(Stream.runCollect(stream)))]

        expect(first).toHaveLength(1)
        expect(second).toHaveLength(1)
    })

    it('filters to the process when a sample mentions its pid, and passes everything through when none do', async () => {
        const lines = [
            entry('2026-10-01T10:00:00.000Z', '[42] hello'),
            entry('2026-10-01T10:00:01.000Z', 'other service'),
        ]
        const follow: LogsFollower = () => Stream.fromIterable(lines)
        const collect = () => Promise.resolve(lines)

        const correlated = [
            ...(await Effect.runPromise(
                streamProcessLogs(collect, follow, { pid: 42 }).pipe(
                    Stream.runCollect
                )
            )),
        ]
        expect(correlated.map((line) => line.message)).toEqual(['[42] hello'])

        const uncorrelated = [
            ...(await Effect.runPromise(
                streamProcessLogs(collect, follow, { pid: 7 }).pipe(
                    Stream.runCollect
                )
            )),
        ]
        expect(uncorrelated.map((line) => line.message)).toEqual([
            '[42] hello',
            'other service',
        ])
    })

    it('surfaces a follow-stream failure as a stream error', async () => {
        const follow: LogsFollower = () => Stream.fail(new Error('engine down'))

        const exit = await Effect.runPromiseExit(
            streamLogs(follow, {}).pipe(Stream.runCollect)
        )

        expect(exit._tag).toBe('Failure')
    })

    it('releases the follow stream when the subscriber stops early', async () => {
        let released = false
        const follow: LogsFollower = () =>
            Stream.concat(
                Stream.make(entry('2026-10-01T10:00:10.000Z', 'only')),
                Stream.never
            ).pipe(
                Stream.ensuring(
                    Effect.sync(() => {
                        released = true
                    })
                )
            )

        const out = [
            ...(await Effect.runPromise(
                streamLogs(follow, {}).pipe(Stream.take(1), Stream.runCollect)
            )),
        ]

        expect(out.map((line) => line.message)).toEqual(['only'])
        expect(released).toBe(true)
    })
})
