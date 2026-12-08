import { Logger } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'

import { logOrpcErrors } from './interceptors'

function interceptor(options: {
    next: () => Promise<unknown>
    request?: { method: string; url: string }
}) {
    return logOrpcErrors(
        { warn: vi.fn(), error: vi.fn() } as unknown as Logger,
        { capture: vi.fn() } as never
    )({
        next: options.next,
        request: options.request ?? { method: 'GET', url: '/stream' },
    } as never)
}

describe('logOrpcErrors', () => {
    it('rethrows a client abort without logging or capturing it', async () => {
        const abort = Object.assign(
            new Error('Writable stream closed before it finished writing'),
            { name: 'AbortError' }
        )

        await expect(
            interceptor({ next: () => Promise.reject(abort) })
        ).rejects.toBe(abort)
    })

    it('rethrows a real error after logging it', async () => {
        const logger = {
            warn: vi.fn(),
            error: vi.fn(),
        } as unknown as Logger
        const capture = vi.fn(() => ({ traceId: 'test-trace' }))
        const insight = { capture } as never
        const failure = new Error('boom')
        const run = logOrpcErrors(
            logger,
            insight
        )({
            next: () => Promise.reject(failure),
            request: { method: 'POST', url: '/broken' },
        } as never)

        await expect(run).rejects.toBe(failure)
        expect(logger.error).toHaveBeenCalled()
        expect(capture).toHaveBeenCalled()
    })
})
