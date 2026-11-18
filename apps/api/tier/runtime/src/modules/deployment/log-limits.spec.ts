import { describe, expect, it } from 'vitest'

import {
    clampLogText,
    formatLogLine,
    LOG_DOWNLOAD_TRUNCATION_MARKER,
    truncateLogMessage,
} from './log-limits'

describe('log size limits (DEPLOY-055)', () => {
    it('keeps a short message untouched and marks the tail of a long one', () => {
        expect(truncateLogMessage('hello', 10)).toBe('hello')

        const truncated = truncateLogMessage('x'.repeat(100), 50)
        expect(truncated).toHaveLength(50)
        expect(truncated.endsWith('[truncated]')).toBe(true)
    })

    it('formats a line with its phase/step and without an empty scope', () => {
        expect(
            formatLogLine({
                timestamp: '2026-01-01T00:00:00.000Z',
                level: 'warn',
                phase: 'building',
                step: 'build_output',
                message: 'layer cached',
            })
        ).toBe(
            '[2026-01-01T00:00:00.000Z] WARN building/build_output: layer cached'
        )

        expect(
            formatLogLine({
                timestamp: '2026-01-01T00:00:00.000Z',
                level: 'info',
                phase: null,
                step: null,
                message: 'queued',
            })
        ).toBe('[2026-01-01T00:00:00.000Z] INFO queued')
    })

    it('clamps a download and marks it', () => {
        const result = clampLogText(['a'.repeat(20), 'b'.repeat(200)], 100)

        expect(result.truncated).toBe(true)
        expect(result.text).toBe(
            `${'a'.repeat(20)}\n${LOG_DOWNLOAD_TRUNCATION_MARKER}`
        )
    })

    it('does not mark a download that fits', () => {
        expect(clampLogText(['one', 'two'], 100)).toEqual({
            text: 'one\ntwo',
            truncated: false,
        })
    })
})
