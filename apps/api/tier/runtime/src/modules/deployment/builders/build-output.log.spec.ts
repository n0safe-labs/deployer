import { describe, expect, it, vi } from 'vitest'

import { createBuildOutputLogSink, redactSecrets } from './build-output.log'

describe('build output log sink (DEPLOY-044)', () => {
    it('redacts known secret values but keeps short ones and ANSI codes', () => {
        expect(redactSecrets('token=super-secret', ['super-secret'])).toBe(
            'token=***'
        )
        expect(redactSecrets('\u001b[31mred\u001b[0m', ['red'])).toBe(
            '\u001b[31mred\u001b[0m'
        )
    })

    it('batches lines and flushes the remainder on demand', async () => {
        const write = vi.fn().mockResolvedValue(undefined)
        const sink = createBuildOutputLogSink({
            write,
            maxLines: 2,
            maxIntervalMs: 60_000,
        })

        sink.push('first')
        sink.push('second')
        sink.push('third')

        await sink.flush()

        expect(write).toHaveBeenCalledTimes(2)
        expect(write).toHaveBeenNthCalledWith(1, 'first\nsecond', 2)
        expect(write).toHaveBeenNthCalledWith(2, 'third', 1)
    })

    it('never rejects when the writer fails', async () => {
        const sink = createBuildOutputLogSink({
            write: vi.fn().mockRejectedValue(new Error('database down')),
            maxLines: 1,
        })

        sink.push('boom')

        await expect(sink.flush()).resolves.toBeUndefined()
    })
})
