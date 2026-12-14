import { describe, expect, it } from 'vitest'

import type { BuildAttemptRow } from '@deployer/schema/global/runtime/build-attempt'

import { buildLogsOf } from './builds.service'

const ATTEMPT_ID = '11111111-1111-4111-8111-111111111111'

function row(input: {
    readonly lastLogSeq: number | null
    readonly metadata?: Record<string, unknown> | null
}): BuildAttemptRow {
    return {
        id: ATTEMPT_ID,
        lastLogSeq: input.lastLogSeq,
        metadata: input.metadata ?? null,
    } as BuildAttemptRow
}

function persistedLines(count: number) {
    // What `listBuildLogChunks` + flattening yields: every line of every
    // persisted chunk, oldest first, each carrying its own sequence.
    return Array.from({ length: count }, (_, seq) => ({
        seq,
        at: '2026-12-13T10:00:00.000Z',
        stream: seq === 2 ? 'stderr' : 'stdout',
        text: `line ${String(seq)}`,
        redactions: 0,
    }))
}

describe('buildLogs history (persisted chunks)', () => {
    it('pages by line sequence, so afterSeq can land inside a persisted chunk', () => {
        const page = buildLogsOf(row({ lastLogSeq: 4 }), persistedLines(5), {
            afterSeq: 1,
            limit: 2,
        })
        expect(page.attemptId).toBe(ATTEMPT_ID)
        expect(page.lines.map((line) => line.seq)).toEqual([2, 3])
        expect(page.lines[0]?.stream).toBe('stderr')
        expect(page.nextSeq).toBe(3)
        expect(page.hasMore).toBe(true)
        expect(page.truncated).toBe(false)
        expect(page.totalLines).toBe(5)
    })

    it('returns the bounded tail page with hasMore=false at the end', () => {
        const page = buildLogsOf(row({ lastLogSeq: 4 }), persistedLines(5), {
            afterSeq: 3,
            limit: 500,
        })
        expect(page.lines.map((line) => line.seq)).toEqual([4])
        expect(page.nextSeq).toBe(4)
        expect(page.hasMore).toBe(false)
    })

    it('reads from the beginning when afterSeq is omitted', () => {
        const page = buildLogsOf(row({ lastLogSeq: 4 }), persistedLines(5), {
            afterSeq: undefined,
            limit: 3,
        })
        expect(page.lines.map((line) => line.seq)).toEqual([0, 1, 2])
        expect(page.hasMore).toBe(true)
    })

    it('reports truncated when the attempt metadata persisted the flag', () => {
        const page = buildLogsOf(
            row({ lastLogSeq: 0, metadata: { logTruncated: true } }),
            persistedLines(1),
            { afterSeq: undefined, limit: 500 }
        )
        expect(page.truncated).toBe(true)
        expect(page.totalLines).toBe(1)
    })

    it('is an honest empty page for an attempt with no persisted lines', () => {
        const page = buildLogsOf(row({ lastLogSeq: null }), [], {
            afterSeq: undefined,
            limit: 500,
        })
        expect(page.lines).toEqual([])
        expect(page.nextSeq).toBe(0)
        expect(page.hasMore).toBe(false)
        expect(page.totalLines).toBe(0)
    })
})
