import { describe, expect, it, vi } from 'vitest'

import type { BuildLogLine } from '@deployer/runtime-contracts/modules/builds'

import {
    BUILD_ATTEMPT_LOG_TRUNCATION_MARKER,
    BuildLogPipeline,
    type BuildLogChunkPayload,
} from './build-log-pipeline'

function harness(options: {
    maxLinesPerChunk?: number
    maxChunkBytes?: number
    maxCaptureBytes?: number
    ringLines?: number
    secrets?: readonly string[]
    now?: () => number
}) {
    const chunks: BuildLogChunkPayload[] = []
    const lines: BuildLogLine[] = []
    const write = vi.fn((chunk: BuildLogChunkPayload) => {
        chunks.push(chunk)
        return Promise.resolve()
    })
    const onTruncated = vi.fn()
    const pipeline = new BuildLogPipeline({
        attemptId: '11111111-1111-4111-8111-111111111111',
        writeChunk: write,
        onLine: (line) => lines.push(line),
        onTruncated,
        ...options,
    })
    return { pipeline, chunks, lines, write, onTruncated }
}

describe('build log pipeline', () => {
    it('batches bounded chunks with monotonic per-line and per-chunk sequences', async () => {
        const { pipeline, chunks, lines, write } = harness({
            maxLinesPerChunk: 3,
        })
        for (let index = 0; index < 5; index += 1) {
            pipeline.push(`line ${String(index)}`)
        }
        await pipeline.flush()

        expect(lines.map((line) => line.seq)).toEqual([0, 1, 2, 3, 4])
        expect(write).toHaveBeenCalledTimes(2)
        expect(chunks[0]).toMatchObject({ seq: 0 })
        expect(chunks[0]?.lines.map((line) => line.seq)).toEqual([0, 1, 2])
        expect(chunks[1]).toMatchObject({ seq: 3 })
        expect(chunks[1]?.lines.map((line) => line.seq)).toEqual([3, 4])
        // Each persisted line carries its own sequence, so a cursor can land
        // INSIDE a chunk without losing the rest of it.
        expect(chunks[1]?.lines[0]?.seq).toBe(3)
    })

    it('keeps a bounded tail of exactly the captured lines', async () => {
        const { pipeline } = harness({ ringLines: 3 })
        for (let index = 0; index < 10; index += 1) {
            pipeline.push(`line ${String(index)}`)
        }
        await pipeline.flush()
        expect(pipeline.tail(40)).toBe('line 7\nline 8\nline 9')
        expect(pipeline.tail(2)).toBe('line 8\nline 9')
    })

    it('redacts known secrets and counts the replacements before either sink', async () => {
        const { pipeline, lines } = harness({
            secrets: ['super-secret-value'],
        })
        pipeline.push('deploying with super-secret-value')
        pipeline.push('nothing secret here')
        await pipeline.flush()

        expect(lines[0]?.text).not.toContain('super-secret-value')
        expect(lines[0]?.text).toContain('***')
        expect(lines[0]?.redactions).toBe(1)
        expect(lines[1]?.redactions).toBe(0)
        expect(pipeline.tail()).not.toContain('super-secret-value')
    })

    it('drops output past the capture budget and emits ONE truncation marker', async () => {
        const { pipeline, lines, onTruncated } = harness({
            maxCaptureBytes: 30,
        })
        pipeline.push('aaaaaaaaaaaaaaaaaaaa')
        pipeline.push('bbbbbbbbbbbbbbbbbbbb')
        pipeline.push('cccccccccccccccccccc')
        await pipeline.flush()

        expect(onTruncated).toHaveBeenCalledTimes(1)
        expect(pipeline.isTruncated).toBe(true)
        const marker = lines.find(
            (line) => line.text === BUILD_ATTEMPT_LOG_TRUNCATION_MARKER
        )
        expect(marker?.stream).toBe('stage')
        expect(pipeline.tail()).toContain(BUILD_ATTEMPT_LOG_TRUNCATION_MARKER)
    })

    it('never fails the caller when the chunk write throws', async () => {
        const { pipeline } = harness({})
        const write = vi.fn(() =>
            Promise.reject(new Error('database is gone'))
        )
        const failing = new BuildLogPipeline({
            attemptId: null,
            writeChunk: write,
        })
        failing.push('line')
        await expect(failing.flush()).resolves.toBeUndefined()
        expect(write).toHaveBeenCalledTimes(1)
        expect(pipeline.tail()).toBe('')
    })

    it('keeps flushing and closing after a failed chunk write (no rejected tail)', async () => {
        const written: string[] = []
        let failuresLeft = 1
        const write = vi.fn((chunk: BuildLogChunkPayload) => {
            if (failuresLeft > 0) {
                failuresLeft -= 1
                return Promise.reject(new Error('database is gone'))
            }
            written.push(...chunk.lines.map((line) => line.text))
            return Promise.resolve()
        })
        const pipeline = new BuildLogPipeline({
            attemptId: '11111111-1111-4111-8111-111111111111',
            writeChunk: write,
            maxLinesPerChunk: 1,
        })
        pipeline.push('first line')
        await pipeline.flush()
        // A second flush with nothing pending must not re-throw the first
        // chunk's failure, and the next chunk must still be attempted.
        await expect(pipeline.flush()).resolves.toBeUndefined()
        pipeline.push('second line')
        await expect(pipeline.close()).resolves.toBeUndefined()
        expect(written).toEqual(['second line'])
    })

    it('redacts credential-shaped values even when they are not known secrets', async () => {
        const { pipeline, lines } = harness({})
        const awsKey = ['AKIAIOSFODNN7', 'EXAMPLE'].join('')
        pipeline.push(`aws key ${awsKey} in output`)
        pipeline.push('password=Xk9fQ2vLm7pR4sT8wZ1a in output')
        await pipeline.flush()

        expect(lines[0]?.text).not.toContain(awsKey)
        expect(lines[0]?.redactions ?? 0).toBeGreaterThan(0)
        expect(lines[1]?.text).not.toContain('Xk9fQ2vLm7pR4sT8wZ1a')
        expect(lines[1]?.redactions ?? 0).toBeGreaterThan(0)
        expect(pipeline.tail()).not.toContain(awsKey)
    })
})
