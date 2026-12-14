import { describe, expect, it } from 'vitest'

import { parseRuntimeLogFrames, runtimeLogLevelOf } from './runtime-logs.parse'

import type { LogFrame } from '../../../network/doors/log-frames/log-frames'

const READ_AT = new Date('2026-12-14T10:00:00.000Z')

const frame = (stream: LogFrame['stream'], line: string): LogFrame => ({
    stream,
    line,
})

const parse = (
    frames: readonly LogFrame[],
    container: { readonly id: string; readonly name?: string } = {
        id: 'c1',
        name: 'api-1',
    }
) => parseRuntimeLogFrames({ container, frames, readAt: READ_AT })

describe('parseRuntimeLogFrames', () => {
    it('keeps an engine timestamp including nanoseconds, truncated to milliseconds', () => {
        const [line] = parse([
            frame(
                'stdout',
                '2026-12-14T01:02:03.123456789Z listening on :3000'
            ),
        ])

        expect(line?.at).toBe('2026-12-14T01:02:03.123Z')
        expect(line?.text).toBe('listening on :3000')
        expect(line?.containerName).toBe('api-1')
    })

    it('stamps a line without an engine timestamp with the read time', () => {
        const [line] = parse([frame('stdout', 'no prefix here')])

        expect(line?.at).toBe(READ_AT.toISOString())
        expect(line?.text).toBe('no prefix here')
    })

    it('falls back to the read time when the prefix is not a valid instant', () => {
        const [line] = parse([
            frame('stdout', '2026-13-45T99:99:99Z not a date'),
        ])

        expect(line?.at).toBe(READ_AT.toISOString())
        expect(line?.text).toBe('2026-13-45T99:99:99Z not a date')
    })

    it('drops blank frames, keeping the original index in the id', () => {
        const lines = parse([
            frame('stdout', '   '),
            frame('stdout', '2026-12-14T01:02:03.000Z   '),
            frame('stdout', 'kept'),
        ])

        expect(lines.map((line) => line.text)).toEqual(['kept'])
        expect(lines[0]?.id.endsWith(':2')).toBe(true)
    })

    it('trims trailing whitespace only', () => {
        const lines = parse([
            frame('stdout', '  leading kept  \t'),
            frame('stdout', '2026-12-14T01:02:03.000Z stamped   '),
        ])

        expect(lines.map((line) => line.text)).toEqual([
            '  leading kept',
            'stamped',
        ])
    })

    it('keeps the engine stream and derives only the level from the text', () => {
        const lines = parse([
            frame('stderr', 'WARN slow query'),
            frame('stdout', 'error: boom'),
            frame('stderr', 'bare stderr stays info'),
            frame('stdout', 'all good'),
        ])

        expect(lines.map((line) => [line.stream, line.level])).toEqual([
            ['stderr', 'warn'],
            ['stdout', 'error'],
            ['stderr', 'info'],
            ['stdout', 'info'],
        ])
    })

    it('keeps identical frames distinct by their index', () => {
        const lines = parse([
            frame('stdout', '2026-12-14T01:02:03.000Z repeated'),
            frame('stdout', '2026-12-14T01:02:03.000Z repeated'),
        ])

        expect(lines).toHaveLength(2)
        expect(lines[0]?.id).not.toBe(lines[1]?.id)
    })

    it('falls back to the container id when the port reported no name', () => {
        const [line] = parse([frame('stdout', 'hello')], { id: 'c9' })

        expect(line?.containerName).toBe('c9')
        expect(line?.containerId).toBe('c9')
    })
})

describe('runtimeLogLevelOf', () => {
    it('maps error words, warning words and everything else', () => {
        expect(runtimeLogLevelOf('fatal: cannot start')).toBe('error')
        expect(runtimeLogLevelOf('PANIC recovered')).toBe('error')
        expect(runtimeLogLevelOf('warning: disk almost full')).toBe('warn')
        expect(runtimeLogLevelOf('ready')).toBe('info')
    })
})
